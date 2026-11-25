# 0048 — OKX 模拟盘场所：下单只经执行网关，结果只经回报写入路径回台账

**状态：** 已采纳（实现决定来自 #407 的最后一条评论；编号 0048 若与别的分支撞了，后合的改号） · **来源：** #407（背景 [0016](./0016-execution-gateway-lock-and-replay-venue.md)、[0029](./0029-gateway-lock-and-risk-live-in-the-service.md)、[0026](./0026-perpetual-margin-and-leverage-in-the-gateway.md)）

## 背景

OKX 账户在 #1459 只读：账户、委托、成交、持仓经 `gateway.reports` 写进台账。要能「正常交易」，模拟盘账户得经同一个网关下单、撤单、改单，
并且网络请求会失败、没回话、被拒，结果要能对账，不能另开旁路。

## 决定

1. **场所只被网关建。** `GatewayDeps.venues` 是场所的装配口（`VenueFactory`，拿一个读台账的只读句柄 `VenueLookup`）；`createOkxVenue` 只在 `live.ts` 的装配口里出现，由网关调用。`single-entrance.test.ts` 读源码守着，依赖规则 `okx-api-behind-interface` 把 okx-api 的写方法限在 `trade/rest.ts`。
2. **`Venue` 接口只加不改。** 新增的都是可选项：`tifs`、`nativeBracket`、`validate`；`VenueOrderIn` 加 `tif / reduceOnly / posSide / bracket`；`VenueResult.pending`、`VenueUpdate.unverified / settled`。回放场所一项不用。
3. **异步与待核实。** OKX 场所 `submit` 发出就返回 `pending`；回执、拒绝、核实结果都经 `onUpdate` 回来，网关写台账。发出后没有回话的单标「待核实」，**不自动重发**；重连后按 `clOrdId` 查 `GET /trade/order` 核实。
4. **`clOrdId` 由台账委托号算出**（`client-order-id.ts`：`k` + 字母数字，≤32），所以推送比回执先到、重启后都能认出是我们的哪一张；对账按委托号、再按 `clOrdId` 认领，不记成两张。
5. **数量单位照 #1659。** 台账存基础币，永续按面值换成张；张数不是 `lotSz` 的整数倍，在网关前拒并说明。
6. **净持仓只减仓、双向持仓带 `posSide`。** 平仓单发 `reduceOnly`；双向持仓账户每张单都带腿（开多 buy + long，平多 sell + long），账户的仓位模式跟着交易所当前的持仓模式走（账户已有成交时不改）。
7. **括号单用交易所侧的 `attachAlgoOrds`**（场所声明 `nativeBracket`）：出场两张单作为台账子单，不单独 submit；撤销走撤算法单。算法单的 OCO 与撤销语义读不到官方文档，**待核对**。
8. **交易锁与实盘。** 锁在网关里拦（锁上时假 OKX 收不到任何请求）；`live` 账户没有场所，下单一律拒。
9. **`tag`。** `okx-api` 的 `postPrivate` 会把 `tag` 盖成它自己的经纪商标识，所以用子类直接调私有的 `_call`，保证每张单带 `katanaConsole`。依赖的是它 3.2.6 的内部方法，升级时要核对。

## 没定、留给后面的

下单面板对交易所账户（现在只有回放）、委托表上「待核实」的标记、有效期清单经线路暴露给界面、标记价来源（风控的敞口价）、杠杆与保证金模式的修改、双向持仓下成交与持仓的腿（`ReportedFill` 还没有 `posSide`）。

## 补充：界面下单、标记价、OCO（#407 跟进）

