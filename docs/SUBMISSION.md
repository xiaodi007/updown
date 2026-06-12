# UpDown Submission Runbook

## Public Deploy Checklist

- API Fly app `updown-api` is deployed with `DATABASE_URL`, `SUI_PRIVATE_KEY`, `PREDICT_OBJECT`, `PREDICT_SERVER`, and `CORS_ORIGINS`.
- Worker Fly app `updown-worker` is deployed with the same `DATABASE_URL`, a keeper signer key, and `KEEPER_EXTRA_MANAGERS`.
- Postgres starts empty; `fly.api.toml` runs `pnpm --filter @updown/indexer db:push` as the release command, then the worker rehydrates market/vault/audit data.
- Web is statically exported with `NEXT_PUBLIC_API_URL=https://updown-api.fly.dev` and published to Vercel.
- After the Vercel production URL is known, `CORS_ORIGINS` is set to that origin plus local dev origins if needed.
- Walrus Sites can be published as an optional artifact, but it does not block the primary demo URL.

## 90 Second Demo Script

1. Open UpDown on the Vercel URL. Show BTC market, countdown, quote freshness, and Up/Down prices.
2. Sign in with Google. Place a small Up or Down bet through sponsored gas.
3. Open the position row and show the Sui transaction digest.
4. Navigate to Be the House. Supply 1 dUSDC, then withdraw after the confirmation appears.
5. Navigate to Status. Show NAV mirror, fair-vs-ask deviation, pipeline lag, and keeper ledger/cases.
6. Close with the thesis: simple consumer shell, independently verified pricing engine, real DeepBook Predict writes.

## Judge Wallet Prep

- Preferred path: Google zkLogin + app faucet/sponsorship, no wallet setup.
- Backup path: prepare 3-5 testnet addresses with at least 50 dUSDC and 0.1 SUI each.
- Keep the sponsor account topped up with SUI gas and dUSDC for the faucet.
- Keep the keeper account topped up with at least 0.02 SUI.

## Final Acceptance Pass

- `pnpm -r typecheck`
- `pnpm -r test`
- Public API:
  - `/healthz`
  - `/market/current`
  - `/vault/summary`
  - `/status/summary`
- Browser smoke:
  - `/`
  - `/lp`
  - `/status`
  - light and dark mode screenshots
  - mobile width sanity check
- Chain smoke:
  - fresh Google account places one bet
  - LP supply succeeds
  - LP withdraw succeeds
  - keeper shows `redeemed` or `raced` for a settled winning position

## Submission Artifacts

- Vercel site URL
- Optional Walrus artifact URL/object
- GitHub repo URL
- 90 second video URL
- Short description:
  `UpDown makes DeepBook Predict feel like a two-button consumer app while independently re-pricing every quote, vault risk number, and settlement outcome from on-chain data.`
- Screenshot folder: `sui-research/overflow2026/updown/`
