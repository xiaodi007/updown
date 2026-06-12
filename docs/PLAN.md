# UpDown — 当前完成情况 + D4-D8 修订计划

## Context

D1-D4 主链路已经推进到真实用户下注：核心定价、indexer/audit、api、web Bet 页、zkLogin、后端 gas sponsorship、真实 mint、以及本次用户仓位链上聚合对账均已完成。接下来重点从"能下注"转到"自动到账、LP、Status、部署和提交材料"。

## 一、当前完成情况

| 项 | 状态 | 证据 |
|---|---|---|
| core 引擎 | ✅ | SVI + quote decomposition + tiered expensive thresholds；`pnpm -r typecheck` 通过 |
| indexer/audit | ✅ | `QuoteAudit.passId` 同批 UP/DOWN 配对；spot/SVI/vault 快照持续写入 |
| api :8787 | ✅ | `/market/current`、`/vault/summary`、`/audit/recent`、sponsor/faucet、用户 context/positions |
| web Bet 页 | ✅ | 真数据、zkLogin、下注签名流、链上优先仓位列表；浏览器预览控制台无 error |
| 钱包 + gas | ✅ | Google zkLogin + 后端 gas-owner sponsorship；move-call allowlist + gas 队列 |
| 真实下注闭环 | ✅ | `0xada10433…5734` 完成真实下注；两笔同市场 UP mint 聚合为一条 redeemed 仓位 |
| 链上仓位对账 | ✅ | `/user/:address/positions?fresh=1` 返回 `cost=6819864` / `quantity=10000000` / `status=redeemed` |
| keeper 自动到账 | ✅ | AppUser 注册表 + 10s 扫描 + `redeem_permissionless` + KeeperRedeem 台账；e2e 见 build-log D4-4 |
| 当前工作树 | ⚠️ | D6-D8 提交前实现批次进行中：Status/API + Fly/Walrus 配置 + README/runbook 待最终验证/提交 |

## 二、本批接口与行为更新

- **Public API 新增**：`GET /user/:address/positions?fresh=1`，按该 owner 的所有 managers 读取 `/positions/summary`，再按 market key 聚合。
- **Existing API 更新**：`GET /user/:address/context` 现在大小写无关匹配 `owner/sender`，并按 `checkpoint_timestamp_ms` 选择最新 manager。
- **前端下注防重**：确认按钮点击后立刻进入 busy；本地 `updown:bets:v1` 按 digest 去重，同一 market 聚合展示。
- **链上真实展示**：新 fill 读取 `PositionMinted.cost/quantity`；下方仓位列表优先显示链上聚合的 `open/redeemed/settling` 状态，本地记录仅作为 predict-server 延迟兜底。

## 三、当前发现与约束

- **多 manager 是真实状态**：同一 owner 可能多次创建 `PredictManager`；读侧不能假设一人一个 manager。
- **多 fill 聚合为一仓位**：重复-looking UI 可能对应链上多笔 fill；产品语义是聚合展示，不隐藏真实交易。
- **keeper 竞争已实证**：第三方可能先赎回；我们要检测到账并展示"已到账"，而不是只追求抢跑成功。
- **运行时约束**：本机默认 Node 18.16 无法跑 Fastify 5；api/worker 本地和部署统一用 Node 20+。

## 四、D4-D8 修订待办

**D4（6-13）— 下注闭环 + keeper（最重的一天）**
1. ✅ 修概率配对（passId）+ expensive 分层阈值（core 覆盖、live 验证）
2. ✅ 钱包层落地：Google zkLogin + 后端 gas-owner 代付（allowlist + dual-sig submit）
3. ✅ Bet 按钮 → 真签名：chips → ensure manager/deposit/mint → 本地 + 链上聚合仓位卡
4. ✅ keeper：AppUser 注册表 → 结算 oracle 赢面扫描 → `redeem_permissionless`（逐仓位、失败隔离）→ KeeperRedeem 台账（redeemed/raced/error）
5. ✅ 验证：首单真链路通过；keeper e2e 双边对冲单已触发（结算后自动到账/raced 结果见 build-log D4-4）

