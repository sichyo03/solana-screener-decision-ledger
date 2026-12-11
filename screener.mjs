#!/usr/bin/env node
// Solana Screener + Paper Decision Ledger — CoinGecko "Long Tail" hackathon
// (Superteam Earn, Trading & Financial Markets track).
//
// What it does:
//   screen   — Megafilter Solana pools -> enrich the top N by 24h volume ->
//              hard risk veto -> transparent score -> Buy / Watch / Avoid with
//              reasons -> drawdown-adjusted paper size -> append to the ledger.
//   reprice  — refresh every open ledger decision with the latest price,
//              change since entry and max drawdown since entry.
//   report   — regenerate report.html (dashboard) + decisions.csv.
//   export   — write decisions.csv only.
//
// Paper only. No real trading, no wallet, no signing. Every figure comes from
// a CoinGecko API response; the endpoints and fetch times are recorded per
// decision. Scores and decisions are computed by lib/analyze.mjs (ours, not
// CoinGecko's) and the formulas are documented in README.md.
//
// Usage:
//   node screener.mjs screen [--limit 12] [--min-reserve 5000] [--min-vol24 500]
//   node screener.mjs reprice
//   node screener.mjs report
//   node screener.mjs export
// Env: COINGECKO_API_KEY (optional; without it the Muse connector bridge is used).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cg, cgCached, accessMode } from "./lib/cg.mjs";
import { decide, maxDrawdown, THRESHOLDS } from "./lib/analyze.mjs";
import { appendDecision, openRecords, updateOutcome, loadLedger, exportCsv } from "./lib/ledger.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)));
const RUNS_DIR = join(ROOT, "data", "screen-runs");

const STABLES = new Set(["USDC", "USDT", "DAI", "USDH", "PYUSD", "USDC.E", "USDT.E", "FDUSD", "TUSD", "USDD", "USD1", "CASH", "EURC", "UXD", "USDR", "USDY", "USDS", "SUSD"]);
const WRAPPED = new Set(["WETH", "WBTC", "WSOL", "SOL", "STSOL", "JITOSOL", "MSOL", "BSOL", "ETH", "BTC"]);
// Stablecoin-peg heuristic: a token priced within $0.98–$1.02 with |24h change| < 2%
// is a pegged stablecoin, not a long-tail mover — excluded from the universe.
const isPeggedStable = (p) => {
  const price = Number(p.attributes?.base_token_price_usd);
  const ch24 = Number(p.attributes?.price_change_percentage?.h24);
  return Number.isFinite(price) && price >= 0.98 && price <= 1.02 && Number.isFinite(ch24) && Math.abs(ch24) < 2;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const usd = (v) =>
  v === null || v === undefined || Number.isNaN(v)
    ? "n/a"
    : "$" + v.toLocaleString("en-US", { maximumFractionDigits: v < 1 ? 6 : v < 1000 ? 2 : 0 });
const pct = (v) => (v === null || v === undefined ? "n/a" : (v >= 0 ? "+" : "") + v.toFixed(2) + "%");
const iso = () => new Date().toISOString();

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      out[k] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    } else out._.push(a);
  }
  return out;
}

