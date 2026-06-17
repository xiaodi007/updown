# Build log

> One entry per day: shipped / verified / deviations. Newest first.

## UI clarity pass + server redeploy (2026-06-13)

- [x] UI clarity pass shipped: stronger Up/Down cards with compact payoff/risk
  rows, structured protocol activity table, LP chart date axes, clearer
  Portfolio empty states/withdraw manager picker, Evidence calculation/source
  rows, and multi-market DeepBook Predict wording instead of BTC-only copy.
- [x] Portfolio `Open` semantics are test-backed: only unexpired positions with
  nonzero open quantity stay Open; expired unpaid rows move to Settling.
- [x] Backend redeployed to VPS `/home/ubuntu/apps/updown`: `rsync` source,
  `docker compose build`, `docker compose run --rm migrate`, and
  `docker compose up -d`. Public tunnel stayed
  `https://indiana-else-argue-highways.trycloudflare.com`.
- [x] Post-deploy API smoke: public tunnel returned 200 for `/healthz`,
  `/markets/live`, `/activity/summary`, `/vault/summary`, and
  `/status/summary`; final `/status/summary` reported `degraded=0`, quote lag
  18.4s, vault lag 17.8s, and keeper totals `redeemed=4`, `raced=1`.
- [x] Frontend deployed to Vercel production as
  `dpl_Q6soASPk77dBRMnK6KoS2WcAgxDW`; `vercel inspect
  https://out-six-liard.vercel.app` shows the public alias on that ready
  deployment. Direct curl to `*.vercel.app` still times out from this machine
  because local DNS resolves it to unrelated `199.59.*` addresses.
- [x] Verified before deploy: `pnpm --filter @updown/api test` 12/12,
  `pnpm --filter @updown/web typecheck`, `pnpm --filter @updown/web build`,
  `git diff --check`, and Browser smoke against the exact static export on `/`,
  `/bet/`, `/lp/`, `/portfolio/`, and `/status/` desktop + 390px mobile.

## Server redeploy + signer split (2026-06-13)

- [x] Backend redeployed to VPS `/home/ubuntu/apps/updown`: `rsync` source, `docker compose build`, `docker compose run --rm migrate`, `docker compose up -d`.
- [x] Post-deploy smoke: public tunnel returned 200 for `/healthz`, `/markets/live`, `/vault/summary`, `/status/summary`, and `/activity/summary`; final `/status/summary` reported `degraded=0`, quote lag 23.6s, vault lag 1.3s, and keeper totals `redeemed=3`, `raced=1`.
- [x] Fix: API sponsor and keeper now read service-specific signer env first (`API_SUI_*` and `KEEPER_SUI_*`) before generic `SUI_*` fallback. The remote `.env` already had separate key variables; the old code ignored them, making keeper start with the sponsor identity.
- [x] Frontend deployed to Vercel production as `dpl_ACuwQFgDjZLdCW2Z9K7FtWR1J2EF`; `vercel inspect https://out-six-liard.vercel.app` shows the public alias on that ready deployment. Local DNS resolves `*.vercel.app` incorrectly on this machine, so direct curl to the alias timed out here.
- [x] Browser smoke against the exact `packages/web/out` static export via local `serve`: `/`, `/bet`, `/lp`, `/portfolio`, and `/status` all loaded with nav present and zero console errors. Local `serve` cannot apply Vercel's `/api/updown/*` rewrite, so live API was verified separately through the public Cloudflare tunnel.
- [x] Docs: deployment runbook updated with latest verification time, new live/activity endpoints, `/portfolio` smoke coverage, and signer separation requirements.

## Landing + House APY + Portfolio + Evidence pairing (2026-06-13)

