// SPDX-License-Identifier: AGPL-3.0-only
// OKX 公开行情用到的原始形状：只写我们读的字段，数字一律保持 OKX 给的字符串（盘口校验和要原样的价格、数量字符串）。
// 字段名与含义的出处：OKX v5 文档 https://www.okx.com/docs-v5/en/ ，本次开发的网络读不到官方文档，
// 字段名对照的是 okx-api@3.2.6 的类型（dist/mjs/types/rest/response/public-data.d.ts）和 ccxt 4.5.88 pro/okx.js 里的注释样例，
// 2026-10-20 读；各字段的单位说明来自记忆，标「待核对」的要对着官方文档再看一遍。

export type OkxInstType = 'SPOT' | 'SWAP'

export type OkxInstrument = {
  instType: string
  instId: string
  /** 现货才有；永续是空串，基础币看 uly。 */
  baseCcy: string
  quoteCcy: string
  /** 永续的标的指数，如 BTC-USDT；现货是空串。 */
  uly: string
  settleCcy: string
  /** 永续一张合约的面值，单位见 ctValCcy。 */
  ctVal: string
  ctValCcy: string
  /** 合约乘数（OKX 公开 instruments 的 ctMult，永续现在都是 "1"）；现货没有。 */
  ctMult?: string
  tickSz: string
  lotSz: string
  minSz: string
  /** live 才可交易。 */
  state: string
  listTime: string
}

export type OkxTicker = {
  instId: string
  last: string
  open24h: string
  /** 24 小时成交量：永续是张数，现货是基础币（待核对）。 */
  vol24h: string
  /** 24 小时成交量，币为单位：现货是计价币数量，永续是基础币数量（待核对）。 */
  volCcy24h: string
  ts: string
}

/** GET /api/v5/public/funding-rate-history 的一行：fundingRate 是预测的、realizedRate 是实际结算的；fundingTime 是结算时刻（毫秒字符串）。 */
export type OkxFundingHistory = { instId: string; fundingRate: string; realizedRate?: string; fundingTime: string }
/** GET /api/v5/public/funding-rate：fundingRate 是当前这一期的，fundingTime 是这一期的结算时刻（还没到），nextFundingTime 是再下一期。 */
export type OkxFundingNow = { instId: string; fundingRate: string; fundingTime: string; nextFundingTime: string }

export type OkxOpenInterest = { instId: string; oi: string; oiCcy: string; oiUsd: string }

/** [时间, 开, 高, 低, 收, 成交量(张/基础币), 成交量(基础币), 成交额(计价币), 是否收盘 '0'|'1']，最新的在前。 */
export type OkxCandle = readonly string[]

export type OkxTrade = {
  instId: string
  tradeId: string
  px: string
  /** 现货是基础币数量，永续是张数（待核对）。 */
  sz: string
  /** 吃单方向。 */
  side: string
  ts: string
  /** 实时频道才有：这一条合了几笔（同一张吃单在同一价位的），tradeId 是最后一笔的号；REST 一笔一条，没有。 */
  count?: string
}

/** 盘口一档：[价格, 数量, 已废弃的强平单数, 订单数]；0 数量表示这一档没了。 */
export type OkxBookLevel = readonly string[]

export type OkxBookData = {
  asks: OkxBookLevel[]
  bids: OkxBookLevel[]
  ts: string
  /** books 现行协议固定为 0。非零值是前 25 档的有符号 CRC32。 */
  checksum?: number
  /** 这条推送接在哪个序号后面；第一条整本是 -1。 */
  prevSeqId?: number
  seqId?: number
}

/**
 * 订阅主题。绝大多数通道按品种订（instId）；有的通道只能按产品类型订（liquidation-orders 的订阅参数是 instType，
 * OKX 官方文档 Public Data › WebSocket › Liquidation orders channel，2026-11-12 读）：这时 byInstType 为 true，
 * instId 里放的是产品类型（如 'SWAP'），订阅参数与推送里的 arg 都用 instType 这个名字。
 */
export type OkxTopic = { channel: string; instId: string; byInstType?: true }

export type OkxPush =
  | { kind: 'data'; action: 'snapshot' | 'update' | undefined; data: unknown[] }
  | { kind: 'error'; message: string }

export type OkxLinkState = 'up' | 'down'
