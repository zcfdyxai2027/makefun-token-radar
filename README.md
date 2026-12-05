# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/zcfdyxai2027/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/zcfdyxai2027/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar 01 is a pre-token launch radar. It reads one frozen DefiLlama protocols
snapshot, prices every protocol that DefiLlama records no token for with an
empirical-Bayes TVL multiple, ranks the 40 watchlist protocols plus the top 120
early-discovery protocols into a 160-row leaderboard, audits every exclusion by
reason code, and writes an executable five-step farm plan for each ranked row.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=/output node main.ts --input /input
```

`--input` accepts a `snapshot.json` file or a directory holding one (default
`/input`). `--output` (or `MAKEFUN_OUTPUT_DIR`, default `/output`) receives:

- `board.json` — the 160 ranked rows with valuation breakdowns and farm plans
- `data.js` — the same payload as `window.__RADAR_DATA__` for the offline dashboard
- `dashboard/` and `screenshots/` — copies of this repository's terminal and captures
- `dossier.json` — the makefun/dossier/v1 dossier built by `vendor/makefun-board.ts`

## The model

- **Comparable multiples.** For every traded comparable (`mcap_usd > 0` and
  `tvl_usd > 0`) the multiple is `M = mcap_usd / tvl_usd`. Each scope (global and
  per category) is Winsorized at its P5/P95 and clamped to `[0.05, 5.00]`, then
  reduced to P25 / P50 / P75.
- **Empirical Bayes.** A category's quantiles shrink toward the global market with
  `k = 3`: `M_eff = (n / (n + 3)) · M_cat + (3 / (n + 3)) · M_global`.
- **Fundamentals.** Three bounded, purely field-derived factors multiply in:
  `f_mom = 1 + 0.15 · tanh(change_7d / 35)` in [0.85, 1.15]; `f_age = clamp(0.85 +
  0.12 · log(1 + age_days / 90), 0.85, 1.15)` with age defaulting to 180 days;
  `f_chain = 1 + min(0.15, 0.04 · log(chains))` in [1.00, 1.15].
- **Implied value.** `tvl × M_eff(P) × f_total` for P in P25 / P50 / P75, floored
  at $1, ordered low ≤ mid ≤ high. Every row ships its full `valuation_breakdown`
  plus up to four peer comparables (nearest by TVL when the category runs short).
- **Funnel.** 758 protocols in, 160 rows out: all 40 watchlist slugs (Track =
  `Watchlist`) plus the top 120 valid un-tokenized protocols by implied value
  (Track = `Early Discovery`), ranked 1..160 on a strictly non-increasing mid.
  Every non-watchlist protocol is screened in priority order: `TOKEN_LIVE`
  (a `gecko_id`, a `symbol`, or a positive market cap is recorded),
  `EXCLUDED_CATEGORY` (`CEX`, `Bridge`, `Canonical Bridge`, `Liquid Staking`,
  `Liquid Restaking`, `Restaked BTC`, `Chain`, `Payments`), `VERSION_OR_WRAPPER`
  (an exchange-named product — Binance, Coinbase, Bybit, Kraken, Bitget, OKX,
  Bitfinex or Gemini — a standalone `wrapped`/`staked`/`staking` word, or a
  version suffix), and `BELOW_CUTOFF` for valid candidates outside the top 120.
  Wrapped, staked and bridged products of tokens that already trade, and
  exchange-run venues, are never launch opportunities of their own.
- **Wording.** A protocol with no market cap is described as "DefiLlama records no
  token" — a data statement about the snapshot, never a proof of absence.

## The dashboard

`dashboard/index.html` + `app.css` + `app.js` form a warm-ivory financial terminal
with four KPI cards, a multi-dimensional filter and sort bar, a leaderboard with
inline SVG confidence bars, a slide-out detail drawer (valuation cards, linear
scale, formula attribution waterfall, peer comparables, the five-step farm plan
with Cost/Time capsules), and an exclusion audit dialog. All state lives in the
URL hash (`#open=top`, `#track=early&momentum=positive`, `#open=top&section=farm`)
so a headless browser can reproduce any view deterministically. Zero network
dependencies, zero third-party packages, Node 22 native TypeScript only.

## Repository layout

```
main.ts                     CLI entrypoint
lib/model.ts                empirical-Bayes model, funnel, farm plans
vendor/makefun-board.ts     make.fun's dossier library (unmodified)
dashboard/                  the offline terminal (index.html, app.css, app.js)
screenshots/                four 1280x900 captures of the terminal
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