- [x] Routing: `/` is now the landing page (hero + live protocol readout + product paths + activity feed); the trading app moved to `/bet`; `AppNav` links UpDown→`/`, Bet→`/bet`, House→`/lp`, Portfolio→`/portfolio`, Evidence→`/status` with route-aware active state. All internal links + build routes confirmed (7 static routes).
- [x] House Pool APY: `/vault/summary` additively serves `apySeries`/`apy7d` (rolling 7d annualized from share price), `totalHousePnlUsd` (vault value − net deposits), and `netDeposits/totalSupplied/totalWithdrawn` from the live vault summary. `/lp` shows the APY sparkline + latest 7d APY + house-earned beside the existing risk/stress/track-record cards.
- [x] Portfolio: new `/user/:addr/portfolio` returns `lpPosition` (shares/sharesUsd/sharePrice/costBasis/appreciation) from PLP wallet balance + the wallet's LP supply/withdraw event history (FIFO cost basis; falls back to current value with `appreciation: null` when events are unavailable). `/portfolio` adds House stake + House gain cards next to realized PnL / app balance / open-at-risk / can-win. Live: user `0xada1…5734` → 3 managers, lpPosition 19.95 shares = $20.00, cost basis $20 (from supply events), appreciation −$0.0005.
- [x] Evidence pairing: `/status/summary` quote rows expose `ourFair`/`protocolAsk`/`deviationBps`; vault check exposes `ourVaultValueUsd`/`protocolVaultValueUsd`/`diffUsd`/`diffPct`. `/status` Pool check shows App-mirror vs Protocol vs Difference; Price check now shows the latest UP/DOWN pair as "our fair → on-chain ask" (live UP 72.0%→72.9%, DOWN 28.0%→29.1% — our fairs sum to 100%, asks to 102% = the spread). Degraded sources still render `-` + a degraded row.
- [x] Verified: `pnpm -r typecheck` 6/6; `pnpm --filter @updown/api test` 11/11 (vaultMetrics + portfolio incl. LP appreciation + fallback); `pnpm --filter @updown/web build` (7 routes static). Browser-smoke `/ /bet /lp /portfolio /status` desktop + mobile (375px): zero console errors, zero horizontal overflow.
- Fix (BIG): predict-server's `vault/performance.share_price` field returns garbage on recent points — clean fractions (1.125, 1.25, 1.5, 2.0) that don't match `vault_value/total_shares` (always ≈1.0000). It spiked both the APY series (apy7d swung to a bogus −4%) and the LP track-record sparkline (rows showing 2.000000). Fixed by recomputing share price ourselves as `vault_value/total_shares` (flow-invariant, matches our snapshot math) and dropping non-finite/≤0 points. After: apySeries smooth 1.00000→1.00223, apy7d **+15.1%** honest, track record clean. **Never trust the server's `share_price` — derive it.**
- Gotcha: api/keeper run `tsx src/main.ts` with NO watch, so a long-running daemon serves whatever code existed at its start. The `updown-api` screen was ~14h stale and returned null `apy7d`/`totalHousePnlUsd` from pre-fix logic while the on-disk code was already correct — symptoms looked like a code bug but a restart fixed it. Restart the screen after touching api/chain source (free :8787 first — `screen -X quit` is async, the node child lingers).

## D6-D7 prep — Status trust layer + deploy-ready repo (2026-06-13)

- [x] API `/status/summary`: best-effort aggregation over `QuoteAudit`, `VaultSnapshot`, `KeeperRedeem`, `AppUser`, predict-server `/status`, and live vault summary. Failed sources return in `degraded` instead of 500; payload includes lags, NAV diff, quote deviation rows, keeper totals/ledger, real cases, and anomalies.
- [x] Web `/status`: compact judge-facing dashboard for NAV mirror, fair-vs-ask bars, pipeline lag, keeper ledger, real cases, degraded sources, and anomaly log. Bet/LP footers now link to Status; quote cards expose fair/ask/deviation hover detail.
- [x] UI clarity pass: `/status` reframed from debug dashboard into judge evidence page with four plain-language verdict cards (price checked, pool matched, data fresh, payouts tracked); raw predict-server JSON moved behind Details. Bet now explicitly labels the current `BTC · 15m` single live DeepBook Predict testnet market instead of implying a missing market picker.
- [x] Deployment repo prep: Prisma default provider switched to Postgres; sqlite fallback schema preserved as `schema.sqlite.prisma`; Node 22 Dockerfile added; VPS/Vercel runbook captured; web static export enabled; Walrus deploy script added.
- [x] Submission materials: root README with pitch, architecture, engine notes, and local dev commands; `docs/submission.md` with public deploy checklist, 90s demo script, judge wallet prep, and final acceptance pass.
- [x] Verified: `pnpm -r typecheck`, `pnpm -r test`, backend build, web static build; local API smoke `/healthz`, `/market/current`, `/vault/summary`, `/status/summary`; Browser smoke `/`, `/lp`, `/status` desktop + mobile width, console zero errors. Mobile Status overflow from quote bars was fixed with compressed grid bars.
- [ ] Live deployment, Walrus publish, fresh-Google e2e, and demo recording remain external-account/manual steps.

