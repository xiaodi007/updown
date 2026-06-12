# DeepBook Predict — Integration Handbook (verified 2026-06-12)

> Source: `predict-testnet-4-16` branch README + source tree + docs.sui.io + live probes. Full research archive: `~/code/work/sui-research/tech/deepbook-predict.md`.

## Current testnet targets (⚠️ ALL IDs change at mainnet — keep in config, never hardcode)

```
PREDICT_SERVER = https://predict-server.testnet.mystenlabs.com
PREDICT_PACKAGE = 0xf5ea2b3749c65d6e56507cc35388719aadb28f9cab873696a2f8687f5c785138
PREDICT_OBJECT  = 0xc8736204d12f0a7277c86388a68bf8a194b0a14c5538ad13f22cbd8e2a38028a
DUSDC_TYPE      = e95040085976bfd54a1a07225cd46c8a2b4e8e2b6732f140a0fc49850ba73e1a::dusdc::DUSDC
```

dUSDC faucet: form https://tally.so/r/Xx102L (granted 200 dUSDC in <1h, 2026-06-12). Track TG: https://t.me/+bZTS2KvwIBQyOGZl
**dUSDC decimals = 6** per on-chain CoinMetadata `0xf3000d…` ("DeepBook USDC"). Wallets without metadata may show raw units (e.g. `200000000` = 200.00). Display formatting flows through `chainConfig.dusdcDecimals` (env `DUSDC_DECIMALS`), so a single var flips it if any surface ever disagrees.

## Object model (one paragraph)

`Predict` = shared protocol root (vault balances, pricing/risk config, strike grids, PLP treasury). `PredictManager` = per-user account holding quote balances + position/range quantities (**positions are internal balances, NOT NFTs**). `OracleSVI` = per (asset, expiry) market state: spot, forward, SVI params, lifecycle, settlement price. `PLP` = LP share token. Vault always takes the other side.
✅ Verified on-chain 2026-06-12 (mint tx `DQYNUs…` BalanceEvent): **PredictManager wraps an inner DeepBook `BalanceManager`** (inner id differs from manager id — don't conflate them when parsing balance events).

## Official 3-path integration model (README)

1. **predict-server** for lists/history/portfolio/vault rendering.
2. **Checkpoint/event streaming** for second-level oracle freshness. Events (filter by package): `oracle::OraclePricesUpdated`, `oracle::OracleSVIUpdated`, `oracle::OracleSettled`, `oracle::OracleActivated`.
3. **Direct object reads** right before/after wallet flows.
PTB building: use `@mysten/codegen` typed bindings. Entry points: `predict::create_manager / mint / redeem / mint_range / redeem_range / supply / withdraw`; deposits via `predict_manager::deposit`. Read-side quote sim: `get_trade_amounts` / `get_range_trade_amounts` (devInspect).

## predict-server endpoints (all verified live or README-documented)

State: `/status` (self-reports checkpoint/time lag per pipeline!) · `/predicts/:id/state` · `/predicts/:id/oracles` · `/oracles/:id/state` · `/oracles/:id/ask-bounds` · `/predicts/:id/quote-assets`
Vault: `/predicts/:id/vault/summary` (fields incl. `vault_balance, vault_value, total_mtm, total_max_payout, available_liquidity, available_withdrawal, plp_total_supply`) · `/predicts/:id/vault/performance?range=ALL`
Accounts: `/managers` · `/managers/:id/summary` · `/managers/:id/positions/summary` · `/managers/:id/pnl?range=ALL`
History: `/oracles/:id/prices[/latest]` · **`/oracles/:id/svi[/latest]`** · `/positions/minted` · `/positions/redeemed` · `/ranges/minted|redeemed` · `/lp/supplies|withdrawals` · `/trades/:oracle_id`

Gotchas: responses are SLOW (seconds); bare `/oracles` is >700KB unpaginated (every 15-min BTC oracle since 2026-05-05; fields: `predict_id, oracle_id, oracle_cap_id, underlying_asset, expiry, min_strike, tick_size, status, activated_at, settlement_price, settled_at, created_checkpoint`). → mirror into local Postgres, never render from server directly.

## User portfolio read model

Managers are shared objects, and a single owner may create more than one `PredictManager` if account setup is retried while predict-server is lagging. Never assume one owner = one manager. For user context, scan `/managers`, match `owner` or `sender` case-insensitively, sort by `checkpoint_timestamp_ms` descending, and use the newest manager for new writes. For display, read every matched `/managers/:id/positions/summary`, then aggregate by `(oracle_id, expiry, strike, is_up)`. Multiple fills in the same market are one user-facing position; local web storage is only a lag fallback until predict-server catches up.

## Keeper scan

Unredeemed = `/positions/minted` − `/positions/redeemed` (and `/ranges/*`) joined on settled oracles → batch `predict::redeem_permissionless` in one PTB; payout goes to owner's manager. Current contracts have no protocol-level keeper tip, so for UpDown this is primarily a UX feature: win the race when possible, otherwise detect third-party redemption and still show "already paid".

## Module tree (branch, post-June refactor)

`sources/`: oracle.move (12.6K), oracle_config.move (per-asset expiry/fee config), predict.move (30.7K), predict_manager.move (5K), registry.move, `vault/{vault,plp}.move`, `config/{pricing,risk,treasury}_config.move`, `market_key/{market_key,range_key}.move`, `helper/{constants,i64,math,rate_limiter,strike_matrix(23.7K!)}.move`.

## Official simulation harness

`packages/predict/simulations/` in the repo: `run.sh` spins a localnet → `runs/<id>/artifacts/results.json` (schema results_v2: per-action gas/latency + per-mint detail) → `visualize.py` charts. It is gas/latency-level, NOT PnL — cite it, build PnL stress ourselves.

## Known risks

- Contracts WILL change before mainnet (docs red-banner); testnet may redeploy mid-hackathon → config IDs, prefer events/indexer over struct layouts, watch the TG.
- deepbook-sandbox has NO predict support yet — don't depend on it.
