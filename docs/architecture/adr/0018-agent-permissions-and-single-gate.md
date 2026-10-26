# 0018 — Agent 按资源和工作区设权限，所有调用经唯一的 guard

**状态：** 已采纳 · **来源：** #266（4D 的「委派」，跟踪单 #265；方案与用户的五条确认见该单评论，2026-10-14）

**被 [0029](./0029-gateway-lock-and-risk-live-in-the-service.md) 取代的部分：** `execution.submit` 的执行路径（现在只提交待确认，经线路到服务）；`orders`、`tradeRead` 授权的存放位置（MCP 上线前移到服务，另开 ADR）。六项资源 × 档位、`guard`、范围、身份、设置界面仍然有效。

**修订（2026-10-23）：** `panels` 一项的「先问」从进待确认队列改成试穿：改动先画在工作台上不进存档，人接受才写进去，见 [0037](./0037-workbench-is-a-host.md#改-0018界面类的先问改成试穿)。其余资源不变。

## 背景

`window.katana` 一刀切：能连上就什么都能调。OpenAlice 会接上来，以后还有本地脚本，它们该各有各的权限，由用户设。

参照（2026-10-14 读）：

- Claude Code 的权限（code.claude.com/docs/en/permissions）：allow / ask / deny 三档，「按 deny、ask、allow 的顺序判，先命中的算」，
  宽的 deny 压过窄的 allow；规则由程序执行，不是由模型；在 `/permissions` 里改的从下一次调用起生效。
- GitHub App 的权限（docs.github.com 的 choosing-permissions-for-a-github-app）：默认没有权限，选需要的最少的，按资源给 read / write，
  要变就要人批准，批准前继续用旧权限。
- 浏览器扩展按站点授权（developer.chrome.com 的 runtime-host-permissions）：on click / 指定站点 / 所有站点；没授权就像没声明过。
- MCP 工具（modelcontextprotocol.io 的 server/tools）：应该始终有人在回路里能拒绝；确认前把工具输入给用户看；工具自带的注解当作不可信；记日志。

## 决定

### 权限是资源 × 档位

六项资源，一次调用碰到哪几项，每项取档位，取**最严**的一档（拒绝 > 先问 > 允许，等于 deny 优先）：

| 资源 | 档位 | 范围管不管 | 调用 |
|---|---|---|---|
| 读界面状态 `state` | 允许 / 拒绝 | 管：`describe`、`widget` 只给范围内的工作区 | `describe`、`catalog`、`schema`、`widget`、`watchlists`、`symbolFavorites`、`alerts` |
| 读交易数据 `tradeRead` | 允许 / 拒绝 | 不管 | `ledger.status`、`ledger.export`、`ledger.read`、`execution.status`、`execution.orders`、`execution.positions` |
| 改面板与工作区 `panels` | 允许 / 先问 / 拒绝 | 管 | `addPanel`、`exec` |
| 改自选与告警 `watch` | 允许 / 先问 / 拒绝 | 不管 | `watchlist`、`symbolFavorite`、`alert` |
| 台账补录 `ledgerWrite` | 先问 / 拒绝 | 不管 | `ledger.action` |
| 提交订单 `orders` | 先问 / 拒绝 | 不管 | `execution.submit` |

- **读没有「先问」**：读是同步返回数据的，没法停下来等人。
- **订单和台账补录没有「允许」**：订单是 0006 的底线；台账是用户重建不回来的数据（0014）。存储里写了「允许」也压成「先问」。
- `history()`、`pending()`、`permissions()` 不归任何资源，永远允许，但只返回这个 Agent 自己的记录、待确认和权限。
- **权限只能收紧，不能放开已有的限制。** 0006、0014 里对 Agent 已有的限制（不能直接下单、不能改删记录、不能建剧本、不能接受批次……）不管权限设成什么都照旧。

### 工作区范围

一个 Agent 的范围是「全部」或指定的几个工作区（存工作区 id）。范围只管有工作区的东西（读界面状态、改面板）；
自选、告警、台账、订单是账户级的，没有工作区，只看档位。

- 目标工作区不在范围里：拒绝（`addPanel` 不写工作区就是当前工作区，当前不在范围里也拒绝，不悄悄改去别处）。
- 新建的工作区默认不在指定的范围里。
- **跨工作区的操作**对只授权了指定工作区的 Agent 一律拒绝：面板模板簿的 `save`、`add`、`delete`、`rename`、`default`、`import`
  （模板簿是整类面板共用的，`rename`、`delete` 还会改所有工作区里同类面板的引用）。

### 身份：先握手再调用

`window.katana` 上只有 `version` 和 `connect({ kind, name, session? })`；连上拿到一个绑了身份的句柄，所有调用从句柄上调。
没有不带身份的调用，不留兼容层。

- `kind` 是 `openalice` / `script` / `other`，`name` 1 到 64 个字符；授权键是 `kind:name`。
- **OpenAlice 的 name 用它的工作区 id，不用会话 id**：会话一个接一个开，没法每个都设一遍；会话 id 写进 `session`，只进日志，不参与授权。
- 第一次见到的键自动登记一条，默认档只有「读界面状态」。句柄只存身份，**权限每次调用现读**，收回、改范围从下一次调用起生效，多个标签页也一致。
- 身份是调用方自己报的，没有口令。

### 唯一的关口

- `agent/ops.ts` 里一张操作表 `OPS` 列出 `window.katana` 的全部调用：每个调用声明资源、读还是写、改哪个工作区、真正执行的 `run`。
  句柄由这张表生成；每次调用经 `agent/gate.ts` 的 `guard`：现读授权 → `decide`（`connections/agent-permissions.ts` 的纯函数）→
  拒绝 / 排队 / 执行 → 记日志。控制器的写入口只出现在 `ops.ts` 的 `run` 里，只有 `gate.ts` 调 `run`。
- 拒绝：读抛 `AgentDenied`，写返回 `{ ok: false, code: 'denied', message }`，message 写明缺哪项资源、在哪里开。被拒也留一条警告日志。
- 界面不走这道关：人点的是控制器，不经句柄；Agent 一侧拿不到 `controller`。
- 结构测试 `agent/single-gate.test.ts`：`window.katana` 只在 `bridge.ts` 里赋值；控制器写入口只在 `ops.ts`；`run` 只有 `gate.ts` 调；
  `agent/` 里没有改权限、接受 / 拒绝待确认、开关交易锁、台账导入重置的名字。依赖规则 `agent-entry-only-main`：`src/agent/` 只有 `main.tsx` 能引入。
  `agent/gate.test.ts` 的矩阵测试：操作表里每个调用 × 它那项资源的每一档都有断言。

### 「先问」：读法统一，存储不统一

权限是「先问」的调用不立刻执行，等人在界面里接受：

- 订单：进 Gateway 的待确认订单（0016），接受时把锁、账户、场所重新校验。`PendingOrder` 多了 `agent`。
- 台账补录（成交、委托、资金流水、导入）：进待确认批次（0014）。`Batch` 多了 `agent`。
- 其余（改面板、自选、告警，以及下一条）：进通用待确认队列 `controller.proposals`（`workspace/proposals.ts`），接受时才执行，
  目标没了就记成拒绝并写原因；只放内存，上限 50，刷新就没了（同 Gateway 的待确认订单）。
- **改 0014 的一处：** 开账户（`account.create`）、改账户名（`account.update`）、加品种规格（`instrument.upsert`）、给成交写备注（`trade.annotate`）
  原来 Agent 直接生效、不进批次。「先问」档下它们改走通用待确认；接受时仍按 Agent 的来源执行，0014 里「Agent 不能改记账方法、
  持仓模式、已有品种规格」等限制照旧。
- 调用立刻返回 `{ ok: true, status: 'pending', id }`；Agent 用句柄上的 `pending()` 看结果。这取代原来的 `execution.pending()`。
- 把某项资源收回成拒绝时，这个 Agent 在这项资源上还在等的待确认一并标成拒绝（「权限被收回」），删掉整个 Agent 时它所有资源上的同样处理。三处各走各的通路：动作 `proposals.rejectWhere`；订单经 Gateway 的 `rejectPending(id, reason)`（订单上记的 `agent` 筛出来）；补录批次经 `ledgerAction` 的 `batch.reject`（批次上记的 `agent` 筛出来，批次没有拒绝理由字段，只是去掉）。只动这个 Agent 提交的，别的 Agent 和人自己的不动。

三处各自存，对外读成同一种 `PendingItem`（`controller.pendingItems()`，最新的在前）。界面的待确认入口和 #267 的建议卡片都只画它：

```ts
type PendingItem = {
  id: string                       // <kind>:<来源里的 id>
  kind: 'action' | 'order' | 'batch'
  agent: string; agentName: string; agentKind: 'openalice' | 'script' | 'other'
  resource: 'panels' | 'watch' | 'ledgerWrite' | 'orders'
  summary: string                  // 一句话：Agent 想做什么（卡片标题）
  detail: unknown                  // 完整输入，卡片展开看（确认前先让用户看到输入）
  note: string                     // Agent 写的理由
  submittedAt: number
  state: 'pending' | 'accepted' | 'rejected'
  outcome: string                  // 接受后的结果，或拒绝的原因
  decidedAt: number | null
}
```

### 顶栏的「待确认 N」

顶栏只有一个入口（`shell/PendingQueue.tsx`，取代 0016 的「待确认订单」）：有在等的才出现，数的是三处合起来的条数。点开是一张卡片列表（`PendingQueueDialog.tsx`）：
标签（订单 / 补录 / 动作）、一句话、哪个 Agent 哪项资源几点提的、Agent 写的理由、折叠着的完整输入（确认前先让用户看到输入）。
接受 / 拒绝走 `controller.acceptPending(id)` / `rejectPending(id)`，按 id 的前缀分发：动作现在才执行；订单交给 Gateway（锁、账户、场所重新校验，锁上时按钮灰掉）；
台账补录要先看一批里有什么，所以卡片上是「查看并处理…」，进 0014 的逐批预览。这两个方法不在 `window.katana` 上（结构测试的黑名单里有它们）。
合并读 `controller.pendingItems()` 不是响应式的，界面用 `shell/use-pending-items.ts` 订阅三个 store 的版本再读。

#267 要加的「依据」「驳回理由」「采纳统计」都在这个形状上加字段；#268 的审计按 `agent` 汇总这些条目和日志（日志条目带 `agent`、`session`，人确认后才执行的带 `approved`）。

### 配置存在哪里

个人偏好 `Prefs.agentPermissions`（存储键仍是 `katana.console.prefs.v1`，同 0010）：`{ version: 1, agents: { [kind:name]: { name, kind, levels, scope, createdAt } } }`。
读出来时按每项资源的上限压一遍，手改存储也放不出订单「允许」。不进工作区存档：导出 / 导入工作区带不走授权。
只有界面能改（`controller.setAgentGrant`、`removeAgent`），不在 `window.katana` 上：Agent 不能给自己加权。

### 设置界面

「连接」窗里 Agent 连接的下面（`shell/AgentPermissions.tsx`）：每个 Agent 一块，展开是预设、六项资源的档位（选不了的档位灰掉并写原因，原因由 `levelBlockedReason` 给）、工作区范围。
被拒的提示读内存日志：被拒那条日志的 data 带 `resource` 和 `reason`（`resource` 缺权限 / `scope` 超出范围 / `cross` 跨工作区 / `queue-full` 待确认满了），
`connections/agent-denials.ts` 的 `summarizeDenials` 数出「这个 Agent 现在还缺哪几项」，已经开启的不再提示；不落盘，刷新从零数起。
一键开启设成 `firstOpenLevel`：能先问的先问（人在回路里），读才直接允许。

## 后果与取舍

- **这是护栏，不是沙箱。** 身份是调用方自报的；`window.katana` 和页面在同一个 JS 环境里，页面里的脚本能直接改存储。它防的是「按文档调接口的 Agent
  做了不该做的事」（比如被提示注入后乱调），防不了页面里的恶意代码。钱的保护仍是 0006（Gateway、交易锁、人接受），不依赖这层。
- `window.katana` 的形状变了（破坏性）：e2e、单测、文档里的调用点全部改写；`execution.pending()` 并进 `pending()`。
- 不做按参数的规则（只准某个品种、数量上限）：订单每张都要人看，别的资源没有这种需求；以后要加，在 `orders` 上加约束字段，不改矩阵。
- 「被拒了去设置里开」代替 GitHub 那样的「申请权限」流程：本机的 Agent 不需要一张申请卡片；变更仍是人点的。

## 不变量

**Agent 对应用的每一次读写都经 `guard`；权限只经界面修改；订单和台账补录没有「允许」档；权限设置不能放开 0006、0014 对 Agent 的限制。**