## D5 — Be the House: LP page + honest risk numbers (2026-06-13)

- [x] `core/src/vaultRisk.ts`: `lpLossProbability` (block-bootstrap Monte Carlo over the vault's OWN realized share-price returns — share price = value/supply is flow-invariant, so the series is exactly an LP's experience; `sampleDays` reports how much history backs the number) + `stressTest` (±Nσ spot shock vs the protocol's own `total_max_payout` worst case). 10 new vitest cases (determinism, monotonicity, edge guards); core 30/30.
- [x] api `/vault/summary` extended (additive): `risk` (lossProb/quantiles/sampleDays + stress) computed from VaultSnapshot share-price series (1,431 rows @20s by now) + latest QuoteAudit forward/ivAtm; `flows` from predict-server `/predicts/:id/vault/performance?range=ALL` (VaultSnapshot-diff fallback); 60s in-process cache. Live numbers: lossProb7d 0% (0.39d sample, labeled), ±5σ = ±9-10%, worst-case extra loss ≈ $1.1k vs $1.01M pool → ~590× covered.
- [x] LP signing flow: sponsor allowlist + `predict::supply`/`predict::withdraw` + `TransferObjects` kind (supply/withdraw return a coin that must travel back to sender; sponsor assets never enter the kind — threat model still gas-burning, not theft). `web/src/lib/lp.ts` mirrors bet.ts's sponsor→sign→submit with merge→split-exact coin handling for dUSDC and PLP.
- [x] `/lp` page (Next App Router): one-liner + 4 honest cards (pool value / open-bets-could-win / chance-you're-down-7d / withdrawable-now) + ±5σ stress sentence + supply/withdraw panel (chips→input, max, share preview, digest link) + pool track record (all-time share-price sparkline + recent flow rows). Bet page footer links over; `AccountCorner` extracted shared.
- [x] Verified: `pnpm -r typecheck` 6/6; **direct LP round trip** (lp-probe: supply 1 dUSDC → 0.997747 PLP → withdraw → 0.999999 back, loss = 1 µunit rounding); **sponsored LP round trip as a non-sponsor sender** (funny-euclase: faucet 20 → sponsored supply success → sponsored withdraw success → 19.999999); allowlist negative still 403; AppUser registry picked up both touchpoints; preview screenshots light+dark clean, console zero errors.
- Gotcha: fullnode coin index lags `signAndExecuteTransaction` — `waitForTransaction` + poll-for-coins before building the follow-up tx, and the web panel waits ~1.5s before re-reading balances.
- Note: PLP is **non-generic** (`…::plp::PLP`, one shared LP pool across quote assets), decimals 6; supply/withdraw take the quote asset as the single type argument.

## D4-4 — settlement keeper: hands-free payout (2026-06-13)

- [x] `@updown/keeper` live (replaces placeholder): 10s loop scans AppUser registry (+ `KEEPER_EXTRA_MANAGERS`) → finds settled-oracle winning positions via the indexer `Oracle` table → `market_key::new` + `predict::redeem_permissionless` per position → `KeeperRedeem` ledger row (`redeemed`/`raced`/`error`). Raced = success for the user (D2 semantics: payout reaches their manager either way); transient errors get exponential backoff, a diagnostic row at 3 attempts, never a hot loop.
- [x] AppUser registry: api upserts at `/user/:address/context`, `/tx/sponsor` (sender is in-body there — recorded at sponsor instead of submit), `/faucet`. zkLogin user #1 re-registered on first context hit; all 3 of their managers scanned.
- [x] predict-server readers extracted to `chain/src/serverReads.ts`, shared by api + keeper (parsing can't drift). Manager discovery now tries server-side `/managers?owner=` first — the bare list is windowed (~400 newest rows), so older managers will eventually fall out of it — with the old full-list filter as fallback.
- [x] Keeper signs as funny-euclase (0.199 SUI), deliberately ≠ api sponsor (updown-dev): both auto-select gas coins from their owner, same owner = equivocation races.
- [x] e2e: `chain/src/scripts/keeper-e2e-mint.ts` hedge-minted UP+DOWN 5 dUSDC payout each @ $63,400 strike, oracle `0x837897b3…`, digest `AoBWR19u…` (costs 2.570639 + 2.529357, double-spread ≈ 0.10 ✓). Settlement 13:30Z @ $63,295.26 → DOWN won.
- [x] **e2e outcome: hands-free payout PASS, via the raced path.** The event-driven competitor redeemed both sides before our first scan tick (settle→DB lag is the indexer's 60s slow loop — by design we lose that race). Exposed a ledger gap: closed-before-attempt winners were filtered out before the settled-oracle check, so no `raced` row was written. Fixed: winning positions already closed within a 2h arrival window now get a `raced` "arrival detected" row (quantity = actual payout). Ledger now shows `raced | DOWN | 5.000000 | redeemed by third party before our first attempt`; manager balance 47.527853 − 5.099996 + 5.000000 = **47.427857 ✓ exact**; `/user/:address/positions?fresh=1` shows both sides `redeemed`, zero human action.
- Gotcha (BIG): **the "stray" `prisma/prisma/dev.db` from D1 was the real live db all along.** The generated Prisma client injects `DATABASE_URL` from the schema-side `.env` (packages/indexer/.env) into `process.env` as an _import side effect_, and the engine resolves the relative `file:` path against the schema dir — so every daemon has been writing `prisma/prisma/dev.db` since D1, while `prisma db push` (CLI) created table shells in `prisma/dev.db`. D1's note had the two files' roles reversed. Fixed for good: live data consolidated into `prisma/dev.db` (sqlite `.backup`), nested dir deleted, `DATABASE_URL` now an **absolute** path so the injection is harmless. Rule: any service reading this db must compute its connection string _before_ importing `@prisma/client`, or use absolute paths only.
- Gotcha: dev-up pidfiles held the nohup wrapper pid, so `down` orphaned the real npm→tsx→node tree (a pre-restart indexer survived and kept writing). `dev-up.sh down` now kills the full descendant tree and sweeps any leftover repo-cwd'd `tsx src/main.ts` orphans. (The D4-2b "queue a dev-up fix if it recurs" — it recurred.)
- Gotcha: docs truncate addresses (`0xada10433…5734`) — never reconstruct one from a truncation; full addresses live in `chain/src/scripts/sponsor-smoke.ts` (user #1) and `chain/.env`. A fabricated middle cost an hour of "predict-server lost the row" misdiagnosis.

## D4-3 — real bet flow + position reconciliation (2026-06-13)

- [x] Bet flow is live for zkLogin users through backend gas sponsorship: ensure/create `PredictManager`, deposit shortfall, `market_key::new`, `predict::mint`, dual-sig submit.
- [x] First user e2e verified: Google zkLogin owner address `0xada10433…5734` placed real UP bets. Chain observation: two same-market UP mints, each 5 dUSDC payout, later redeemed together by a keeper as 10 dUSDC.
- [x] Reconciliation fix: duplicate-looking lower position rows were not a pure UI duplicate. The product model is now "many fills aggregate into one position": chain summary shows `cost=6.819864`, `quantity=10.000000`, `status=redeemed`, latest manager `0x1d0b…3cef`, balance `10.585842`.
- [x] API read model hardened: `/user/:address/context` matches owner/sender case-insensitively and picks newest manager; new `/user/:address/positions?fresh=1` aggregates all manager position summaries by market key.
- [x] Web display hardened: confirm button locks immediately, local `updown:bets:v1` records dedupe by digest, new fills read `PositionMinted.cost/quantity`, and the position list prefers chain-aggregated `open/redeemed/settling` state with local storage only as a lag fallback.
- [x] Verification: `pnpm -r typecheck`; local API with Node 20+ returned the expected context + single aggregated position for `0xada10433…5734`; web preview rendered cleanly with zero console errors.
- Gotcha: default system Node 18.16 cannot run Fastify 5 here (`diagnostics_channel.tracingChannel` missing). Use Node 20+ for api/worker dev and deploy.

## D4-2b — backend gas sponsorship live (2026-06-13)

- [x] `api/src/sponsor.ts`: `/tx/sponsor` (move-call **allowlist**: predict create_manager/deposit/mint/redeem×3/market_key::new + SplitCoins/MergeCoins only; 0.05 SUI budget cap; serialized gas-coin queue) · `/tx/submit` (dual-sig execute) · `/faucet` (20 dUSDC, 1h cooldown, balance-capped).
- [x] Smoke PASS: allowed kind → 200 sponsored bytes+sig; **same-package non-allowlisted function → 403**. Threat model writeup goes in README (remote-signer-in-miniature narrative).
- [x] zkLogin user #1 (owner): `0xada10433…5734`, funded 30 dUSDC. Login click-through confirmed working after redirect fix (port pinned 3000 + redirectUrl=origin).
- Gotcha: dev-up down→up can race EADDRINUSE on :8787 (kill is async) — free port before restart; queue a dev-up fix if it recurs.

## D4-2a — zkLogin wired (2026-06-13)

- [x] `@mysten/dapp-kit` 1.0.6 + `@mysten/enoki` 1.0.8 (sui-v2 era). `registerEnokiWallets` (Google) inside SuiClientProvider context; ConnectButton in header; autoConnect on.
- [x] Preview: Sign-in renders, console clean. Gas source decision: **backend gas-owner sponsoring** (owner declined Enoki sponsorship feature) — sponsor endpoint with move-call target allowlist is next (D4-2b), then bet signing flow (D4-3).
- ⏳ Awaiting one human click-through of the Google OAuth flow to confirm the full zkLogin handshake (cannot be automated).

## D4-1 — pairing + tiered thresholds (2026-06-13 early)

- [x] `QuoteAudit.passId` — UP/DOWN written per audit pass; api `/market/current` serves only complete pairs (pre-passId fallback kept). Verified live: sum of asks 101.93%, both sides same forward.
- [x] `expensiveThresholdBps` tiers (>10min 150 / 5-10min 300 / <5min 600bps) wired through audit loop; core **20/20 tests**. Verified live: 206s-to-expiry market no longer false-flags; page screenshot clean (vol 94% market, sane 38/64 split).
- [x] Daemons migrated to `ops/dev-up.sh` (pidfiles, up/down/status).

## Acceptance audit — 2026-06-12 late evening

- Health check: indexer + api daemons alive; /market/current fresh (up+down ask = 100.8%); web preview-verified, console clean.
- Data accumulated: 3,822 oracles · 846 SVI · 588 spot · 150 quote-audit rows · 141 vault snapshots.
- ⚠️ Insight: **64% of audit rows flag expensive (>150bps)** — static threshold too tight near expiry (spreads widen by design). D4: time-to-expiry-tiered thresholds in `assessQuote` (e.g. >10min:150 / 5-10min:300 / <5min:600bps), else the protection hint cries wolf.
- Gaps found & queued (full list in docs/PLAN.md section three): UP/DOWN pairing across audit passes (passId fix), zkLogin gas source decision (Enoki sponsorship vs backend gas-owner), event-driven keeper, daemon persistence (ops/dev-up.sh added), vendor/ git-ignored + fetch script, PWA manifest + icons added.
- Solidified this batch: **first commit `d2ca3d5`** (71 files; amended once to untrack a stray `prisma/prisma/dev.db` — Prisma CLI resolves sqlite paths relative to the schema dir while the runtime client resolves relative to cwd, producing two db files; `.gitignore` now blanket `*.db`), docs/PLAN.md refreshed to revised D4-D8, chain/.env.example, ops/dev-up.sh (up/down/status), ops/fetch-vendor.sh, PWA manifest + placeholder icons (manifest verified serving in preview).

## D3 (pulled into 06-12 evening) — web skeleton + api live

- [x] `@updown/api` (Fastify :8787): `/market/current` (soonest oracle + paired UP/DOWN audited quotes + staleness flag), `/vault/summary`, `/audit/recent`, `/healthz`. Reads indexer sqlite in local dev and Postgres in deployed shared runtime.
- [x] `@updown/web` (Next 16 + Tailwind v4): Claude-style tokens (cream/ink/coral, serif wordmark, mono tabular nums, calm skeleton), Bet page with live BTC price, countdown ring, two bet cards showing the three sentences from REAL data, verified-dot, expensive-quote hint, stale→paused banner. **Preview-verified via screenshots, console clean.** dUSDC decimals=6 confirmed on-chain (CoinMetadata), config-flippable.
- Fixed during preview verification: button default vertical centering (flex-col), "Pay 10" copy bug → "Pay {cost} → win back 10.00".
- ⚠️ Known issue (minor): `/market/current` serves latest UP row + latest DOWN row which may come from different audit passes (forward moved between) → probabilities can sum ≠ 100% + deviation spikes near expiry. Fix D4: pair rows by audit pass id.
- Next (D3 remainder): zkLogin/Enoki spike (creds ready in ops/.env.enoki); D4: signing flow + keeper.

## D2 — 2026-06-12 (continued same session; dUSDC arrived <1h after form)

- [x] **Quote decomposition** (`core/src/quote.ts`): cost/payout/netWin/maxLoss/multiple/impliedProb + drift-free `formatUnits` + `assessQuote` (expensive threshold 150bps). Core suite now **16/16 green**.
- [x] **Continuous reconciliation live**: indexer audit loop (30s cadence) writing `QuoteAudit` rows (UP+DOWN, fair vs ask/bid vs deviation) + `SpotPrice` capture. Daemon restarted (`[audit] rows=2` confirmed).
- [x] **200 dUSDC received** on funny-euclase (form turnaround <1h!), swept to updown-dev (tx `CGwESd6RcXJpCnMH6YU2dg4vNgkpV3YhFPtoT3sNmFNz`).
- [x] **FIRST REAL MINT** — digest `DQYNUsD9Ak81FLTdzsyqJzECHrfuixk2csStzQ8fmLt1`: single PTB split 50 dUSDC → `predict_manager::deposit` → `predict::mint` UP @ $63,400, expiry 05:45Z, qty 10 dUSDC payout, **cost 3.189422 (ask 0.3189 — OTM UP, coherent)**. PositionMinted event on our manager.
- 🔍 Finding: BalanceEvent exposes inner `balance_manager_id 0xec6148…` — **PredictManager DOES wrap a BalanceManager internally** (05-04 docs claim re-confirmed; June README just stopped mentioning it).
- [x] **Real-money e2e CLOSED**: hedged both sides @ $63,400 (DOWN digest `7nt2rMzV…`, cost 9.282725 @ ask 0.9283). Settlement $63,322.56 → DOWN won. **A competing third-party keeper redeemed our position before our probe fired** (both position qtys already 0; payout auto-deposited). Manager: 50 − 3.189422 − 9.282725 + 10.000000 = **47.527853 ✓ exact**, realized_pnl −2.472147 = the double-sided spread (which also widened near expiry — fee-ramp observed live: DOWN ask 0.9283 vs fair ~0.85 at mint time).
- 🔍 **Strategic findings for D4 keeper**:
  1. **Live keeper competition already exists on testnet** — validates the niche, but our keeper must be event-stream-driven (OracleSettled via checkpoint stream), not polling, to ever win a race.
  2. **`redeem_permissionless` has NO protocol-level tip** (payout 100% to owner via `deposit_permissionless`) — track idea #8's "tip" must be app-layer. Repositioning: for OUR users auto-claim is a pure UX feature ("you won, already in your balance"); it is not a bot profit center in current contracts.
  3. `/oracles/:id/state` endpoint returned empty for this oracle while DB+on-chain agreed — server endpoint shape needs re-checking (use list endpoint or chain reads as source of truth).

## D1 evening — D2 core pulled forward (2026-06-12)

- [x] **SVI evaluator** (`core/src/svi.ts` + normal.ts): decode fixed-point events (FLOAT_SCALING=1e9 verified in Move constants), total variance, binary/range fair price, implied vol. **9/9 vitest green**, incl. live-params test recovering ~70% BTC short-expiry IV.
- [x] **Protocol quote probe** (`chain/src/quote.ts`): devInspect `market_key::new` → `predict::get_trade_amounts`, BCS-parse (mint_cost, redeem_payout).
- [x] **First live reconciliation** (`scripts/quote-check.ts`): BTC oracle 8.1min-to-expiry, forward $63,426.87, our ATM IV 33.5%. UP fair 0.6246 vs ask 0.6407/bid 0.6214; DOWN fair 0.3754 vs ask 0.3783/bid 0.3590. **Fair inside protocol bid/ask on both sides**; round-trip overround ≈1.9% ≈ base_spread const; asymmetric spread (258/78bps) = inventory-aware mid shift → this is the live data source for the "quote expensive, consider waiting" user-protection feature.
- [x] Indexer daemon started (pid in /tmp/updown-indexer.log), accumulating SVI history for D6 replay/deviation charts.
- [x] Enoki zkLogin key + Google OAuth Client ID received & stored (`ops/.env.enoki`) — D3 spike unblocked.
- [x] **codegen DONE**: full typed bindings in `chain/src/generated/deepbook_predict/` (13 modules incl. predict/oracle/market_key/vault). Root cause of the "hang": first run downloads the entire MystenLabs/sui framework via git into ~/.move (silent, ~15min through proxy); a second concurrent run deadlocks on the cache lock. Fix sequence: kill all → warm cache (`sui move summary` with proxy) → rerun codegen (seconds). Workspace `pnpm -r typecheck` **5/5 Done** (needed `@types/node` in service packages + direct `@mysten/bcs` dep in chain for TS2742 portability).
- Gotcha log: `sui-ts-codegen` spawns `sui move summary`; never run two concurrently; always `< /dev/null` for non-TTY codex/codegen-style CLIs on this machine.

## D1 — 2026-06-12

- [x] Repo scaffolded at `/Users/xiaodi/code/overflow/updown/`: pnpm monorepo, packages core/chain/indexer/keeper/api(+web placeholder), tsconfig base, git init.
- [x] Docs pack exported: PRODUCT.md (spec v2) / PROTOCOL.md (integration handbook) / DESIGN.md (Claude-style UI tokens) / PLAN.md (approved 8-day plan).
- [x] testnet wallet: `updown-dev` = `0x79adf560e8b22d26fd80c2b221a79a309cfb2550a203dccb6a413917edc7382b`, funded 3.00 SUI (transferred from existing keystore address; web-only faucet bypassed). Tx `DFWSxsf4qrim3xYcRoJ1op9d6yW4n4ekkcZocR6EgMbq`.
- [x] indexer first sync (SQLite dev.db): **3,816 oracles (21 active), 6 SVI rows, 1 vault snapshot** (NAV ≈ $1.0147M, MTM $684.66). `npx tsx src/once.ts` is the repeatable verification.
- [x] create_manager on-chain: digest `G1YRskHYLjG63xedaBemwQmkpAhhLz3kc2jG9sYDvhk1`, **PredictManager `0x9700c16e83ed6c0fe453d27cd135169b522918e9a789e92644842a31d7dd0bfa`** (saved to chain/.env).
- [ ] codegen bindings from predict-testnet-4-16 (in progress — first runs hung, retrying with stdin redirect)
- Deviations: ① no local Postgres on this machine -> Prisma on **SQLite** for dev, provider flips to Postgres in deployed shared runtime (schema uses portable String/BigInt types only). ② chain reads/writes now use Sui gRPC/GraphQL client APIs instead of JSON-RPC. ③ pnpm needs explicit `https_proxy=http://127.0.0.1:7890` env on this machine.
- dUSDC form submitted (owner), awaiting TG confirmation. Recipient = **funny-euclase `0xcdd7110b136c2448b1ec803308a55c5dc404ccc4bef94b017bf1d0ed6c5c6731`** (same local keystore — can sign). Pre-funded 0.2 SUI gas (tx `Bigy4XoNPfvbRNLSe4E2w6fwCwufFZBV49kCUCpyeppw`); arrival watcher polling every 5min → on arrival sweep dUSDC to updown-dev.
