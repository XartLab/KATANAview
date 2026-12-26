// SPDX-License-Identifier: AGPL-3.0-only
// 急停、平仓直接问交易所：当场用 REST 读挂单和仓位，照读到的办。不看台账、不看回报排没排完、不看私有推送连没连着——
// 要急停的时候，这三样可能正好是坏的。台账靠平常的回报自己跟上，这里不写它。
import { canon, dec, reverseQty } from '@katanaview/ledger'
import { KATANA_ORDER_TAG } from '@katanaview/market/wire/account'
import type { Text } from '@katanaview/market/wire/message'
import { refFromInstId } from '../account/mapping.ts'
import { decimalOf, type MetaByRef } from '../account/ledger-sink.ts'
import { OkxApiError, PENDING_PAGE, type OkxPrivateRest } from '../account/rest.ts'
import type { OkxOrderRaw, OkxPendingAlgoRaw, OkxPositionRaw } from '../account/types.ts'
import { baseAmount } from '../mapping.ts'
import type { OkxTradeRest, TradeOutcome } from './rest.ts'

/** 读交易所：一步最多试这么久，中间一次没回话或出错就重来。 */
const READ_MS = 5_000
const ATTEMPT_MS = 2_000
const RETRY_MS = 200
/** 撤单等回话最多这么久：没回话的由后面再读一遍来定。 */
const CANCEL_MS = 5_000
/** 撤完再读还有，最多撤几轮。 */
const ROUNDS = 3
/** 撤单限频是每个品种每 2 秒 60 次（OKX v5 文档 Cancel order）：一次发这么多，超过的隔 2 秒再发。 */
const BURST = 50
const BURST_MS = 2_000
/** 交易所收下撤单到挂单列表里没有它，隔一下再读。 */
const SETTLE_MS = 50
/** 品种目录只用来把张数写成基础币，读不到就写张数，不为它多等。 */
const SPECS_MS = 1_000
/** 一次只能问一类的计划单；前两组是会护着仓位的，读不到就算没读到。后面几类这里不会下，别的程序可能下。 */
const ALGO_TYPES = ['conditional,oco', 'trigger', 'move_order_stop'] as const
const RARE_ALGO_TYPES = ['iceberg', 'twap', 'chase'] as const

export type DirectOrder = {
  /** 交易所的委托号或算法单号。 */
  id: string
  /** 我们给的客户端号；别的程序下的是空。 */
  clientId: string
  /** 品种；认不得的写交易所的编号。 */
  instrument: string
  side: 'buy' | 'sell'
  type: 'market' | 'limit' | 'stop'
  /** 是条件单、随单的止盈止损，不是普通委托。 */
  algo: boolean
  qty: string
  filledQty: string
  price: string | null
  /** 数量是张数：合约面值没读到。 */
  contracts?: true
}
export type DirectPosition = {
  instId: string
  instrument: string
  leg: 'net' | 'long' | 'short'
  /** 带符号的张数。 */
  size: string
  /** 带符号的基础币数量；合约面值没读到是 null。 */
  qty: string | null
  avgPrice: string | null
  marginMode: string
}
export type DirectClear = {
  /** 最后一次读成功了。false：没能确认，下面是已知的。 */
  confirmed: boolean
  /** 交易所上已经没有了的。 */
  canceled: DirectOrder[]
  /** 撤单到的时候已经成交、已经结束的。 */
  closed: (DirectOrder & { state: string })[]
  /** 撤单收下了，没能再读一遍。 */
  requested: DirectOrder[]
  /** reverse：照这时的仓位成交后最多反向（没有仓位时新开）多少。 */
  kept: (DirectOrder & { reduceOnly: boolean; reverse: string })[]
  failed: (DirectOrder & { reason: Text })[]
  positions: DirectPosition[]
}

