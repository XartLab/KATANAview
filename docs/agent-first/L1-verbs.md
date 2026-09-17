# L1 动词表 —— 工作区级语义动作（颗粒度契约）

ADR-0002 的核心产物。规则：**一个 GUI 手势 ↔ 恰好一个动词**；每条动词带机器可判的前置 / 后置 L0 断言；
名字用 `CONTEXT.md` 的领域词，id 用 `<领域>.<动作>`。状态字段名见 `L0-state.schema.json`。

本表从**现有 GUI 回调**倒推而来（`components/terminal/panel-container.tsx` 的 `onAddTab` /
`onCloseTab` / `onMoveTab` / `onSplitTab` / `onSetActiveTab` / `onConfigChange` / `onChangeGroup` /
`onSetGroupQuote` / `onPinSymbol`，`lib/historical-replay.ts` 的 play/pause/step/seek/setSpeed，
`lib/execution-gateway.ts` 的 unlock/relock/submit）——**不发明 GUI 里不存在的动作**，只给已有动作命名。

图例：`trading` = 进入交易账户路径，必须过 Execution Gateway；`人独占` = agent 不可调用。

## A. 工作区（`workspace.*`）

| id | 参数 | 前置断言 | 后置断言 | 对应 GUI 手势 | 标记 |
|---|---|---|---|---|---|
| `workspace.list` | — | — | 返回所有工作区 `{id,name,templateId}` | 顶部工作区 tab 条 | 只读 |
| `workspace.get` | `workspaceId` | 工作区存在 | 返回该工作区完整 L0 快照 | — | 只读 |
| `workspace.switch` | `workspaceId` | 工作区存在 | `activeWorkspaceId === workspaceId` | 点工作区 tab | |
| `workspace.create` | `name`, `templateId?` | 名称非空；模板存在（若给） | 新工作区出现在 `workspace.list`；给模板时面板实例集合 = 模板清单 | 「+」新建 / 选模板 | |
| `workspace.applyTemplate` | `workspaceId`, `templateId` | 两者存在 | 该工作区 `panelInstances` 的类型多重集 = 模板清单；`containers` 与 `layout` 按模板重排 | 模板选择器 | |
| `workspace.close` | `workspaceId` | 存在且不是唯一工作区 | 从 `workspace.list` 消失；其 TV 布局键随之清理（已有 `removeWorkspaceLayouts`） | 工作区 tab 的关闭 | |

## B. 面板实例（`panel.*`）

| id | 参数 | 前置断言 | 后置断言 | 对应 GUI 手势 | 标记 |
|---|---|---|---|---|---|
| `panel.open` | `workspaceId`, `containerId`, `panelType` | 容器存在；单例面板类型在该工作区无实例 | 新 `panelInstance` 加入容器 `memberIds` 末尾并成为 `activeId` | 容器「+」添加 tab（`onAddTab`） | |
| `panel.close` | `instanceId` | 实例存在 | 实例消失；若容器空则容器与其 layout item 一并消失 | tab 的 ×（`onCloseTab`） | |
| `panel.activate` | `containerId`, `instanceId` | 实例属于该容器 | `containers[c].activeId === instanceId` | 点 tab（`onSetActiveTab`） | |
| `panel.move` | `instanceId`, `targetContainerId` | 两者存在且不同容器 | 实例从源容器 `memberIds` 移到目标容器末尾并激活；源容器空则消失 | tab 菜单「移到其他容器」（`onMoveTab`） | |
| `panel.split` | `instanceId` | 所在容器 `memberIds.length > 1` | 出现新容器仅含该实例；layout 新增 item | tab 菜单「拆出新容器」（`onSplitTab`） | |
| `panel.configure` | `instanceId`, `config` | `config` 符合该面板类型的 `settings` schema | `panelInstances[i].config` 更新为合并后的值 | 面板设置抽屉（`onConfigChange`） | |
| `panel.setGroup` | `instanceId`, `linkGroup` | 面板类型 `quoteBound === true`；`linkGroup ∈ {A,B,C,D,null}` | `panelInstances[i].group === linkGroup`；`null` = 独立 | 头部组徽章循环（`onChangeGroup`） | |
| `panel.pinSymbol` | `instanceId`, `instrumentCode` | 面板已独立（`group === null`）；交易品种可解析 | 该实例自带品种 = 给定交易品种 | 独立面板的品种选择器（`onPinSymbol`） | |

