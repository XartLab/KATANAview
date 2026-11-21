// SPDX-License-Identifier: AGPL-3.0-only
// 强平（#1778）：OKX 永续的 liquidation-orders 通道，只有实时推送，没有公开的强平历史接口（文档里没有，待核对）。
//
// 出处：
// - 字段口径以 OKX 官方文档为准：https://www.okx.com/docs-v5/en/#public-data-websocket-liquidation-orders-channel ，2026-11-12 读。
//   订阅参数 { channel: 'liquidation-orders', instType: 'SWAP' }（走 /ws/v5/public），只能按产品类型订、不能按品种订，所以推来的是整个
//   SWAP 市场的强平，这里按 instId 挑出要的品种。推送 data[] 每项 { instType, instId, uly, instFamily, details[] }，
//   details[] 每项 { side, posSide, bkPx, sz, bkLoss, ccy, ts }：
//   side 是强平单自己的买卖方向（buy / sell）；posSide 是仓位方向（hedge 模式 long / short，净仓模式 net）；
//   bkPx 是「破产价」（与系统强平账户成交的价格）；sz 在永续上的单位是张；ts 是毫秒时间戳。
//   文档原话：「这不是 OKX 全部的强平」（只推近期的、抽样性质，面板上的强平不是全量）；「数据来自不同的源，更新不一定按时间顺序」。
// - 做法（订阅形状、方向判定、张数乘合约面值、按 instId 过滤）照 zadescoxp/order-flow-screener（Apache-2.0，提交 3b895b7）
//   lib/adapters/exchanges.ts 的 OKXFuturesAdapter，2026-11-12 读。
//
// 字段换算（Datafeed 的 Liquidation，约定同币安：side 是强平单的方向，sell = 多头被强平，buy = 空头被强平）：
// - side 必须是 buy / sell；posSide 为 long 时 side 应是 sell、short 时应是 buy，net 或没给就取 side（净仓模式下 side 就是强平单方向）。对不上的整条丢掉，不猜。
// - 价格取 bkPx；数量 = 张数 × 合约面值（baseAmount，反向合约按价格折算），都要是正数。
// - 没有编号：id 由时间、方向、价、张数拼出来（同一品种同一毫秒同价同量的两笔会被当成一笔，接受）。
//
// 历史：没有，所以「从连上那一刻开始记，不回补」。内存里每个品种留最近一小段，用在本机服务给前端续传（断线重连后按 since 补推）；
// 给了存档（deps.store，#1995）时收到的强平也并进本机存档，getLiquidations 读存档加内存，重启后接入以来收到过的还在。
// 没有人订阅时不订这条通道，那段时间的强平记不下来，所以界面把自选与工作区里的永续交给服务常驻订阅（derivatives-watch.ts，#1995）。
// 没有对着真实推送验证过：字段按上面的文档写，测试用的是文档示例。

import type { Liquidation, TradesRequest } from '@katanaview/market/datafeed'
import { fromRow, toRow, type DerivativesStore } from '../derivatives-store.ts'
import type { Message } from '@katanaview/market/wire/message'
import type { ServedStatusListener } from '@katanaview/market/wire/source'
import { baseAmount, type OkxMeta } from './mapping.ts'
import type { OkxPush, OkxTopic } from './types.ts'

/** 订阅主题：整个 SWAP 市场的强平（按产品类型订）。 */
export const LIQUIDATION_TOPIC: OkxTopic = { channel: 'liquidation-orders', instId: 'SWAP', byInstType: true }

/**
 * 推来的强平比现在早多少就丢掉（毫秒）。60 秒照参照仓库 lib/managers/marketDataManager.ts 的 MAX_LIQUIDATION_AGE_MS（2026-11-12 读），它没写依据，**待定**：
 * 要用实测的推送延迟分布定（#1778）。文档说各源的数据不保证按时间顺序，断线重连后也可能带来旧的。
 */
