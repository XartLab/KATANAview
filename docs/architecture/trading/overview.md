# 总览：一笔单从哪进、经过谁、到哪

## 一张图

```mermaid
flowchart TB
  subgraph origin["谁发起"]
    ui["手动：界面里下单、改单、撤单、平仓"]
    run["自动运行：网格、定投、信号策略（由 Nautilus 执行，用户 2026-10-20）"]
    agent["Agent：window.katana，将来的 MCP 端点"]
  end

  pend["待确认队列：人接受后才往下走"]

  subgraph svc["本机服务（0020；0029 提议落在这里）"]
    ops["trading/ops：服务里下单的唯一入口，按角色查表"]
    chk["Execution Gateway：校验、全局交易锁、风控限额、先落盘"]
  end

  subgraph venues["场所：只有网关能调"]
    rp["回放场所：回放到的逐笔撮合"]
    okx["OKX 场所：模拟盘 / 实盘，按账户的 external.ref 绑死"]
    cn["券商适配器：A 股，Python 子进程"]
  end

  led["台账：委托、成交、持仓从这里算"]
  nt["Nautilus 引擎（可选）：专用账户，自己当网关"]
  bridge["桥：只读订单、成交、持仓、运行状态；能发停止"]

  agent -->|"pending.submit"| pend
  pend -->|"人接受，全部重新检查"| ops
  ui -->|"下单意图 + cid"| ops
  run -->|"由 Nautilus 执行"| nt
  ops --> chk
  chk --> rp
  chk --> okx
  chk --> cn
  rp -->|"回报"| led
  okx -->|"回报与对账"| led
  cn -->|"回报与对账"| led
  nt -.->|"不经 KATANA 网关"| exch["交易所 / 券商"]
  nt --> bridge
  bridge -.->|"只读"| led
  okx --> exch
  cn --> exch
```

读图：

- 实线是下单路径，**只有一条**：意图 → `trading/ops` → Gateway → 场所。虚线是只读，或不属于 KATANA 的路径。
- Agent 不能直接下单：它只能 `pending.submit` 把单放进待确认队列，人接受后才进 Gateway，接受时锁、账户、场所、风控全部重新过一遍（0016、0018、0029 第 6 节）。
- 手工记账（手工录入、CSV 导入）不在图里：它记的是已经发生的事，不是下单，不经 Gateway（0016）。见[账户模型](accounts.md)。
- Nautilus 跑实盘时用专用账户、自己当那个账户的网关；它的单不过 KATANA 的 Gateway（#411 结论，用户 2026-10-20）。KATANA 只经桥读它的状态，并能发停止。见[外部引擎](engines.md)。

## 图里每一块现在在哪

| 块 | 状态 | 位置 / 出处 |
|---|---|---|
| Gateway、全局交易锁、风控限额、回放场所 | 已落地，**在本机服务里**（0029，#1126 起）；纯核心在 `@katanaview/execution` 包 | `packages/execution/src/gateway.ts`、`risk-guard.ts`、`replay-venue.ts`、`matching.ts`、`risk/`；服务里的装配、线路 op 与 SQLite 在 `packages/service/src/trading/`；锁与限额存在服务的 SQLite（`kv` 里的 `katana.console.trade-lock`、`katana.console.risk.v1`），清浏览器存储不影响 |
| 唯一入口的结构检查 | 已落地 | `packages/execution/src/single-entrance.test.ts`；依赖规则 `execution-venues-only-via-gateway`、`risk-store-only-via-gateway`、`risk-guard-only-via-gateway`（`.dependency-cruiser.cjs`） |
| 前端只发意图 | 已落地 | #406、#1126；[0029](../adr/0029-gateway-lock-and-risk-live-in-the-service.md) 状态「已采纳」；前端是 `src/execution/client.ts`（发命令、读推来的状态），台账镜像在 `packages/ledger` 的 `claimMirror`；依赖规则 `frontend-not-execution` 保证前端依赖图里没有网关 |
| 待确认队列与 Agent 提交 | 已落地，队列在服务里 | 服务：`packages/service/src/trading/ops.ts` 的 `pending.*`；页面里的 Agent 关口 `src/agent/gate.ts`、`src/agent/ops.ts`（0018）转发到 `pending.submit` |
| OKX 公开行情 | 已落地 | `packages/service/src/exchanges/okx/`（#404 / #408），代码守着「没有密钥、私有接口、交易」，`exchanges/okx/no-secrets.test.ts` |
| OKX 账户只读 | 计划 | #405（密钥存储、三种连接状态：行情 / 账户 / 能否下单） |
| OKX 场所（模拟盘下单） | 计划 | #407，依赖 #405 与 #406 |
| A 股券商适配器 | 已定（方向）；没有票 | #412 的「已定」；见[接入通道](channels.md) |
| 运行中心（自动运行、回测的成绩与复盘） | 计划 | #409 |
| Nautilus 桥 | 已定（方向）；没有票 | #411 结论；见[外部引擎](engines.md) |

