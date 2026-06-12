# UpDown — 验收报告 + 固化 + D4-D8 修订计划（2026-06-12 晚）

## Context

D1-D3 核心在一个日历日内完成（领先原计划约两天）。本计划三件事：① 验收已交付物（只读体检已做）；② 固化（git 首次提交 + 文档刷新 + 补缺的工程卫生）；③ 修订 D4-D8 待办（吸收今天的实战发现：竞争 keeper、无协议小费、概率配对 bug、64% expensive 率）。

## 一、验收结果（2026-06-12 晚体检）

| 项 | 状态 | 证据 |
|---|---|---|
| indexer 守护进程 | ✅ 运行中 | 3,822 oracles / 846 SVI / 588 spot / **150 审计行** / 141 vault 快照 |
| api :8787 | ✅ 健康 | /market/current 新鲜（stale=false），up+down ask=100.8%（合理 overround） |
| web Bet 页 | ✅ 预览验收过 | 截图两轮、控制台零错误、真数据渲染 |
| core 引擎 | ✅ | 16/16 vitest；公允价落协议 bid/ask 夹缝（实弹对账） |
| 真钱闭环 | ✅ | mint×2 → 结算 → 赔付对账分毫不差（manager 47.527853） |
| 链上资产 | ✅ | updown-dev：~2.8 SUI + 150 dUSDC 钱包 + 47.5 manager 内 |
| **git** | ❌ **零提交** | 全部 untracked——固化的最大缺口 |

数据洞察：150 条审计行里 **96 条（64%）触发 expensive**——静态 150bps 阈值对临期市场过紧（临期点差天然加宽），需改为"按剩余时间分层的阈值"，否则用户保护提示会狼来了。

## 二、固化清单（本计划第一批执行项）

1. **git 卫生 + 首次提交**：
   - `.gitignore` 补 `vendor/`（MystenLabs 克隆 ~几百 MB，不入库）+ 补 `ops/fetch-vendor.sh`（一条 git clone 命令固化获取方式）
   - 补 `packages/chain/.env.example`（含 PREDICT_MANAGER 字段说明，不含真值）
   - 首次 commit（约 8 个顶层路径；信息："updown D1-D3: engine + indexer + api + web skeleton"）
2. **文档刷新**：docs/PLAN.md 用本文件替换（旧版日历已过时）；build-log 补"验收"小节；PRODUCT.md 补"expensive 阈值分层"决定。
3. **本地常驻**：`ops/dev-up.sh`（一键拉起 indexer+api+web，nohup + pid 文件 + tail 提示）——当前进程挂在会话上，重启即死。
4. **PWA 基础件**：web `manifest.json` + 图标占位（D7 Walrus Sites 需要，顺手在固化批做掉）。

## 三、遗漏检查发现的缺口（已纳入下方 D4-D8）

- **概率配对 bug**：/market/current 取"各自最新"的 UP/DOWN 行，可能跨审计批次（forward 不同）→ 概率和漂移。修法：QuoteAudit 加 `passId`（同批次同 id），api 按完整批次取。
- **expensive 阈值**：静态 150bps → 按 time-to-expiry 分层（如 >10min:150bps；5-10min:300bps；<5min:600bps），core `assessQuote` 加参数。
- **zkLogin gas 来源未决**：Enoki 只开了 ZKLOGIN 没开 Sponsored Transactions。两条路：A) 用户去 Enoki 后台开启 sponsorship + 建 private key（5 分钟，首选）；B) 后端 gas-owner 代付（`tx.setGasOwner` 双签，半天工作量，无外部依赖）。D4 开工时定。
- **keeper 必须事件驱动**：竞争 keeper 已实证存在；轮询必输。方案：1-2s `queryEvents`（OracleSettled）轮询起步，gRPC 流做加分项；**输了竞速也要赢体验**——检测到第三方代领入账时同样推送"已到账"。
- **守护进程持久性**（见固化清单 3）。
- web 的 `@updown/core` 依赖已声明但页面暂未实际 import（fmtUnits 本地实现了）——D4 签名流会真正用上（formatUnits/decompose），届时需验证 Next 对 workspace 包的转译（必要时 next.config `transpilePackages`）。