## C. 联动组（`group.*`）

| id | 参数 | 前置断言 | 后置断言 | 对应 GUI 手势 | 标记 |
|---|---|---|---|---|---|
| `group.setSymbol` | `workspaceId`, `linkGroup ∈ {A,B,C,D}`, `instrumentCode` | 交易品种可解析（`lib/sina-quote.ts` / `market-data-real-sources.ts` 二选一命中） | `groupQuotes[linkGroup] === 规范代码`；组内所有 quoteBound 实例同步 | A 组 = 主组：GO bar / 自选点击；B–D：组内面板切换（`onSetGroupQuote`） | |
| `group.get` | `workspaceId` | — | 返回 `groupQuotes` 四组当前交易品种 | 头部组徽章 | 只读 |

## D. 回放会话（`replay.*`）

| id | 参数 | 前置断言 | 后置断言 | 对应 GUI 手势 | 标记 |
|---|---|---|---|---|---|
| `replay.load` | `instrumentCode`, `interval`, `windowBars` | `validateReplayInterval` 通过 | `replaySession.status` 进入已加载态；`cursor === windowBars - 1` | 回放条选品种/周期 | |
| `replay.play` | — | 会话已加载 | `playing === true` | ▶（`playHistoricalReplay`） | |
| `replay.pause` | — | 会话已加载 | `playing === false` | ⏸（`pauseHistoricalReplay`） | |
| `replay.step` | `n` | 会话已加载且暂停 | `cursor` 前进 `n`（钳在末尾） | 单步（`stepHistoricalReplay`） | |
| `replay.seek` | `pct ∈ [0,1]` | 会话已加载 | `cursor === round(pct * (candles.length-1))` | 拖进度条（`seekHistoricalReplayPct`） | |
| `replay.setSpeed` | `speed` | 会话已加载 | `stepIntervalMs` 对应 | 倍速（`setHistoricalReplaySpeed`） | |
| `replay.end` | — | 会话存在 | `replaySession === null`；`feedConnection.mode` 离开 `REPLAY` | 关闭回放条 | |

## E. 交易（`trading.*`）—— 红线区

| id | 参数 | 前置断言 | 后置断言 | 对应 GUI 手势 | 标记 |
|---|---|---|---|---|---|
| `trading.getLock` | — | — | 返回 `tradingLock` 状态 | 安全条 | 只读 |
| `trading.unlock` | — | 由人在 GUI 触发 | `tradingLock.locked === false` | 安全条解锁 | **人独占** |
| `trading.relock` | — | — | `tradingLock.locked === true` | 安全条锁定 | 人与 agent 皆可（只许收紧） |
| `order.submit` | `intent`, `confirmToken` | `tradingLock.locked === false`；`confirmToken` 由人经 `requestConfirmToken` 签发且未过期 | 经 `executionGateway.submit` 返回 `RiskGateVerdict`；被拒时**不广播已执行** | DOM 交易列 / GO bar 下单 | `trading` |

agent **可以**调 `order.submit`，但拿不到 `confirmToken`——token 只从 GUI 的确认流出。这就是"agent 能开面板不能绕锁"的机械实现，不靠约定。

## F. 读口与证据（`state.*` / `evidence.*`）

| id | 参数 | 后置断言 | 标记 |
|---|---|---|---|
| `state.snapshot` | `workspaceId?` | 返回符合 `L0-state.schema.json` 的完整快照（不给 id 则当前工作区） | 只读 |
| `state.subscribe` | `workspaceId?` | 流式推送 L0 diff | 只读 |
| `evidence.capture` | `workspaceId`, `kind ∈ {snapshot, screenshot}` | 返回带会话签名的运行证据；`screenshot` 走无头渲染，不依赖用户浏览器 | 只读 |

## 计数

工作区 6 · 面板 8 · 联动组 2 · 回放 7 · 交易 4 · 读口 3 = **30 条**。其中只读 7、人独占 1、`trading` 1。
用户要求颗粒度**更细**，故不按"≤15"压缩；每条都是原子动作，组合归 L2。

## 平价规则的验收（W3 时落成测试）

`components/terminal/panel-container.tsx` 的每个 `on*` 回调必须在本表有且仅有一行；本表 B 组每一行必须能在
`panel-container.tsx` 或 `terminal.tsx` 找到唯一实现入口。任一方向缺失 → 测试红。