// ---- data collection (one token) ----
async function enrichToken(pool) {
  const a = pool.attributes || {};
  const baseId = pool.relationships?.base_token?.data?.id || "";
  const mint = baseId.replace(/^solana_/, "");
  const sources = [];
  const unavailable = [];
  const t = {
    mint,
    poolAddress: a.address,
    poolName: a.name,
    dex: pool.relationships?.dex?.data?.id || null,
    poolCreatedAt: a.pool_created_at || null,
    poolAgeHours: a.pool_created_at ? (Date.now() - Date.parse(a.pool_created_at)) / 3_600_000 : null,
    priceUsd: num(a.base_token_price_usd),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
    reserveUsd: num(a.reserve_in_usd),
    volume24hUsd: num(a.volume_usd?.h24),
    change: {
      m5: num(a.price_change_percentage?.m5), m15: num(a.price_change_percentage?.m15),
      m30: num(a.price_change_percentage?.m30), h1: num(a.price_change_percentage?.h1),
      h6: num(a.price_change_percentage?.h6), h24: num(a.price_change_percentage?.h24),
    },
    tx: a.transactions || {},
    vol: a.volume_usd || {},
  };

  // 1) Token record: identity + price + reserve + volume.
  try {
    const rec = await cg(`/onchain/networks/solana/tokens/${mint}`);
    sources.push({ endpoint: `/onchain/networks/solana/tokens/{mint}`, at: iso() });
    const ra = rec.data?.attributes || {};
    t.symbol = ra.symbol;
    t.name = ra.name;
    t.decimals = ra.decimals;
    t.priceUsd = num(ra.price_usd) ?? t.priceUsd;
    t.fdvUsd = num(ra.fdv_usd) ?? t.fdvUsd;
    t.marketCapUsd = num(ra.market_cap_usd) ?? t.marketCapUsd;
    t.reserveUsd = num(ra.total_reserve_in_usd) ?? t.reserveUsd;
    t.volume24hUsd = num(ra.volume_usd?.h24) ?? t.volume24hUsd;
    t.topPoolIds = (rec.data?.relationships?.top_pools?.data || []).map((p) => p.id);
  } catch (e) {
    unavailable.push(`token record (${e.status || "error"})`);
  }

  // 2) Token info: holders + security flags (cached 10 min).
  try {
    const { data: info } = await cgCached(`/onchain/networks/solana/tokens/${mint}/info`);
    sources.push({ endpoint: `/onchain/networks/solana/tokens/{mint}/info`, at: iso() });
    const ia = info.data?.attributes || {};
    const dist = ia.holders?.distribution_percentage || null;
    t.holders = {
      count: ia.holders?.count ?? null,
      top10Pct: dist ? num(dist.top_10) : null,
      top11_20Pct: dist ? num(dist["11_20"]) : null,
      top21_40Pct: dist ? num(dist["21_40"]) : null,
      restPct: dist ? num(dist.rest) : null,
      lastUpdated: ia.holders?.last_updated || null,
    };
    t.security = {
      mintAuthority: ia.mint_authority ?? null,
      freezeAuthority: ia.freeze_authority ?? null,
      isHoneypot: ia.is_honeypot ?? null,
      gtScore: ia.gt_score ?? null,
      gtVerified: ia.gt_verified ?? null,
    };
  } catch (e) {
    unavailable.push(`token info (${e.status || "error"})`);
    t.holders = null;
    t.security = {};
  }

  // 3) Top holders (cached 10 min): ranked list with LP labels.
  try {
    const { data: th } = await cgCached(`/onchain/networks/solana/tokens/${mint}/top_holders`);
    sources.push({ endpoint: `/onchain/networks/solana/tokens/{mint}/top_holders`, at: iso() });
    t.topHolders = ((th.data?.attributes?.holders) || []).map((h) => ({
      rank: h.rank, address: h.address, label: h.label || null,
      percentage: num(h.percentage), value: num(h.value),
    }));
  } catch (e) {
    unavailable.push(`top holders (${e.status || "error"})`);
    t.topHolders = null;
  }

  // 4) Top traders (cached 10 min). 404s for tokens created before Sep 2023
  //    and for stablecoins / wrapped tokens — that is expected, not fatal.
  try {
    const { data: tt } = await cgCached(`/onchain/networks/solana/tokens/${mint}/top_traders`);
    sources.push({ endpoint: `/onchain/networks/solana/tokens/{mint}/top_traders`, at: iso() });
    t.traders = ((tt.data?.attributes?.traders) || []).map((tr) => ({
      address: tr.address,
      realizedPnlUsd: num(tr.realized_pnl_usd),
      unrealizedPnlUsd: num(tr.unrealized_pnl_usd),
      tokenBalance: num(tr.token_balance),
      totalBuyUsd: num(tr.total_buy_usd),
      totalSellUsd: num(tr.total_sell_usd),
      totalBuyCount: tr.total_buy_count ?? null,
      totalSellCount: tr.total_sell_count ?? null,
    }));
  } catch (e) {
    unavailable.push(`top traders (${e.status || "error"} — expected for pre-Sep-2023 tokens)`);
    t.traders = null;
  }

  // 5) Hourly candles for the screened pool (24h drawdown + volatility).
  try {
    const ohlcv = await cg(`/onchain/networks/solana/pools/${t.poolAddress}/ohlcv/hour?aggregate=1&limit=24`);
    sources.push({ endpoint: `/onchain/networks/solana/pools/{pool}/ohlcv/hour`, at: iso() });
    const list = ohlcv.data?.attributes?.ohlcv_list || [];
    t.candles = list
      .map(([ts, open, high, low, close, volume]) => ({ t: ts * 1000, open, high, low, close, volume }))
      .sort((x, y) => x.t - y.t);
  } catch (e) {
    unavailable.push(`ohlcv (${e.status || "error"})`);
    t.candles = [];
  }

  t.sources = sources;
  t.unavailable = unavailable;
  return t;
}

