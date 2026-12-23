// SPDX-License-Identifier: AGPL-3.0-only
import type { OkxBookData, OkxBookLevel } from './types.ts'

// 盘口维护：整本 / 增量、序号接续、校验和。纯逻辑，不碰网络。okx-api 管连接与心跳，不管盘口（它的源码里没有 checksum，seqId 也只出现在一个无关的类型里）。
//
// 规则的出处（2026-10-20 整理）：
// - 序号：books 通道每条推送带 prevSeqId、seqId，第一条整本的 prevSeqId 是 -1，之后每条的 prevSeqId 必须等于上一条的 seqId，
//   不等就是丢了包（ccxt 4.5.88 pro/okx.js 的 handleOrderBookMessage 做同样的判断，读自 npm 包源码）。
//   seqId 比 prevSeqId 小是服务端维护后序号重置（官方文档的说法，待核对），一样当断档处理，重订拿新的整本。
// - 2026-06-23 起 books 的 checksum 固定为 0，整本与增量一律依赖序号。
//   https://www.okx.com/docs-v5/log_en/ （2026-12-22 核对）。非零值仍验证旧协议。
// - 非零校验和：取买盘、卖盘各前 25 档，
//   按 买1价:买1量:卖1价:卖1量:买2价:买2量:… 交叉拼成字符串（价格和数量用推送里的原字符串，不转数字，否则 "0.50" 会变 "0.5"），
//   一侧不足 25 档就只拼另一侧剩下的；对这个字符串算 CRC32，结果当有符号 32 位整数，跟推送里的 checksum 比。
//   ccxt 的 okx.js 只比序号、不算校验和，cryptofeed 3.0.1、nautilus-okx 0.66.0 也只解析 checksum 字段不验证，所以没有第二份实现可对照。
//   算错的后果是「每次都校验失败、盘口一直不出」（失败即整本重订），不会显示错的盘口；上线前要在本机对着真实行情核一遍。

export const CHECKSUM_DEPTH = 25

let table: Int32Array | null = null

function crcTable(): Int32Array {
  if (table) return table
  const built = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    built[n] = c
  }
  table = built
  return built
}

/** 标准 CRC-32（IEEE 802.3，zlib 用的那个），返回有符号 32 位整数。 */
export function crc32(text: string): number {
  const lookup = crcTable()
  let crc = -1
  for (const byte of new TextEncoder().encode(text)) crc = lookup[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return ~crc | 0
}

export type RawLevel = { price: string; size: string }

/** 买盘从高到低、卖盘从低到高各取前 25 档交叉拼接，算 CRC32。 */
export function bookChecksum(bids: readonly RawLevel[], asks: readonly RawLevel[]): number {
  const parts: string[] = []
  for (let i = 0; i < CHECKSUM_DEPTH; i++) {
    const bid = bids[i]
    const ask = asks[i]
    if (bid) parts.push(bid.price, bid.size)
    if (ask) parts.push(ask.price, ask.size)
  }
  return crc32(parts.join(':'))
}

export type BookChange = { bids: RawLevel[]; asks: RawLevel[] }

export type ApplyResult =
  | { ok: true; changed: BookChange; time: number }
  | { ok: false; reason: 'checksum' | 'gap' | 'orphan' | 'malformed'; detail: string }

const parseLevel = (raw: OkxBookLevel): RawLevel | null =>
  Array.isArray(raw) && raw.length >= 2 && Number.isFinite(Number(raw[0])) && Number.isFinite(Number(raw[1]))
    ? { price: raw[0], size: raw[1] }
    : null

/** 一本盘口。价位以数值为键（"0.50" 与 "0.5" 是同一档），存最近一次推送里的原字符串。 */
export type OkxBook = {
  apply(action: 'snapshot' | 'update' | undefined, message: OkxBookData): ApplyResult
  /** 整本（买从高到低、卖从低到高）。 */
  levels(): { bids: RawLevel[]; asks: RawLevel[] }
  reset(): void
}

export function createBook(): OkxBook {
  const bids = new Map<number, RawLevel>()
  const asks = new Map<number, RawLevel>()
  let seqId: number | null = null

  const sorted = () => ({
    bids: [...bids.entries()].sort((a, b) => b[0] - a[0]).map(([, raw]) => raw),
    asks: [...asks.entries()].sort((a, b) => a[0] - b[0]).map(([, raw]) => raw),
  })

  const reset = () => {
    bids.clear()
    asks.clear()
    seqId = null
  }

  const merge = (side: Map<number, RawLevel>, rows: readonly OkxBookLevel[], into: RawLevel[]): boolean => {
    for (const row of rows) {
      const parsed = parseLevel(row)
      if (!parsed) return false
      into.push(parsed)
      const key = Number(parsed.price)
      if (Number(parsed.size) === 0) side.delete(key)
      else side.set(key, parsed)
    }
    return true
  }

  return {
    apply(action, message) {
      if (action !== 'snapshot' && action !== 'update')
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 诊断细节，只进测试的失败说明，不发到界面
        return { ok: false, reason: 'malformed', detail: `认不得的 action：${String(action)}` }
      if (!Array.isArray(message.bids) || !Array.isArray(message.asks))
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 诊断细节，只进测试的失败说明，不发到界面
        return { ok: false, reason: 'malformed', detail: '订单簿推送缺 bids / asks' }
      if (
        message.checksum === 0 &&
        (!Number.isSafeInteger(message.seqId) ||
          !Number.isSafeInteger(message.prevSeqId) ||
          (action === 'snapshot' && message.prevSeqId !== -1))
      ) {
        reset()
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 协议诊断详情
        return { ok: false, reason: 'gap', detail: '零校验值的订单簿缺少有效序号' }
      }
      if (action === 'update') {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 诊断细节，只进测试的失败说明，不发到界面
        if (seqId === null) return { ok: false, reason: 'orphan', detail: '还没有整本就收到增量' }
        const { prevSeqId } = message
        // 增量必须带序号：没有就没法证明没丢包，保守按断档处理。
        if (typeof prevSeqId !== 'number' || typeof message.seqId !== 'number')
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 诊断细节，只进测试的失败说明，不发到界面
          return { ok: false, reason: 'gap', detail: '增量没带 prevSeqId / seqId' }
        if (prevSeqId !== seqId || message.seqId < prevSeqId) {
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 诊断细节，只进测试的失败说明，不发到界面
          const detail = `序号接不上：期望 prevSeqId ${seqId}，收到 ${prevSeqId} → ${message.seqId}`
          reset()
          return { ok: false, reason: 'gap', detail }
        }
      } else {
        reset()
      }
      const changed: BookChange = { bids: [], asks: [] }
      if (!merge(bids, message.bids, changed.bids) || !merge(asks, message.asks, changed.asks)) {
        reset()
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 诊断细节，只进测试的失败说明，不发到界面
        return { ok: false, reason: 'malformed', detail: '订单簿一档的价格或数量不是数' }
      }
      seqId = typeof message.seqId === 'number' ? message.seqId : (seqId ?? 0)
      if (typeof message.checksum === 'number' && message.checksum !== 0) {
        const view = sorted()
        const mine = bookChecksum(view.bids, view.asks)
        if (mine !== message.checksum) {
          reset()
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 诊断细节，只进测试的失败说明，不发到界面
          return { ok: false, reason: 'checksum', detail: `校验和不符：自己算 ${mine}，推送 ${message.checksum}` }
        }
      }
      return { ok: true, changed, time: Number(message.ts) }
    },
    levels: sorted,
    reset,
  }
}
