#!/usr/bin/env python3
"""Render README screenshots from the LIVE ledger (data/ledger.json) and a fresh
OHLCV fetch for the top Buy candidate. Run: python3 charts.py
Outputs (all real data, no fabricated numbers):
  screenshots/1-decision-table.png — all decisions of the latest run
  screenshots/2-score-breakdown.png — score components per scored token
  screenshots/3-price-drawdown.png — hourly closes of the top Buy candidate
"""
import json
import subprocess
import sys
from datetime import datetime, timezone

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.ticker as mticker

ROOT = "/home/hatch/workspace/coingecko-screener"
CG = ["python3", "/home/hatch/workspace/custom-connectors/custom.coingecko/bin/cg.py"]

def cg(path):
    r = subprocess.run(CG + [path], capture_output=True, text=True, timeout=90)
    if r.returncode != 0:
        raise RuntimeError(f"cg.py failed on {path}: {(r.stderr or r.stdout)[:200]}")
    return json.loads(r.stdout)

def usd(v):
    if v is None:
        return "n/a"
    if v < 1:
        return f"${v:,.6f}"
    if v < 1000:
        return f"${v:,.2f}"
    return f"${v:,.0f}"

def main():
    recs = json.load(open(f"{ROOT}/data/ledger.json"))
    recs = sorted(recs, key=lambda r: r["decided_at_utc"])
    run_time = recs[-1]["decided_at_utc"][:16].replace("T", " ") + " UTC" if recs else "n/a"

    plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 10})

    # ---- 1. Decision table ----
    cols = ["Token", "Decision", "Score", "Paper size", "Entry price", "Change", "Max DD"]
    rows = []
    for r in recs:
        chg = r["outcome"].get("change_since_entry_pct")
        dd = r["outcome"].get("max_drawdown_since_entry_pct")
        rows.append([
            r["symbol"],
            r["decision"],
            str(r["score"]) if r["score"] is not None else "—",
            f"${r['size_usd']}" if r.get("size_usd") is not None else "—",
            usd(r["entry_price_usd"]),
            f"{chg:+.2f}%" if chg is not None else "—",
            f"{dd:.1f}%" if dd is not None else "—",
        ])
    fig, ax = plt.subplots(figsize=(11, 0.42 * len(rows) + 1.4))
    ax.axis("off")
    ax.set_title(f"Paper Decision Ledger — screen run {run_time}  (Buy 2 · Watch 5 · Avoid 5)",
                 fontsize=12, fontweight="bold", loc="left", pad=14)
    tbl = ax.table(cellText=rows, colLabels=cols, loc="center", cellLoc="left")
    tbl.auto_set_font_size(False)
    tbl.set_fontsize(10)
    tbl.scale(1, 1.7)
    for (row, col), cell in tbl.get_celld().items():
        if row == 0:
            cell.set_facecolor("#e5e7eb")
            cell.set_text_props(fontweight="bold")
        elif row % 2 == 0:
            cell.set_facecolor("#fafafa")
        if col == 1:
            dec = rows[row - 1][1] if row > 0 else ""
            cell.set_facecolor({"Buy": "#dcfce7", "Watch": "#fef9c3", "Avoid": "#fee2e2"}.get(dec, "white"))
            cell.set_text_props(fontweight="bold")
    fig.tight_layout()
    fig.savefig(f"{ROOT}/screenshots/1-decision-table.png", dpi=150, bbox_inches="tight")
    plt.close(fig)

    # ---- 2. Score breakdown (stacked bars) ----
    scored = [r for r in recs if r["score"] is not None]
    scored.sort(key=lambda r: r["score"])
    names = [r["symbol"] for r in scored]
    comps = ["Demand (HotCrowd)", "Momentum", "Liquidity health", "Holder / trader health"]
    colors = ["#2563eb", "#16a34a", "#d97706", "#7c3aed"]
    fig, ax = plt.subplots(figsize=(10, 0.6 * len(names) + 1.8))
    left = [0] * len(names)
    for ci, name in enumerate(comps):
        vals = [(r["components"][ci]["points"] if len(r["components"]) > ci else 0) for r in scored]
        ax.barh(names, vals, left=left, color=colors[ci], label=name, edgecolor="white")
        left = [l + v for l, v in zip(left, vals)]
    ax.axvline(70, color="#166534", linestyle="--", linewidth=1.5, label="Buy bar (70)")
    ax.axvline(45, color="#854d0e", linestyle=":", linewidth=1.5, label="Watch bar (45)")
    for i, r in enumerate(scored):
        ax.text(r["score"] + 1.5, i, f"{r['score']} · {r['decision']}", va="center", fontsize=10)
    ax.set_xlim(0, 112)
    ax.set_xlabel("Score (0–100) — Demand 35 + Momentum 25 + Liquidity 20 + Holder/trader 20")
    ax.set_title("Score breakdown per token (vetoed tokens have no score)", fontsize=12, fontweight="bold", loc="left")
    ax.legend(fontsize=9, loc="lower right")
    ax.invert_yaxis()
    fig.tight_layout()
    fig.savefig(f"{ROOT}/screenshots/2-score-breakdown.png", dpi=150, bbox_inches="tight")
    plt.close(fig)

    # ---- 3. Hourly price + drawdown of the top Buy candidate ----
    buys = [r for r in recs if r["decision"] == "Buy"]
    buys.sort(key=lambda r: r["score"], reverse=True)
    top = buys[0]
    d = cg(f"/onchain/networks/solana/pools/{top['pool']}/ohlcv/hour?aggregate=1&limit=24")
    candles = sorted(d["data"]["attributes"]["ohlcv_list"], key=lambda x: x[0])
    times = [datetime.fromtimestamp(c[0], tz=timezone.utc) for c in candles]
    closes = [c[4] for c in candles]
    entry = top["entry_price_usd"]
    # Max drawdown, forward in time (same definition as the ledger):
    # running peak-so-far, largest peak-to-trough fall after that peak.
    peak_so_far, worst = -1.0, 0.0
    for c in closes:
        peak_so_far = max(peak_so_far, c)
        worst = max(worst, (peak_so_far - c) / peak_so_far if peak_so_far else 0)
    dd = worst * 100
    fetched = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    fig, ax = plt.subplots(figsize=(10, 4.6))
    ax.plot(times, closes, color="#2563eb", linewidth=2, label="Hourly close (CoinGecko OHLCV)")
    ax.axhline(entry, color="#166534", linestyle="--", linewidth=1.5,
               label=f"Ledger entry price {usd(entry)}")
    ax.fill_between(times, closes, entry, where=[c < entry for c in closes],
                    color="#b91c1c", alpha=0.12)
    ax.set_title(f"{top['symbol']} — hourly closes, last 24h (max drawdown {dd:.1f}%)", fontsize=12, fontweight="bold", loc="left")
    ax.set_ylabel("Price (USD)")
    ax.yaxis.set_major_formatter(mticker.FuncFormatter(lambda v, _: f"${v:,.6f}" if v < 0.01 else f"${v:,.4f}"))
    ax.legend(fontsize=9, loc="best")
    ax.grid(True, alpha=0.25)
    fig.autofmt_xdate()
    fig.text(0.01, -0.02, f"Fetched {fetched} · Pool {top['pool_name']} · Data by CoinGecko · Paper decision only.",
             fontsize=8, color="#6b7280")
    fig.tight_layout()
    fig.savefig(f"{ROOT}/screenshots/3-price-drawdown.png", dpi=150, bbox_inches="tight")
    plt.close(fig)
    print("Wrote 3 screenshots from live data.")

if __name__ == "__main__":
    main()