// ---- screen command ----
async function cmdScreen(args) {
  const limit = Number(args.limit || 12);
  const minReserve = Number(args["min-reserve"] || 5000);
  const minVol24 = Number(args["min-vol24"] || 500);
  const startedAt = iso();
  console.log(`Solana Screener — run ${startedAt} (access: ${accessMode})`);

  const mfPath = `/onchain/pools/megafilter?networks=solana&reserve_in_usd_min=${minReserve}&volume_usd_h24_min=${minVol24}&checks=good_gt_score&page=1`;
  const mf = await cg(mfPath);
  const excluded = [];
  let pools = (mf.data || []).filter((p) => {
    const name = (p.attributes?.name || "").split(" / ")[0].toUpperCase();
    if (STABLES.has(name) || WRAPPED.has(name)) { excluded.push(`${name} (wrapped/stable symbol)`); return false; }
    if (isPeggedStable(p)) { excluded.push(`${name} (stablecoin peg: ~$1.00, |24h| < 2%)`); return false; }
    return true;
  });
  pools.sort((a, b) => Number(b.attributes?.volume_usd?.h24 || 0) - Number(a.attributes?.volume_usd?.h24 || 0));
  // One record per token: keep only the highest-volume pool per mint.
  const seenMints = new Set();
  pools = pools.filter((p) => {
    const mint = (p.relationships?.base_token?.data?.id || "").replace(/^solana_/, "");
    if (!mint || seenMints.has(mint)) return false;
    seenMints.add(mint);
    return true;
  });
  pools = pools.slice(0, limit);
  console.log(`Megafilter returned ${mf.data?.length ?? 0} pools; excluded ${excluded.length} (${excluded.join("; ") || "none"}); screening top ${pools.length} by 24h volume.`);

  const decisions = [];
  for (const [i, pool] of pools.entries()) {
    const t = await enrichToken(pool);
    const a = decide(t);
    const rec = {
      id: `dec-${t.mint.slice(0, 8)}-${Date.now()}-${i}`,
      decided_at_utc: iso(),
      mint: t.mint,
      symbol: t.symbol || t.poolName?.split(" / ")[0] || "?",
      name: t.name || null,
      pool: t.poolAddress,
      pool_name: t.poolName,
      dex: t.dex,
      decision: a.decision,
      score: a.score,
      components: a.components,
      gate: a.gate,
      // Paper size is only attached to Buy decisions — a Watch/Avoid has no entry.
      size_usd: a.decision === "Buy" ? a.sizing?.sizeUsd ?? null : null,
      size_label: a.decision === "Buy" ? a.sizing?.label ?? null : null,
      entry_price_usd: t.priceUsd,
      drawdown_24h_pct: a.drawdown24hPct === null ? null : +a.drawdown24hPct.toFixed(2),
      vetoes: a.vetoes,
      reasons: a.reasons,
      raw: {
        price_usd: t.priceUsd, fdv_usd: t.fdvUsd, market_cap_usd: t.marketCapUsd,
        reserve_usd: t.reserveUsd, volume_24h_usd: t.volume24hUsd,
        change_h24_pct: t.change.h24, change_h6_pct: t.change.h6, change_h1_pct: t.change.h1,
        buyers_h1: t.tx.h1?.buyers ?? null, buyers_m15: t.tx.m15?.buyers ?? null,
        unique_traders_h1: t.tx.h1?.unique_traders ?? null,
        holders_count: t.holders?.count ?? null,
        top10_non_lp_pct: a.concentration?.top10NonLpPct ?? t.holders?.top10Pct ?? null,
        top1_non_lp_pct: a.concentration?.top1NonLpPct ?? null,
        gt_score: t.security?.gtScore ?? null,
        mint_authority: t.security?.mintAuthority ?? null,
        freeze_authority: t.security?.freezeAuthority ?? null,
        is_honeypot: t.security?.isHoneypot ?? null,
        pool_age_hours: t.poolAgeHours === null ? null : +t.poolAgeHours.toFixed(1),
        candles_hourly: t.candles?.length ?? 0,
      },
      sources: t.sources,
      unavailable: t.unavailable,
      outcome: { status: "open", latest_price_usd: null, change_since_entry_pct: null, max_drawdown_since_entry_pct: null, last_reprice_at_utc: null },
    };
    appendDecision(rec);
    decisions.push(rec);
    console.log(
      `  [${a.decision.padEnd(5)}] ${(rec.symbol || "?").padEnd(10)} score ${String(a.score ?? "—").padStart(3)}  ` +
      `price ${usd(t.priceUsd)}  24h ${pct(t.change.h24)}  buyers/h ${t.tx.h1?.buyers ?? "n/a"}  ` +
      `size ${rec.size_usd !== null ? "$" + rec.size_usd : "—"}`
    );
    await sleep(150); // stay far below 500 RPM
  }

  mkdirSync(RUNS_DIR, { recursive: true });
  writeFileSync(join(RUNS_DIR, `screen-${startedAt.replace(/[:.]/g, "-")}.json`), JSON.stringify({ startedAt, access: accessMode, decisions }, null, 2));
  const counts = decisions.reduce((m, d) => { m[d.decision] = (m[d.decision] || 0) + 1; return m; }, {});
  console.log(`Done: ${decisions.length} tokens — Buy ${counts.Buy || 0}, Watch ${counts.Watch || 0}, Avoid ${counts.Avoid || 0}. Ledger: data/ledger.json`);
  return decisions;
}