export type OkxDirect = {
  /** 撤会开仓、加仓的单，留护着仓位的；inFlight：等还在路上的下单有结果，路上有过是 true。 */
  clear(inFlight: () => Promise<boolean>): Promise<DirectClear>
  /** 只凭台账撤一张普通单（交易所读不到的时候）；撤成了是 null，没撤成是原因。 */
  cancel(order: { instrument: string; clientId: string; exchangeId: string | null }): Promise<Text | null>
  /** 现在的仓位；读不到是 null。 */
  positions(): Promise<DirectPosition[] | null>
  /** 不经台账发一张只减仓的市价单：账户通道没连着时平仓用。 */
  close(position: DirectPosition): Promise<TradeOutcome<unknown>>
  /** 现货：卖掉可用余额，最多 limit。没有可卖的是 none。 */
  sell(instrument: string, limit: string | null): Promise<TradeOutcome<unknown> | 'none' | null>
}

type Live = {
  key: string
  algo: boolean
  raw: OkxOrderRaw | OkxPendingAlgoRaw
  /** 触发了才下的止盈止损、计划单。 */
  stop: boolean
  side: 'buy' | 'sell'
  left: ReturnType<typeof dec>
}
type Read = { live: Live[]; positions: OkxPositionRaw[] }

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
/** 等 ms 还没有结果就是 null；计时器不留着。 */
function within<T>(run: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    run,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

const isSpot = (raw: { instId: string }) => raw.instId.split('-').length === 2
const isReduceOnly = (raw: OkxOrderRaw | OkxPendingAlgoRaw) =>
  String(raw.reduceOnly) === 'true' || ('closeFraction' in raw && raw.closeFraction === '1')
/** 双向持仓里平掉一条腿的方向。 */
const closesLeg = (posSide: string | undefined, side: string) =>
  (posSide === 'long' && side === 'sell') || (posSide === 'short' && side === 'buy')
const isLeg = (posSide: string | undefined) => posSide === 'long' || posSide === 'short'

/** 品种的净仓位（张，带符号）。 */
const netOf = (positions: readonly OkxPositionRaw[], instId: string) =>
  positions
    .filter((row) => row.instId === instId && !isLeg(row.posSide))
    .reduce((sum, row) => sum.plus(dec(row.pos || '0')), dec('0'))
/** 这张单护着多少（负数是同方向，成交了会加仓）。 */
const guardedBy = (order: Live, positions: readonly OkxPositionRaw[]) => {
  const net = netOf(positions, order.raw.instId)
  return order.side === 'sell' ? net : net.negated()
}

/** open 会开仓、加仓，撤；keep 护着仓位、只会减仓，留；later 要等反方向的挂单撤干净才说得准，这一轮先不动。 */
function judge(order: Live, read: Read): 'open' | 'keep' | 'later' {
  const { raw, side, stop } = order
  if (isLeg(raw.posSide)) return closesLeg(raw.posSide, side) ? 'keep' : 'open'
  if (isReduceOnly(raw)) return 'keep'
  if (isSpot(raw)) {
    // 币币杠杆的仓位怎么算方向说不准：止损不撤
    if (raw.instType === 'MARGIN') return stop ? 'keep' : 'open'
    return side === 'sell' ? 'keep' : 'open'
  }
  if (!stop) return 'open'
  const guarded = guardedBy(order, read.positions)
  if (guarded.gt(0)) return 'keep'
  // 反方向的普通单要是抢在撤单前成交，仓位就翻过来，这张正护着它
  const flipping = read.live
    .filter((item) => !item.algo && item.raw.instId === raw.instId && item.side !== side && !isReduceOnly(item.raw))
    .reduce((sum, item) => sum.plus(item.left), guarded)
  return flipping.gt(0) ? 'later' : 'open'
}

export function createOkxDirect(options: {
  /** 这把密钥是不是这个账户的；不知道就先问交易所。 */
  uid: string
  known: boolean
  rest: OkxPrivateRest
  trade: OkxTradeRest
  metas: () => Promise<MetaByRef>
  log: (message: string) => void
}): OkxDirect {
  const { rest, trade, log } = options
  const now = () => performance.now()

  /** 读到为止，最多 READ_MS；密钥被拒的不再试。 */
  async function read<T>(run: () => Promise<T>): Promise<T | null> {
    const until = now() + READ_MS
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
        log(`直接读 OKX 失败：${got.error instanceof Error ? got.error.message : String(got.error)}`)
        if (got.error instanceof OkxApiError && got.error.kind === 'auth') return null
      }
      await sleep(Math.min(RETRY_MS, Math.max(0, until - now())))
    }
  }

  let owner = options.known
  /** 密钥换过、旧存档没记账户号的：先对上号，别撤到别的账户去。 */
  async function mine(): Promise<boolean> {
    if (owner) return true
    const rows = await read(() => rest.config())
    owner = rows?.[0]?.uid === options.uid
    return owner
  }

  async function pages<T>(load: (after?: string) => Promise<T[]>, idOf: (row: T) => string): Promise<T[]> {
    const rows: T[] = []
    for (;;) {
      const batch = await load(rows.length === 0 ? undefined : idOf(rows.at(-1)!))
      rows.push(...batch)
      if (batch.length < PENDING_PAGE) return rows
    }
  }
  const sideOf = (side: string): 'buy' | 'sell' => (side === 'sell' ? 'sell' : 'buy')
  const algoPages = (type: string) =>
    pages(
      (after) => rest.pendingAlgos(type, after),
      (row) => row.algoId,
    )
  async function readOrders(): Promise<Live[]> {
    const [plain, ...algos] = await Promise.all([
      pages(
        (after) => rest.pendingOrders(after),
        (row) => row.ordId,
      ),
      ...ALGO_TYPES.map(algoPages),
      ...RARE_ALGO_TYPES.map((type) =>
        algoPages(type).catch((error: unknown) => {
          log(`读不到 OKX 的 ${type} 单：${error instanceof Error ? error.message : String(error)}`)
          return [] as OkxPendingAlgoRaw[]
        }),
      ),
    ])
    return [
      ...plain.map((raw) => ({
        key: `order:${raw.ordId}`,
        algo: false,
        raw,
        // 止损、止盈触发以后剩下没成交完的那张：还是在护着仓位
        stop: Boolean(raw.algoId || raw.algoClOrdId),
        side: sideOf(raw.side),
        left: dec(raw.sz || '0').minus(raw.accFillSz || '0'),
      })),
      ...algos.flat().map((raw) => ({
        key: `algo:${raw.algoId}`,
        algo: true,
        raw,
        stop: !(RARE_ALGO_TYPES as readonly string[]).includes(raw.ordType),
        side: sideOf(raw.side),
        left: dec(raw.sz || '0'),
      })),
    ]
  }

  const cancelOne = (order: Live): Promise<TradeOutcome<unknown>> =>
    order.algo
      ? trade.cancelAlgo({ instId: order.raw.instId, algoId: (order.raw as OkxPendingAlgoRaw).algoId })
      : trade.cancel({ instId: order.raw.instId, ordId: (order.raw as OkxOrderRaw).ordId })
  type Asked = { order: Live; outcome: TradeOutcome<unknown> }
  async function cancelAll(orders: readonly Live[], asked: Map<string, Asked>) {
    for (let from = 0; from < orders.length; from += BURST) {
      if (from > 0) await sleep(BURST_MS)
      await Promise.all(
        orders.slice(from, from + BURST).map(async (order) => {
          const outcome = (await within(cancelOne(order), CANCEL_MS)) ?? {
            kind: 'unknown' as const,
            message: 'timeout',
          }
          asked.set(order.key, { order, outcome })
        }),
      )
    }
  }

  const specs = () =>
    within(
      options.metas().catch(() => null),
      SPECS_MS,
    )
  const instrumentOf = (instId: string) => refFromInstId(instId) ?? instId
  /** 张数换成基础币；没有面值是 null。 */
  function inBase(metas: MetaByRef | null, instId: string, size: string, price: string | null): string | null {
    if (isSpot({ instId })) return canon(dec(size))
    const meta = metas?.get(instrumentOf(instId))
    if (!meta) return null
    if (!meta.inverse) return canon(dec(size).times(decimalOf(meta.ctVal)))
    return Number(price) > 0 ? decimalOf(baseAmount(meta, Number(size), Number(price))) : null
  }
  /** 护仓的单照这时的仓位和同方向别的挂单成交后最多反向多少（张），算法同本机账户（ledger 的 reverseQty）。 */
  function reverseOf(order: Live, { live, positions }: Read): string {
    const hanging = (item: Live) => ({
      id: item.key,
      instrument: item.raw.instId,
      side: item.side,
      qty: canon(item.left),
      filledQty: '0',
    })
    return reverseQty(
      hanging(order),
      live.filter((item) => !isLeg(item.raw.posSide)).map(hanging),
      positions
        .filter((row) => !isLeg(row.posSide))
        .map((row) => ({ instrument: row.instId, leg: 'net', qty: row.pos || '0' })),
    )
  }
  /** 普通单上随单挂着、还有触发价的止盈止损。 */
  const attachedOf = (order: Live) =>
    order.algo
      ? []
      : ((order.raw as OkxOrderRaw).attachAlgoOrds ?? [])
          .filter((item) => Number(item.slTriggerPx) > 0 || Number(item.tpTriggerPx) > 0)
          .map((item, index) => ({
            key: `attached:${order.raw.instId}:${item.attachAlgoClOrdId || item.attachAlgoId || index}`,
            item,
          }))
  /** 留着的现货卖单随单挂的止盈止损是买单，卖单成交后会再买回来：改单把触发价清成 0，卖单不动。 */
  async function dropBuyback(order: Live, asked: Map<string, Asked>) {
    const raw = order.raw as OkxOrderRaw
    const attached = attachedOf(order)
    for (const { key, item } of attached) {
      const request = {
        instId: raw.instId,
        ordId: raw.ordId,
        ...(raw.px ? { newPx: raw.px } : {}),
        attachAlgoOrds: [
          {
            ...(item.attachAlgoClOrdId
              ? { attachAlgoClOrdId: item.attachAlgoClOrdId }
              : { attachAlgoId: item.attachAlgoId }),
            ...(Number(item.tpTriggerPx) > 0 ? { newTpTriggerPx: '0' } : {}),
            ...(Number(item.slTriggerPx) > 0 ? { newSlTriggerPx: '0' } : {}),
          },
        ],
      }
      const outcome = (await within(trade.amend(request), CANCEL_MS)) ?? {
        kind: 'unknown' as const,
        message: 'timeout',
      }
      const algo = {
        ...item,
        algoId: item.attachAlgoId || item.attachAlgoClOrdId || '',
        algoClOrdId: item.attachAlgoClOrdId,
        instId: raw.instId,
        instType: raw.instType,
        side: raw.side === 'sell' ? 'buy' : 'sell',
        sz: item.sz || raw.sz,
        ordType: 'conditional',
      } as OkxPendingAlgoRaw
      const leg: Live = { key, algo: true, raw: algo, stop: true, side: sideOf(algo.side), left: dec(algo.sz || '0') }
      asked.set(key, { order: leg, outcome })
    }
    return attached.length
  }
  const present = (px: string | undefined) => (Number(px) > 0 ? px! : null)
  function describe(order: Live, metas: MetaByRef | null): DirectOrder {
    const plain = order.algo ? null : (order.raw as OkxOrderRaw)
    const algo = order.algo ? (order.raw as OkxPendingAlgoRaw) : null
    const price = plain
      ? present(plain.px)
      : (present(algo!.triggerPx) ?? present(algo!.slTriggerPx) ?? present(algo!.tpTriggerPx))
    const size = order.raw.sz || '0'
    const filled = plain?.accFillSz || '0'
    const qty = inBase(metas, order.raw.instId, size, price)
    return {
      id: plain ? plain.ordId : algo!.algoId,
      clientId: plain ? plain.clOrdId || plain.algoClOrdId || '' : (algo!.algoClOrdId ?? ''),
      instrument: instrumentOf(order.raw.instId),
      side: order.side,
      algo: order.algo,
      type: order.stop ? 'stop' : plain?.ordType === 'market' ? 'market' : 'limit',
      qty: qty ?? size,
      filledQty: qty === null ? filled : inBase(metas, order.raw.instId, filled, price)!,
      price,
      ...(qty === null ? { contracts: true as const } : {}),
    }
  }
  const describePosition =
    (metas: MetaByRef | null) =>
    (raw: OkxPositionRaw): DirectPosition => {
      const leg = isLeg(raw.posSide) ? (raw.posSide as 'long' | 'short') : 'net'
      const size = leg === 'short' ? dec(raw.pos).abs().negated() : dec(raw.pos)
      return {
        instId: raw.instId,
        instrument: instrumentOf(raw.instId),
        leg,
        size: canon(size),
        qty: inBase(metas, raw.instId, canon(size), present(raw.avgPx)),
        avgPrice: present(raw.avgPx),
        marginMode: raw.mgnMode,
      }
    }
  const readPositions = async () =>
    // 币币杠杆的不算：它的仓位不按张数、方向看币种
    (await rest.positions()).filter((row) => Number(row.pos) !== 0 && !isSpot(row))

  async function clear(inFlight: () => Promise<boolean>): Promise<DirectClear> {
    const metas = specs()
    const asked = new Map<string, Asked>()
    let last: Read | null = null
    let confirmed = false
    const owned = await mine()
    for (let round = 0; owned; round += 1) {
      confirmed = false
      // 先读挂单再读仓位：读到仓位以前成交的都在里面，不会把刚护上的止损当成加仓的
      const live = await read(readOrders)
      if (!live) break
      const sending =
        round < ROUNDS ? live.filter((order) => !order.stop && judge(order, { live, positions: [] }) === 'open') : []
      const sent = cancelAll(sending, asked)
      const positions = await read(readPositions)
      if (!positions) {
        await sent
        break
      }
      last = { live, positions }
      const stops = round < ROUNDS ? live.filter((order) => order.stop && judge(order, last!) === 'open') : []
      const buybacks =
        round < ROUNDS
          ? live.filter(
              (order) => !order.algo && order.raw.instType !== 'MARGIN' && isSpot(order.raw) && order.side === 'sell',
            )
          : []
      const [, , ...cleared] = await Promise.all([
        sent,
        cancelAll(stops, asked),
        ...buybacks.map((order) => dropBuyback(order, asked)),
      ])
      confirmed = true
      const pending = await inFlight()
      const changed = sending.length + stops.length + cleared.reduce((sum, count) => sum + count, 0)
      if (round >= ROUNDS || (changed === 0 && !pending)) break
      const limited = [...asked.values()].some(({ outcome }) => outcome.kind === 'rejected' && outcome.code === '50011')
      await sleep(limited ? BURST_MS : SETTLE_MS)
    }
    const found = await metas
    const result: DirectClear = {
      confirmed,
      canceled: [],
      closed: [],
      requested: [],
      kept: [],
      failed: [],
      positions: (last?.positions ?? []).map(describePosition(found)),
    }
    const hanging = new Set(
      confirmed ? last!.live.flatMap((order) => [order.key, ...attachedOf(order).map(({ key }) => key)]) : [],
    )
    await Promise.all(
      [...asked].map(async ([key, { order, outcome }]) => {
        const row = describe(order, found)
        if (outcome.kind === 'ok') (confirmed && !hanging.has(key) ? result.canceled : result.requested).push(row)
        else if (confirmed && !hanging.has(key)) {
          const state = order.algo
            ? null
            : await within(trade.order({ instId: order.raw.instId, ordId: row.id }), ATTEMPT_MS)
          const ended = state?.kind === 'ok' ? state.data?.state : undefined
          if (ended?.includes('canceled')) result.canceled.push(row)
          else result.closed.push({ ...row, state: 'filled' })
        } else result.failed.push({ ...row, reason: outcome.message })
      }),
    )
    if (last)
      for (const order of last.live) {
        if (asked.has(order.key)) continue
        const verdict = judge(order, last)
        // 三轮下来还没撤到的
        if (verdict === 'open') {
          result.failed.push({
            ...describe(order, found),
            reason: /*i18n*/ { id: 'service.okx.direct.stillThere', message: '撤了几轮还有新的挂上来' },
          })
          continue
        }
        const reduceOnly =
          isReduceOnly(order.raw) || isLeg(order.raw.posSide) || (isSpot(order.raw) && order.raw.instType !== 'MARGIN')
        const over = reduceOnly ? '0' : reverseOf(order, last)
        result.kept.push({
          ...describe(order, found),
          reduceOnly,
          reverse: inBase(found, order.raw.instId, over, null) ?? over,
        })
      }
    return result
  }

  const direct: OkxDirect = {
    clear,
    async cancel({ instrument, clientId, exchangeId }) {
      const instId = (await specs())?.get(instrument)?.instId ?? instIdOf(instrument)
      const outcome =
        !(await mine()) || !instId
          ? null
          : await within(
              trade.cancel({ instId, ...(exchangeId ? { ordId: exchangeId } : { clOrdId: clientId }) }),
              CANCEL_MS,
            )
      if (outcome?.kind === 'ok') return null
      return outcome?.message ?? /*i18n*/ { id: 'service.okx.direct.noAnswer', message: 'OKX 没有回话' }
    },
    async positions() {
      const metas = specs()
      const rows = (await mine()) ? await read(readPositions) : null
      return rows && rows.map(describePosition(await metas))
    },
    async close(position) {
      const size = dec(position.size)
      return (
        (await within(
          trade.submit({
            instId: position.instId,
            tdMode: position.marginMode === 'isolated' ? 'isolated' : 'cross',
            tag: KATANA_ORDER_TAG,
            side: size.gt(0) ? 'sell' : 'buy',
            ordType: 'market',
            sz: canon(size.abs()),
            // 双向持仓只带 posSide，不带 reduceOnly（见 venue.ts 的 paramsOf）
            ...(position.leg === 'net' ? { reduceOnly: true } : { posSide: position.leg }),
          }),
          CANCEL_MS,
        )) ?? { kind: 'unknown', message: 'timeout' }
      )
    },
    async sell(instrument, limit) {
      const metas = await specs()
      const instId = metas?.get(instrument)?.instId ?? instIdOf(instrument)
      if (!instId || !(await mine())) return null
      const rows = await read(() => rest.balance())
      if (!rows) return null
      const [base] = instId.split('-')
      const free = dec(rows[0]?.details.find((item) => item.ccy === base)?.availBal || '0')
      const wanted = limit !== null && dec(limit).lt(free) ? dec(limit) : free
      const step = dec(decimalOf(metas?.get(instrument)?.lotSz ?? 1e-8))
      const size = wanted.div(step).integerValue(1).times(step)
      if (!size.gt(0)) return 'none'
      return (
        (await within(
          trade.submit({
            instId,
            tdMode: 'cash',
            tag: KATANA_ORDER_TAG,
            side: 'sell',
            ordType: 'market',
            sz: canon(size),
            tgtCcy: 'base_ccy',
          }),
          CANCEL_MS,
        )) ?? { kind: 'unknown', message: 'timeout' }
      )
    },
  }
  return direct
}

/** 目录读不到时按常见的计价币拆开；拆不出来是 null。 */
function instIdOf(ref: string): string | null {
  const found = /^([A-Z0-9]+?)(USDT|USDC|USD|EUR|BTC|ETH)(-PERP)?\.OKX$/.exec(ref)
  return found ? `${found[1]}-${found[2]}${found[3] ? '-SWAP' : ''}` : null
}