**D5（6-14，提前于 6-13 完成）— Be the House**
1. ✅ core: `vaultRisk.ts` —— 亏本概率 Monte Carlo（bootstrap 金库自身份额净值已实现收益，`sampleDays` 诚实标注）+ ±5σ 压测函数化；新增 10 测试
2. ✅ api: 扩展 `/vault/summary`（risk + flows，流水透传 server `/vault/performance`，60s cache）
3. ✅ web: `/lp` 页（一句话 + 4 数字卡 + ±5σ 压测句 + supply/withdraw 面板 + track record sparkline）；allowlist 放行 supply/withdraw/TransferObjects
4. ✅ 验证：直签 + sponsor 流双路 e2e 存→取（往返损耗 1 µunit）；403 负例仍通过；亮/暗截图 console 零错误

**D6（6-15）— Status 页 + 打磨 pass**
1. ✅ Status 页四块：NAV mirror、fair-vs-ask 偏离、管线落后度（server `/status` 透传）、keeper/cases/anomaly log
2. ✅ 打磨 pass：Status/LP/Bet footer 串联；quote hover 明细；skeleton/degraded/empty states；数字 letter-spacing 归零
3. ✅ 真实战绩案例模块：D2 mint/结算/被抢兑付、D4 zkLogin 仓位聚合、keeper raced/redeemed 语义
4. ⏳ 验证：停 indexer → 按钮安静置灰；暗/亮双模式手机截图对照表

**D7（6-16~17，留一天缓冲）— 部署 + 提交材料**
1. ✅ repo-ready：Fly api + worker 配置、Node 22 Dockerfile、release `db:push`、Postgres provider；⏳ live deploy 待 Fly secrets/账号执行
2. ✅ repo-ready：web `output: "export"` + Walrus deploy script；CORS 支持 `CORS_ORIGINS` 收紧到 Walrus 域；⏳ live Walrus URL 待发布
3. ✅ README（B 壳 A 核叙事 + 架构图 + 引擎文档 + 验证命令）+ `docs/SUBMISSION.md` runbook
4. ⏳ 90 秒 demo 视频；预充值 3-5 个评审钱包（每个 50 dUSDC + 0.1 SUI）
5. ⏳ 验证：陌生设备公网跑完首单 + LP 存取

**D8（6-18~19）— 彩排 + 提交（截止 6-20 16:00 UTC，提前 ≥24h）**
1. ⏳ 全流程彩排（全新 Google 账号路径）；DeepSurge 表单（demo URL/repo/描述/视频）全填
2. ⏳ TG 群发项目链接；提交确认截图归档 sui-research/overflow2026/
3. 缓冲日处理 testnet 重部署等黑天鹅（合约 ID 配置化已就绪，重部署 = 重跑 codegen 半天）

## 五、风险登记簿（带状态）

| 风险 | 状态 |
|---|---|
| testnet 合约中途重部署 | 开放——盯 Predict TG；ID 全配置化 ✓ |
| zkLogin/Enoki 配置坑 | 已绕开——使用后端 gas-owner sponsorship；仍保留预充值 keypair 降级路径 |
| 竞争 keeper 抢兑付 | **已实证**——产品语义改为"到账检测+推送"，竞速是加分不是依赖 ✓ |
| 多 manager 导致读错账户 | 已修——按 owner/sender 聚合 managers，context 选最新 |
| 链上多 fill 显示重复 | 已修——按 market key 聚合 positions；本地只做延迟兜底 |
| 概率配对漂移 | 已修——QuoteAudit passId 完整批次配对 |
| expensive 误报率 64% | 已修——time-to-expiry 分层阈值 |
| Node 18 跑 API 失败 | 开放——api/worker 统一 Node 20+ |

## 验证总则

每日 ✅ 项即验收口径；最终口径 = PRODUCT.md 的 floor：下注端到端 + 三句真数据 + LP 存取 + 自动到账（含被抢场景）+ 公网可访问。
