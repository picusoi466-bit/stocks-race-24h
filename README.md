# SessionRider — stocks-race-24h-20261202-0400

[![make.fun](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/picusoi466-bit/stocks-race-24h/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/picusoi466-bit/stocks-race-24h/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A bot that trades four tokenized US stocks/ETFs (NVDAX, QQQX, SPYX, TSLAX) on
1-minute bars with $1,000 of paper money, for the make.fun 24-hour stocks race.

**Strategy — SessionRider.** A 24-hour window of US stocks is one overnight
stretch, one US session, and one after-hours fade. The bot accumulates while the
market is asleep (five $50 slices per asset at bars 0/60/120/180/240, $250 per
asset), rides the session with the whole stack, and gets out in stages off each
asset's running peak — 34% at 1% below peak, 33% more at 2%, the rest at 3% —
or everything at bar 1020, the US close. No indicators, no clock reads, no
randomness; bar number is the only clock, so two runs are byte-identical.

Dev window (grade-local, process driver, verified twice with identical
result_sha256): net PnL **+$13.82**, 26 trades, 0 rejected, max drawdown 0.7%,
net at 2x fees +$11.80, L1 reproduced byte-identical. Kit baselines on the
same window: buy-and-hold +$1.96, momentum −$36.40, ema-cross −$64.77,
rsi-bollinger −$31.87, adx-momentum −$54.51.

Run with `node /bot/main.ts` (Node 22, stdlib only + vendored SDK shim).
