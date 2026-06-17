# UpDown

One-tap DeepBook Predict markets and one-click LP on Sui.

Demo: [https://out-six-liard.vercel.app](https://out-six-liard.vercel.app)

## Public Links

- App: [https://out-six-liard.vercel.app](https://out-six-liard.vercel.app)
- Bet: [https://out-six-liard.vercel.app/bet](https://out-six-liard.vercel.app/bet)
- LP: [https://out-six-liard.vercel.app/lp](https://out-six-liard.vercel.app/lp)
- Portfolio: [https://out-six-liard.vercel.app/portfolio](https://out-six-liard.vercel.app/portfolio)
- Status: [https://out-six-liard.vercel.app/status](https://out-six-liard.vercel.app/status)
- API health: [https://indiana-else-argue-highways.trycloudflare.com/healthz](https://indiana-else-argue-highways.trycloudflare.com/healthz)
- API current market: [https://indiana-else-argue-highways.trycloudflare.com/market/current](https://indiana-else-argue-highways.trycloudflare.com/market/current)
- API live markets: [https://indiana-else-argue-highways.trycloudflare.com/markets/live](https://indiana-else-argue-highways.trycloudflare.com/markets/live)
- API activity: [https://indiana-else-argue-highways.trycloudflare.com/activity/summary](https://indiana-else-argue-highways.trycloudflare.com/activity/summary)
- API status summary: [https://indiana-else-argue-highways.trycloudflare.com/status/summary](https://indiana-else-argue-highways.trycloudflare.com/status/summary)
- Deployment runbook: [docs/deployment/current.md](docs/deployment/current.md)

UpDown makes DeepBook Predict feel like a consumer app. A user signs in with
Google, chooses Up or Down, and submits one sponsored transaction. The app does
the DeepBook-specific work behind the scenes: manager discovery, deposits,
quote decomposition, `predict::mint`, LP supply/withdraw, and hands-free
settlement.

Our thesis for Sui Overflow is simple: the winning product is not another raw
options dashboard. It is a two-button interface backed by real protocol writes
and an independent trust engine.

## Judge Pitch

We translated an options protocol into two buttons and three plain sentences,
and every sentence is independently re-priced by our own engine instead of
being copied from an indexer.

## What Judges Can Try

- Bet on a live DeepBook Predict market with Google zkLogin, backend gas
  sponsorship, one user signature, and a real `predict::mint`.
- Watch settlement happen without a claim button. The keeper listens for
  `OracleSettled` events, calls `redeem_permissionless`, and records raced
  arrivals as success when another keeper pays the user first.
- Use "Be the House" to supply or withdraw PLP with one click and see honest LP
  risk numbers instead of a vague safety score.
- Open `/status` to inspect the trust layer: quote deviation, vault mirror,
  pipeline lag, keeper ledger, and chain evidence.

## Sui Ecosystem Highlights

- DeepBook Predict integration: real testnet `mint`, `supply`, `withdraw`, and
  `redeem_permissionless` flows against the protocol.
- zkLogin onboarding: Google sign-in is the default path, so judges do not need
  seed phrases or browser wallet setup for the primary demo.
- Sponsored transactions: the backend pays gas through an allowlisted
  transaction-kind flow, while the user still signs the intent.
- Independent pricing engine: SVI events, spot data, protocol quotes, vault
  snapshots, and keeper outcomes are reconciled into user-facing facts.
- Walrus-ready static frontend: the Next static export can be published as an
  optional Walrus Sites artifact; Vercel is the current public demo entrypoint.

## User-First DeepBook UX

DeepBook Predict has real options-market complexity: per-user managers, quote
asset deposits, market keys, bid/ask spreads, vault liquidity, PLP share price,
settlement, and third-party keeper competition. UpDown hides that machinery
without hiding the truth.

The user sees:

- "Market thinks Up: 54%" from our SVI re-pricer.
- "Pay 10 -> win back 18.4. Max loss 10." from protocol quote decomposition.
- "House cushion: healthy" from vault liquidity and worst-side payout checks.
- "You won +8.4, auto-claimed" when settlement reaches the user's manager.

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

## Engine Highlights

- SVI fair-price engine decodes `OracleSVIUpdated`, computes binary fair
  values, and compares them to protocol ask/bid.
- Quote protection pairs UP/DOWN quotes by `QuoteAudit.passId` and uses
  time-to-expiry thresholds so near-expiry fee ramps do not create false alarms.
- LP risk uses realized vault share-price returns for loss probability and a
  +/-5 sigma stress test against protocol `total_max_payout`.
- User reconciliation reads across all `PredictManager` objects owned by one
  address and aggregates fills by `(oracle, expiry, strike, side)`.
- Keeper accounting treats both `redeemed` and `raced` outcomes as successful
  user settlement when funds reached the manager.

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

Open `http://localhost:3000`, `http://localhost:3000/lp`, and
`http://localhost:3000/status`.

## Documentation

- [Docs index](docs/README.md)
- [Current deployment runbook](docs/deployment/current.md)
- [Submission runbook](docs/submission.md)
- [DeepBook Predict integration handbook](docs/PROTOCOL.md)
- [Product spec](docs/PRODUCT.md)

Final acceptance target: a fresh Google account can place a bet; LP
supply/withdraw succeeds; `/status` shows fresh quote/vault data and keeper
evidence; browser console is clean on `/`, `/lp`, and `/status`.