export const LIQUIDATION_MAX_AGE_MS = 60_000
/** 每个品种在内存里最多留几笔（数目取自币安同类接入，没有 OKX 的实测依据，待定，#1778）。 */
export const RING_SIZE = 500
/** 最后一个订阅者走了以后，这段记录再留多久（毫秒）：跟服务给前端的续传窗口（10 分钟，docs/architecture/local-service.md）一样。 */
export const RING_KEEP_MS = 10 * 60_000
/** 最多同时留几个品种的记录（同上，取自币安，待定，#1778）。 */
export const RING_SYMBOLS = 64

const NO_SPOT: Message = /*i18n*/ {
  id: 'service.okx.noSpotLiquidations',
  message: 'OKX 现货没有强平推送，只有永续有',
}

const num = (value: unknown): number => (typeof value === 'string' && value !== '' ? Number(value) : NaN)
const positive = (value: unknown): number | null => {
  const n = num(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

type Detail = { side?: unknown; posSide?: unknown; bkPx?: unknown; sz?: unknown; ts?: unknown }
type Item = { instId?: unknown; details?: unknown }

/** 这一笔强平被强平的是哪一方：sell = 多头，buy = 空头；posSide 与 side 对不上、不认识的返回 null。 */
function directionOf(posSide: unknown, side: unknown): 'buy' | 'sell' | null {
  if (side !== 'buy' && side !== 'sell') return null
  if (posSide === 'long') return side === 'sell' ? 'sell' : null
  if (posSide === 'short') return side === 'buy' ? 'buy' : null
  return posSide === 'net' || posSide === undefined || posSide === '' ? side : null
}

/**
 * 一次推送（data[]）里属于这个品种、不过期的强平；缺字段、方向对不上、数不对的丢掉（不抛）。
 * meta 是要的品种（永续）；now 是现在的毫秒，早于 now - LIQUIDATION_MAX_AGE_MS 的丢掉。
 */
export function liquidationsFromPush(data: readonly unknown[], meta: OkxMeta, now: number): Liquidation[] {
  const found: Liquidation[] = []
  for (const raw of data) {
    const item = raw as Item | null
    if (!item || typeof item !== 'object' || item.instId !== meta.instId || !Array.isArray(item.details)) continue
    for (const entry of item.details as unknown[]) {
      const detail = entry as Detail | null
      if (!detail || typeof detail !== 'object') continue
      const side = directionOf(detail.posSide, detail.side)
      const price = positive(detail.bkPx)
      const contracts = positive(detail.sz)
      const time = num(detail.ts)
      if (side === null || price === null || contracts === null || !Number.isFinite(time)) continue
      if (time < now - LIQUIDATION_MAX_AGE_MS) continue
      const amount = baseAmount(meta, contracts, price)
      if (!(amount > 0)) continue
      found.push({ id: `${time}-${side}-${detail.bkPx as string}-${detail.sz as string}`, time, price, amount, side })
    }
  }
  return found
}

type Subscriber = { onLiquidations: (liquidations: Liquidation[]) => void }

export type OkxLiquidationsDeps = {
  /** 收到的强平并进这里、getLiquidations 也读它（本机存档，#1995）。 */
  store?: DerivativesStore
  log?: (message: string, error?: unknown) => void
  stream: {
    subscribe(topic: OkxTopic, on: (push: OkxPush) => void): () => void
  }
  metaFor(ref: string): Promise<OkxMeta>
  now(): number
  /** 订阅被拒时往订阅方报状态（适配器里的 pushFailure）。 */
  pushFailure(push: OkxPush, onStatus: ServedStatusListener | undefined): push is Extract<OkxPush, { kind: 'error' }>
  /** 连接状态上报（适配器里的 trackLink；强平没有历史可补，恢复动作是空的）。 */
  trackLink(onStatus: ServedStatusListener | undefined, recover: () => void): () => void
}

export function createOkxLiquidations(deps: OkxLiquidationsDeps) {
  const rings = new Map<string, { items: Liquidation[]; touched: number }>()
  // 清空本地历史时内存里的最近强平也清掉，不然清完图上还能看到。
  deps.store?.onClear(() => rings.clear())
  const sessions = new Map<string, { add(subscriber: Subscriber, onStatus?: ServedStatusListener): () => void }>()

  const prune = () => {
    const now = deps.now()
    for (const [ref, ring] of rings) if (!sessions.has(ref) && now - ring.touched > RING_KEEP_MS) rings.delete(ref)
    while (rings.size > RING_SYMBOLS) {
      const idle = [...rings.keys()].find((ref) => !sessions.has(ref))
      if (idle === undefined) break
      rings.delete(idle)
    }
  }
  const ringOf = (ref: string) => {
    let ring = rings.get(ref)
    if (!ring) rings.set(ref, (ring = { items: [], touched: deps.now() }))
    ring.touched = deps.now()
    return ring
  }

  function open(ref: string, meta: OkxMeta, release: () => void) {
    const subscribers = new Set<Subscriber>()
    const failures = new Set<ServedStatusListener>()
    const stop = deps.stream.subscribe(LIQUIDATION_TOPIC, (push) => {
      if (push.kind === 'error') {
        for (const onStatus of Array.from(failures)) deps.pushFailure(push, onStatus)
        return
      }
      const fresh = liquidationsFromPush(push.data, meta, deps.now())
      if (fresh.length === 0) return
      const ring = ringOf(ref)
      const seen = new Set(ring.items.map((item) => item.id))
      const added = fresh.filter((item) => !seen.has(item.id) && seen.add(item.id))
      if (added.length === 0) return
      ring.items.push(...added)
      void deps.store
        ?.merge('liquidations', ref, added.map(toRow))
        .catch((error: unknown) => deps.log?.('强平存档写不进去', error))
      if (ring.items.length > RING_SIZE) ring.items.splice(0, ring.items.length - RING_SIZE)
      for (const subscriber of Array.from(subscribers)) subscriber.onLiquidations(added)
    })
    return {
      add(subscriber: Subscriber, onStatus?: ServedStatusListener) {
        subscribers.add(subscriber)
        if (onStatus) failures.add(onStatus)
        return () => {
          subscribers.delete(subscriber)
          if (onStatus) failures.delete(onStatus)
          if (subscribers.size > 0) return
          stop()
          release()
        }
      },
    }
  }

  return {
    /** 本进程这次运行里收到过的强平（OKX 没有历史）：升序，时间在 [start, end] 里最近的最多 limit 笔。现货没有强平，给空。 */
    async getLiquidations({ symbol, start, end, limit, signal }: TradesRequest): Promise<Liquidation[]> {
      signal.throwIfAborted()
      const meta = await deps.metaFor(symbol)
      prune()
      if (meta.product === 'spot' || !(limit > 0)) return []
      const live = rings.get(symbol)?.items ?? []
      const saved = deps.store ? (await deps.store.read('liquidations', symbol)).map(fromRow) : []
      // 内存里的与存档里的是同一笔时按内容认（时间、价、量、方向），不按 id：各家 id 的拼法不同。
      const same = (item: Liquidation) => `${item.time}|${item.price}|${item.amount}|${item.side}`
      const seen = new Set(live.map(same))
      const items = [...saved.filter((item) => !seen.has(same(item))), ...live].sort((a, b) => a.time - b.time)
      const inRange = items.filter(
        (item) => (start === undefined || item.time >= start) && (end === undefined || item.time <= end),
      )
      return inRange.length > limit ? inRange.slice(inRange.length - limit) : inRange
    },

    subscribeLiquidations(
      request: { symbol: string },
      onLiquidations: (liquidations: Liquidation[]) => void,
      onStatus?: ServedStatusListener,
    ): () => void {
      let stopped = false
      const stops: (() => void)[] = []
      void (async () => {
        try {
          const meta = await deps.metaFor(request.symbol)
          if (stopped) return
          if (meta.product === 'spot') {
            onStatus?.(false, NO_SPOT)
            return
          }
          prune()
          let session = sessions.get(request.symbol)
          if (!session) {
            const ref = request.symbol
            session = open(ref, meta, () => sessions.delete(ref))
            sessions.set(ref, session)
          }
          stops.push(
            session.add({ onLiquidations }, onStatus),
            deps.trackLink(onStatus, () => {}),
          )
        } catch (error) {
          if (!stopped) onStatus?.(false, error instanceof Error ? error.message : String(error))
        }
      })()
      return () => {
        stopped = true
        for (const stop of stops) stop()
      }
    },
  }
}
