// SPDX-License-Identifier: AGPL-3.0-only
// OKX 账户（只读，#405）用到的原始形状：只写我们读的字段，数字保持 OKX 给的字符串，换成数字在 mapping.ts。
// 字段名对照 okx-api@3.2.6 的类型（dist/mjs/types/rest/response/private-account.d.ts、private-trade.d.ts）：
// AccountConfiguration、AccountBalance / AccountBalanceDetail、AccountPosition、OrderListItem、OrderFill，2026-10-20 读；
// WebSocket 私有频道（account、positions、orders）的推送字段对照 ccxt 4.5.88 pro/okx.js 的注释样例；各字段的单位与取值说明来自记忆，标「待核对」的要对着官方文档再看一遍。

export type OkxAccountConfigRaw = {
  uid: string
  /** 账户层级：1 简单交易、2 单币种保证金、3 跨币种保证金、4 组合保证金（待核对）。 */
  acctLv: string
  /** net_mode 净持仓 / long_short_mode 双向持仓。 */
  posMode: string
  /** 这把密钥的权限，逗号分隔：read_only、trade、withdraw（待核对）。 */
  perm: string
}

export type OkxBalanceDetailRaw = {
  ccy: string
  eq: string
  cashBal: string
  availBal: string
  availEq: string
  frozenBal: string
  ordFrozen: string
  eqUsd: string
  upl: string
  uTime: string
}

export type OkxBalanceRaw = {
  /** 折合美元的总权益。 */
  totalEq: string
  uTime: string
  details: OkxBalanceDetailRaw[]
}

export type OkxPositionRaw = {
  posId: string
  instId: string
  instType: string
  /** long / short（双向持仓）或 net（净持仓，此时 pos 的正负是方向）。 */
  posSide: string
  pos: string
  avgPx: string
  markPx: string
  upl: string
  liqPx: string
  lever: string
  /** 维持保证金率（1 是 100%，跌到 1 开始强平）；全仓的占用保证金 imr；逐仓的 margin。用不上的那项 OKX 给空串。 */
  mgnRatio?: string
  imr?: string
  margin?: string
  mgnMode: string
  uTime: string
}

/** 随单挂的止盈止损、移动止损（attachAlgoOrds 的一项，只写用到的）。 */
export type OkxAttachedRaw = {
  attachAlgoId?: string
  attachAlgoClOrdId?: string
  tpTriggerPx?: string
  slTriggerPx?: string
  callbackRatio?: string
  callbackSpread?: string
  sz?: string
}

export type OkxOrderRaw = {
  ordId: string
  /** 'true' / 'false'（文档写的是字符串）。 */
  reduceOnly?: string
  clOrdId: string
  instId: string
  /** 以下两项只有直接读挂单时用。 */
  instType?: string
  posSide?: string
  /** 保证金模式：cross、isolated，现货是 cash。 */
  tdMode?: string
  side: string
  ordType: string
  state: string
  px: string
  sz: string
  accFillSz: string
  avgPx: string
  tag: string
  /** 随单挂的止盈止损被触发后的那张单带着算法单的客户端委托号（我们给的 attachAlgoClOrdId），没有是空串（#407，待核对）。 */
  algoClOrdId?: string
  /** 同上，算法单号；普通下的单是空串。 */
  algoId?: string
  /** 挂着的单上随单的止盈止损（只有直接读挂单时用）。 */
  attachAlgoOrds?: OkxAttachedRaw[]
  /** OCO 里先挂出去的限价止盈是 'true'，linkedAlgoOrd 指着它那一对的止损。 */
  isTpLimit?: string
  linkedAlgoOrd?: { algoId?: string }
  cTime: string
  uTime: string
  // 以下只在 orders 频道的推送里有：这一次推送对应的那一笔成交（没有成交时是空串）。
  tradeId?: string
  fillPx?: string
  fillSz?: string
  fillTime?: string
  fillFee?: string
  fillFeeCcy?: string
  /** T taker / M maker。 */
  execType?: string
}

