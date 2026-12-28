# 分层验证栈与“架构—产品”量化度量规程

本文把 KATANAview 的形式化保障、依赖拓扑门禁、运行期轨迹校验与产品使用质量/交易执行质量度量统一为五层闭环（L0–L4），与[边界与不变量](boundaries.md)、[隐式状态机清单](state-machines.md)、[不变量清单](../agents/invariants.md)、[用户流程](../product/journeys.md)、[机构能力对齐表](../parity/institutional.md)以及[架构与 Issue 收敛审计](architecture-and-issue-convergence-audit.md)配套执行。

## 1. 显式作用域验证栈（Explicit-Scope Verification Stack）

每一类验证器必须明确声明“能证明什么、不能证明什么”，防止把内部门禁全绿误认为外部产品无缺陷：

| 层级 | 验证手段与脚本 | 能保证什么（构造即正确边界） | 不能保证什么（溢出边界） |
|---|---|---|---|
| **L0 形式协议与状态机** | `pnpm lint:specs`（`specs/order-reports`、`specs/rfq-lifecycle`、`specs/execution-gateway`、`specs/venue-reconciliation` 的 `.ok.cfg` / `.bad.cfg` 双配置反例检查）+ `@katanaview/rfq-core` 的 `verifyOrderReportTrace` / `verifyRfqLifecycleTrace` / `verifyExecutionGatewayTrace` / `verifyVenueReconciliationTrace` | 模型内的并发安全不变量（回报单调不回退、RFQ 单次成交/未过期/未锁/权限未漂移、交易锁与不可读存储 fail-closed、有持仓或挂单禁切保证金模式、Agent 未篡改人工批准） | 抽象层遗漏的真实网络异常、代码偏离模型时未接入 trace 回放、契约中根本未写的业务需求 |
| **L1 架构拓扑与耦合** | `pnpm lint:structure`（`.dependency-cruiser.cjs` 40+ 条规则，已知例外清零至 `0`）+ `pnpm lint:arch-fitness`（`scripts/check-arch-fitness.mjs` + `scripts/arch-fitness-baseline.json`）+ `pnpm lint:ratchet`（`safe-json.ts` 收口后 `rawJsonParse` 158→130）+ `pnpm lint:contracts`（`contracts/json-schema/` 多语言 SSoT） | 包级与文件级运行时零循环、前端不可直引执行包与服务包、风控与场所只经唯一 Gateway、`src/` 深度 3 双向依赖与 `ICD` 耦合密度单调不退化 | 网关内部风控规则本身的完备性 |
| **L2 通信契约与交付性能** | `@katanaview/market/wire` + Zod 子路径契约、`pnpm lint:first-screen`（`scripts/first-screen-budget.json`）、双时态 `asOf` vs `availableAt` | 协议字段类型安全、零 `node:*` 污染、首屏 gzip 体积不超预算 | 实盘高波动下的尾部延迟分位（需合成基准与实测遥测） |
| **L3 使用质量（Quality in Use）** | `pnpm test:journeys`（12 条端到端旅程）、`pnpm test:visual`（pixelgate）、`check-typography` / `check-shape` + `@katanaview/rfq-core` 的 `evaluateProductQualityScorecard` | 视觉排版刻度、按钮外形与核心页面旅程不回归 | 交易员主观认知负荷（`NASA-TLX`）、可用性（`SUS`）与 Agent 过度信任校准（必须靠受控用户评测与真实遥测） |
| **L4 金融执行与产品结果** | `pnpm parity:check` + `pnpm audit:metrics` + `@katanaview/rfq-core` 的 `evaluateMultiBenchmarkTcaCage` | 机构功能对齐可追踪；多基准 TCA 牢笼联合度量 IS（中位数/IQR/p95 尾部）、成交后价格反转、VWAP 偏离与未成交机会成本，自动告警单指标博弈 | 缺乏实盘或真实回放样本时一律显示 `unmeasured` / `—`（严禁伪造 0） |

## 2. 研发协作防漏机制

1. **对话到契约闸门（Conversation-to-Contract Gate）**：长对话上下文不能充当工程契约；跨层接口、状态机和风控阈值变更必须先落地为 Schema / TLA+ / ADR 契约文件再实现。
2. **独立性验证与注意力评审分离**：
   - **独立性验证**：测试与反例用例只依据编译后的契约和规格编写，避免与实现共享盲区。
   - **注意力评审**：PR 必须携带“证据包（Evidence Bundle）”，显式写出已验证范围、未测盲区、保持的不变量与剩余风险，让评审把注意力集中在“契约之外遗漏的业务逻辑”。
3. **无实测不填零**：遵循[不变量清单](../agents/invariants.md)，`pnpm audit:metrics` 与 `evaluateProductQualityScorecard` 对未采集的 L2/L3/L4 指标一律输出 `unmeasured` 与原因说明，直至接入真实基准或遥测队列。

## 3. 常用命令

```bash
pnpm lint:specs          # L0：运行全部 TLA+ .ok.cfg / .bad.cfg 双配置模型检验
pnpm lint:arch-fitness   # L1：检查包/文件运行时循环、目录双向依赖天花板与 ICD 下限
pnpm lint:ratchet        # L1：检查类型逃生舱、lint 抑制、raw JSON.parse 与 >500 LOC 文件棘轮
pnpm lint:contracts      # L1/L2：校验 TS / Python QMT / Rust Replay / MCP 多语言 JSON Schema 契约
pnpm test:qmt-bridge     # L2：运行 Python QMT 桥单测与实时合约一致性测试
pnpm audit:metrics       # L0-L4：输出统一工程与产品量化记分卡（支持 --json）
```
