# Solana Screener — Paper Decision Ledger

**CoinGecko Long Tail hackathon · Trading & Financial Markets track**

A screener for Solana long-tail tokens that does not stop at a score. It
records every decision — **Buy / Watch / Avoid, with reasons** — in a
forward, append-only **paper decision ledger**, then re-prices each decision
against live data so the ledger shows whether the decision was right,
including when it was wrong.

**Paper only.** No real money, no wallet, no signing, no trading. The
claim is not "this strategy is profitable" — it is "every decision is
auditable over time, including the bad ones."

![Decision ledger](screenshots/1-decision-table.png)

## What makes this different from a plain screener

1. **Hard risk veto before scoring.** A honeypot flag, live mint/freeze
   authority, concentrated holders, tiny liquidity or a GT score below 25
   forces **Avoid** before any scoring runs. Momentum is irrelevant when
   these flags are present.
2. **HotCrowd demand gate.** A token can only become a Buy candidate with
   proof of demand — **≥ 20 unique buyers in the last hour AND ≥ 20 in the
   last 15 minutes**. Price alone never promotes a token from Watch to Buy.
   If demand proof disappears on the next refresh, the decision is
   downgraded.
3. **Drawdown-adjusted paper sizing.** Full / half / quarter paper size
   depending on the 24h max drawdown, capped at 1% of pool reserve so the
   suggested trade stays economically sensible.
4. **Forward outcome ledger.** Every decision is stored with its UTC
   timestamp, entry price from the API snapshot at decision time, supporting
   numbers, risk flags and suggested size. `reprice` fetches the latest
   price and shows change since decision + max drawdown since entry. Nothing
   is cherry-picked afterwards.
5. **No black-box score.** Every component shows its raw numbers, source,
   threshold and points produced, so a judge can recompute the score in a
   spreadsheet. All formulas are documented below.

## Quick start

Requirements: Node.js 18+ and Python 3 (only for the screenshot script).
No npm dependencies.

```bash
git clone https://github.com/sichyo03/solana-screener-decision-ledger.git
cd solana-screener-decision-ledger
cp .env.example .env        # put your CoinGecko API key in .env
node screener.mjs screen    # screen the top 12 Solana pools by 24h volume
node screener.mjs reprice   # refresh every open decision with the latest price
node screener.mjs report    # regenerate report.html + decisions.csv
node screener.mjs export    # write decisions.csv only
python3 charts.py           # regenerate the screenshots from the live ledger
```

Without `COINGECKO_API_KEY` the tool uses the CoinGecko connector bridge
(`cg.py`) when available; with the key set it calls the Pro API directly
(`x-cg-pro-api-key` header). Never commit a real key — `.env` is gitignored.

Options: `node screener.mjs screen --limit 12 --min-reserve 5000 --min-vol24 500`
(defaults: 12 tokens, reserve ≥ $5,000, 24h volume ≥ $500).

## How a decision is made

```
Megafilter (Solana, reserve ≥ $5k, vol24 ≥ $500, good_gt_score)
  → exclude stablecoins / wrapped / majors / pegged-$1 tokens
  → keep the highest-volume pool per token
  → enrich: token record, security info, top holders, top traders, 24h OHLCV
  → HARD VETO (V1–V9) → Avoid, no score
  → HotCrowd demand gate → Buy only if passed
  → transparent score 0–100 → Buy ≥ 70 / Watch 45–69 / Avoid < 45
  → drawdown-adjusted paper sizing (Buy only)
  → append to data/ledger.json (+ data/screen-runs/<run>.json snapshot)
```

### Hard risk vetoes (checked first, any one fires → Avoid)

| ID | Rule | Threshold |
|----|------|-----------|
| V1 | Honeypot flag | `is_honeypot` is "yes" or "potential" |
| V2 | Mint authority live | mint authority is not renounced / disabled |
| V3 | Freeze authority live | freeze authority is not renounced / disabled |
| V4 | Holder concentration | non-LP top-10 holders own **> 50%** |
| V5 | Single holder | largest non-LP holder owns **> 20%** |
| V6 | Liquidity too small | total DEX reserve **< $10,000** |
| V7 | GT score too low | CoinGecko GT score **< 25** |
| V8 | Too little history | **< 6 hourly candles** → capped at Watch, not Avoid |
| V9 | Insufficient data | missing price / holders / trades → Avoid |

LP-labelled holders are **excluded** from the concentration math (V4/V5) —
a pool's own liquidity is not a holder risk. `info.distribution_percentage`
and `top_holders` are cross-checked; the stricter figure is used.

### HotCrowd demand gate

A token becomes a Buy candidate only if **both** hold:

- unique buyers in the last hour **≥ 20**
- unique buyers in the last 15 minutes **≥ 20**

(Buyer counts come from the pool's `transactions` object, CoinGecko
Megafilter / pool record.) If the gate fails, a token that would otherwise
score ≥ 70 is capped at **Watch**, with the reason recorded.