export type OkxFillRaw = {
  instId: string
  tradeId: string
  ordId: string
  clOrdId: string
  billId: string
  tag: string
  fillPx: string
  fillSz: string
  side: string
  /** T taker / M maker。 */
  execType: string
  feeCcy: string
  /** 手续费，负数是付出。 */
  fee: string
  ts: string
}

/** GET /api/v5/account/bills-archive 的一行（资金费与划转入账用到的字段，OKX v5 文档 2026-12-31 核对）。 */
export type OkxBillRaw = {
  billId: string
  instId: string
  instType?: string
  /** 1 是划转 / 充提进出交易账户，8 是资金费（subType 173 支出、174 收入）。 */
  type: string
  subType?: string
  ccy: string
  /** 账户层余额变动，带符号（支出为负、收入为正）；逐仓模式下可能落在 posBalChg（实机待核对）。 */
  balChg: string
  posBalChg?: string
  pnl?: string
  ts: string
}

/**
 * GET /trade/orders-algo-pending 的一行（只写用到的）。reduceOnly 是字符串 'true' / 'false'；closeFraction 是 '1' 时触发后平掉整个仓位
 * （字段 2026-12-27 对过官方文档，逐项写在 trade/direct.test.ts；没在模拟盘上看过真的返回）。
 */
export type OkxPendingAlgoRaw = {
  algoId: string
  algoClOrdId?: string
  instId: string
  instType?: string
  ordType: string
  side: string
  posSide?: string
  /** 保证金模式：cross、isolated，现货是 cash。 */
  tdMode?: string
  sz: string
  reduceOnly?: string
  closeFraction?: string
  /** sz 的单位：现货按计价币下的是 quote_ccy。 */
  tgtCcy?: string
  /** 移动止损的触发价、激活价。 */
  moveTriggerPx?: string
  activePx?: string
  attachAlgoOrds?: OkxAttachedRaw[]
  triggerPx?: string
  tpTriggerPx?: string
  slTriggerPx?: string
}

/** orders-algo 与 algo-advance 的状态推送。 */
export type OkxAlgoPushRaw = {
  algoId: string
  algoClOrdId?: string
  instId: string
  state: string
  uTime: string
  /**
   * 触发的是哪一边，tp 或 sl。出处：OKX v5 文档 REST 字段表（order-algo、orders-algo-pending、orders-algo-history）写着
   * "Actual trigger side, tp: take profit sl: stop loss"；WS orders-algo 频道有这个字段但说明里没列取值（2026-11-25 读）。
   * 真实推送里随单挂的止盈止损触发后是否带它、没触发时是空串还是没有，待模拟盘核对。
   * 括号单的止盈止损共用一个客户端号，靠它认触发的是止盈还是止损；推送里没有时查 GET /trade/order-algo 的同名字段（待核对），再没有才按成交价认。
   */
  actualSide?: string
  /** 触发后实际下的数量与价格（同一节，字段含义待核对）；现在不用，只记着。 */
  actualSz?: string
  actualPx?: string
}

/** balance_and_position 频道推送（只取触发资金费与转账补读所需的字段，OKX v5 文档 2026-12-31 核对）。 */
export type OkxBalanceAndPositionRaw = {
  pTime?: string
  eventType?: string
}

/** 私有 WebSocket 推来的东西：账户、资金费事件、转账事件、持仓、委托、算法单推送；密钥被拒（rejected）；别的订阅错误（failed）。 */
export type OkxPrivatePush =
  | { kind: 'balance'; data: OkxBalanceRaw[] }
  | { kind: 'funding'; data: OkxBalanceAndPositionRaw[] }
  | { kind: 'transfer'; data: OkxBalanceAndPositionRaw[] }
  | { kind: 'positions'; data: OkxPositionRaw[] }
  | { kind: 'orders'; data: OkxOrderRaw[] }
  | { kind: 'algo'; data: OkxAlgoPushRaw[] }
  | { kind: 'rejected'; code: string; message: string }
  | { kind: 'failed'; code: string; message: string }
