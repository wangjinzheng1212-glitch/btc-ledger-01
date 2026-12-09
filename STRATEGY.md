# STRATEGY.md — BTC Ledger bot

## What it does

A single-position trend follower on the BTC-quoted 15-minute candles of ETH, SOL
and RAY. It holds at most one asset at a time, bought with 100% of total holdings,
and it only enters when the move is confirmed on two time scales.

## Entry

For an asset with no open position, buy 100% of total holdings when all of these
hold on its candle line:

- at least 24 candles of history for the asset (6h warm-up);
- its 2-hour return (close vs 8 candles ago) is above +0.8%;
- its close is above its 12-hour simple moving average (48 candles);
- its 12-hour return is positive.

The two-scale confirmation is the point: a single 15-minute wiggle never triggers
an entry, and the 12-hour filter keeps the bot out of flat chop. In the dev window
this fires only once (one filled entry).

## Exit

The first of these sells the whole position (sell 100% of total holdings; the
replay sells the whole position whenever the computed quantity is at least what
is held):

- **trailing stop** — the close falls more than 2.5% below the best close since
  the entry fill;
- **hard stop** — the close falls more than 3% below the entry fill price;
- **trend exit** — the 2-hour return falls below −2%;
- **drawdown guard** — total holdings fall more than 5% below their peak: sell
  everything and pause new entries for 24 candles.

Exit signals are ignored for the first 4 candles after a fill, and an asset cannot
be re-entered for 8 candles after an exit, so a single noisy candle cannot flip
the bot in and out. The 0.3% fee per trade and the one-candle fill delay make
churn the main way to lose; this bot makes very few trades (1 on the dev window).

## Why this shape fits the score

The score is final BTC × (1 − worst drawdown), so a point of drawdown costs as
much as a point of return. Holding cash (BTC) has no drawdown, so the bot only
takes a position when a multi-hour trend is under way, sizes it to the whole
account to make the few entries count, and lets a wide trailing stop ride the
trend while capping how much any one position can give back. It never chases a
single candle: the momentum baseline, which buys every up candle and sells every
down candle, makes 440 trades on the dev window and scores 0.62.

## Ledger replica and rejected orders

Fills settle at the next candle's open, and an order is rejected when its asset
has no candle at the next step. The bot therefore keeps an exact replica of its
own ledger (BTC balance, quantities, latest closes, pending orders), all in
BigInt, mirroring the replay's arithmetic:

- on an asset's line, a pending order is settled at this candle's open only when
  this line closes exactly one step after the order was decided; otherwise the
  order was rejected (no candle) and the state is unchanged;
- a buy is pre-checked against the cash balance net of buys still waiting to
  fill, so it cannot be rejected for insufficient BTC;
- a sell is pre-checked against the position left after sells still waiting to
  fill, so it never sends a sell for a position it does not hold;
- a buy whose quantity would floor to zero is never sent.

Because the replica matches the replay exactly, the bot's view of what it holds
is never wrong, even across gaps in the candles.

## Determinism

No randomness, no imports, no network, no wall-clock or environment input. The
same candle lines always produce the same decisions (verified: two runs over the
dev window give byte-identical decision streams).

## Parameters

| parameter | value | meaning |
|---|---|---|
| FAST_N | 8 | entry momentum window, candles (2h) |
| SLOW_N | 48 | trend filter window, candles (12h) |
| ENTER_ROC | +0.8% | 2h return needed to enter |
| EXIT_ROC | −2% | 2h return that exits |
| TRAIL_PCT | 2.5% | trailing stop below best close since entry |
| STOP_PCT | 3% | hard stop below entry fill price |
| BUY_PCT | 100 | one concentrated position |
| MAX_POS | 1 | at most one open position |
| COOLDOWN | 8 | candles before re-entering the same asset |
| MIN_HOLD | 4 | candles after a fill before exits apply |
| DD_GUARD | 5% | equity drawdown that exits all and pauses entries |
| GUARD_COOLDOWN | 24 | candles the guard pauses entries |
| WARMUP | 24 | candles of history before the first entry |

## Backtest (dev window, 2026-12-01T00:15Z–2026-12-04T00:00Z, 288 steps)

Local replay with a faithful port of the house engine, driving the real
`main.ts` in lockstep:

| bot | score (BTC) | final (BTC) | worst drawdown | trades |
|---|---|---|---|---|
| this bot | **1.0635** | 1.0831 | 1.81% | 1 |
| momentum baseline | 0.6209 | 0.7880 | 21.20% | 440 |
| hold baseline | 1.0000 | 1.0000 | 0% | 0 (ineligible) |

Robustness checks on the same data (the bot was not re-tuned for these): first
half 0.974, second half 1.060, time-reversed window (a downtrend stress test)
0.977, rolling 144-step windows 0.949–1.079. The wide stops and the drawdown
guard are what keep the downtrend and flat-window losses small; the entry
filter is what keeps the trade count (and therefore the fees) low.

## Limits

The final window (2026-12-11–2026-12-14) is recorded after entries close, so
nothing here is fitted to it: the parameters above were chosen for robustness
across sub-windows of the dev data, not for the best single number on it. If
the final window has no sustained trend the bot will mostly sit in BTC and
score near 1.0; if it trends, the bot rides the first confirmed move.
