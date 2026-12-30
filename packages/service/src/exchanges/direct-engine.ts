// SPDX-License-Identifier: AGPL-3.0-only
// 急停、平仓直接问交易所，各家共用（#3579）：当场读挂单和仓位，照读到的办。判断撤哪些、留哪些、撤几轮跟 okx/trade/direct.ts 一样
// （那份先写的，带 OKX 的算法单分类）；各家只写「怎么读、怎么撤、怎么发平仓单」。不看台账、不看私有推送连没连着。
import { canon, dec, reverseQty } from '@katanaview/ledger'
import type { Text } from '@katanaview/market/wire/message'
import type {
  DirectClear,
  DirectLook,
  DirectOrder,
  DirectPart,
  DirectPending,
  DirectPosition,
  ExchangeDirect,
  TradeOutcome,
} from './direct.ts'

/** 读交易所一步最多试多久、一次最多等多久、失败隔多久再来；撤单等回话多久；撤几轮；平仓前撤挂单最多等多久；收下撤单隔多久再读（都同 okx/trade/direct.ts）。 */
const READ_MS = 5_000
const ATTEMPT_MS = 2_000
const RETRY_MS = 200
const CANCEL_MS = 5_000
const ROUNDS = 3
const DROP_MS = 2_000
const SETTLE_MS = 50

/** 挂着的一张。数量都是基础币。 */
export type Hanging = DirectOrder & {
  key: string
  part: DirectPart
  instId: string
  spot: boolean
  leg: 'net' | 'long' | 'short'
  /** 触发了才下的止盈止损，或触发以后剩下没成交完的。 */
  stop: boolean
  reduceOnly: boolean
  /** 一起挂、只会成交一张的那一组。 */
  ocoId?: string
}

