// CoinGecko API access for the Solana Screener + Paper Decision Ledger.
// Pattern reused from the first Long Tail entry (solana-token-dd-agent/agent.mjs):
// when COINGECKO_API_KEY is set, call pro-api.coingecko.com directly; otherwise
// route through the Muse custom-connector helper (bin/cg.py), which attaches the
// registered Analyst key from the Secure Vault. The key NEVER appears in this
// process, in logs, or in the repo.
//
// A small file cache (data/cache.json, 10-minute TTL) covers the slow-moving
// calls (token info, top holders, top traders). Price and crowding data are
// always fetched fresh, because the HotCrowd gate depends on them.

import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { promisify } from "node:util";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const execFileP = promisify(execFile);

const API_KEY = process.env.COINGECKO_API_KEY || "";
const BASE = API_KEY
  ? "https://pro-api.coingecko.com/api/v3"
  : "https://api.coingecko.com/api/v3";
const BRIDGE =
  process.env.COINGECKO_BRIDGE ||
  `${process.env.HOME}/workspace/custom-connectors/custom.coingecko/bin/cg.py`;
const USE_BRIDGE = !API_KEY && existsSync(BRIDGE);

const CACHE_TTL_MS = 10 * 60 * 1000; // holder / trader data: 10 minutes
const CACHE_FILE = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "cache.json");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadCache() {
  try {
    return JSON.parse(readFileSync(CACHE_FILE, "utf8"));
  } catch {
    return {};
  }
}

function saveCache(cache) {
  try {
    mkdirSync(dirname(CACHE_FILE), { recursive: true });
    writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2));
  } catch {
    // Cache is best-effort: a failed write must never break a screen run.
  }
}

async function cgViaBridge(path) {
  try {
    let stdout;
    try {
      ({ stdout } = await execFileP("python3", [BRIDGE, path], {
        maxBuffer: 64 * 1024 * 1024,
      }));
    } catch (first) {
      if (!/timed out|ETIMEDOUT/i.test(first.stderr || first.message)) throw first;
      await sleep(3000); // transient network timeout: one retry
      ({ stdout } = await execFileP("python3", [BRIDGE, path], {
        maxBuffer: 64 * 1024 * 1024,
      }));
    }
    return JSON.parse(stdout);
  } catch (e) {
    const m = /HTTP (\d+)/.exec(e.stderr || "");
    const err = new Error(
      `CoinGecko ${m ? m[1] : "error"} on ${path}: ${(e.stderr || e.message).trim().split("\n").pop()}`
    );
    err.status = m ? Number(m[1]) : null;
    err.path = path;
    throw err;
  }
}

async function cgDirect(path) {
  const url = BASE + path;
  const headers = {
    accept: "application/json",
    "user-agent": "solana-screener-decision-ledger/1.0 (CoinGecko Long Tail hackathon)",
  };
  if (API_KEY) headers["x-cg-pro-api-key"] = API_KEY;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, { headers });
    if (res.status === 429 && attempt === 0) {
      await sleep(3000); // rate limit: back off once, then retry
      continue;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = body?.status?.error_message || body?.error || res.statusText;
      const err = new Error(`CoinGecko ${res.status} on ${path}: ${msg}`);
      err.status = res.status;
      err.path = path;
      throw err;
    }
    return body;
  }
  throw new Error(`CoinGecko rate limit persisted on ${path}`);
}

// Raw fetch: no cache, one attempt pair (bridge retries internally on timeout).
export async function cg(path) {
  return USE_BRIDGE ? cgViaBridge(path) : cgDirect(path);
}

// Cached fetch for slow-moving data. `fresh` forces a live call.
export async function cgCached(path, { fresh = false } = {}) {
  const cache = loadCache();
  const now = Date.now();
  const hit = cache[path];
  if (!fresh && hit && now - hit.at < CACHE_TTL_MS) {
    return { data: hit.data, cached: true, fetchedAt: new Date(hit.at).toISOString() };
  }
  const data = await cg(path);
  cache[path] = { at: now, data };
  saveCache(cache);
  return { data, cached: false, fetchedAt: new Date(now).toISOString() };
}

export const accessMode = USE_BRIDGE ? "bridge (Muse connector key)" : API_KEY ? "env key" : "public demo";