// ---- reprice command ----
async function cmdReprice() {
  const open = openRecords();
  if (open.length === 0) {
    console.log("No open decisions to re-price.");
    return;
  }
  console.log(`Re-pricing ${open.length} open decisions...`);
  const mints = [...new Set(open.map((r) => r.mint))];
  const prices = {};
  // Batch price fetch: one call for all mints (comma-separated, max 30 per call).
  for (let i = 0; i < mints.length; i += 30) {
    const batch = mints.slice(i, i + 30);
    const res = await cg(`/onchain/simple/networks/solana/token_price/${batch.join("%2C")}`);
    for (const [addr, v] of Object.entries(res.data?.attributes?.token_prices || {})) {
      prices[addr] = num(v);
    }
    await sleep(150);
  }
  for (const rec of open) {
    const latest = prices[rec.mint];
    if (latest === null || latest === undefined) {
      console.log(`  ${rec.symbol}: price unavailable, skipped`);
      continue;
    }
    const change = rec.entry_price_usd ? ((latest - rec.entry_price_usd) / rec.entry_price_usd) * 100 : null;
    // Max drawdown since entry: peak from entry price onward over hourly closes.
    let maxDd = null;
    try {
      const ohlcv = await cg(`/onchain/networks/solana/pools/${rec.pool}/ohlcv/hour?aggregate=1&limit=48`);
      const closes = (ohlcv.data?.attributes?.ohlcv_list || [])
        .map(([ts, , , , close]) => ({ t: ts * 1000, close }))
        .sort((x, y) => x.t - y.t)
        .filter((c) => c.t >= Date.parse(rec.decided_at_utc));
      let peak = rec.entry_price_usd;
      let worst = 0;
      for (const c of closes) {
        if (c.close > peak) peak = c.close;
        worst = Math.max(worst, (peak - c.close) / peak);
      }
      if (rec.entry_price_usd) worst = Math.max(worst, (peak - latest) / peak);
      maxDd = +(worst * 100).toFixed(2);
      await sleep(150);
    } catch {
      maxDd = null;
    }
    updateOutcome(rec.id, {
      latest_price_usd: latest,
      change_since_entry_pct: change === null ? null : +change.toFixed(2),
      max_drawdown_since_entry_pct: maxDd,
    });
    console.log(`  ${rec.symbol}: ${usd(rec.entry_price_usd)} -> ${usd(latest)} (${pct(change)})  max DD since entry: ${maxDd === null ? "n/a" : maxDd.toFixed(1) + "%"}`);
  }
  console.log("Re-price done. Ledger updated; run `node screener.mjs report` to refresh the dashboard.");
}

