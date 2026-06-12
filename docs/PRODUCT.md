# UpDown — Product Spec (v2, frozen 2026-06-12)

> One-tap up/down betting + one-click LP on DeepBook Predict. Consumer shell, self-built pricing engine ("B-shell, A-core").
> Track: Sui Overflow 2026 · Special - DeepBook. **Submission deadline 2026-06-20 16:00 UTC.**

## Pitch (one line for judges)

**"We translated an options protocol into two buttons and three plain sentences — and every sentence is independently re-priced by our own engine, not copied from the indexer."**

## Why this shape (decision record)

- Hyperliquid / Polymarket / BONKBot won by collapsing complexity: email login, price-as-probability, default amounts. Simplicity is the thesis ("降低普通用户门槛" — owner's call).
- But on testnet the only real user is the judge → the artifact must *demonstrate* retail-readiness, not prove traction.
- 3-LLM debate verdict (deepseek 85% / codex 72% hybrid, kimi 70% pure-consumer): **consumer shell powered by the audit engine**. Raw dashboards don't win; raw simplicity without depth doesn't either.
- Judge-weight estimate (codex): demo clarity 45% / protocol depth 40% / lasting value 15%.

## Screen 1 — Bet

- Live BTC price + 15-min expiry countdown ring.
- Two big buttons: **Up / Down**. On the buttons, three plain sentences:
  1. **"Market thinks Up: 54%"** — our own SVI evaluation (`/oracles/:id/svi/latest` + spot), cross-checked against protocol quote.
  2. **"Pay 10 → win back 18.4. Max loss 10."** — decomposed from the protocol quote: `cost = premium + fee; win = payout − cost`. Never parimutuel math (vault is the counterparty).
  3. **"House cushion: healthy"** — `available_liquidity` vs worst-side unredeemed payout, 3-level indicator.
- Amount chips (10 / 50 / 100 dUSDC) → one signature (`predict::mint`) → position card with countdown.
- At expiry the keeper auto-claims (`redeem_permissionless`): push/toast **"You won +8.4 (auto-claimed)"**. No claim button exists.
  ⚠️ Reality check (verified 2026-06-12): contracts pay 100% to the owner — **no protocol-level keeper tip**, and third-party keepers already race on testnet. Our keeper = UX/notification layer for our users (and race-resilient: if someone else claims first, we just detect the deposit and notify), not a revenue stream.
- Quote protection: if our fair price deviates from the protocol quote beyond threshold → **"Quote is 1.2% expensive right now — consider waiting 30s."** If data is stale → buttons quietly disable.
  Threshold is **time-to-expiry tiered** (>10min: 150bps / 5–10min: 300bps / <5min: 600bps) — measured 64% false-flag rate with a flat 150bps because spreads widen near expiry by design (fee ramp).

## Screen 2 — Be the House (LP)

- One sentence: **"Deposit into the house pool: players' losses are yours, players' wins come out of it."**
- Four honest numbers (NO safety score — a "87/100" implies safety and collapses trust on first loss):
  1. 7-day fee APR (from `/vault/performance`)
  2. Worst-side max payout as % of pool
  3. ±5σ max drawdown (our stress model)
  4. **Simulated probability of losing principal** (Monte Carlo, e.g. "23% over 10k runs")
- Recent pool real PnL feed. `supply` / `withdraw` one-click.

## Status page (nerd mode, not in main nav)

The trust layer, shown to judges: server-vs-chain NAV diff curve, our-fair-vs-protocol-quote deviation distribution, pipeline lag (incl. server `/status` self-report), anomaly log. This page is the condensed remnant of the original "audit layer" plan.

## Engine → shell mapping

| Engine (A-core) | User-visible (B-shell) |
|---|---|
| SVI re-pricer | "Market thinks Up 54%" + expensive-quote warning |
| Risk/stress model | House cushion + LP honest numbers |
| Redeem keeper | Auto-claimed winnings |
| Dual-source recon | "verified on-chain 3s ago" dots + Status page |

## Hackathon minimum requirements → how we pass

- testnet contract integration ✓ (mint/redeem/supply/withdraw + keeper writes)
- end-to-end, judges will run it ✓ (open URL → first bet in 10s; zkLogin or pre-funded wallet)
- simulation for vault strategies ✓ (±5σ stress + loss-probability MC + cite official `simulations/` harness)

## Cut-line (cut experience sugar first, never the engine)

share/copy-trade → animations → CN locale → zkLogin (fallback: pre-funded wallets) → LP Monte Carlo (fallback: static stress chart) → Status replay charts.
**Floor**: bet e2e + 3 real-data sentences + LP supply/withdraw + auto-claim + public URL.

## Naming

Product: **UpDown** (CN tagline 拍涨拍跌). Repo: `updown`.
