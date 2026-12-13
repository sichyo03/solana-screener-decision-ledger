# End-to-end traces — one Buy, one Watch, one Avoid

Each trace follows a single token from raw CoinGecko Onchain API inputs,
through the veto / gate checks, to the scored decision in the ledger, and
then to the re-priced outcome. All numbers below are copied from the real
records in `data/ledger.json` (check the `sources`, `components`, `gate`,
`vetoes` and `outcome` fields). Nothing here is a backtest: every decision
was committed forward, with its UTC timestamp, before the outcome existed.

## 1. Punch — Buy 81, paper $25 (quarter size)

Decided 2026-12-11 01:57:52 UTC. Pool Punch / SOL (pumpswap), reserve
$166,879, 24h volume $341,064, pool age 7,408.9 hours.

**Step 1 — raw inputs (CoinGecko Onchain API).**
`/onchain/networks/solana/tokens/{mint}` gave the token record and reserve.
`/onchain/networks/solana/tokens/{mint}/info` gave security info: no
honeypot flag, no live mint/freeze authority, GT score above 25.
`/onchain/networks/solana/tokens/{mint}/top_holders` gave 24,126 holders,
non-LP top-10 share 17.8%.
`/onchain/networks/solana/tokens/{mint}/top_traders` gave the buyer counts.
`/onchain/networks/solana/pools/{pool}/ohlcv/hour` gave 24 hourly closes:
+47.95% over 24h, 24h max drawdown 25.9%.

**Step 2 — hard veto: none fired.** No V1–V7 flag, and 24 candles cleared
the V8 history check, so scoring ran.

**Step 3 — HotCrowd demand gate: PASSED.** 120 unique buyers in the last
hour and 54 in the last 15 minutes — both above the 20-buyer bar. Demand
proven, not just a price spike.

**Step 4 — transparent score: 81/100 (Buy bar: 70).** Demand 29/35
(120 buyers/h, 54/15m, 151 unique traders, 157 buys vs 106 sells);
Momentum 12/25 (+47.95% 24h, −0.14% 6h, −2.39% 1h); Liquidity 20/20
(reserve $166,879, turnover 2.04); Holder/trader health 20/20 (5 of 5
checked traders profitable).

**Step 5 — paper sizing: quarter size, $25.** 24h max drawdown 25.9%
falls in the 25–40% band, so the $100 base notional is cut to a quarter.
Capped at 1% of pool reserve ($1,669) — not binding here.

**Step 6 — outcome (re-priced 2026-12-11 01:58:20 UTC).** Entry
$0.00042033, latest $0.00042033 — 0.00% change, max drawdown 0.0% so far.
The decision is hours old; the ledger will keep updating it.

## 2. TripleT — Watch 73 (score clears Buy, gate fails)

Decided 2026-12-10 15:12:59 UTC. Pool TripleT / SOL, reserve $169,929,
24h volume $904,909, pool age 6,942.5 hours.

**Step 1 — raw inputs.** Same five endpoints. Security info clean, no
veto. 25,265 holders, non-LP top-10 share 19.0%. OHLCV: +25.87% over 24h,
24h max drawdown 25.2%.

**Step 2 — hard veto: none fired.** Scoring ran.

**Step 3 — HotCrowd demand gate: FAILED.** 48 unique buyers in the last
hour, but only 12 in the last 15 minutes — below the 20-buyer bar. The
reason recorded in the ledger: "Demand gate NOT met: 48 unique buyers/h
and 12 in 15m (need >= 20 each)."

**Step 4 — transparent score: 73/100.** Demand 20/35 (48 buyers/h,
12/15m, 91 unique traders, 68 buys vs 62 sells); Momentum 13/25 (+25.87%
24h, −6.5% 6h, +2.85% 1h); Liquidity 20/20; Holder/trader health 20/20.
73 clears the Buy bar of 70 — but the score does not decide alone. The
ledger records: "Score 73/100 clears the Buy bar, but the demand gate
failed — a price rise alone is not proof of demand." Decision: **Watch**,
no paper size.

**Step 5 — outcome (re-priced 2026-12-11 01:58:06 UTC).** Entry
$0.00224122, latest $0.00203785 — **−9.07%** since the decision, max
drawdown 22.44%. The gate kept a losing Buy out of the Buy column.

## 3. jellyjelly — Avoid (veto fires before scoring, then +22.19%)

Decided 2026-12-10 15:12:55 UTC. Pool jellyjelly / SOL (raydium),
entry $0.04411556, 24h max drawdown 9.08%.

**Step 1 — raw inputs.** `/onchain/networks/solana/tokens/{mint}/info`
was clean on honeypot and authorities. Then
`/onchain/networks/solana/tokens/{mint}/top_holders` returned the
concentration that ended the evaluation: non-LP top-10 holders own
**74.1%** of supply, and the single largest non-LP holder owns **36.9%**.

**Step 2 — hard veto FIRED, before any scoring.**
- V4 HOLDER CONCENTRATION: non-LP top-10 holders own 74.1% (> 50%).
- V5 SINGLE HOLDER: largest non-LP holder owns 36.9% (> 20%).
No score was computed (score: null), no gate was checked, no paper size.
The ledger records: "Hard risk veto fired before scoring — momentum is
irrelevant when these flags are present."

**Step 3 — outcome (re-priced 2026-12-11 01:58:05 UTC).** Latest
$0.05346965 — **+22.19%** since the decision, max drawdown 3.64%. The
veto cost the ledger a winning trade, and the ledger says so in the open.
That is the point of the ledger: a veto is a risk call, not a prediction,
and its misses stay visible next to its saves.

## What these three traces prove

- The veto runs **before** scoring (jellyjelly never got a score).
- The gate can **override** a passing score (TripleT 73 → Watch).
- A Buy needs **both** a passing score and proven demand (Punch 81,
  120/54 buyers).
- Every step names its CoinGecko endpoint, and every decision carries its
  own `sources` list with fetch timestamps in `data/ledger.json`.
- Outcomes are re-priced forward and kept in the open — including the
  veto that missed +22.19% and the Buy that is already −49.43% (TWO, day 1).