// ---- report command: static HTML dashboard + CSV export ----
function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function cmdReport() {
  const records = loadLedger().slice().sort((a, b) => (a.decided_at_utc < b.decided_at_utc ? 1 : -1));
  const counts = records.reduce((m, r) => { m[r.decision] = (m[r.decision] || 0) + 1; return m; }, {});
  const decided = records.filter((r) => r.outcome?.change_since_entry_pct !== null);
  const wins = decided.filter((r) => r.outcome.change_since_entry_pct > 0).length;
  const rows = records.map((r) => {
    const chg = r.outcome?.change_since_entry_pct;
    const chgHtml = chg === null || chg === undefined ? "—" : `<span style="color:${chg >= 0 ? "#15803d" : "#b91c1c"}">${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%</span>`;
    const dd = r.outcome?.max_drawdown_since_entry_pct;
    return `<tr>
      <td>${esc(r.decided_at_utc.slice(0, 19).replace("T", " "))} UTC</td>
      <td><b>${esc(r.symbol)}</b><br><span class="dim">${esc(r.name || "")}</span></td>
      <td><span class="badge ${r.decision.toLowerCase()}">${r.decision}</span></td>
      <td>${r.score ?? "—"}</td>
      <td>${r.size_usd !== null ? "$" + r.size_usd + "<br><span class='dim'>" + esc(r.size_label || "") + "</span>" : "—"}</td>
      <td>${usd(r.entry_price_usd)}</td>
      <td>${r.outcome?.latest_price_usd ? usd(r.outcome.latest_price_usd) : "—"}</td>
      <td>${chgHtml}</td>
      <td>${dd === null || dd === undefined ? "—" : dd.toFixed(1) + "%"}</td>
      <td class="reasons">${esc((r.reasons || []).join(" ") )}</td>
    </tr>`;
  }).join("\n");

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Solana Screener — Paper Decision Ledger</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0 auto;max-width:1180px;padding:24px;color:#1f2937;background:#fff}
h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:28px 0 8px}
p,li{line-height:1.55}.dim{color:#6b7280;font-size:12px}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{border:1px solid #e5e7eb;padding:7px 8px;text-align:left;vertical-align:top}
th{background:#f3f4f6}tr:nth-child(even){background:#fafafa}
.badge{display:inline-block;padding:2px 9px;border-radius:999px;font-weight:700;font-size:12px}
.badge.buy{background:#dcfce7;color:#166534}.badge.watch{background:#fef9c3;color:#854d0e}.badge.avoid{background:#fee2e2;color:#991b1b}
.reasons{font-size:12px;max-width:340px}
.stat{display:inline-block;margin:0 18px 0 0;font-size:14px}.stat b{font-size:20px}
.note{background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px 16px;font-size:13px}
code{background:#f3f4f6;padding:1px 5px;border-radius:4px}
</style></head><body>
<h1>Solana Screener — Paper Decision Ledger</h1>
<p>CoinGecko Long Tail hackathon, Trading &amp; Financial Markets track. Every decision below is a <b>paper</b> decision (no real money, no wallet, no trading). Data by <a href="https://www.coingecko.com/en/api">CoinGecko</a>. Scores and decisions are computed by this project, not by CoinGecko.</p>
<p><span class="stat"><b>${records.length}</b> decisions</span><span class="stat"><b>${counts.Buy || 0}</b> Buy</span><span class="stat"><b>${counts.Watch || 0}</b> Watch</span><span class="stat"><b>${counts.Avoid || 0}</b> Avoid</span><span class="stat"><b>${decided.length ? `${wins}/${decided.length}` : "—"}</b> re-priced positive</span></p>
<h2>Decision ledger</h2>
<table><thead><tr><th>Decided (UTC)</th><th>Token</th><th>Decision</th><th>Score</th><th>Paper size</th><th>Entry price</th><th>Latest price</th><th>Change</th><th>Max DD since entry</th><th>Reasons (vetoes, gate, score)</th></tr></thead><tbody>
${rows || `<tr><td colspan="10">No decisions yet — run <code>node screener.mjs screen</code>.</td></tr>`}
</tbody></table>
<h2>How decisions are made (auditable)</h2>
<div class="note">
<ol>
<li><b>Hard risk veto first.</b> Honeypot flag, live mint/freeze authority, non-LP top-10 holders &gt; 50%, single non-LP holder &gt; 20%, total DEX reserve &lt; $10,000, or GT score &lt; 25 each force <b>Avoid</b> before any scoring. Fewer than 6 hourly candles caps the decision at <b>Watch</b> (not enough history).</li>
<li><b>HotCrowd demand gate.</b> A token can only become a <b>Buy</b> candidate with proof of demand: &ge; 20 unique buyers in the last hour <i>and</i> &ge; 20 in the last 15 minutes (CoinGecko pool transactions). Price alone never promotes a token from Watch to Buy.</li>
<li><b>Transparent score 0–100.</b> Demand (35) + Momentum (25) + Liquidity health (20) + Holder/trader health (20). Every component shows its raw numbers and thresholds in the ledger JSON; Buy &ge; 70, Watch 45–69, Avoid &lt; 45.</li>
<li><b>Drawdown-adjusted paper sizing.</b> Base paper notional $100: full size if 24h max drawdown &lt; 10%, half &lt; 25%, quarter &lt; 40%, no Buy above 40%. Size is capped at 1% of pool reserve so the suggested trade stays economically sensible.</li>
<li><b>Outcome ledger.</b> <code>node screener.mjs reprice</code> refreshes every open decision with the latest price, change since entry and max drawdown since entry. Decisions are append-only; only the outcome block is updated. Nothing is cherry-picked afterwards.</li>
</ol>
<h2>How CoinGecko API is used</h2>
<div class="note">
<p>Every input below comes from the CoinGecko Onchain API (Pro key via <code>x-cg-pro-api-key</code>, or the connector bridge when no key is set). Each decision in <code>data/ledger.json</code> records the exact endpoint and fetch time under <code>sources</code>.</p>
<table><thead><tr><th>CoinGecko endpoint</th><th>What it powers</th><th>Decision step</th></tr></thead><tbody>
<tr><td><code>/onchain/pools/megafilter?networks=solana…</code></td><td>Pool discovery: reserve ≥ $5k, volume 24h ≥ $500, good GT score</td><td>Screen universe</td></tr>
<tr><td><code>/onchain/networks/solana/tokens/{mint}</code></td><td>Token record: price, reserve, volume, pool age</td><td>Liquidity + Momentum inputs; V6 reserve check</td></tr>
<tr><td><code>/onchain/networks/solana/tokens/{mint}/info</code></td><td>Security info: honeypot flag, mint/freeze authority, GT score</td><td>Hard vetoes V1–V3, V7</td></tr>
<tr><td><code>/onchain/networks/solana/tokens/{mint}/top_holders</code></td><td>Holder concentration: non-LP top-10 %, largest holder %</td><td>Hard vetoes V4–V5; Holder score</td></tr>
<tr><td><code>/onchain/networks/solana/tokens/{mint}/top_traders</code></td><td>Unique buyers last hour / last 15 min, buys vs sells</td><td>HotCrowd gate + Demand score</td></tr>
<tr><td><code>/onchain/networks/solana/pools/{pool}/ohlcv/hour</code></td><td>24 hourly closes: 24h change, max drawdown</td><td>Momentum score + paper sizing; V8 history check</td></tr>
<tr><td><code>/onchain/simple/networks/solana/token_price/{mints}</code></td><td>Batch latest price for all open decisions</td><td>Reprice (outcome ledger)</td></tr>
</tbody></table>
<p><b>Limits, stated plainly:</b> this is a young forward ledger — 24 decisions over 2 days at the time of writing — not a backtest and not a profitability claim. The claim is auditability: every decision is timestamped, re-priced, and kept visible whether it won or lost. Worked end-to-end traces for one Buy, one Watch and one Avoid: <code>TRACE.md</code>.</p>
<p>Full formulas and thresholds: <code>README.md</code>. Raw records: <code>data/ledger.json</code>. CSV export: <code>decisions.csv</code>. This tool is research tooling, not financial advice.</p>
</div>
</div>
<p class="dim">Generated ${iso()} · Data by CoinGecko · Paper decisions only.</p>
</body></html>`;
  writeFileSync(join(ROOT, "report.html"), html);
  const csv = exportCsv();
  console.log(`Report written: report.html (${records.length} decisions) + ${csv.path} (${csv.rows} rows).`);
}

// ---- CLI ----
const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
try {
  if (cmd === "screen") await cmdScreen(args);
  else if (cmd === "reprice") await cmdReprice();
  else if (cmd === "report") cmdReport();
  else if (cmd === "export") {
    const csv = exportCsv();
    console.log(`Exported ${csv.rows} rows to ${csv.path}.`);
  } else {
    console.error("Usage: node screener.mjs <screen|reprice|report|export> [--limit N] [--min-reserve N] [--min-vol24 N]");
    process.exit(1);
  }
} catch (e) {
  console.error("Error:", e.message);
  process.exit(1);
}
