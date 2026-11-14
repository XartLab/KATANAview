// SPDX-License-Identifier: AGPL-3.0-only
import {
  reconcileTrades,
  type Account,
  type ExchangeFill,
  type Ledger,
  type LedgerAction,
  type ReconcileRun,
  type Trade,
} from '@katanaview/ledger'
import { FILLS_KEEP, type AccountFill, type AccountState } from '@katanaview/market/wire'
import type { Instrument } from '@katanaview/market'

// 对账的触发与写入（#1952）：账户连着、收到一次 REST 全量快照（syncedAt 变了）、台账镜像也同步完之后，
// 把窗口里的交易所成交和台账成交比一遍，结果记成一条 trades 层的对账记录。只做成交层；账单、余额两层要本机服务给数据，这里不做。
// 写入只经传进来的 write（main.tsx 里是 ledger.claimAdapter 占下的写入口，见下面 RECONCILE_ADAPTER），不另开旁路。

/**
 * 写入口的名字：台账规定交易所账户上的记录只收适配器来源的写入（actions.ts canWrite），适配器只能经 claimAdapter 占写入口（决策记录 0016），
 * controller.ledgerAction 走不了这条路。
 */
export const RECONCILE_ADAPTER = 'reconcile'
export const RECONCILE_ENDPOINT = 'okx:fills'

/**
 * 对账窗口长度：3 天。依据：OKX 官方文档里 GET /api/v5/trade/fills 的小节标题是「Get transaction details (last 3 days)」
 * （锚点 order-book-trading-trade-get-transaction-details-last-3-days，经 nautilus-okx 客户端源码里的链接读到，2026-11-14）；
 * 官方页面本身这次没能打开，保留期的原话、以及 /api/v5/trade/fills-history 的保留期待核对（核对票 #1963）。服务只调 /trade/fills（packages/service 的 loadFills），
 * 而且最多翻 5 页 × 100 笔、遇到整页都已知就停，所以窗口里交易所给的成交可能不全；账户通道的成交满 500 笔（FILLS_KEEP）时，
 * coveredFrom 取最早一笔的时间，不把更早的算进去。这是服务的限制，不是 OKX 的。
 */
export const RECONCILE_WINDOW_MS = 3 * 24 * 3600_000
const HOUR = 3600_000

/**
 * 快照到手后等多久再比：服务把成交推给前端的账户通道与台账镜像是两条独立的推送，前者先到时台账可能还差几笔。
 * 2 秒是经验值，待定（测量票 #1960），所以同一个快照只比一次、结果没变的不重复写。
 */
export const SETTLE_MS = 2000

/** 数字写成不带指数的十进制字符串；跟服务写台账时的 decimalOf 同一写法，两边才会逐位相等。 */
const decimalOf = (value: number): string =>
  value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 })

/**
 * 交易所的成交换成台账的单位：现货数量是基础币；正向永续的数量是张，乘合约乘数（品种目录给的）；
 * 反向合约、目录里没有的品种换算不了，返回 null（调用方记「没法对」，不猜）。
 * 已知缺口：OKX 的品种目录现在不给合约乘数（给了也过不了数据检查的 Databento 往返，乘数是整数），所以永续现在都算「没法对」，要本机服务把基础币数量带在成交上才能对（#1961）。
 */
export function toExchangeFill(fill: AccountFill, instrument: Instrument | undefined): ExchangeFill | null {
  if (!fill.ref || !instrument) return null
  let qty: number
  if (instrument.product === 'spot') qty = fill.size
  else if (instrument.contractMultiplier !== undefined) qty = fill.size * instrument.contractMultiplier
  else return null
  return {
    execId: fill.tradeId,
    instrument: fill.ref,
    side: fill.side,
    qty: decimalOf(qty),
    price: decimalOf(fill.price),
    time: fill.time,
    // 交易所的符号是付出为负，台账是扣费为正
    fee:
      fill.fee !== 0 && fill.feeCcy
        ? { kind: 'commission', amount: decimalOf(-fill.fee), currency: fill.feeCcy }
        : null,
  }
}

