// BTC Ledger bot: single-position trend follower on BTC-quoted 15-minute candles.
//
// Entry: one asset at a time, 100% of total holdings, when its 2-hour return tops
// +0.8% while it also sits above its 12-hour average with a positive 12-hour return.
// That two-scale confirmation keeps it out of flat chop: a 15-minute wiggle alone
// never triggers it, and it needs 24 candles of history before the first entry.
// Exit: the first of a 2.5% trailing stop off the best close since entry, a 3% hard
// stop under the entry fill, or a 2-hour return under -2%. A 5% equity drawdown
// guard sells everything and pauses new entries for 24 candles.
// Fills settle at the next candle's open, so the bot keeps an exact replica of its
// own ledger (BTC balance, quantities, pending orders) and never sends an order the
// replay would reject: buys are pre-checked against the cash balance net of waiting
// buys, sells against the position left after waiting sells, and a pending order is
// only treated as filled when the asset's next line closes exactly one step later
// (otherwise it was rejected for no candle and the state is unchanged).
// One file, no imports, no randomness, no network: the same lines always give the
// same decisions. See STRATEGY.md for the full description.
//
// The protocol (agent-fun/btc-ledger/v1): one JSON candle per line on stdin, one
// JSON decision per line on stdout, in lockstep, until stdin closes:
//   in:  {"asset":"ETH","t":<close ms>,"open":"...","high":"...","low":"...","close":"...","volume":"0"}
//   out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}  (N whole, 20..100)
// Prices are decimal integer strings in pBTC per whole unit; compare them as BigInt.

// Strategy core (plain JS, no imports): trend-following on BTC-quoted closes with
// trailing-stop exits and an equity-drawdown guard. Self-contained so it can be
// inlined verbatim into the entry's main.ts. All money math in BigInt, exactly
// mirroring the house replay (ledger.ts); signals in floats (ratios only).
const STEP_MS = 15 * 60_000;
const QTY_PER_UNIT = 10n ** 12n;
const BPS = 10000n;
const value = (qty, price) => (qty * price) / QTY_PER_UNIT;
const afterFee = (x) => (x * (BPS - 30n)) / BPS;

