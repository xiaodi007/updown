# UpDown

One-tap BTC up/down betting and one-click LP on DeepBook Predict.

UpDown is intentionally simple on the surface: sign in with Google, pick Up or Down, and see the position settle without a claim button. Under the surface, every user-facing number is independently re-priced from on-chain/predict-server data by our own SVI engine and reconciliation pipeline.

## Pitch

We translated an options protocol into two buttons and three plain sentences, and every sentence is independently re-priced by our own engine, not copied from the indexer.

## What Judges Can Try

- Bet: Google zkLogin, backend gas sponsorship, one signature, real `predict::mint`.
- Auto payout: keeper scans watched users and calls `redeem_permissionless`; if another keeper wins the race, UpDown records the raced arrival as success because the user was paid either way.
- Be the House: supply/withdraw PLP with honest risk numbers, including realized share-price bootstrap loss probability and a +/-5 sigma stress test.
- Status: live trust layer at `/status` showing quote deviation, vault mirror, pipeline lag, and keeper ledger evidence.

## Architecture

```mermaid
flowchart LR
  Web["Next static site<br/>Bet / LP / Status"] --> API["Fastify API<br/>market, vault, sponsor, status"]
  API --> DB[("Postgres<br/>or sqlite local fallback")]
  API --> Sui["Sui testnet<br/>DeepBook Predict"]
  Indexer["Indexer<br/>oracles, SVI, spots, vault"] --> DB
  Indexer --> Predict["predict-server"]
  Keeper["Keeper<br/>redeem / arrival detect"] --> DB
  Keeper --> Sui
  Web --> Sui
```

## Engine Notes

- SVI fair-price engine: decodes `OracleSVIUpdated`, computes binary fair values, and compares them to protocol ask/bid.
- Quote protection: UP/DOWN quotes are paired by `QuoteAudit.passId`; expensive thresholds are time-to-expiry tiered to avoid false alarms near expiry.
- LP risk: `lpLossProbability` bootstraps the vault's own realized share-price returns, while `stressTest` shocks spot by +/-N sigma and applies the protocol's `total_max_payout`.
- User reconciliation: a single owner may have multiple `PredictManager` objects, so positions are read across all managers and aggregated by `(oracle, expiry, strike, side)`.

## Local Development

```bash
pnpm install
cp packages/indexer/.env.example packages/indexer/.env
cp packages/keeper/.env.example packages/keeper/.env
cp packages/chain/.env.example packages/chain/.env
pnpm -r typecheck
```

For the local sqlite fallback, generate Prisma Client from the sqlite schema:

```bash
DATABASE_URL="file:./prisma/dev.db" \
  pnpm --filter @updown/indexer exec prisma generate \
  --schema packages/indexer/prisma/schema.sqlite.prisma
```

Run the local stack:

```bash
./ops/dev-up.sh up
cd packages/web && NEXT_PUBLIC_API_URL=http://localhost:8787 pnpm dev
```

Open `http://localhost:3000`, `http://localhost:3000/lp`, and `http://localhost:3000/status`.

## Deploy

Backend:

```bash
fly mpg create
fly launch --config fly.api.toml --no-deploy
fly launch --config fly.worker.toml --no-deploy
fly mpg attach <postgres-cluster-name> --app updown-api
fly mpg attach <postgres-cluster-name> --app updown-worker
fly secrets set --app updown-api SUI_PRIVATE_KEY=<sponsor-key> CORS_ORIGINS=<vercel-origin>
fly secrets set --app updown-worker SUI_PRIVATE_KEY=<keeper-key> KEEPER_EXTRA_MANAGERS=<manager-id>
fly deploy --config fly.api.toml
fly deploy --config fly.worker.toml
```

Web:

```bash
cd packages/web
NEXT_PUBLIC_API_URL=https://updown-api.fly.dev \
NEXT_PUBLIC_AUTH_REDIRECT_URL=https://updown-xiaodi007s-projects.vercel.app \
pnpm build
pnpm dlx vercel deploy out --prod --yes --project updown
```

After Vercel returns the production URL, update `CORS_ORIGINS` on
`updown-api` and redeploy/restart the API. Walrus Sites can still be published
as an optional artifact, but Vercel is the primary demo URL.

For Google zkLogin, add the exact `NEXT_PUBLIC_AUTH_REDIRECT_URL` value to the
OAuth client's Authorized redirect URIs, and add the same origin to Authorized
JavaScript origins. If this is missing, Google returns
`redirect_uri_mismatch`.

## Verification

```bash
pnpm -r typecheck
pnpm -r test
curl https://updown-api.fly.dev/healthz
curl https://updown-api.fly.dev/market/current
curl https://updown-api.fly.dev/vault/summary
curl https://updown-api.fly.dev/status/summary
```

Final acceptance: a fresh Google account can place a bet; LP supply/withdraw succeeds; `/status` shows fresh quote/vault data and keeper evidence; browser console is clean on `/`, `/lp`, and `/status`.