### Transparent score (0–100)

| Component | Max | Rules |
|-----------|-----|-------|
| **Demand (HotCrowd)** | 35 | buyers/h1: ≥ 500 → 15, ≥ 100 → 11, ≥ 50 → 8, ≥ 20 → 5; buyers/m15: ≥ 100 → 10, ≥ 50 → 7, ≥ 20 → 4; buy/sell ratio (buys ÷ (buys+sells) in 1h): 0.45–0.75 → 10, 0.30–0.45 or 0.75–0.85 → 5, else 0 |
| **Momentum** | 25 | 24h change: +10%..+300% → 12, +3%..+10% → 8, > +300% → 4 (extreme pumps are not rewarded), 0%..+3% → 4, < 0% → 0; 6h change: capped at 50% → up to 8; 1h change: up to 5 |
| **Liquidity health** | 20 | reserve: ≥ $500k → 9, ≥ $100k → 7, ≥ $25k → 5, else 2; turnover (vol24 ÷ reserve): 0.5–10× → 6, 10–50× → 4, else 2; pool age: ≥ 24h → 5, ≥ 12h → 3, else 1 |
| **Holder / trader health** | 20 | holders: ≥ 2,000 → 6, ≥ 500 → 4, else 2; non-LP top-10: < 25% → 7, < 40% → 4, else 1; top traders: ≥ 2 with realized PnL > 0 → 7, 1 → 4, 0 → 1 (404 on this endpoint — tokens created before 1 Sep 2023 — counts as 0, not an error) |

Decision bands: **Buy ≥ 70**, **Watch 45–69**, **Avoid < 45**. A veto
overrides everything; a failed demand gate caps Buy at Watch.

### Drawdown-adjusted paper sizing

Base paper notional: **$100**. Sized from the 24h max drawdown computed
from hourly closes (forward running-peak definition):

| 24h max drawdown | Paper size |
|------------------|-----------|
| < 10% | full — $100 |
| 10–25% | half — $50 |
| 25–40% | quarter — $25 |
| > 40% | no Buy (downgraded to Watch) |

Size is capped at **1% of pool reserve**. Paper size is only attached to
Buy decisions — a Watch/Avoid has no entry.

## Live run (real data)

Run `2026-12-10 15:12 UTC` — top 12 Solana pools by 24h volume
(Megafilter, reserve ≥ $5k, vol24 ≥ $500). **Buy 2 · Watch 5 · Avoid 5.**

| Token | Decision | Score | Size | Entry | Why (condensed) |
|-------|----------|-------|------|-------|-----------------|
| TWO | **Buy** | 79 | $25 | $0.002301 | Demand 35/35 (635 buyers/h, 199 in 15m); 24h DD 36.4% → quarter size |
| CLAUDIA | **Buy** | 73 | $50 | $0.012783 | Demand 30/35 (127 buyers/h); 24h DD 21.4% → half size |
| TripleT | Watch | 73 | — | $0.002241 | Score clears Buy, but demand gate failed (12 buyers in 15m < 20) |
| CATE | Watch | 66 | — | $0.019051 | Score in Watch band |
| STONK | Watch | 60 | — | $0.061366 | Gate failed (17 buyers in 15m < 20) |
| Fartcoin | Watch | 51 | — | $0.057762 | Gate failed (9 buyers/h) |
| $WIF | Watch | 47 | — | $0.119915 | Gate failed (6 buyers/h) |
| MPLX | Avoid | — | — | $0.043651 | Veto V2 (mint authority live) + V4 (top-10 68.4%) |
| TRUMP | Avoid | — | — | $0.751986 | Veto V4 (top-10 87.6%) + V5 (top-1 69.6%) |
| RAY | Avoid | — | — | $1.17 | Veto V4 (top-10 82.2%) + V5 (top-1 50.9%) |
| jellyjelly | Avoid | — | — | $0.044116 | Veto V4 (top-10 74.1%) + V5 (top-1 36.9%) |
| BP | Avoid | — | — | $0.625334 | Veto V4 (top-10 96.1%) + V5 (top-1 75.0%) |

Re-price minutes after the run: TWO **−3.90%** (max DD since entry 3.9%),
CLAUDIA +0.26%. The Buy candidate was already underwater — the ledger
shows it, instead of hiding it. That is the point.

![Score breakdown](screenshots/2-score-breakdown.png)

![TWO hourly closes](screenshots/3-price-drawdown.png)

## Traceability

Every number in the ledger was verified against direct CoinGecko calls
for two tokens (TWO and CLAUDIA): price, FDV, market cap, reserve, 24h
volume, holders count, mint/freeze authority, GT score, non-LP top-10 and
top-1 holder shares, and the 24h max drawdown recomputed from raw hourly
candles all match the ledger (price/FDV move slightly between calls —
live market; reserve, volume, holders, GT score and drawdown match
exactly). Run snapshots are saved under `data/screen-runs/` so any run can
be re-checked.