export function createStrategy(p) {
  const P = p; // params object
  const closes = { ETH: [], SOL: [], RAY: [] };
  const qty = { ETH: 0n, SOL: 0n, RAY: 0n };
  const latest = { ETH: 0n, SOL: 0n, RAY: 0n };
  const pending = { ETH: null, SOL: null, RAY: null }; // {side, amount: BigInt, t}
  const entryPrice = { ETH: 0, SOL: 0, RAY: 0 };       // fill open, float pBTC
  const peakSinceEntry = { ETH: 0, SOL: 0, RAY: 0 };   // max close since fill
  const filledStep = { ETH: -1e9, SOL: -1e9, RAY: -1e9 };
  const cooldownUntil = { ETH: -1e9, SOL: -1e9, RAY: -1e9 };
  let btc = 10n ** 12n;
  let peakEquity = btc;
  let guardUntil = -1e9;
  let step = -1;

  function equity() {
    let e = btc;
    for (const a of ['ETH', 'SOL', 'RAY']) if (qty[a] > 0n) e += value(qty[a], latest[a]);
    return e;
  }
  function positions() {
    let n = 0;
    for (const a of ['ETH', 'SOL', 'RAY']) if (qty[a] > 0n) n++;
    return n;
  }
  function roc(a, n) {
    const cs = closes[a];
    if (cs.length <= n) return 0;
    return cs[cs.length - 1] / cs[cs.length - 1 - n] - 1;
  }
  function sma(a, n) {
    const cs = closes[a];
    const m = Math.min(n, cs.length);
    if (m === 0) return 0;
    let s = 0;
    for (let i = cs.length - m; i < cs.length; i++) s += cs[i];
    return s / m;
  }

  function decide(line) {
    let c;
    try { c = JSON.parse(line); } catch { return { action: 'hold' }; }
    if (!c || typeof c !== 'object') return { action: 'hold' };
    const { asset, t, open, close } = c;
    if (typeof asset !== 'string' || !['ETH', 'SOL', 'RAY'].includes(asset) ||
        !Number.isSafeInteger(t) || typeof open !== 'string' || typeof close !== 'string' ||
        !/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)) return { action: 'hold' };
    const o = BigInt(open), cl = BigInt(close), cNum = Number(cl);
    if (t % STEP_MS === 0) step = Math.max(step, Math.round(t / STEP_MS));

    // 1. Settle this asset's pending order: it filled at this candle's open iff
    // this is the very next step; otherwise it was rejected (no candle) and nothing changed.
    const pd = pending[asset];
    if (pd !== null) {
      pending[asset] = null;
      if (t === pd.t + STEP_MS) {
        if (pd.side === 'buy') {
          const q = (afterFee(pd.amount) * QTY_PER_UNIT) / o;
          if (q > 0n) {
            btc -= pd.amount;
            qty[asset] += q;
            entryPrice[asset] = Number(o);
            peakSinceEntry[asset] = Number(o);
            filledStep[asset] = step;
          }
          // q === 0: fill rejected (zero_qty), state unchanged — matches the engine.
        } else {
          const gross = value(pd.amount, o);
          const proceeds = afterFee(gross);
          btc += proceeds;
          qty[asset] -= pd.amount;
          cooldownUntil[asset] = step + P.COOLDOWN;
        }
      }
      // t > pd.t + STEP_MS: rejected (no_candle); state unchanged.
    }

    // 2. Record this close.
    latest[asset] = cl;
    closes[asset].push(cNum);
    if (qty[asset] > 0n && cNum > peakSinceEntry[asset]) peakSinceEntry[asset] = cNum;

    // 3. Equity peak / drawdown guard (per-line estimate of total holdings).
    const E = equity();
    if (E > peakEquity) peakEquity = E;
    if (guardUntil < 0 && E < (peakEquity * BigInt(Math.round((1 - P.DD_GUARD) * 1e6))) / 1000000n) {
      guardUntil = step + P.GUARD_COOLDOWN;
    }
    const guarded = step < guardUntil;

    // 4. Decide for this asset only.
    if (pending[asset] !== null) return { action: 'hold' };
    const held = qty[asset] > 0n;

    if (held) {
      // Exits. Minimum hold after the fill, then trailing stop / hard stop / trend exit.
      if (step < filledStep[asset] + P.MIN_HOLD) return { action: 'hold' };
      if (guarded) return sellAll(asset, E);
      if (cNum < peakSinceEntry[asset] * (1 - P.TRAIL_PCT)) return sellAll(asset, E);
      if (cNum < entryPrice[asset] * (1 - P.STOP_PCT)) return sellAll(asset, E);
      if (roc(asset, P.FAST_N) < P.EXIT_ROC) return sellAll(asset, E);
      return { action: 'hold' };
    }

    // Not held: entries.
    if (guarded) return { action: 'hold' };
    if (step < cooldownUntil[asset]) return { action: 'hold' };
    if (positions() >= P.MAX_POS) return { action: 'hold' };
    if (closes[asset].length < P.WARMUP) return { action: 'hold' };
    const fast = roc(asset, P.FAST_N);
    if (fast <= P.ENTER_ROC) return { action: 'hold' };
    if (cNum <= sma(asset, P.SLOW_N)) return { action: 'hold' };
    if (roc(asset, P.SLOW_N) <= (P.SLOW_ROC || 0)) return { action: 'hold' };
    // Buy BUY_PCT of total holdings, pre-checked against the BTC balance so the
    // replay cannot reject it for insufficient_btc.
    const want = (E * BigInt(P.BUY_PCT)) / 100n;
    let waitingBuys = 0n;
    for (const a of ['ETH', 'SOL', 'RAY']) if (pending[a] !== null && pending[a].side === 'buy') waitingBuys += pending[a].amount;
    if (want > btc - waitingBuys) return { action: 'hold' };
    if (want <= 0n) return { action: 'hold' };
    pending[asset] = { side: 'buy', amount: want, t };
    return { action: 'buy', pct: P.BUY_PCT };

    function sellAll(a, E0) {
      // Sell 100% of total holdings: the replay sells the whole position when the
      // computed quantity is at least what is held. Mirror its quantity math so a
      // zero-quantity or empty position never sends a bogus order.
      const want = E0; // pct 100
      let selling = 0n;
      for (const x of ['ETH', 'SOL', 'RAY']) if (pending[x] !== null && pending[x].side === 'sell' && x === a) selling += pending[x].amount;
      const left = qty[a] - selling;
      if (left <= 0n) return { action: 'hold' };
      const q = (want * QTY_PER_UNIT) / latest[a];
      if (q === 0n) return { action: 'hold' };
      pending[a] = { side: 'sell', amount: q >= left ? left : q, t };
      return { action: 'sell', pct: 100 };
    }
  }
  return { decide };
}

const PARAMS = {
  FAST_N: 8,          // entry momentum window, candles (2h)
  SLOW_N: 48,         // trend filter window, candles (12h)
  SLOW_ROC: 0,        // 12h ROC must be positive to enter
  ENTER_ROC: 0.008,   // 2h ROC above +0.8% to enter
  EXIT_ROC: -0.02,    // 2h ROC below -2% to exit
  TRAIL_PCT: 0.025,   // trailing stop: 2.5% below the max close since entry
  STOP_PCT: 0.03,     // hard stop: 3% below the entry fill price
  BUY_PCT: 100,       // one concentrated position: 100% of total holdings
  MAX_POS: 1,         // at most one open position
  COOLDOWN: 8,        // candles after an exit before re-entering the same asset
  MIN_HOLD: 4,        // candles after a fill before exit signals apply
  DD_GUARD: 0.05,     // equity drawdown guard: 5% below peak exits all, pauses entries
  GUARD_COOLDOWN: 24, // candles the guard pauses new entries
  WARMUP: 24,         // candles of history needed before the first entry
};
const bot = createStrategy(PARAMS);

async function* stdinLines() {
  let rest = Buffer.alloc(0);
  for await (const chunk of process.stdin) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(JSON.stringify(bot.decide(line)) + '\n')) {
    await new Promise((resolve) => process.stdout.once('drain', resolve));
  }
}
