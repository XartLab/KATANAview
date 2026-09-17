# ADR-0002：agent-first 终端——agent 是一等客户端，GUI 是投影

- **状态**：**已接受**（用户 2026-09-17 裁定；原话见 Context）
- **日期**：2026-09-17
- **相关**：ADR-0001（Web 唯一运行时）、台账 D-010（同一 Alice 架构）、`CONTEXT.md`（领域词汇）、
  `docs/agent-first/L1-verbs.md`、`docs/agent-first/L0-state.schema.json`

## Context

用户原话（2026-09-17）：

> 所以为什么我们一直做不好这个终端？因为它不是设计给 Agent 用的，而是 Agent 通过它跟人去交互。
>
> 我建议要把这一块再细化，然后对齐颗粒度，因为这个肯定是不对的。
>
> 这个思路没有什么参考项目，因为我这半年了也没有看到一个比较好用的给 Agent 用的量化工作台。

### 实测：今天的终端只认人的输入

| 四步落到产品上 | 现状 | 证据 |
|---|---|---|
| 看懂（读终端状态） | 不可能 | 工作区 / 面板实例 / 联动组状态**只存在浏览器 `localStorage`**（`components/terminal/terminal.tsx:239-345`） |
| 调用（操作终端） | 控制面为零 | 19 条 HTTP 路由全是数据面（`aquote` / `atrade` / `klines` / `news-analysis` / `account` / `trading/orders`…），无一条能开面板、切品种、切工作区 |
| 组合（拼工作区） | 只在代码里 | `WORKSPACE_TEMPLATES` 是 TS 常量，运行时无 API 组合或应用 |
| 修改（改运行中的终端） | 不可能 | `command-registry` 8 条动词只在页面内可调；无 MCP、无 CLI |

后果：agent 要用终端只能**假装成人**去驱动浏览器（本日验证一个滚轮手势的代价 = Chrome + 扩展授权 +
CDP + OS 输入 + 两轮返工）。每加一个功能，agent 侧都要再造一遍"假装成人"的通路，永远做不完。

### 颗粒度错在哪

现在的操作单位是 **GUI 手势**（点、拖、滚轮、切 tab）；agent 需要的单位是**语义动作**
（把主组切到某交易品种、开一个面板实例绑到联动组、应用模板）。这一层在系统里**没有名字**，
所以 agent 无从调用，人也无法把它交给 agent。

## Decision

1. **agent 是一等客户端，GUI 是给人看的投影。** 终端 = 状态（L0）+ 动词（L1）+ 流程（L2）+ 证据（L3）。
2. **颗粒度契约**固定为四层，定义在本仓：
   - **L0 状态原子**：`docs/agent-first/L0-state.schema.json`，字段名 = `CONTEXT.md` 词条
   - **L1 动词**：`docs/agent-first/L1-verbs.md`，每条带参数、前置/后置断言、对应 GUI 手势、`trading` 标记
   - **L2 流程**：动词序列 + 状态条件；载体借 OpenAlice Workspace issue 的文件契约（待 W0 选型确认）
   - **L3 证据**：每个动词返回 L0 状态 diff + 可选截图 + 会话签名（借 OpenAlice provenance 形状）
3. **四条对齐规则**（违反即 bug）：
   - 一个 GUI 手势 ↔ **恰好一个** L1 动词，GUI 必须经同一动词实现，**不允许只有点击能到的路径**
   - 每个 L1 动词带机器可判的前置 / 后置 L0 断言
   - agent 不下探到 L0 以下（像素、DOM、CDP）；人不必上探到 L2（流程交给 agent，人裁定）
   - **交易红线不变**：`trading: true` 的动词，agent 与人走同一个 Execution Gateway；
     `requestConfirmToken` 的确认**人独占**。agent 能开面板，不能绕交易锁
4. **有轮子用轮子，但整机无轮子**：协议（MCP）、证据（provenance）、流程（issue 文件）三层来自 OpenAlice；
   动词与状态两层是本仓领域，自建。逐层选型见 W0（CERE-495）。
   **修订（D-014，2026-09-17）**：OpenAlice 是共同开发的项目且 KATANAview 可开源，其 AGPL-3.0 代码**可直接依赖或
   搬入**，不限于借形状——复用清单见台账 D-014。后果：本仓对外分发须 AGPL-3.0 兼容。
5. **优先级改序**：`tv-chart-page-parity` §3（chart-first 形态 / 手感对齐）降为**投影层**工作，
   不再是主线；主线是"agent 不开浏览器完成一次盯盘"（W4 验收）。

## Consequences

- 工作区状态要从 `localStorage` 提到服务端真源（`localStorage` 降为缓存）——这是 W2 最重的一刀
- `terminal.tsx` / `panel-container.tsx` 的事件路径要改走动词——W3 最重的一刀，先知会
- 已有资产**不作废**，只是换位置：64 种面板类型 → 能力清单；8 条业务动词 → 动词表的一部分；
  五条 lane 与 `market-data-read-port` → L0 读口；Execution Gateway → 不动；OFC 引擎与手感基线 → 投影层
- 新增的门：动词 ↔ GUI 手势平价测试（W3）、L0 快照 schema 校验测试（W2）

## 分期（每期可机器判定）

| 期 | 交付 | 判据 |
|---|---|---|
| W0 | 逐层选型表（CERE-495，OMP 执行） | 七字段齐全、许可证有出处、每层有推荐或「自建」 |
| W1 | 本 ADR + `L1-verbs.md` + `L0-state.schema.json` | 动词表每条有前置/后置断言与 GUI 对应；schema 字段全部来自 `CONTEXT.md` |
| W2 | L0 读口：服务端工作区真源 + `/api/workspace/state` 快照 | 快照通过 schema 校验；`localStorage` 与真源一致性测试 |
| W3 | 控制面：动词表暴露为 HTTP + MCP；GUI 手势改走同一动词 | 平价测试：GUI 路径与 API 路径的后置 L0 状态相同 |
| W4 | 第一条 L2 流程「开盘例程」无头跑通 | agent 不开浏览器完成一次盯盘并产出证据 |

## 不做的

- 不做通用"AI 助手聊天面板"——那是 agent 通过 GUI 跟人交互的老路
- 不为 agent 另造一套数据面——L0 读口复用 `market-data-read-port` 与 kd-feed
- 不放松交易锁——agent-first 不等于 agent 可下单