## How Coingecko API is used

All market data comes from the CoinGecko API (Pro / Analyst plan). The
scores, vetoes, gates, decisions and paper sizes are computed by **this
project** — they are not CoinGecko fields. Data by CoinGecko.

| Endpoint | Used for |
|----------|----------|
| `GET /onchain/pools/megafilter?networks=solana&reserve_in_usd_min=5000&volume_usd_h24_min=500&checks=good_gt_score` | Universe: Solana pools with liquidity and volume, including price changes, buyer/seller counts and unique traders per window |
| `GET /onchain/networks/solana/tokens/{mint}` | Token record: price, FDV, market cap, reserve, volume |
| `GET /onchain/networks/solana/tokens/{mint}/info` | Security: holders count + distribution, mint/freeze authority, honeypot flag, GT score |
| `GET /onchain/networks/solana/tokens/{mint}/top_holders` | Holder concentration (LP-labelled holders excluded from V4/V5) |
| `GET /onchain/networks/solana/tokens/{mint}/top_traders` | Wallet PnL: realized/unrealized PnL of the top traders (beta; tokens created before 1 Sep 2023 return 404 and are handled gracefully) |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?aggregate=1&limit=24` | 24h hourly closes → max drawdown; `limit=48` for the re-price drawdown since entry |
| `GET /onchain/simple/networks/solana/token_price/{mints}` | Batch latest prices for `reprice` (one call per 30 mints, comma-separated) |

Quota-aware: holder/PnL data is cached for 10 minutes (`data/cache.json`);
price and crowding are refreshed live. A 12-token screen uses roughly
60–70 calls — well inside the 500 RPM Analyst limit. The same key is shared
with the companion AI Agents track project; no second key was requested.

Notes from the Builder Kit that shaped the design: the Megafilter
`no_honeypot` check is not supported on Solana, so honeypot screening uses
the token `info` endpoint plus the veto; top traders is beta-only for
tokens created after 1 Sep 2023; and any scores or trading decisions
computed here are ours, not CoinGecko's — the UI says so.

## How Solana is used

Solana is the chain being screened — every token is a Solana SPL token
identified by its mint address, every pool is a Solana DEX pool
(Raydium, PumpSwap, Orca, …), and every price, holder and trade figure is
onchain Solana data served through the CoinGecko Onchain API. There is no
wallet connection and no onchain transaction: all decisions are paper, so
nothing is ever signed or submitted to the chain.

## Files

```
screener.mjs        CLI: screen | reprice | report | export
lib/cg.mjs          CoinGecko access (connector bridge or direct Pro API), 10-min cache
lib/analyze.mjs     Pure analysis: vetoes, score, HotCrowd gate, paper sizing
lib/ledger.mjs      Append-only decision ledger + CSV export
charts.py           Matplotlib screenshots from the live ledger
report.html         Generated dashboard (regenerate with `node screener.mjs report`)
decisions.csv       Full ledger export (raw fields + outcomes)
data/ledger.json    Append-only ledger (only the outcome block is ever updated)
data/screen-runs/   Raw per-run snapshots
screenshots/        PNGs rendered from a real run
TRACE.md            End-to-end traces: one Buy, one Watch, one Avoid (real ledger data)
video-script-v2.md  Demo-video script (ledger-first; final video 2:40)
```

## Limitations (honest)

- **Young ledger, small sample.** At submission the ledger holds
  48 decisions over 4 days (8 Buy, 20 Watch, 20 Avoid). That is an
  anecdote, not evidence of a strategy — and the day-1 Buys are losing
  (TWO −49.43%, CLAUDIA −3.6%). The claim of this project is **auditability, not
  profitability**: every decision is timestamped, re-priced, and kept
  visible whether it won or lost. Worked end-to-end traces for one Buy,
  one Watch and one Avoid: `TRACE.md`.
- The Megafilter universe is the **current** top pools by volume — a
  backtest over this universe would suffer survivorship bias, so this tool
  deliberately does **not** backtest. Decisions are forward-only.
- One screen run is one snapshot; demand (buyers/h, buyers/15m) is a
  fast-moving signal and a Buy can go stale within minutes — re-run
  `screen` and `reprice` to refresh.
- The HotCrowd gate (≥ 20 unique buyers) is our own heuristic, validated
  on one winning strategy in a different competition — it is a filter, not
  a guarantee.
- GT score, honeypot flag and holder data come from CoinGecko; if the
  upstream data is wrong, the veto can miss or over-fire. The ledger
  records the raw inputs so a wrong call can be audited.
- This is research tooling, **not financial advice**. Paper decisions only.

## Attribution

Data by [CoinGecko](https://www.coingecko.com/en/api). Built for the
CoinGecko Long Tail hackathon (Trading & Financial Markets track). This is
a different project from the companion AI Agents track entry
(`solana-token-dd-agent`) — one project, one track.
