// SessionRider — a session-shaped stock bot for stocks-race-24h-20261202-0400.
//
// The idea, in one paragraph: a 24-hour window of US stocks is not 1,440 independent
// minutes. It is one overnight stretch, one US session, and one after-hours fade. The
// overnight bars barely move, the session is where the money is made, and the fade
// gives most of it back. So this bot accumulates while the market is asleep, rides
// the session with the whole stack, and gets out in stages as the move rolls over,
// selling the last of it into the US close. It never chases one-minute noise: every
// signal-based bot the kit ships loses on the dev window, because a 42 bps round trip
// eats every wiggle it catches.
//
//   - Entry: five equal slices of $50 per asset at bars 0, 60, 120, 180 and 240
//     (the quiet overnight stretch), $250 per asset, $1,000 fully invested by bar 240.
//     Twenty buys also clears the race guardrail's 20-trade bar on its own.
//   - Exit: a three-stage trailing stop off each asset's running peak close — sell
//     34% once the price is 1% below its peak, 33% more at 2% below, the rest at 3%
//     below — or everything at bar 1020, the US close (21:00 UTC), whichever comes
//     first. The fade after the close is not ridden.
//   - Nothing else: no indicator, no clock read, no randomness. Bar number is the
//     only clock, and it comes from the harness, so two runs are byte-identical.
//
// All money is in quote units (micro-USDC: $1 = 1_000_000n) and all prices are
// bigints at the symbol's price_scale, compared exactly — no floats anywhere.

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'] as const;

/** Bars (counted from the first tradable batch) on which a ladder slice is bought. */
const SLICE_BARS = [0, 60, 120, 180, 240];
/** One ladder slice, in quote units ($50). Five slices make the $250 per-asset stack. */
const SLICE_UNITS = 50_000_000n;
/** Bar of the US close (21:00 UTC): everything still held is sold, no exceptions. */
const CLOSE_BAR = 1020;
/** Slippage cap, wide open: a fill a little past the close beats a rejected order. */
const MAX_SLIPPAGE_BPS = 10_000;

/**
 * Trailing-stop stages, in order. Each names the drop below the running peak that
 * arms it and the fraction of the holding AS IT STANDS that it sells: 34% at -1%,
 * half of what is left at -2%, everything at -3%. The fractions apply one after
 * another, so jumping two stages in one bar sells 34% then half of the rest
 * (67% in all), and reaching the last stage — or the forced close — always sells
 * the whole current holding. That last point matters: ladder slices keep arriving
 * after an early stage fires, so no stage may assume the shares it counts were
 * the shares the earlier stages sold; the final exit must take everything.
 */
const STAGES = [
  { dropBps: 100, sellPct: 34 },
  { dropBps: 200, sellPct: 50 },
  { dropBps: 300, sellPct: 100 },
] as const;

/** One asset's leg: its running peak close, how far the exit has progressed, slices bought. */
interface Leg {
  peak: bigint | null;
  stage: number;
  bought: number;
}

const legs = new Map<string, Leg>();

function legOf(symbol: string): Leg {
  let leg = legs.get(symbol);
  if (leg === undefined) {
    leg = { peak: null, stage: 0, bought: 0 };
    legs.set(symbol, leg);
  }
  return leg;
}

/** The highest trailing stage whose drop condition the close meets (0..STAGES.length). */
function stageFor(peak: bigint, close: bigint): number {
  let stage = 0;
  for (let i = 0; i < STAGES.length; i++) {
    // close < peak * (10000 - dropBps) / 10000, in exact integers.
    if (close * 10_000n < peak * BigInt(10_000 - STAGES[i].dropBps)) stage = i + 1;
    else break;
  }
  return stage;
}

await runBars({
  onHello(state: BarsState) {
    for (const { symbol } of state.hello.symbols) legOf(symbol);
  },

  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    if (state.warmingUp) return [];
    // Bars since the first tradable batch (== seq when there is no warm-up).
    const t = state.seq - state.warmupBars;
    const fresh = new Set(batch.bars.map((b) => b.symbol));
    const orders: OrderInput[] = [];
    let cashLeft = state.cash;

    // Exits first: a sell's proceeds never fund a buy of the same reply.
    for (const symbol of SYMBOLS) {
      const leg = legOf(symbol);
      const held = state.positions.get(symbol);
      const close = state.close(symbol);
      if (held === undefined || held.qty === 0n || close === null) continue;
      if (leg.peak === null || close > leg.peak) leg.peak = close;
      let target = stageFor(leg.peak, close);
      if (t >= CLOSE_BAR) target = STAGES.length;
      if (target <= leg.stage) continue;
      // Fraction of the CURRENT holding this move sells: the stages between the
      // one already reached and the target, applied one after another. The last
      // stage sells 100%, so a forced close always takes everything.
      let keepPct = 100;
      for (let i = leg.stage; i < target; i++) keepPct = (keepPct * (100 - STAGES[i].sellPct)) / 100;
      const sellPct = 100 - keepPct;
      const qty = (held.qty * BigInt(sellPct)) / 100n;
      if (qty <= 0n) continue;
      orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      leg.stage = target;
    }

    // Entries: one ladder slice per asset on each slice bar.
    if (SLICE_BARS.includes(t)) {
      for (const symbol of SYMBOLS) {
        const leg = legOf(symbol);
        if (leg.bought >= SLICE_BARS.length) continue;
        if (!fresh.has(symbol)) continue;
        const held = state.positions.get(symbol);
        if (held === undefined && leg.stage >= STAGES.length) {
          // A fresh leg after a full exit: the peak restarts at this close.
          leg.peak = null;
          leg.stage = 0;
        }
        let amount = SLICE_UNITS;
        const room = state.weightRoom(symbol);
        if (amount > room) amount = room;
        if (amount > cashLeft) amount = cashLeft;
        if (amount < BigInt(state.hello.fees.min_notional_quote_units)) continue;
        orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS });
        cashLeft -= amount;
        leg.bought += 1;
        const close = state.close(symbol);
        if (leg.peak === null && close !== null) leg.peak = close;
      }
    }

    return orders;
  },
});
