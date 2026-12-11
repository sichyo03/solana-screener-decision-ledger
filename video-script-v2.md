# Demo video script v2 — ledger-first (~2:25, English narration)

Revised after the 3-AI discussion (Gemini, Groq with default model,
OpenRouter — files `discuss-video-*.txt`). Consensus applied: lead with the
ledger, not the terminal; one end-to-end trace; three archetypes only;
show the CoinGecko endpoints on screen; cut the CSV-export block; end on
the honest miss and invite the judge to verify.

Target: max 3:00. This script runs ~2:25 at ~140 wpm (~340 words).

## Scene 1 — Hook (0:00–0:20) · report.html open on the ledger table

Narration:
"Ever bought a token because a screener said Buy — and found out later it
was a honeypot? This screener warns you before you buy. And it records
whether that warning was right. Every Buy, Watch and Avoid is timestamped
into a forward ledger the moment it is scored. There is no delete button."

On screen: report.html ledger table, cursor resting on the TWO row
(−29.5%). No terminal yet.

## Scene 2 — The ledger, losses included (0:20–0:50) · report.html

Narration:
"Day-one Buy TWO is down twenty-nine point five percent from entry, with
a max drawdown of forty-nine point three. CLAUDIA is down seven point
three five. And jellyjelly — the token we avoided — is up twenty-one
point two. Losses stay in the ledger. So do the misses. That is the whole
point: this is an audit system, not a cherry-picked score list."

On screen: highlight TWO row, CLAUDIA row, then jellyjelly row. Stats bar:
24 decisions, 2 Buy, 5 Watch, 5 Avoid per day.

## Scene 3 — One end-to-end trace: Punch, Buy 81 (0:50–1:25) · terminal + ledger

Narration:
"Here is how one decision gets committed. Punch. Five CoinGecko Onchain
calls: token record, security info, top holders, top traders, hourly
candles. No honeypot flag, no live mint or freeze authority. Top-ten
holders own seventeen point eight percent — under the fifty percent veto
line. Then the demand gate: a hundred and twenty unique buyers in the
last hour, fifty-four in the last fifteen minutes. Both above twenty, so
demand is proven. Score: eighty-one out of a hundred — twenty-nine for
demand, twelve for momentum, twenty for liquidity, twenty for holder
health. Twenty-four-hour drawdown is twenty-five point nine percent, so
the hundred-dollar paper size is cut to a quarter: twenty-five dollars."

On screen: the five endpoint names appear as the calls run (short terminal
clip, ~10 s, not a 12-token scroll); then the Punch ledger row with score
81 and $25 quarter size. Show the 1%-of-reserve cap note in one line.

## Scene 4 — The two counter-cases (1:25–1:55) · split screen

Narration:
"Now the two cases a plain screener gets wrong. TripleT scored
seventy-three — above the Buy bar of seventy — but only twelve buyers in
fifteen minutes, so the gate held it at Watch. It is down nine percent
since. And jellyjelly: holder concentration fired the veto before any
score was computed — top ten holders own seventy-four percent. It then
rose twenty-one percent. We missed this one, and the ledger says so. On
the left, a vanilla score list. On the right, veto, gate and ledger. That
difference is the project."

On screen: split screen — left a bare score list, right the TripleT and
jellyjelly ledger rows with the veto/gate reasons visible.

## Scene 5 — Honest limits (1:55–2:10) · stats bar

Narration:
"Two days, twenty-four decisions. That is a young ledger, not a backtest,
and not a profitability claim. The claim is auditability: every decision
is timestamped, re-priced, and kept visible whether it won or lost."

On screen: "24 decisions · 2 days · paper only · no wallet · no real money".

## Scene 6 — Ending (2:10–2:25) · freeze on jellyjelly +21.2%

Narration:
"We missed this one. The ledger updates tomorrow — run reprice yourself
and check."

On screen: freeze frame on the jellyjelly row (+21.2%), then a static end
slide: repo URL (github.com/sichyo03/solana-screener-decision-ledger),
"CoinGecko Onchain API + Solana · zero dependencies · paper only".

## Production notes

- Footage: screen-record report.html in a browser + short terminal clips
  of `node screener.mjs screen` (Punch only) and `node screener.mjs
  reprice`. No AI-generated footage of the product — the demo shows the
  real tool on real data.
- Narration: English voiceover, recorded from this script.
- Assembly: ffmpeg, 1080p, H.264 + AAC, target ~2:25, hard limit 3:00.
- Verify before upload: duration ≤ 3:00, audio in sync, all numbers on
  screen match data/ledger.json, no API key visible in any frame.
