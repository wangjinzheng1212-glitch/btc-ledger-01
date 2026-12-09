# btc-ledger-01

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/wangjinzheng1212-glitch/btc-ledger-01/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/wangjinzheng1212-glitch/btc-ledger-01/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A single-position trend follower for the BTC Ledger bounty. It trades ETH, SOL and RAY against BTC on 15-minute candles, starting with 1.0 BTC of paper money. It enters only after a 24-candle warm-up when the 2-hour return is above +0.8%, the close is above the 12-hour average and the 12-hour return is positive, then exits on a 2.5% trailing stop, a 3% hard stop, a 2-hour return below -2%, or a 5% equity-drawdown guard that sells everything and pauses entries for 24 candles. It keeps an exact BigInt replica of its ledger, so it never sends an order the replay would reject.

## Run it

```sh
node main.ts
```

Feed it one JSON 15-minute candle line per asset on stdin (ETH, SOL, RAY, in that order when candles exist); it prints exactly one JSON decision per input line (`hold`, or `buy`/`sell` with a whole-number `pct` from 20 to 100).

---

<sub>Entered on [make.fun](https://make.fun/?ref=zyxrthsc&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
