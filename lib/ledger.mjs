// Paper decision ledger: append-only JSON records + CSV export.
// Every decision is recorded with a UTC timestamp, the entry price from the
// CoinGecko snapshot at decision time, supporting numbers, risk flags and the
// suggested paper size. Records are NEVER edited in place except for the
// `outcome` block, which re-price updates with the latest price, change since
// entry and max drawdown since entry. No timestamp or entry price is ever
// fabricated or cherry-picked afterwards.

import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const LEDGER_PATH = join(ROOT, "data", "ledger.json");
export const CSV_PATH = join(ROOT, "decisions.csv");

export function loadLedger() {
  try {
    const raw = JSON.parse(readFileSync(LEDGER_PATH, "utf8"));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveLedger(records) {
  mkdirSync(dirname(LEDGER_PATH), { recursive: true });
  writeFileSync(LEDGER_PATH, JSON.stringify(records, null, 2) + "\n");
}

export function appendDecision(record) {
  const records = loadLedger();
  records.push(record);
  saveLedger(records);
  return records.length;
}

export function openRecords() {
  return loadLedger().filter((r) => r.outcome?.status === "open");
}

export function updateOutcome(id, outcomePatch) {
  const records = loadLedger();
  const rec = records.find((r) => r.id === id);
  if (!rec) return false;
  rec.outcome = { ...rec.outcome, ...outcomePatch, last_reprice_at_utc: new Date().toISOString() };
  saveLedger(records);
  return true;
}

const csvCell = (v) => {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function exportCsv() {
  const records = loadLedger();
  const header = [
    "id", "decided_at_utc", "mint", "symbol", "name", "pool", "dex",
    "decision", "score", "demand_points", "momentum_points", "liquidity_points", "holder_trader_points",
    "gate_passed", "buyers_h1", "buyers_m15",
    "size_usd", "size_label", "entry_price_usd", "drawdown_24h_pct",
    "vetoes", "reasons",
    "outcome_status", "latest_price_usd", "change_since_entry_pct",
    "max_drawdown_since_entry_pct", "last_reprice_at_utc",
  ];
  const lines = [header.join(",")];
  for (const r of records) {
    const comp = (name) => r.components?.find((c) => c.name === name)?.points ?? "";
    lines.push([
      r.id, r.decided_at_utc, r.mint, r.symbol, r.name, r.pool, r.dex,
      r.decision, r.score ?? "", comp("Demand (HotCrowd)"), comp("Momentum"),
      comp("Liquidity health"), comp("Holder / trader health"),
      r.gate?.passed ?? "", r.gate?.buyersH1 ?? "", r.gate?.buyersM15 ?? "",
      r.size_usd ?? "", r.size_label ?? "", r.entry_price_usd ?? "", r.drawdown_24h_pct ?? "",
      (r.vetoes || []).join(" | "), (r.reasons || []).join(" | "),
      r.outcome?.status ?? "", r.outcome?.latest_price_usd ?? "",
      r.outcome?.change_since_entry_pct ?? "",
      r.outcome?.max_drawdown_since_entry_pct ?? "", r.outcome?.last_reprice_at_utc ?? "",
    ].map(csvCell).join(","));
  }
  mkdirSync(dirname(CSV_PATH), { recursive: true });
  writeFileSync(CSV_PATH, lines.join("\n") + "\n");
  return { path: CSV_PATH, rows: records.length };
}
