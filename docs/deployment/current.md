# Current Demo Deployment Runbook

Last verified: 2026-06-13 09:06 UTC / 17:06 CST

This document records the current demo deployment so a future session can catch
up quickly. Do not write VPS passwords, Sui private keys, Google/Enoki secrets,
Postgres passwords, `.env` contents, or logs into this file.

Archived managed-hosting configs are not the current public demo path.

## Current Topology

Backend stack:

- VPS: `ubuntu@43.135.135.137`
- Remote app path: `/home/ubuntu/apps/updown`
- Runtime: Docker Compose on Ubuntu 22.04
- Database: `postgres:16-alpine` container
- API internal port: `8787`
- Public API URL: `https://indiana-else-argue-highways.trycloudflare.com`
- Latest backend deploy: rebuilt from local source and restarted on 2026-06-13
  09:02 UTC; final smoke at 09:03 UTC returned 200 for `/healthz`,
  `/markets/live`, `/activity/summary`, `/vault/summary`, and
  `/status/summary`.

Frontend:

- Hosting: Vercel static output from `packages/web/out`
- Public demo URL: `https://out-six-liard.vercel.app`
- Vercel project: `updown`
- Current API path from the browser: `/api/updown/*`
- Rewrite target: the Cloudflare quick tunnel API URL above

Both public backend and board URLs currently use Cloudflare quick tunnels. They
are acceptable for a demo, but they can change when the tunnel container is
recreated. The frontend URL is the stable public demo entrypoint for now.

High VPS ports such as `8787` timed out from the public internet because the
cloud security group did not expose them. The OS firewall was not the blocker.
The quick tunnel is the current workaround.

## Backend Services

The remote Compose stack has these services:

| service      | purpose                                                       |
| ------------ | ------------------------------------------------------------- |
| `postgres`   | Postgres database shared by API, indexer, and keeper          |
| `migrate`    | one-shot `pnpm --filter @updown/indexer db:push`              |
| `api`        | Fastify API on port `8787`                                    |
| `indexer`    | watches predict/oracle/vault data and writes database mirrors |
| `keeper`     | scans watched users/managers and redeems settled positions    |
| `api-tunnel` | Cloudflare quick tunnel to `http://api:8787`                  |

The generated runtime files live on the VPS, not in the repository:

- `/home/ubuntu/apps/updown/compose.yml`
- `/home/ubuntu/apps/updown/.env`

The backend image is built from this repository's root `Dockerfile` as
`updown-backend:latest`.

## Useful Backend Commands

SSH into the server:

```bash
ssh ubuntu@43.135.135.137
cd /home/ubuntu/apps/updown
```

Check containers and logs:

```bash
docker compose ps
docker compose logs --tail=120 api
docker compose logs --tail=120 indexer
docker compose logs --tail=120 keeper
docker compose logs --tail=120 api-tunnel
```

Rebuild/restart after syncing code:

```bash
docker compose build
docker compose up -d
```

Run or rerun the database push:

```bash
docker compose run --rm migrate
```

Verify the API from the VPS:

```bash
curl -fsS http://127.0.0.1:8787/healthz
curl -fsS http://127.0.0.1:8787/market/current
curl -fsS http://127.0.0.1:8787/markets/live
curl -fsS http://127.0.0.1:8787/activity/summary
curl -fsS http://127.0.0.1:8787/status/summary
```

Verify through the public tunnel:

```bash
curl -fsS https://indiana-else-argue-highways.trycloudflare.com/healthz
curl -fsS https://indiana-else-argue-highways.trycloudflare.com/market/current
curl -fsS https://indiana-else-argue-highways.trycloudflare.com/markets/live
curl -fsS https://indiana-else-argue-highways.trycloudflare.com/activity/summary
curl -fsS https://indiana-else-argue-highways.trycloudflare.com/status/summary
```

Find the current tunnel URL in logs if the service was recreated:

```bash
docker compose logs api-tunnel | grep -Eo 'https://[-a-z0-9]+\.trycloudflare\.com' | tail -1
```

## Refreshing The Backend Deployment