/** 读的失败就抛，不能返回空的：空的会被当成「没有挂单」。 */
export type DirectPort = {
  exchange: Text
  parts: readonly DirectPart[]
  /** 这把密钥是不是这个账户的。 */
  mine(): Promise<boolean>
  orders(part: DirectPart): Promise<Hanging[]>
  positions(): Promise<DirectPosition[]>
  cancel(order: Hanging): Promise<TradeOutcome<unknown>>
  /** 撤不掉、又已经不在列表里的：是撤掉的还是成交了的。 */
  canceled(order: Hanging): Promise<boolean>
  cancelKnown(order: Parameters<ExchangeDirect['cancel']>[0]): Promise<TradeOutcome<unknown>>
  /** 只减仓的市价单；qty 是基础币数量，没有符号，已经按步长对好。 */
  close(position: DirectPosition, qty: string): Promise<TradeOutcome<{ ordId: string }>>
  /** 一张市价单的数量步长；读不到是 null。 */
  step(instrument: string): Promise<string | null>
  ended(instId: string, orderId: string): Promise<boolean>
  spot(instrument: string): Promise<{ ccy: string; available: string; total: string }>
  /** 被限频了：要等多久。 */
  backoff?(outcome: TradeOutcome<unknown>): number | null
  /** 再试也没用（密钥被拒）。 */
  final(error: unknown): boolean
  log(message: string): void
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
function within<T>(run: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    run,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

const leftOf = (order: Hanging) => dec(order.qty).minus(order.filledQty)
const sameBook = (a: { instId: string; leg: string }, b: { instId: string; leg: string }) =>
  a.instId === b.instId && a.leg === b.leg
const netOf = (positions: readonly DirectPosition[], order: Hanging) =>
  positions.filter((row) => sameBook(row, order)).reduce((sum, row) => sum.plus(dec(row.size)), dec('0'))

/** open 会开仓、加仓，撤；keep 护着仓位、只会减仓，留；later 要等反方向的挂单撤干净才说得准，这一轮先不动。 */
function judge(
  order: Hanging,
  live: readonly Hanging[],
  positions: readonly DirectPosition[],
): 'open' | 'keep' | 'later' {
  if (order.leg !== 'net') return (order.leg === 'long') === (order.side === 'sell') ? 'keep' : 'open'
  if (order.reduceOnly) return 'keep'
  if (order.spot) return order.side === 'sell' ? 'keep' : 'open'
  if (!order.stop) return 'open'
  const net = netOf(positions, order)
  const guarded = order.side === 'sell' ? net : net.negated()
  if (guarded.gt(0)) return 'keep'
  // 反方向的普通单要是抢在撤单前成交，仓位就翻过来，这张正护着它
  const flipping = live
    .filter((item) => !item.stop && sameBook(item, order) && item.side !== order.side && !item.reduceOnly)
    .reduce((sum, item) => sum.plus(leftOf(item)), guarded)
  return flipping.gt(0) ? 'later' : 'open'
}

const rowOf = (order: Hanging): DirectOrder => ({
  id: order.id,
  clientId: order.clientId,
  instrument: order.instrument,
  side: order.side,
  type: order.type,
  algo: order.algo,
  qty: order.qty,
  filledQty: order.filledQty,
  price: order.price,
  ...(order.marginMode ? { marginMode: order.marginMode } : {}),
})

export function createDirect(port: DirectPort): ExchangeDirect {
  const now = () => performance.now()
  const noAnswer = /*i18n*/ {
    id: 'service.exchange.direct.noAnswer',
    message: '{exchange}没有回话',
    values: { exchange: port.exchange },
  }

  /** 读到为止，最多 ms；密钥被拒的不再试。 */
  async function read<T>(run: () => Promise<T>, ms = READ_MS): Promise<T | null> {
    const until = now() + ms
    for (;;) {
      const left = until - now()
      if (left <= 0) return null
      const got = await within(
        run().then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        ),
        Math.min(left, ATTEMPT_MS),
      )
      if (got && 'value' in got) return got.value
      if (got) {
        port.log(`direct read failed: ${got.error instanceof Error ? got.error.message : String(got.error)}`)
        if (port.final(got.error)) return null
      }
      await sleep(Math.min(RETRY_MS, Math.max(0, until - now())))
    }
  }
  let owner = false
  async function mine() {
    owner ||= (await read(port.mine)) === true
    return owner
  }

  type Asked = { order: Hanging; outcome: TradeOutcome<unknown> }
  const cancelAll = (orders: readonly Hanging[], asked: Map<string, Asked>, ms = CANCEL_MS) =>
    Promise.all(
      orders.map(async (order) => {
        const outcome = (await within(port.cancel(order), ms)) ?? { kind: 'unknown' as const, message: 'timeout' }
        asked.set(order.key, { order, outcome })
      }),
    )

  /** 护仓的单照这时的仓位和同方向别的挂单成交后最多反向多少，算法同本机账户（ledger 的 reverseQty）。 */
  function reverseOf(order: Hanging, live: readonly Hanging[], positions: readonly DirectPosition[]): string {
    const hanging = (item: Hanging) => ({
      id: item.key,
      exchangeOrderId: `oco:${item.ocoId ?? item.key}`,
      instrument: item.instId,
      side: item.side,
      qty: canon(leftOf(item)),
      filledQty: '0',
    })
    return reverseQty(
      hanging(order),
      live.filter((item) => sameBook(item, order)).map(hanging),
      positions
        .filter((row) => sameBook(row, order))
        .map((row) => ({ instrument: row.instId, leg: 'net', qty: row.size })),
    )
  }

  async function clear(inFlight: () => Promise<boolean>): Promise<DirectClear> {
    const asked = new Map<string, Asked>()
    let live: Hanging[] = []
    let positions: DirectPosition[] | null = null
    let known: DirectPosition[] = []
    let missed = new Set<DirectPart>([...port.parts, 'positions'])
    const owned = await mine()
    for (let round = 0; owned; round += 1) {
      const before = missed
      const gone = new Set<DirectPart>()
      const sent: Promise<unknown>[] = []
      const dropped = new Set<string>()
      const drop = (orders: readonly Hanging[]) => {
        if (round >= ROUNDS || orders.length === 0) return
        for (const order of orders) dropped.add(order.key)
        sent.push(cancelAll(orders, asked))
      }
      // 上一轮把时间用完还没读到的，这一轮只再问一次
      const load = async <T>(part: DirectPart, run: () => Promise<T>): Promise<T | null> => {
        const got = await read(run, round > 0 && before.has(part) ? ATTEMPT_MS : READ_MS)
        if (got === null) gone.add(part)
        return got
      }
      // 先读挂单再读仓位：读到仓位以前成交的都在里面，不会把刚护上的止损当成加仓的
      live = (
        await Promise.all(
          port.parts.map(async (part) => {
            const rows = (await load(part, () => port.orders(part))) ?? []
            // 哪一类先到先撤：开仓的普通单不用等别的几类，也不用等仓位
            drop(rows.filter((order) => !order.stop && judge(order, rows, []) === 'open'))
            return rows
          }),
        )
      ).flat()
      const held = await load('positions', port.positions)
      positions = held
      if (held) {
        known = held
        drop(live.filter((order) => !dropped.has(order.key) && judge(order, live, held) === 'open'))
      }
      missed = gone
      await Promise.all(sent)
      const pending = await inFlight()
      if (round >= ROUNDS || (dropped.size === 0 && !pending)) break
      const waits = [...asked.values()].map(({ outcome }) => port.backoff?.(outcome) ?? SETTLE_MS)
      await sleep(Math.max(SETTLE_MS, ...waits))
    }
    const result: DirectClear = {
      missed: [...missed],
      canceled: [],
      closed: [],
      requested: [],
      kept: [],
      failed: [],
      positions: known,
    }
    const hanging = new Set(live.map((order) => order.key))
    await Promise.all(
      [...asked].map(async ([key, { order, outcome }]) => {
        const row = rowOf(order)
        // 最后一遍里没有它；它那一类没读到的话说不准
        const ended = !missed.has(order.part) && !hanging.has(key)
        if (outcome.kind === 'ok') (ended ? result.canceled : result.requested).push(row)
        else if (!ended) result.failed.push({ ...row, reason: outcome.message })
        else if (
          await within(
            port.canceled(order).catch(() => false),
            ATTEMPT_MS,
          )
        )
          result.canceled.push(row)
        else result.closed.push({ ...row, state: 'filled' })
      }),
    )
    for (const order of live) {
      if (asked.has(order.key)) continue
      // 三轮下来还没撤到的；仓位没读到的判断不了，留着
      if (positions && judge(order, live, positions) === 'open') {
        result.failed.push({
          ...rowOf(order),
          reason: /*i18n*/ { id: 'service.exchange.direct.stillThere', message: '撤了几轮还有新的挂上来' },
        })
        continue
      }
      const reduceOnly = order.reduceOnly || order.leg !== 'net' || order.spot
      result.kept.push({
        ...rowOf(order),
        reduceOnly,
        reverse: reduceOnly || !positions ? '0' : reverseOf(order, live, positions),
      })
    }
    return result
  }

  async function lookNow(): Promise<DirectLook> {
    if (!(await mine())) return { missed: [...port.parts], orders: [], positions: null }
    const [rows, positions] = await Promise.all([
      Promise.all(port.parts.map((part) => read(() => port.orders(part), ATTEMPT_MS))),
      read(port.positions),
    ])
    const live = rows.flatMap((list) => list ?? [])
    return {
      missed: port.parts.filter((_, index) => rows[index] === null),
      orders: live.map((order) => ({
        ...rowOf(order),
        key: order.key,
        instId: order.instId,
        leg: order.leg,
        guards: order.stop && judge(order, live, positions ?? []) !== 'open',
        ...(order.ocoId ? { ocoId: order.ocoId } : {}),
        part: order.part,
        live: order,
      })),
      positions,
    }
  }
  async function hanging(orders: readonly DirectPending[]): Promise<DirectPending[]> {
    if (orders.length === 0 || !(await mine())) return [...orders]
    const found = new Map<DirectPart, Set<string> | null>()
    await Promise.all(
      [...new Set(orders.map((order) => order.part))].map(async (part) => {
        const rows = await read(() => port.orders(part), ATTEMPT_MS)
        found.set(part, rows && new Set(rows.map(({ key }) => key)))
      }),
    )
    return orders.filter((order) => found.get(order.part)?.has(order.key) ?? true)
  }
  let looking: Promise<unknown> | null = null
  let nextLook: Promise<DirectLook> | null = null

  return {
    /** 正在读的那次可能早于叫它的时刻，不能拿来用：等它完再读一次，等着的几个共用。 */
    look() {
      if (nextLook) return nextLook
      const before = looking
      const run = (async () => {
        await (before ?? Promise.resolve())
        nextLook = null
        return lookNow()
      })()
      nextLook = run
      const done = run
        .catch(() => {})
        .finally(() => {
          if (looking === done) looking = null
        })
      looking = done
      return run
    },
    async drop(orders: readonly DirectPending[]) {
      const until = now() + DROP_MS
      const asked = new Map<string, Asked>()
      let left = orders.map((order) => order.live as Hanging)
      for (let round = 1; left.length > 0; round += 1) {
        await cancelAll(
          left.filter((order) => asked.get(order.key)?.outcome.kind !== 'ok'),
          asked,
          Math.max(1, until - now()),
        )
        const hanging = new Set<string>()
        await Promise.all(
          [...new Set(left.map((order) => order.part))].map(async (part) => {
            const rows = await read(() => port.orders(part), ATTEMPT_MS)
            for (const { key } of rows ?? left.filter((order) => order.part === part)) hanging.add(key)
          }),
        )
        left = left.filter((order) => hanging.has(order.key))
        // 收下了的等它从列表里消失；被拒的只试几次
        const accepted = left.some((order) => asked.get(order.key)?.outcome.kind === 'ok')
        if (now() >= until || (round >= ROUNDS && !accepted)) return
        if (left.length > 0) await sleep(SETTLE_MS * 2)
      }
    },
    hanging,
    clear,
    async cancel(order) {
      const outcome = (await mine()) ? await within(port.cancelKnown(order), CANCEL_MS) : null
      if (outcome?.kind === 'ok') return null
      return outcome?.message ?? noAnswer
    },
    positions: async () => ((await mine()) ? read(port.positions) : null),
    async close(position, qty) {
      // 密钥换过的先对上号，别平到别的账户去
      if (!(await mine())) return { kind: 'rejected', code: 'account', message: 'not this account' }
      const all = dec(position.size).abs()
      let size = qty === undefined ? all : dec(qty).abs()
      if (size.gt(all)) size = all
      if (qty !== undefined) {
        const step =
          (await within(
            port.step(position.instrument).catch(() => null),
            ATTEMPT_MS,
          )) ?? '0'
        const lots = dec(step).gt(0) ? size.div(dec(step)) : null
        if (size.isZero() || (lots && !lots.minus(lots.toFixed(0)).isZero()))
          return { kind: 'rejected', code: 'step', message: `${canon(size)} / ${step}` }
      }
      return (await within(port.close(position, canon(size)), CANCEL_MS)) ?? { kind: 'unknown', message: 'timeout' }
    },
    ended: async (instId, orderId) =>
      (await within(
        port.ended(instId, orderId).catch(() => false),
        ATTEMPT_MS,
      )) === true,
    spot: async (instrument) => ((await mine()) ? read(() => port.spot(instrument)) : null),
  }
}
