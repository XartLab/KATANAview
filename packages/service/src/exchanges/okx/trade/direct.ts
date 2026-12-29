// SPDX-License-Identifier: AGPL-3.0-only
// 急停、平仓直接问交易所：当场用 REST 读挂单和仓位，照读到的办。不看台账、不看回报排没排完、不看私有推送连没连着——
// 要急停的时候，这三样可能正好是坏的。台账靠平常的回报自己跟上，这里不写它。
import { canon, dec, reverseQty, type MarginMode } from '@katanaview/ledger'
import { KATANA_ORDER_TAG } from '@katanaview/market/wire/account'
import type { Text } from '@katanaview/market/wire/message'
import type { OkxUnreadPart } from '@katanaview/market/wire/trading'
import { refFromInstId } from '../account/mapping.ts'
import { decimalOf, type MetaByRef } from '../account/ledger-sink.ts'
import { OkxApiError, PENDING_PAGE, type OkxPrivateRest } from '../account/rest.ts'
import type { OkxOrderRaw, OkxPendingAlgoRaw, OkxPositionRaw } from '../account/types.ts'
import { baseAmount } from '../mapping.ts'
import { algoRef, type OkxAck, type OkxTradeRest, type TradeOutcome } from './rest.ts'

/** 读交易所：一步最多试这么久，中间一次没回话或出错就重来。 */
const READ_MS = 5_000
const ATTEMPT_MS = 2_000
const RETRY_MS = 200
/** 撤单等回话最多这么久：没回话的由后面再读一遍来定。 */
const CANCEL_MS = 5_000
/** 撤完再读还有，最多撤几轮。 */
const ROUNDS = 3
/** 平仓前撤挂单最多等这么久：撤不掉也要平，不能让它拖着。 */
const DROP_MS = 2_000
/**
 * 撤单限频：普通单每个品种每 2 秒 60 次（Cancel order），计划单每个品种每 2 秒 20 张（Cancel algo order），
 * 两样分开数。一次发这么多，超过的隔 2 秒再发。
 */
const BURST = 50
const ALGO_BURST = 20
const BURST_MS = 2_000
/** 交易所收下撤单到挂单列表里没有它，隔一下再读。 */
const SETTLE_MS = 50
/** 品种目录只用来把张数写成基础币，读不到就写张数，不为它多等。 */
const SPECS_MS = 1_000
/**
 * GET /trade/orders-algo-pending 的 ordType 一次只能问一类（只有 conditional 和 oco 能写在一起）。这里列全了文档写的八种，
 * 哪一类没读到都不算确认过。https://www.okx.com/docs-v5/en/#order-book-trading-algo-trading-get-algo-order-list
 */
