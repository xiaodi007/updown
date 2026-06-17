# UpDown Submission Runbook

## Public Demo Checklist

- Public demo entrypoint: `https://out-six-liard.vercel.app`.
- Backend is running on the VPS Docker Compose stack in
  [deployment/current.md](deployment/current.md).
- Browser API calls use `/api/updown/*` rewrites from Vercel to the current
  Cloudflare quick tunnel backend URL.
- Google OAuth is configured with the exact public Vercel origin for both
  Authorized JavaScript origins and Authorized redirect URIs.
- API sponsor and keeper identities are funded separately; they should not use
  the same owner account.
- Walrus Sites can be published as an optional static artifact from
  `packages/web/out`, but it does not block the primary demo URL.

## 90 Second Demo Script

1. Open UpDown on the Vercel URL. Show the live DeepBook Predict market,
   countdown, quote freshness, and Up/Down prices.
2. Sign in with Google. Place a small Up or Down bet through sponsored gas.
3. Open the position row and show the Sui transaction digest.
4. Navigate to Be the House. Supply 1 dUSDC, then withdraw after confirmation.
5. Navigate to Status. Show NAV mirror, fair-vs-ask deviation, pipeline lag,
   and keeper ledger/cases.
6. Close with the thesis: simple consumer shell, independently verified pricing
   engine, real DeepBook Predict writes.

## Judge Wallet Prep

- Preferred path: Google zkLogin plus app faucet/sponsorship, no wallet setup.
- Backup path: prepare 3-5 testnet addresses with at least 50 dUSDC and 0.1 SUI
  each.
- Keep the sponsor account topped up with SUI gas and dUSDC for the faucet.
- Keep the keeper account topped up with at least 0.02 SUI.

## Final Acceptance Pass

- `pnpm -r typecheck`
- `pnpm -r test`
- Public API through Vercel:
  - `https://out-six-liard.vercel.app/api/updown/healthz`
  - `https://out-six-liard.vercel.app/api/updown/market/current`
  - `https://out-six-liard.vercel.app/api/updown/vault/summary`
  - `https://out-six-liard.vercel.app/api/updown/status/summary`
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

- Vercel site URL: `https://out-six-liard.vercel.app`
- Optional Walrus artifact URL/object
- GitHub repo URL
- 90 second video URL
- Short description:
  `UpDown makes DeepBook Predict feel like a two-button consumer app while independently re-pricing every quote, vault risk number, and settlement outcome from on-chain data.`
- Screenshot folder: `sui-research/overflow2026/updown/`
