// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthLevel, DepthUpdate } from '@katanaview/market/wire/datafeed'
import type { Message } from '@katanaview/market/wire/message'
import type { ServedStatusListener } from '@katanaview/market/wire/source'
import { createBook, type RawLevel } from './book.ts'
import { baseAmount, type OkxMeta } from './mapping.ts'
import type { OkxStream } from './stream.ts'
import type { OkxBookData, OkxLinkState } from './types.ts'
import type { UtaMarket } from './uta-market.ts'

// 一路盘口订阅（Datafeed.subscribeDepth）：订 OKX 的 books 通道（400 档，公开、不需要登录；books-l2-tbt 等逐笔深档要登录，本票不接），
// 先收整本，之后每条增量先验序号（prevSeqId 接得上上一条的 seqId）和校验和，验不过、断档、断线都是同一件事：
// 丢掉手里的盘口、退订再订拿新的整本，整本到了才再往外推（推 snapshot: true，下游「整本即重置」）。
// 在拿到新整本之前收到的增量一律丢掉（那是旧订阅的尾巴）。连续失败按指数退避重订，免得算法有误时（校验和待核对，见 book.ts）空转打满连接。

export const BOOK_CHANNEL = 'books'

export type DepthOptions = {
  stream: OkxStream
  meta: OkxMeta
  uta?: UtaMarket
  /** 连接状态（断了就等整本）。 */
  link: { state(): OkxLinkState | 'idle'; subscribe(listener: (state: OkxLinkState) => void): () => void }
  /** 第几次连续失败后等多久重订，毫秒。默认 0、250、500、1000…封顶 15 秒。 */
  backoff?: (failures: number) => number
}

const defaultBackoff = (failures: number) => (failures <= 1 ? 0 : Math.min(15_000, 250 * 2 ** (failures - 2)))

function levels(raw: readonly RawLevel[], meta: OkxMeta): DepthLevel[] {
  return raw.map(({ price, size }) => {
    const value = Number(price)
    return { price: value, amount: baseAmount(meta, Number(size), value) }
  })
}

export function subscribeOkxDepth(
  options: DepthOptions,
  onDepth: (update: DepthUpdate) => void,
  onStatus?: ServedStatusListener,
): () => void {
  const { stream, meta, link } = options
  const backoff = options.backoff ?? defaultBackoff
  const topic = { channel: BOOK_CHANNEL, instId: meta.instId }
  const book = createBook()
  let awaiting = true
  let failures = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  // UTA 只有五档，不能用它接官方增量，也不能覆盖已拿到的整本。
  let utaTime = 0
  const stopUta = options.uta?.subscribe(meta.instId, ({ book: preview }) => {
    if (!preview || Number(preview.ts) <= utaTime) return
    utaTime = Number(preview.ts)
    onDepth({ time: utaTime, snapshot: true, bids: levels(preview.bids, meta), asks: levels(preview.asks, meta) })
  })

  const resync = (why: Message) => {
    book.reset()
    awaiting = true
    failures += 1
    onStatus?.(false, /*i18n*/ { id: 'service.okx.depthResync', message: '订单簿{why}，正在重订', values: { why } })
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      if (!stopped) stream.resubscribe(topic)
    }, backoff(failures))
  }

  // 已经有别人订着这个主题：OKX 的整本只在订阅那一刻发给订阅的人，后来者赶不上，所以订上以后让它重订一次，大家一起拿新的整本。
  const joining = stream.subscribers(topic) > 0
  const stopStream = stream.subscribe(topic, (push) => {
    if (push.kind === 'error') {
      onStatus?.(
        false,
        /*i18n*/ {
          id: 'service.okx.depthRejected',
          message: 'OKX 拒绝了订单簿订阅：{detail}',
          values: { detail: push.message },
        },
      )
      return
    }
    // 订阅回执之前的旧推送、重订之前排着的增量：没有新整本就不认。
    if (awaiting && push.action !== 'snapshot') return
    for (const item of push.data) {
      const result = book.apply(push.action, item as OkxBookData)
      if (!result.ok) {
        const why =
          result.reason === 'checksum'
            ? /*i18n*/ { id: 'service.okx.depthChecksum', message: '校验和不符' }
            : result.reason === 'malformed'
              ? /*i18n*/ { id: 'service.okx.depthMalformed', message: '数据异常' }
              : /*i18n*/ { id: 'service.okx.depthGap', message: '序号断档' }
        resync(why)
        return
      }
      const time = Number.isFinite(result.time) ? result.time : Date.now()
      if (push.action === 'snapshot') {
        stopUta?.()
        awaiting = false
      }
      // 官方首本可能比预览旧。仍按序合并，追上预览时必须发完整簿，不能直接发增量。
      if (time < utaTime) continue
      if (push.action === 'snapshot' || utaTime > 0) {
        const whole = book.levels()
        utaTime = 0
        failures = 0
        onDepth({ time, snapshot: true, bids: levels(whole.bids, meta), asks: levels(whole.asks, meta) })
        onStatus?.(true)
      } else if (result.changed.bids.length > 0 || result.changed.asks.length > 0) {
        failures = 0
        onDepth({
          time,
          snapshot: false,
          bids: levels(result.changed.bids, meta),
          asks: levels(result.changed.asks, meta),
        })
      }
    }
  })

  if (joining) stream.resubscribe(topic)

  const stopLink = link.subscribe((state) => {
    if (state === 'down') {
      book.reset()
      awaiting = true
      onStatus?.(false, /*i18n*/ { id: 'service.okx.depthLinkDown', message: 'OKX 行情连接断开，重连后会重新取整本' })
    }
  })
  if (link.state() === 'down')
    onStatus?.(false, /*i18n*/ { id: 'service.okx.depthLinkDown', message: 'OKX 行情连接断开，重连后会重新取整本' })

  return () => {
    stopped = true
    stopUta?.()
    if (timer) clearTimeout(timer)
    stopLink()
    stopStream()
  }
}