- **入口按网关能力开放。** 下单面板、订单表撤单、仓位表平仓都问 `ExecutionClient.tradable(account)`（场所装配了、账户通道连着），不按 `source` 写死；锁、场所、账户仍由网关判。
- **标记价**只给有委托、有仓位或正在下单的品种订阅 OKX 公共 `mark-price` 频道，网关风控用它；拿不到就拒，写「拿不到标记价，算不出风险」。频道推送频率待核对（假 OKX 在订阅时推一帧）。
- **OCO**：入场单没成交时撤它连带撤随单的止盈止损；成交后止盈止损是一对，撤哪一张都两张一起撤。OKX 真实的 `attachAlgoOrds` 配对语义待核对，现在由台账与场所自己保证成对；用假 OKX 测过。
- **双向持仓的成交腿 v1 不做**：双向账户能下单（带 `posSide`），台账记委托与成交；仓位照 #1459「以交易所为准、不对账」，账户面板的说明照旧。
- **权限文案**：只对提现权限警告；只有读取权限写「只能看，不能下单」。
- **保护单的数量与形状（#2332，2026-11-25）**：随单挂的止盈、止损放进**同一项** `attachAlgoOrds`（`tpTriggerPx` 与 `slTriggerPx` 一起，OKX 挂成一对 OCO），**不带 `sz`**。
  OKX 文档（Place order 一节，2026-11-25 读）写 `attachAlgoOrds[].sz` 只给分批止盈用、总和要等于原委托量，带了就把保护数量钉死在原委托量上，部分成交撤剩余后比持仓大。
  一项只有一个 `attachAlgoClOrdId`：台账里止盈、止损两张子单共用它（取止盈那张的客户端号，没有止盈取止损的），触发出来的单认是哪一张，次序是：① orders-algo 推送里的 `actualSide`（tp / sl）→ ② 推送还没到（orders 与 orders-algo 走两条连接，先后没有保证）就查 `GET /api/v5/trade/order-algo`（按 `algoClOrdId`），拿响应里的 `actualSide` → ③ 查失败、超时、响应里没有，才按成交价离哪个触发价近认，并记一条日志写明原因。每个交易所委托号只认一次，委托回报与成交回报都跟这个结论走（`venue-reports.ts` 的 `legFor`）；一个算法单号同时只查一次，查到了的（tp / sl）会话里留着；查失败、超时、响应里没有的不留，这个号下一次有回报要认腿时再查（没有固定重试次数）。账户管理器在把这批回报写进台账之前先问台账哪些号还缺（`unresolvedSides`），查到的以 `triggered` 报进去。**只扣住这几个号的触发单回报**：同一批里别的委托、成交、余额照常先写，查询慢或挂住不挡它们；同一个号内部仍按到达次序。重连后的 REST 快照写台账前走同一条路（断线期间触发、orders-algo 的推送也丢了，快照里的触发单一样先查）。查询用现有的交易 REST（`OkxTradeRest.algoOrder`），也没有单独的限频口（现有读请求也没有）。查询有自己的超时 `SIDE_LOOKUP_TIMEOUT_MS`（5 秒，`account/manager.ts`，依据与测量见那里的注释和 #2344），只管这一次请求，经 `OkxTradeRest.algoOrder` 的单次 `timeoutMs` 传下去；下单、读账户等别的 REST 请求仍是通用的 15 秒（`account/rest.ts` 的 `DEFAULT_TIMEOUT_MS`）。超时按失败处理：退回按成交价认并记日志（日志里带 `ECONNABORTED`，能和交易所回错误码的失败分开）。这个数是用公开接口的往返耗时推的，没有模拟盘账户实测私有接口的服务端耗时，**待核对**，#2344 的测量留着。查询次数没有人为上限，自然上限是：认到腿（`legClaims` 有结论）以后 `unresolvedSides` 不再返回这个号，所以一张触发单最多查到它第一条带价格的回报为止。快照路径的写入排在回报队列里、按号串行去查，最坏情况是每个待认腿的号最多等一次这个查询超时（5 秒），只发生在连上和重连时，这次不拆（#2344）。快照里触发单的成交客户端号是空的（REST `/trade/fills` 只有 `clOrdId`），写快照之前按交易所委托号从同一份快照的委托里把 `algoClOrdId` 回填到成交上。认腿缓存（`sides`、`legClaims`）在这一组子单全部结束时清掉对应的键。
  **为什么不是「按价格先认、`actualSide` 后到再改正」**：台账不许改已结束的委托（`ledger.order.alreadyEnded`，`ledger-store.test.ts` 有测试守着），而认错腿的那一轮回报里，触发出来的单常常已经成交到终态、对侧也已被收掉，事后无法把状态与成交量挪到另一张子单上；删了重建会换 id、破坏成交与订单轨迹对它的引用，所以在写台账之前就认对（#2341）；
  撤其中一张就是撤整项，一个撤算法单请求（号用止盈那张的，在全部子单里找，含已结束的）。
  这一项算法单自己结束（交易所撤了、没下成）、触发出来的单零成交就结束、任何一张有了成交，台账都把对侧一起收掉（成交中的那张不收）；认不出是哪一边又零成交结束的，整组收掉并写日志。
  现货买方向的子单数量不取触发出来的单的 `sz`（可能是计价币数量），只看成交量。
  子单的台账数量跟入场单的已成交量走（一手都没成交时留原委托量）。部分成交撤剩余后保护的是已成交量、触发后不会反向开仓，这一条是按 OKX 文档的做法推的，**待模拟盘实测**（`orders-algo-pending` 的 `sz`）。另几项也待实测：部分成交后生成的算法单带不带 `attachAlgoClOrdId`（文档写「普通单完全成交后」才生成）、`actualSide` 的真实取值、`order-algo` 的响应里（随单挂的止盈止损，按 `attachAlgoClOrdId` 查）有没有 `actualSide`（OKX v5 文档 REST 字段表写着 "Actual trigger side, tp: take profit sl: stop loss"，2026-11-25 读；真实响应待核对）；orders 的推送可能早于这项算法单变成 effective（那时 order-algo 查到的还没有 `actualSide`，这一次就退回按成交价认），先后关系待模拟盘核对。