const ALGO_PARTS = [
  'conditional,oco',
  'trigger',
  'move_order_stop',
  'iceberg',
  'smart_iceberg',
  'twap',
  'chase',
] as const
/** 拆成小单慢慢下的：不是等触发的止盈止损，跟普通挂单一样判断。 */
const SLICED: readonly string[] = ['iceberg', 'smart_iceberg', 'twap', 'chase']
/** 急停要读全的几样。 */
export type DirectPart = OkxUnreadPart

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
  /** 合约单押在哪种保证金下（tdMode）。 */
  marginMode?: MarginMode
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
  marginMode: MarginMode
}
export type DirectClear = {
  /** 最后一遍没读到的几样；空的才算确认过，不然下面只是已知的。 */
  missed: DirectPart[]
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

/** 挂着的一张，和它属于哪一份仓位。 */
export type DirectPending = DirectOrder & {
  key: string
  ocoId?: string
  instId: string
  leg: 'net' | 'long' | 'short'
  /** 等触发的止盈止损，正护着仓位：平掉以后才撤，平仓没成时保护还在。 */
  guards: boolean
  /** 止盈止损是一张单时的止盈触发价；price 是止损的。 */
  takeProfit?: string
  live: Live
}
export type DirectLook = {
  /** 没读到的几类挂单。 */
  missed: DirectPart[]
  orders: DirectPending[]
  /** 读不到是 null。 */
  positions: DirectPosition[] | null
}

export type OkxDirect = {
  /** 挂着的全部单和仓位，叫它以后才读的；同时来的几个合成一次读。 */
  look(): Promise<DirectLook>
  /** 撤这几张，挂单列表里没有了才返回；撤不掉的试 ROUNDS 次、过 DROP_MS 也返回，再 look 一次就知道。 */
  drop(orders: readonly DirectPending[]): Promise<void>
  /** 撤会开仓、加仓的单，留护着仓位的；inFlight：等还在路上的下单有结果，路上有过是 true。 */
  clear(inFlight: () => Promise<boolean>, localAlgos?: ReadonlySet<string>): Promise<DirectClear>
  /** 只凭台账撤一张普通单（交易所读不到的时候）；撤成了是 null，没撤成是原因。 */
  cancel(order: { instrument: string; clientId: string; exchangeId: string | null }): Promise<Text | null>
  /** 现在的仓位；读不到是 null。 */
  positions(): Promise<DirectPosition[] | null>
  /** 不经台账发一张只减仓的市价单：账户通道没连着时平仓用。 */
  /** 照刚读到的这份仓位发只减仓的市价单；qty 是只平其中多少（基础币），不给是全平。 */
  close(position: DirectPosition, qty?: string): Promise<TradeOutcome<OkxAck>>
  /** 直接发的这张单有结果了吗（成交、撤掉、被拒）；没问到是 false。 */
  ended(instId: string, orderId: string): Promise<boolean>
  /** 现货：这个币现在有多少（余额里分不出哪些是买来的）；读不到是 null。 */
  spot(instrument: string): Promise<{ ccy: string; available: string; total: string } | null>
}

const ocoIdOf = (item: Live) =>
  item.algo ? (item.raw as OkxPendingAlgoRaw).algoId : (item.raw as OkxOrderRaw).linkedAlgoOrd?.algoId

type Live = {
  key: string
  part: DirectPart
  algo: boolean
  raw: OkxOrderRaw | OkxPendingAlgoRaw
  /** 触发了才下的止盈止损、计划单。 */
  stop: boolean
  side: 'buy' | 'sell'
  left: ReturnType<typeof dec>
}
type Read = { live: Live[]; positions: OkxPositionRaw[] | null }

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

/**
 * 仓位的身份是 品种 + 全仓还是逐仓 + 方向腿：同一个合约可以同时有全仓和逐仓，各算各的，不能相抵。
 * 挂单属于哪一个看它的 tdMode。
 */
const modeOf = (raw: { tdMode?: string; mgnMode?: string }): MarginMode =>
  (raw.tdMode ?? raw.mgnMode) === 'isolated' ? 'isolated' : 'cross'
const sameBook = (a: { instId: string; tdMode?: string; mgnMode?: string }, b: typeof a) =>
  a.instId === b.instId && modeOf(a) === modeOf(b)
/** 这张单对着的净仓位（张，带符号）。 */
const netOf = (positions: readonly OkxPositionRaw[], raw: OkxOrderRaw | OkxPendingAlgoRaw) =>
  positions
    .filter((row) => sameBook(row, raw) && !isLeg(row.posSide))
    .reduce((sum, row) => sum.plus(dec(row.pos || '0')), dec('0'))
/** 这张单护着多少（负数是同方向，成交了会加仓）。 */
const guardedBy = (order: Live, positions: readonly OkxPositionRaw[]) => {
  const net = netOf(positions, order.raw)
  return order.side === 'sell' ? net : net.negated()
}

/** open 会开仓、加仓，撤；keep 护着仓位、只会减仓，留；later 要等反方向的挂单撤干净才说得准，这一轮先不动。 */
function judge(order: Live, live: readonly Live[], positions: readonly OkxPositionRaw[]): 'open' | 'keep' | 'later' {
  const { raw, side, stop } = order
  if (isLeg(raw.posSide)) return closesLeg(raw.posSide, side) ? 'keep' : 'open'
  if (isReduceOnly(raw)) return 'keep'
  if (isSpot(raw)) {
    // 币币杠杆的仓位怎么算方向说不准：止损不撤
    if (raw.instType === 'MARGIN') return stop ? 'keep' : 'open'
    return side === 'sell' ? 'keep' : 'open'
  }
  if (!stop) return 'open'
  const guarded = guardedBy(order, positions)
  if (guarded.gt(0)) return 'keep'
  // 反方向的普通单要是抢在撤单前成交，仓位就翻过来，这张正护着它
  const flipping = live
    .filter((item) => !item.algo && sameBook(item.raw, raw) && item.side !== side && !isReduceOnly(item.raw))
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
  const readPlain = async (): Promise<Live[]> =>
    (
      await pages(
        (after) => rest.pendingOrders(after),
        (row) => row.ordId,
      )
    ).map((raw) => ({
      key: `order:${raw.ordId}`,
      part: 'orders',
      algo: false,
      raw,
      // 止损、止盈触发以后剩下没成交完的那张（带着算法单号），OCO 里先挂出去的限价止盈：都在护着仓位
      stop: Boolean(raw.algoId || raw.algoClOrdId) || String(raw.isTpLimit) === 'true',
      side: sideOf(raw.side),
      left: dec(raw.sz || '0').minus(raw.accFillSz || '0'),
    }))
  const readAlgos = async (part: (typeof ALGO_PARTS)[number]): Promise<Live[]> =>
    (await algoPages(part)).map((raw) => ({
      key: `algo:${raw.algoId}`,
      part,
      algo: true,
      raw,
      stop: !SLICED.includes(raw.ordType),
      side: sideOf(raw.side),
      left: dec(raw.sz || '0'),
    }))

  const cancelOne = (order: Live): Promise<TradeOutcome<unknown>> =>
    order.algo
      ? trade.cancelAlgo({ instId: order.raw.instId, ...algoRef(order.raw.algoId, order.raw.algoClOrdId ?? '') })
      : trade.cancel({ instId: order.raw.instId, ordId: (order.raw as OkxOrderRaw).ordId })
  type Asked = { order: Live; outcome: TradeOutcome<unknown> | { kind: 'rejected'; code: string; message: Text } }
  async function cancelAll(orders: readonly Live[], asked: Map<string, Asked>, ms = CANCEL_MS) {
    const send = async (list: readonly Live[], burst: number) => {
      for (let from = 0; from < list.length; from += burst) {
        if (from > 0) await sleep(BURST_MS)
        await Promise.all(
          list.slice(from, from + burst).map(async (order) => {
            const outcome = (await within(cancelOne(order), ms)) ?? {
              kind: 'unknown' as const,
              message: 'timeout',
            }
            asked.set(order.key, { order, outcome })
          }),
        )
      }
    }
    await Promise.all([
      send(
        orders.filter((order) => !order.algo),
        BURST,
      ),
      send(
        orders.filter((order) => order.algo),
        ALGO_BURST,
      ),
    ])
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
  function reverseOf(order: Live, live: readonly Live[], positions: readonly OkxPositionRaw[]): string {
    const hanging = (item: Live) => ({
      id: item.algo ? (item.raw as OkxPendingAlgoRaw).algoId : item.key,
      // OCO 的限价止盈和它的止损是一组，只会成交一张
      exchangeOrderId: `oco:${ocoIdOf(item) ?? item.key}`,
      instrument: item.raw.instId,
      side: item.side,
      qty: canon(item.left),
      filledQty: '0',
    })
    return reverseQty(
      hanging(order),
      live.filter((item) => !isLeg(item.raw.posSide) && sameBook(item.raw, order.raw)).map(hanging),
      positions
        .filter((row) => !isLeg(row.posSide) && sameBook(row, order.raw))
        .map((row) => ({ instrument: row.instId, leg: 'net', qty: row.pos || '0' })),
    )
  }
  /** 随单挂着的止盈止损；移动止损没有写怎么单独撤，计划单上随单挂的也不替人改，fixed 就是这里撤不掉的。 */
  const attachedOf = (order: Live) =>
    (order.raw.attachAlgoOrds ?? [])
      .map((item, index) => {
        const armed = Number(item.slTriggerPx) > 0 || Number(item.tpTriggerPx) > 0
        const trailing = Number(item.callbackRatio) > 0 || Number(item.callbackSpread) > 0
        return {
          key: `attached:${order.raw.instId}:${item.attachAlgoClOrdId || item.attachAlgoId || index}`,
          item,
          armed: armed || trailing,
          fixed: order.algo || trailing,
        }
      })
      .filter(({ armed }) => armed)
  /** 留着的现货卖单随单挂的止盈止损是买单，卖单成交后会再买回来：改单把触发价清成 0，卖单不动。 */
  async function dropBuyback(order: Live, asked: Map<string, Asked>) {
    const raw = order.raw as OkxOrderRaw
    let sent = 0
    for (const { key, item, fixed } of attachedOf(order)) {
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
      if (!fixed) sent += 1
      const outcome = fixed
        ? {
            kind: 'rejected' as const,
            code: '',
            message: /*i18n*/ {
              id: 'service.okx.direct.attachedStays',
              message: '随单挂的买入单撤不掉，卖单成交后会再买回来，请到交易所撤',
            },
          }
        : ((await within(trade.amend(request), CANCEL_MS)) ?? { kind: 'unknown' as const, message: 'timeout' })
      const algo = {
        ...item,
        algoId: item.attachAlgoId || item.attachAlgoClOrdId || '',
        algoClOrdId: item.attachAlgoClOrdId,
        instId: raw.instId,
        instType: raw.instType,
        tdMode: raw.tdMode,
        side: raw.side === 'sell' ? 'buy' : 'sell',
        sz: item.sz || raw.sz,
        ordType: 'conditional',
      } as OkxPendingAlgoRaw
      const leg: Live = {
        key,
        part: order.part,
        algo: true,
        raw: algo,
        stop: true,
        side: sideOf(algo.side),
        left: dec(algo.sz || '0'),
      }
      asked.set(key, { order: leg, outcome })
    }
    return sent
  }
  const present = (px: string | undefined) => (Number(px) > 0 ? px! : null)
  /** 计划单的数量：平掉整个仓位的（closeFraction）没有 sz，按仓位写；按计价币下的（tgtCcy quote_ccy）折成基础币。 */
  function sizeOf(order: Live, price: string | null, positions: readonly OkxPositionRaw[]): string {
    if (!order.algo) return order.raw.sz || '0'
    const raw = order.raw as OkxPendingAlgoRaw
    if (raw.closeFraction === '1' && !(Number(raw.sz) > 0)) {
      const held = positions.find((row) => sameBook(row, raw) && (!isLeg(raw.posSide) || row.posSide === raw.posSide))
      return canon(dec(held?.pos || '0').abs())
    }
    if (raw.tgtCcy === 'quote_ccy' && price !== null)
      return canon(
        dec(
          dec(raw.sz || '0')
            .div(price)
            .toFixed(8),
        ),
      )
    return raw.sz || '0'
  }
  function describe(order: Live, metas: MetaByRef | null, positions: readonly OkxPositionRaw[]): DirectOrder {
    const plain = order.algo ? null : (order.raw as OkxOrderRaw)
    const algo = order.algo ? (order.raw as OkxPendingAlgoRaw) : null
    const price = plain
      ? present(plain.px)
      : (present(algo!.triggerPx) ??
        present(algo!.slTriggerPx) ??
        present(algo!.tpTriggerPx) ??
        present(algo!.moveTriggerPx) ??
        present(algo!.activePx))
    const size = sizeOf(order, price, positions)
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
      ...(isSpot(order.raw) ? {} : { marginMode: modeOf(order.raw) }),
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
        marginMode: modeOf(raw),
      }
    }
  const readPositions = async () =>
    // 币币杠杆的不算：它的仓位不按张数、方向看币种
    (await rest.positions()).filter((row) => Number(row.pos) !== 0 && !isSpot(row))

  async function clear(inFlight: () => Promise<boolean>, localAlgos?: ReadonlySet<string>): Promise<DirectClear> {
    // 网关已接管的父单和它派生的普通单一起排除，避免急停再撤一遍。
    const managed = (raw: Live['raw']) =>
      localAlgos &&
      (('ordId' in raw && (localAlgos.has(raw.ordId) || localAlgos.has(raw.clOrdId))) ||
        (raw.algoId && localAlgos.has(raw.algoId)) ||
        (raw.algoClOrdId && localAlgos.has(raw.algoClOrdId)))
    const metas = specs()
    const asked = new Map<string, Asked>()
    let last: Read = { live: [], positions: null }
    let known: OkxPositionRaw[] = []
    let missed = new Set<DirectPart>(['orders', ...ALGO_PARTS, 'positions'])
    /** 冰山、时间加权这些单的编号：它们拆出来的小单也带着算法单号，不是触发出来的止损。 */
    const sliced = new Set<string>()
    const owned = await mine()
    for (let round = 0; owned; round += 1) {
      const before = missed
      const gone = new Set<DirectPart>()
      const sent: Promise<void>[] = []
      let changed = 0
      const drop = (orders: readonly Live[]) => {
        if (round >= ROUNDS || orders.length === 0) return
        changed += orders.length
        sent.push(cancelAll(orders, asked))
      }
      // 上一轮把时间用完还没读到的，这一轮只再问一次
      const load = async <T>(part: DirectPart, run: () => Promise<T>): Promise<T | null> => {
        const got = await read(run, round > 0 && before.has(part) ? ATTEMPT_MS : READ_MS)
        if (got === null) gone.add(part)
        return got
      }
      const list = async (part: 'orders' | (typeof ALGO_PARTS)[number], run: () => Promise<Live[]>) => {
        const rows = ((await load(part, run)) ?? []).filter(({ raw }) => !managed(raw))
        // 哪一类先到先撤：开仓的普通单不用等别的几类，也不用等仓位
        const opening = rows.filter((order) => !order.stop && judge(order, rows, []) === 'open')
        drop(opening)
        return rows.map((order) => ({ order, dropped: opening.includes(order) }))
      }
      // 先读挂单再读仓位：读到仓位以前成交的都在里面，不会把刚护上的止损当成加仓的
      const rows = (
        await Promise.all([list('orders', readPlain), ...ALGO_PARTS.map((part) => list(part, () => readAlgos(part)))])
      ).flat()
      for (const { order } of rows) if (order.algo && !order.stop) sliced.add((order.raw as OkxPendingAlgoRaw).algoId)
      const live = rows.map(({ order }) =>
        order.algo || !sliced.has((order.raw as OkxOrderRaw).algoId ?? '') ? order : { ...order, stop: false },
      )
      const positions = await load('positions', readPositions)
      if (positions) {
        known = positions
        drop(live.filter((order, index) => !rows[index]!.dropped && judge(order, live, positions) === 'open'))
      }
      last = { live, positions }
      missed = gone
      const buybacks =
        round < ROUNDS
          ? live.filter((order) => isSpot(order.raw) && order.raw.instType !== 'MARGIN' && order.side === 'sell')
          : []
      const cleared = await Promise.all(buybacks.map((order) => dropBuyback(order, asked)))
      await Promise.all(sent)
      const pending = await inFlight()
      changed += cleared.reduce((sum, count) => sum + count, 0)
      if (round >= ROUNDS || (changed === 0 && !pending)) break
      const limited = [...asked.values()].some(({ outcome }) => outcome.kind === 'rejected' && outcome.code === '50011')
      await sleep(limited ? BURST_MS : SETTLE_MS)
    }
    const found = await metas
    const result: DirectClear = {
      missed: [...missed],
      canceled: [],
      closed: [],
      requested: [],
      kept: [],
      failed: [],
      positions: known.map(describePosition(found)),
    }
    const hanging = new Set(last.live.flatMap((order) => [order.key, ...attachedOf(order).map(({ key }) => key)]))
    await Promise.all(
      [...asked].map(async ([key, { order, outcome }]) => {
        const row = describe(order, found, known)
        // 最后一遍里没有它；它那一类没读到的话说不准
        const ended = !missed.has(order.part) && !hanging.has(key)
        if (outcome.kind === 'ok') (ended ? result.canceled : result.requested).push(row)
        else if (ended) {
          const state = order.algo
            ? null
            : await within(trade.order({ instId: order.raw.instId, ordId: row.id }), ATTEMPT_MS)
          const now = state?.kind === 'ok' ? state.data?.state : undefined
          if (now?.includes('canceled')) result.canceled.push(row)
          else result.closed.push({ ...row, state: 'filled' })
        } else result.failed.push({ ...row, reason: outcome.message })
      }),
    )
    for (const order of last.live) {
      if (asked.has(order.key)) continue
      // 三轮下来还没撤到的；仓位没读到的判断不了，留着
      if (last.positions && judge(order, last.live, last.positions) === 'open') {
        result.failed.push({
          ...describe(order, found, known),
          reason: /*i18n*/ { id: 'service.okx.direct.stillThere', message: '撤了几轮还有新的挂上来' },
        })
        continue
      }
      const reduceOnly =
        isReduceOnly(order.raw) || isLeg(order.raw.posSide) || (isSpot(order.raw) && order.raw.instType !== 'MARGIN')
      const over = reduceOnly || !last.positions ? '0' : reverseOf(order, last.live, last.positions)
      result.kept.push({
        ...describe(order, found, known),
        reduceOnly,
        reverse: inBase(found, order.raw.instId, over, null) ?? over,
      })
    }
    return result
  }

  const takeProfitOf = (order: Live): { takeProfit?: string } => {
    const { slTriggerPx, tpTriggerPx } = order.raw as OkxPendingAlgoRaw
    return order.algo && present(slTriggerPx) && present(tpTriggerPx) ? { takeProfit: tpTriggerPx! } : {}
  }
  const readPart = (part: DirectPart) =>
    part === 'orders' ? readPlain() : readAlgos(part as (typeof ALGO_PARTS)[number])
  async function lookNow(): Promise<DirectLook> {
    const metas = specs()
    const parts: DirectPart[] = ['orders', ...ALGO_PARTS]
    if (!(await mine())) return { missed: parts, orders: [], positions: null }
    const [rows, held] = await Promise.all([
      Promise.all(parts.map((part) => read(() => readPart(part), ATTEMPT_MS))),
      read(readPositions),
    ])
    const found = await metas
    const all = rows.flatMap((list) => list ?? [])
    // 冰山、时间加权拆出来的小单也带着算法单号，不是触发出来的止损
    const sliced = new Set(
      all.flatMap(({ algo, stop, raw }) => (algo && !stop ? [(raw as OkxPendingAlgoRaw).algoId] : [])),
    )
    const live = all.map((order) =>
      order.algo || !sliced.has((order.raw as OkxOrderRaw).algoId ?? '') ? order : { ...order, stop: false },
    )
    return {
      missed: parts.filter((_, index) => rows[index] === null),
      orders: live.map((order) => ({
        ...describe(order, found, held ?? []),
        key: order.key,
        instId: order.raw.instId,
        leg: isLeg(order.raw.posSide) ? (order.raw.posSide as 'long' | 'short') : 'net',
        guards: order.stop && judge(order, live, held ?? []) !== 'open',
        ...takeProfitOf(order),
        ocoId: ocoIdOf(order),
        live: order,
      })),
      positions: held && held.map(describePosition(found)),
    }
  }
  let looking: Promise<unknown> | null = null
  let nextLook: Promise<DirectLook> | null = null
  /** 正在读的那次可能早于叫它的时刻，不能拿来用：等它完再读一次，等着的几个共用。 */
  function look(): Promise<DirectLook> {
    if (nextLook) return nextLook
    const before = looking
    const run = (async () => {
      // 同一个品种循环里一起叫的，合成一次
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
  }
  async function drop(orders: readonly DirectPending[]) {
    const until = now() + DROP_MS
    const asked = new Map<string, Asked>()
    let left = orders.map((order) => order.live)
    for (let round = 1; left.length > 0; round += 1) {
      await cancelAll(
        left.filter((order) => asked.get(order.key)?.outcome.kind !== 'ok'),
        asked,
        Math.max(1, until - now()),
      )
      const hanging = new Set<string>()
      await Promise.all(
        [...new Set(left.map((order) => order.part))].map(async (part) => {
          const rows = await read(() => readPart(part), ATTEMPT_MS)
          for (const { key } of rows ?? left.filter((order) => order.part === part)) hanging.add(key)
        }),
      )
      left = left.filter((order) => hanging.has(order.key))
      // 收下了的等它从列表里消失；被拒的只试几次
      const accepted = left.some((order) => asked.get(order.key)?.outcome.kind === 'ok')
      if (now() >= until || (round >= ROUNDS && !accepted)) return
      if (left.length > 0) await sleep(SETTLE_MS * 2)
    }
  }

  const direct: OkxDirect = {
    look,
    drop,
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
    async close(position, qty) {
      const all = dec(position.size)
      let size = all
      if (qty !== undefined && position.qty !== null) {
        const lot = (await specs())?.get(position.instrument)?.lotSz
        size = all.times(dec(qty).abs().div(dec(position.qty).abs()))
        const lots = size.div(decimalOf(lot ?? 1))
        if (!lots.minus(lots.toFixed(0)).abs().lt(1e-6) || lots.abs().lt(0.5))
          return { kind: 'rejected', code: 'lotSz', message: `${canon(size.abs())} / ${lot ?? 1}` }
        size = dec(lots.toFixed(0)).times(decimalOf(lot ?? 1))
      }
      return (
        (await within(
          trade.submit({
            instId: position.instId,
            tdMode: position.marginMode,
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
    async spot(instrument) {
      const instId = (await specs())?.get(instrument)?.instId ?? instIdOf(instrument)
      const rows = instId && (await mine()) ? await read(() => rest.balance()) : null
      if (!instId || !rows) return null
      const ccy = instId.split('-')[0]!
      const held = rows[0]?.details.find((item) => item.ccy === ccy)
      return {
        ccy,
        available: canon(dec(held?.availBal || '0')),
        total: canon(dec(held?.cashBal || '0')),
      }
    },
    async ended(instId, orderId) {
      const outcome = await within(trade.order({ instId, ordId: orderId }), ATTEMPT_MS)
      return outcome?.kind === 'ok' && outcome.data !== null && !/live|partially/.test(outcome.data.state)
    },
  }
  return direct
}

/** 目录读不到时按常见的计价币拆开；拆不出来是 null。 */
function instIdOf(ref: string): string | null {
  const found = /^([A-Z0-9]+?)(USDT|USDC|USD|EUR|BTC|ETH)(-PERP)?\.OKX$/.exec(ref)
  return found ? `${found[1]}-${found[2]}${found[3] ? '-SWAP' : ''}` : null
}