## 四、D4-D8 修订待办

**D4（6-13）— 下注闭环 + keeper（最重的一天）**
1. 修概率配对（passId）+ expensive 分层阈值（core 测试补 4 条）
2. 钱包层决策落地（Enoki sponsorship 或后端代付）→ zkLogin spike（≤1 天硬预算，18:00 降级预充值 keypair，流程不变）
3. Bet 按钮 → 真签名：金额 chips（10/50/100）→ PTB（首次自动 create_manager + deposit）→ mint → 仓位卡（倒计时/状态/结算结果）
4. keeper 服务：OracleSettled 事件循环 → 扫本 app 用户未兑付仓位 → 批量 redeem_permissionless → 入账推送（含第三方抢先场景）
5. ✅ 验证：手机浏览器全新会话 10 秒首单；结算后无操作收到"已到账"

**D5（6-14）— Be the House**
1. core: PLP 亏本概率 Monte Carlo（按近 7 天已实现波动重采样）+ ±5σ 压测函数化
2. api: /vault/honest（4 个诚实数字 + 近期池子真实赚亏流水，从 lp_flows/vault 快照导出）
3. web: LP 页（一句话 + 4 数字 + 流水 + supply/withdraw 签名流）
4. ✅ 验证：存→取 e2e；数字与 /vault/summary 对账

**D6（6-15）— Status 页 + 打磨 pass**
1. Status 页四块：server↔链上 NAV 互核曲线、fair-vs-ask 偏离分布（150 行数据已在攒）、管线落后度（server /status 透传）、异常日志
2. DESIGN.md 检查表逐条过：核验点 hover 详情、暗模式截图、骨架屏、动效（结算脉冲）、空态文案
3. 把 6-12 的真实战绩做成 Status 页"案例"模块（我们自己的 mint/结算/被抢兑付链上链接）——评审叙事素材
4. ✅ 验证：停 indexer → 按钮安静置灰；暗/亮双模式手机截图对照表

**D7（6-16~17，留一天缓冲）— 部署 + 提交材料**
1. fly.io：api + worker 两 app + managed postgres；Prisma provider 切换 + 数据迁移脚本（sqlite→pg 重新同步即可，不搬历史）
2. web 静态导出 → Walrus Sites；NEXT_PUBLIC_API_URL 指 fly 域名；CORS 收紧到 walrus 域
3. README（B 壳 A 核叙事 + 架构图 + 引擎文档 + 真实战绩）；±5σ 压测报告 + 引用官方 simulations harness
4. 90 秒 demo 视频；预充值 3-5 个评审钱包（每个 50 dUSDC + 0.1 SUI）
5. ✅ 验证：陌生设备公网跑完首单 + LP 存取
**
D8（6-18~19）— 彩排 + 提交（截止 6-20 16:00 UTC，提前 ≥24h）**
1. 全流程彩排（全新 Google 账号路径）；DeepSurge 表单（demo URL/repo/描述/视频）全填
2. TG 群发项目链接；提交确认截图归档 sui-research/overflow2026/
3. 缓冲日处理 testnet 重部署等黑天鹅（合约 ID 配置化已就绪，重部署 = 重跑 codegen 半天）

## 五、风险登记簿（带状态）

| 风险 | 状态 |
|---|---|
| testnet 合约中途重部署 | 开放——盯 Predict TG；ID 全配置化 ✓ |
| zkLogin/Enoki 配置坑 | 开放——降级路径已备（预充值 keypair） |
| 竞争 keeper 抢兑付 | **已实证**——产品语义改为"到账检测+推送"，竞速是加分不是依赖 ✓ |
| 概率配对漂移 | 已定位，D4 首项修 |
| expensive 误报率 64% | 已定位，D4 分层阈值修 |
| 守护进程随会话死 | 固化批 ops/dev-up.sh 解决 |

## 验证总则

每日 ✅ 项即验收口径；最终口径 = PRODUCT.md 的 floor：下注端到端 + 三句真数据 + LP 存取 + 自动到账（含被抢场景）+ 公网可访问。