/** 台账里这个 OKX 账户的 external.ref（跟服务写入时一致，见 packages/service identityOf）。 */
export const okxAccountRef = (config: NonNullable<AccountState['config']>): string =>
  `okx:${config.uid}:${config.demo ? 'demo' : 'live'}`

type AccountView = Pick<AccountState, 'config' | 'syncedAt' | 'fills'>

export type ReconcileRunnerDeps = {
  ledger: Ledger
  write: (action: LedgerAction) => { ok: boolean }
  /** 账户通道的现状与订阅（connections/okx-account 的 store）。 */
  account: { get: () => { state: AccountView | null; live: boolean }; subscribe: (listener: () => void) => () => void }
  /** 台账镜像是不是已经从服务同步完（执行客户端的 ledgerSynced）与订阅。 */
  synced: { get: () => boolean; subscribe: (listener: () => void) => () => void }
  instrument: (ref: string) => Instrument | undefined
  now?: () => number
  settleMs?: number
}

const signature = (run: { status: string; counts: unknown; diffs?: unknown }) =>
  JSON.stringify([run.status, run.counts, run.diffs])

export function startReconcileRunner(deps: ReconcileRunnerDeps): () => void {
  const now = deps.now ?? Date.now
  const settleMs = deps.settleMs ?? SETTLE_MS
  let done = ''
  let timer: ReturnType<typeof setTimeout> | null = null

  function run(key: string) {
    timer = null
    const view = deps.account.get()
    const state = view.state
    if (!view.live || !state?.config || state.syncedAt === null || !deps.synced.get()) return
    const ref = okxAccountRef(state.config)
    const account = (deps.ledger.queryAll({ kind: 'accounts' }) as Account[]).find(
      (entry) => entry.external?.ref === ref,
    )
    if (!account) return
    const to = state.syncedAt
    const from = Math.floor((to - RECONCILE_WINDOW_MS) / HOUR) * HOUR
    // 交易所成交按时间升序、只留最近 FILLS_KEEP 笔：满了，最早一笔之前的就不全了
    const coveredFrom = state.fills.length >= FILLS_KEEP ? Math.max(from, state.fills[0].time) : from
    const converted = state.fills.map((fill) => ({
      fill,
      wire: toExchangeFill(fill, fill.ref ? deps.instrument(fill.ref) : undefined),
    }))
    const skipped = new Set(
      converted.filter((entry) => !entry.wire).map((entry) => entry.fill.ref ?? entry.fill.instId),
    )
    const wires = converted.flatMap((entry) => (entry.wire ? [entry.wire] : []))
    const ours = (deps.ledger.queryAll({ kind: 'trades', account: account.id, from, to }) as Trade[]).filter(
      (trade) => !skipped.has(trade.instrument),
    )
    const result = reconcileTrades({
      from,
      to,
      ours,
      theirs: wires,
      coveredFrom,
      unverifiable: converted.length - wires.length,
      at: Math.min(now(), to),
      endpoint: RECONCILE_ENDPOINT,
    })
    const previous = (deps.ledger.queryAll({ kind: 'reconcileRuns', account: account.id }) as ReconcileRun[])
      .filter((entry) => entry.layer === 'trades')
      .sort((a, b) => b.at - a.at)[0]
    done = key
    // 同一个窗口、结果一样的不重复写
    if (previous && previous.from === from && signature(previous) === signature(result)) return
    deps.write({ type: 'reconcile.add', account: account.id, runs: [result] })
  }

  const check = () => {
    const state = deps.account.get().state
    const key = state?.config ? `${okxAccountRef(state.config)}@${state.syncedAt}` : ''
    if (!key || state?.syncedAt === null || key === done) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => run(key), settleMs)
  }
  const stops = [deps.account.subscribe(check), deps.synced.subscribe(check)]
  check()
  return () => {
    if (timer) clearTimeout(timer)
    for (const stop of stops) stop()
  }
}