## 三个常问的问题

**1. 任意一笔单，从哪进？**

| 来源 | 怎么进 | 现状 |
|---|---|---|
| 手动（图上点、下单面板、持仓平仓、回放交易面板） | 面板经 `controller.execution`（界面与 `window.katana` 共用的控制器入口，0003）发「下单意图」给服务（`order.place` 等，带 `cid` 去重），命令都返回 Promise | 已落地（0029） |
| 自动运行（网格、定投、信号策略） | 由 Nautilus 执行，用它的专用账户，不经 KATANA 网关；KATANA 经桥看每次运行的单与状态（#409） | 已定（用户 2026-10-20） |
| Agent | `window.katana.execution.submit` → 服务里的待确认队列 → 人接受 → Gateway；浏览器不开时 `agent` 角色直接 `pending.submit`；将来 MCP 端点同样只映射到 `pending.submit`（0029 第 6 节） | 页面里的路径与 `agent` 角色已落地；MCP 端点计划，另开 ADR |
| Nautilus 实盘账户 | Nautilus 自己的网关；KATANA 不能对该账户下单 | 已定（#411 结论），没有实现 |
| 手工记账 | 台账手工录入 / CSV 导入，不是下单 | 已落地（0014、0016） |

**2. 谁管风控？**

- **Gateway 管**，风控限额（日亏、日盈上限、连亏、最大笔数、总名义敞口、Top-1 集中度）在 Gateway 里执行，限额与越限状态只经 Gateway 写（0021）。
  全局交易锁也在 Gateway 里（0016）。界面（风险看板、亏损限额）只显示和发设置请求；Agent 只能读，不能设限额、不能开关锁。
- **管不到的**：手工、导入账户不经 Gateway，服务里没有它们：没有限额，亏损限额面板只写一句说明（0021、0029）；Nautilus 专用账户由 Nautilus 自己的 RiskEngine 管，KATANA 的限额管不到（见[外部引擎](engines.md)）；
  别的程序用同一个密钥下的单也管不到，只能检测（#403 / #407，见[执行网关](gateway.md)）。
- 这是个人自律工具，不是对抗本机恶意程序的安全边界（0021、0029 的后果一节）。

**3. 出错在哪看？**

| 现象 | 去哪看 | 出处 |
|---|---|---|
| 单被拒 | 下单入口 / 图上交易条旁显示拒绝原因；`GatewayResult` 的 `code`（`locked`、`actor`、`account`、`venue`、`ended`、`invalid`、`position`、`unknown`、`ledger`、`risk`）和 `message` | 已落地，`packages/execution/src/types.ts`；0016、0029 |
| 风控越限、哪条限额在什么时候触发 | 风险看板、亏损限额面板；触发历史留最近 500 条 | 已落地，`src/panels/risk-board/`、`src/panels/loss-limits/`；0021 |
| 限额存储读不出来 | 状态写 `unreadable`，界面显示，改限额被拒，要人明确重置 | 已落地（服务里）；0021、0029 |
| 发出去没回报 | 订单标「待核实」，不自动重发；重连后按 `clientOrderId` 查询对账 | 已定（#406 第 6 条）；实现计划（#406 / #407） |
| 服务没起来 | 下单入口显示「未连接本机服务」空态，顶栏交易锁灰着，没有前端兜底网关 | 已落地（0029 第 5 节） |
| 一般的事件与错误 | 日志面板（`src/panels/logs/`），日志的写入接口在最底层（0013） | 已落地 |
| 账户里到底有什么 | 账户、委托、成交、持仓四张表和仓位簿（台账是唯一事实来源） | 已落地，`src/panels/accounts/`、`src/panels/orders/`、`src/panels/trades/`、`src/panels/positions/` |

## 四条贯穿的规矩

1. 仓库里只有一个地方能发订单，它受全局交易锁约束（0006）。
2. **一个账户只属于一个网关**（用户 2026-10-20，#403 / #406）。KATANA 的账户归 KATANA 的 Gateway；Nautilus 的专用账户归 Nautilus。
3. fixture、模拟、回放、实盘不混为一个模式（0006）；来源永远标清楚（AGENTS.md 底线）。
4. 不画假数据（0005）：没连上服务就是空态，不放样本订单、样本持仓。

下一篇：[账户模型](accounts.md)。
