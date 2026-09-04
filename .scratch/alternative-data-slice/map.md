# Alternative Data Slice map

## 权威与范围

- 用户确认的第一个 change：新闻 + 情绪 + OHLC 另类数据切片。
- 既有 PokieTicker R1 `openspec/changes/pokie-ticker-news-analysis` 保持不变，本 change 为后续 change。
- 领域词汇遵循 `CONTEXT.md`：交易品种、行情连接、运行证据；本切片仅分析，不创建交易账户或执行路径。

## 当前事实

- `lib/market-data.ts` 有 `INITIAL_NEWS` 与确定性 `generateCandles`，但新闻仅有本地时间字符串，K 线默认使用 `Date.now()`。
- `lib/news-analysis.ts` 通过 candleIndex 映射事件，并生成非稳定 generatedAt；不满足固定 asOf 事件研究。
- 现有 API 风格为 Next `route.ts` + Vitest，错误使用 400，响应 `no-store`。
- 未发现独立的另类数据 snapshot 持久化模型；新 snapshot 仅进程内内存，不能声称外部验证或持久化。

## 目标证据

- `types/alternative-data.ts` 正式 schema 与边界。
- `lib/alternative-data-slice.ts` 纯函数 provider/filter/quality/aggregation/returns/snapshot。
- `app/api/alternative-data/slices/route.ts`、`snapshots/route.ts` HTTP 契约。
- `lib/alternative-data-slice.test.ts` 与 API tests 覆盖 UTC/asOf、时间对齐、过滤、质量、horizon、roundtrip、provenance。

## 决策缺口 / 不做项

- 真实 provider、许可/entitlement、全文新闻、实时推送、ML forecast、回测评估、交易信号与订单执行均不在本 change。
- 真实 provider 接入前必须另建 change，明确 source rights、revision feed、迟到事件策略和外部运行证据存储。

## 验收回执

- OpenSpec `openspec validate alternative-data-slice` — valid。
- `pnpm exec vitest run lib/alternative-data-slice.test.ts app/api/alternative-data/slices/route.test.ts app/api/alternative-data/snapshots/route.test.ts lib/news-analysis.test.ts app/api/news-analysis/route.test.ts` — 5 files / 18 tests passed；既有 API 兼容。
- `pnpm exec vitest run lib/alternative-data-slice.test.ts app/api/alternative-data/slices/route.test.ts app/api/alternative-data/snapshots/route.test.ts` — 3 files / 11 tests passed。
- `pnpm exec tsc --noEmit --pretty false`（修复 parse arg mismatch 后）— 本 change 不再产生错误；剩余错误仅为并行工作树：`components/terminal/panels/screener.tsx` 未定义 `sourceQuotes` 及其连带隐式 any（当前 diff 删除该既有变量），`lib/use-binance-l2.test.tsx` 缺失导出/props 不匹配。
- `git show HEAD:components/terminal/panels/screener.tsx | findstr /n sourceQuotes` — HEAD 已存在 `const sourceQuotes = isLiveMode ? allQuotes! : quotes`（line 139），故 sourceQuotes 为既有逻辑，非本 slice change 引入；未修改 screener。

## 最终验证（合并工作树）

- 完整首 change 聚焦：`pnpm exec vitest run lib/alternative-data-slice.test.ts app/api/alternative-data/slices/route.test.ts app/api/alternative-data/snapshots/route.test.ts lib/news-analysis.test.ts app/api/news-analysis/route.test.ts components/terminal/alternative-data-context.test.ts components/terminal/news-feed.test.ts` — 7 files / 28 tests passed。仓内未找到独立 `price-chart` test 文件。
- `pnpm test` — 60 files 中 59 passed；唯一失败为 `lib/use-binance-l2.test.tsx` 12 tests，报缺失 Binance exports / `useBinanceL2` 返回值与 SourceStatusBar 相关既有合并工作，不涉及本 change。
- `pnpm build` — 编译成功后 TypeScript 阶段阻断于同一既有 `components/terminal/panels/screener.tsx` 的 `sourceQuotes` 未定义/隐式 any 与 `lib/use-binance-l2.test.tsx` 缺失导出/props；未出现本 change 错误。
- `openspec validate alternative-data-slice` — valid。
- 实际 Next API smoke 使用合并工作树已有 `http://localhost:3102` 服务（尝试启动专用 3103 时被现有 `.next` dev lock 拒绝，准确记录，未强杀他人进程）。固定 plan/asOf 请求结果：slice POST `200`，snapshot POST `201`，snapshot GET `200`；`clock.asOf=2025-01-03T12:00:00.000Z`、`stepSec=300`、`candleCount=120`、markers=4、eventReturns=4、quality.status=`partial`、provenance.sourceMode=`FIXTURE PLAYBACK`、resultHash=`021e30f2`，GET 恢复 hash 同为 `021e30f2`。浏览器 smoke tab 已释放；专用启动尝试均已退出。