From the local repository root, sync source while excluding generated/runtime
state:

```bash
rsync -az --delete \
  --exclude node_modules \
  --exclude .git \
  --exclude dist \
  --exclude .next \
  --exclude out \
  --exclude vendor \
  --exclude .env \
  --exclude compose.yml \
  --exclude 'packages/*/.env' \
  ./ ubuntu@43.135.135.137:/home/ubuntu/apps/updown/
```

Then rebuild and restart on the VPS:

```bash
ssh ubuntu@43.135.135.137
cd /home/ubuntu/apps/updown
docker compose build
docker compose run --rm migrate
docker compose up -d
```

Remote `.env` was generated during deployment from local package env files and a
local Sui keystore, then copied to `/home/ubuntu/apps/updown/.env`. Do not
recreate it by printing secrets into terminal history or docs.

Important environment variables:

- `DATABASE_URL`
- `PREDICT_SERVER`
- `PREDICT_OBJECT`
- `SUI_NETWORK`
- `API_SUI_PRIVATE_KEY` or `API_SUI_KEYSTORE_ADDRESS`
- `KEEPER_SUI_PRIVATE_KEY` or `KEEPER_SUI_KEYSTORE_ADDRESS`
- `SUI_PRIVATE_KEY` or `SUI_KEYSTORE_ADDRESS` as a local-script fallback
- `KEEPER_EXTRA_MANAGERS`
- `CORS_ORIGINS`
- `DUSDC_DECIMALS`

The API sponsor identity and keeper identity should stay different. The code
reads service-specific signer variables first (`API_SUI_*` for sponsor,
`KEEPER_SUI_*` for keeper) and only falls back to generic `SUI_*` variables for
local scripts. If API and keeper use the same owner, automatic gas coin
selection can create equivocation races.

## Frontend Deployment

The frontend is deployed as a static Next export to Vercel.

Build from the repository root:

```bash
NEXT_PUBLIC_API_URL=/api/updown \
NEXT_PUBLIC_AUTH_REDIRECT_URL=https://out-six-liard.vercel.app \
pnpm --filter @updown/web build
```

Before deploying, ensure `packages/web/out/vercel.json` exists with the API
rewrite:

```json
{
  "rewrites": [
    {
      "source": "/api/updown/:path*",
      "destination": "https://indiana-else-argue-highways.trycloudflare.com/:path*"
    }
  ]
}
```

Deploy the static output:

```bash
cd packages/web
pnpm dlx vercel deploy out --prod --yes --public --project updown
```

If Vercel returns a protected project/deployment URL, do not use it as the demo
URL. In this account, URLs like the generated `updown-*.vercel.app` deployment
hosts returned Vercel SSO `401`. The public demo URL currently used is:

```text
https://out-six-liard.vercel.app
```

After a new deploy, alias the deployment back to that public URL if needed:

```bash
pnpm dlx vercel alias set <deployment-url> out-six-liard.vercel.app
```

The latest known good production deployment after the UI clarity pass and
server redeploy is `dpl_Q6soASPk77dBRMnK6KoS2WcAgxDW`. `vercel inspect
https://out-six-liard.vercel.app` showed the alias pointing to that ready
deployment on 2026-06-13 09:04 UTC.

## Google zkLogin / OAuth

The deployed frontend uses:

```text
NEXT_PUBLIC_AUTH_REDIRECT_URL=https://out-six-liard.vercel.app
```

The Google Cloud OAuth client must include the exact same URL in both places:

- Authorized JavaScript origins: `https://out-six-liard.vercel.app`
- Authorized redirect URIs: `https://out-six-liard.vercel.app`

If this is missing or points at a stale Vercel URL, Google returns:

```text
Error 400: redirect_uri_mismatch
```

Current public Google OAuth client id used by the deployed bundle:

```text
731724423058-pn6cu3f7th8fug8k3c2qeac7pl2f0aba.apps.googleusercontent.com
```

## Verification Checklist

Backend:

```bash
curl -fsS https://indiana-else-argue-highways.trycloudflare.com/healthz
curl -fsS https://indiana-else-argue-highways.trycloudflare.com/market/current
curl -fsS https://indiana-else-argue-highways.trycloudflare.com/markets/live
curl -fsS https://indiana-else-argue-highways.trycloudflare.com/activity/summary
curl -fsS https://indiana-else-argue-highways.trycloudflare.com/status/summary
```

Frontend through Vercel:

```bash
curl -I https://out-six-liard.vercel.app/
curl -fsS https://out-six-liard.vercel.app/api/updown/healthz
```

If local DNS resolves `*.vercel.app` to unrelated `199.59.*` or similar
addresses, direct curl/browser checks from this machine can time out. In that
case use `vercel inspect https://out-six-liard.vercel.app` to verify the alias,
and run Browser smoke against a local `serve packages/web/out` instance for the
static export.

Latest post-deploy API smoke, 2026-06-13 09:03 UTC:

- Public tunnel URL stayed `https://indiana-else-argue-highways.trycloudflare.com`.
- `/status/summary`: `degraded=0`, quote lag `18352ms`, vault lag `17820ms`,
  keeper totals `redeemed=4`, `raced=1`, watched users `1`.
- API/keeper containers restarted from `updown-backend:latest`; keeper signer
  reported `0xcdd7110b...` with `0.194 SUI`.

Latest frontend deploy, 2026-06-13 09:04 UTC:

- Static export built with `NEXT_PUBLIC_API_URL=/api/updown`.
- `packages/web/out/vercel.json` rewrites `/api/updown/*` to the public tunnel.
- Vercel production deployment `dpl_Q6soASPk77dBRMnK6KoS2WcAgxDW` is ready and
  aliased to `https://out-six-liard.vercel.app`.
- Local static smoke via `serve packages/web/out -l 4001`: `/`, `/bet/`,
  `/lp/`, `/portfolio/`, and `/status/` loaded at desktop and 390px mobile with
  no horizontal overflow and no fresh console errors. Live-data rendering is
  verified through the public tunnel because local `serve` does not apply
  Vercel rewrites.

Manual browser smoke test:

- Google sign-in starts without `redirect_uri_mismatch`
- Bet Up/Down opens the confirm flow
- LP page loads vault data
- `/portfolio` loads wallet + House position data after sign-in
- `/status` shows no unexpected degraded items
- Browser console is clean on `/`, `/bet`, `/lp`, `/portfolio`, and `/status`

## Known Fixes And Pitfalls

### Sponsored transaction sender

A bet attempt previously failed with an error like:

```text
Transaction was not signed by the correct sender ...
owned by account address 0x...
but given owner/signer address is 0x000000...
```

Root cause: the frontend built `onlyTransactionKind` before setting the sender,
so Sui SDK resolved user-owned coin objects against `0x0`.

Fix in `packages/web/src/lib/sponsor.ts`: call `kind.setSender(sender)` before
`kind.build({ onlyTransactionKind: true })`.

This affects betting, LP, and wallet sponsored flows that include user-owned
coin objects. If this error reappears, first verify the deployed JS bundle
contains `setSender` before the transaction-kind build and ask the user to hard
refresh or use an incognito window.

### Vercel rewrite file

Because the web build deploys `packages/web/out` directly, the rewrite file must
be inside `out/vercel.json` at deploy time. A root-level Vercel config does not
help if only `out` is uploaded.

### API tunnel churn

If the API quick tunnel URL changes, update `packages/web/out/vercel.json`,
redeploy Vercel, and re-run the frontend verification commands.

## Capacity Notes

The demo VPS has 2 CPU cores, 4 GB RAM, a 60 GB SSD system disk, and a
1536 GB/month traffic package with 30 Mbps peak bandwidth. With the frontend on
Vercel, the VPS only runs Postgres, API, indexer, keeper, and the quick tunnel.
That is enough for a small demo audience.

CPU pressure is expected mainly during Docker builds and short transaction
bursts. If several people test at once, the likely bottlenecks are Sui RPC,
predict-server latency, and tunnel stability rather than raw CPU.