## Feed metadata hardening

- `EventObservation` 保留兼容旧 provider 的可选输入字段，并由 slice normalization 补齐 `observedAt`（UTC）、`sequence`、`cursor`、`freshnessSec`；slice 输出使用 `NormalizedEventObservation`，这些字段参与 resultHash 与 snapshot。
- fixture provider 填充稳定 observation clock/cursor/freshness；`lib/alternative-data-verification.ts` 的 live-like envelope 映射不再丢弃这些字段。
- 引擎拒绝负/非有限 freshness，检测 sequence 重复、gap、倒序并将 `sequenceGaps`、`sequenceDuplicates`、`sequenceInvalid`、`freshnessInvalid` 与质量 flags 一并返回。
- 新增 `lib/alternative-data-slice.test.ts` 与 `lib/alternative-data-verification.test.ts` 对 normalization、质量诊断及 snapshot 保留字段的行为证据。

## Feed metadata hardening verification

- `pnpm exec vitest run lib/alternative-data-slice.test.ts lib/alternative-data-verification.test.ts app/api/alternative-data/slices/route.test.ts app/api/alternative-data/snapshots/route.test.ts lib/news-analysis.test.ts app/api/news-analysis/route.test.ts components/terminal/alternative-data-context.test.ts components/terminal/news-feed.test.ts` — 8 files / 31 tests passed。
- `pnpm exec tsc --noEmit --pretty false` — 无本次 metadata hardening 错误；剩余为既有并行工作树 `components/terminal/panels/screener.tsx` sourceQuotes/implicit-any、`lib/use-binance-l2.test.tsx` 缺失导出与 props，以及 `scripts/verify-alternative-data.test.ts` mock fetch 返回值缺少 Response 字段。
- `openspec validate alternative-data-slice` — valid。

## OpenCLI 可选桥接（当前 change）

- 本机没有 `opencliadmin`；只有 PATH 中的 `opencli` 1.8.6（npm 包 `@jackwener/opencli`）。
- `scripts/opencli-alternative-data.mjs` 只读桥接固定 allowlist：`sinafinance news`、`binance klines`；argv 数组、`shell:false`、timeout/output cap、JSON-only。
- 规范化要求实体、UTC event/available/effective/asOf、每条 sequence/cursor/freshness、source/provider/dataset、接受的 ToS URL 与 OHLC invariant；任一缺失均 fail/unavailable。
- 输出 canonical `alternative-data.provider-envelope.v1`，sourceMode 固定 `OFFLINE PROVIDER`，可交给 `validateShadowEnvelope`，不写库、不替换 fixture、不接交易、不把 OpenCLI 或 synthetic 标 LIVE。
- `pnpm verify:alternative-data:opencli` 未配置 bin/source/ToS 时 exit 0 `status=unavailable`；真实生产阻断为 source rights、ToS、稳定 JSON schema 与凭据。
## T4 收束

- 读回 `types/alternative-data.ts`、`lib/alternative-data-slice.ts`（normalization 主路径）与 `lib/alternative-data-verification.test.ts`；兼容策略保持：EventObservation metadata 输入字段可选，slice 输出为 required `NormalizedEventObservation`，live-like envelope 的 observedAt/sequence/cursor/freshnessSec 明确映射保留。
- `pnpm exec vitest run lib/alternative-data-slice.test.ts lib/alternative-data-verification.test.ts app/api/alternative-data/slices/route.test.ts app/api/alternative-data/snapshots/route.test.ts lib/news-analysis.test.ts app/api/news-analysis/route.test.ts components/terminal/alternative-data-context.test.ts components/terminal/news-feed.test.ts` — 8 files / 31 tests passed。
