// SPDX-License-Identifier: AGPL-3.0-only
import {
  localClock,
  dayWindow,
  type Clock,
  type DayWindow,
  dec,
  ZERO,
  type Dec,
  bookLeaves,
  type Ledger,
  type Account,
  type AccountSnapshot,
  type Cashflow,
  type EquityReading,
  type InstrumentSpec,
  type Order,
  type PositionRow,
  type Trade,
  type Prices,
  type Logger,
  messageText,
} from '@katanaview/ledger'
import { applyRiskAction, type RiskAction, type RiskActionResult } from './risk/actions.ts'
import {
  checkPretrade,
  evaluateAccount,
  increasesPosition,
  restingSameSideQty,
  type AccountEvaluation,
  type EvalContext,
  type LimitStatus,
  type OrderIntent,
} from './risk/evaluate.ts'
import { createRiskStore, type RiskStatus, type RiskStorage } from './risk/store.ts'
import {
  HISTORY_MAX,
  LIMIT_INFO,
  limitName,
  type AccountLock,
  type HistoryEntry,
  type Limit,
  type LimitAction,
  type PendingChange,
  type RiskData,
} from './risk/types.ts'
import { reject, type GatewayResult, type Message, type Venue } from './types.ts'

// 风险限额在 Gateway 里的执行（决策记录 0021）：检查与越限状态的写入口都在这里，只有 gateway.ts 引入它。
// - 事前型限额（最大笔数、总名义敞口、Top-1 集中度）：每张会加仓的单按「成交后」的值判，超了就拒，不下锁。
// - 状态型限额（日亏、日盈上限、连亏）：越限就给这个账户下锁（只许减仓 / 锁定），撤掉会加仓的挂单；换日自动解除，没有手动解锁。
// - 锁定放行平仓与撤单：越限时人正在亏，拦住出场只会亏更多（这与全局交易锁不同，那是用户主动锁住一切，0016）。
// - 手工 / 导入账户不经 Gateway，拦不住：只显示，标「仅提示」。

export type GuardDeps = {
  ledger: Ledger
  storage: RiskStorage
  clock?: Clock
  /** 冷却用的系统时钟（回放账户的时间是回放时刻，冷却不跟它走）。 */
  wallNow?: () => number
  newId: () => string
  log: Logger
  accountOf: (id: string) => Account | undefined
  venueFor: (account: Account) => Venue | undefined
  /** 估名义（总敞口、集中度）用的价，和估亏损（日亏）用的价：pick-price.ts。 */
  notionalPriceOf: (account: Account, instrument: string) => string | null
  lossPriceOf: (account: Account, instrument: string, qty: string) => string | null
  /** 读取账户当下总权益；交易所账户读交易所报的，模拟 / 回放账户由网关按余额加浮盈算。 */
  equityOf?: (
    account: Account,
    positions: readonly PositionRow[],
    specs: ReadonlyMap<string, InstrumentSpec>,
    lossPrices: Prices,
    now: number,
  ) => EquityReading | null
  /** 确保账户在当日有起点权益快照（reason: 'day_roll'）；写操作只在 sync / syncAll 里调，不在只读 view 里调。 */
  ensureDaySnapshot?: (account: Account, window: DayWindow, now: number, equity: EquityReading | null) => void
  /** 撤掉这个账户还在场上、会加仓的挂单（出场单留着）；返回撤了几张。 */
  cancelIncreasing: (accountId: string, why: string) => number
  onChange: () => void
}

/** 面板读的：一个账户的限额、当前值、状态。 */
export type AccountRiskView = {
  accountId: string
  /** 经 Gateway 的账户才拦得住；手工 / 导入账户只显示。 */
  enforced: boolean
  limits: Limit[]
  evaluation: AccountEvaluation
  lock: AccountLock | null
  pending: PendingChange[]
  history: HistoryEntry[]
  status: RiskStatus
}

const MODE_RANK = { reduceOnly: 1, lock: 2 } as const
const MODE_TEXT = {
  reduceOnly: /*i18n*/ { id: 'execution.risk.mode.reduceOnly', message: '只许减仓' },
  lock: /*i18n*/ { id: 'execution.risk.mode.lock', message: '锁定' },
} as const

export function createRiskGuard(deps: GuardDeps) {
  const { ledger, log } = deps
  const clock = deps.clock ?? localClock
  const wallNow = deps.wallNow ?? Date.now
  const store = createRiskStore(deps.storage)

  const specsMap = (): Map<string, InstrumentSpec> =>
    new Map((ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).map((spec) => [spec.ref, spec]))

  /** 账户的「现在」：场所的时刻（回放时刻），没有场所就是系统时间。 */
  const nowOf = (account: Account): number => {
    const target = deps.venueFor(account)
    if (!target) return wallNow()
    // 回放已经结束 / 没绑在现在这段回放上：用账户记到的最后一刻，别拿系统时间冒充回放时刻
    return target.now(account) ?? account.replay?.lastTime ?? wallNow()
  }

  function lossPricesOf(
    account: Account,
    positions: readonly PositionRow[],
    extraPrices?: Prices,
  ): Map<string, string> {
    const lossPrices = new Map<string, string>()
    for (const row of positions) {
      const price = extraPrices?.get(row.instrument) ?? deps.lossPriceOf(account, row.instrument, row.qty)
      if (price !== null) lossPrices.set(row.instrument, price)
    }
    return lossPrices
  }

  function contextOf(
    account: Account,
    data: RiskData,
    extra: { prices?: Prices; instrument?: string; ensureSnapshot?: boolean } = {},
  ): EvalContext {
    const specs = specsMap()
    const positions = ledger.derive().positions(account.id)
    const orders = ledger.queryAll({ kind: 'orders', account: account.id }) as Order[]
    const prices = new Map<string, string>()
    const instruments = new Set(positions.map((row) => row.instrument))
    if (extra.instrument) instruments.add(extra.instrument)
    for (const instrument of instruments) {
      const price = extra.prices?.get(instrument) ?? deps.notionalPriceOf(account, instrument)
      if (price !== null) prices.set(instrument, price)
    }
    const lossPrices = lossPricesOf(account, positions, extra.prices)
    const now = nowOf(account)
    const currentEquity = deps.equityOf?.(account, positions, specs, lossPrices, now) ?? null
    if (extra.ensureSnapshot && deps.ensureDaySnapshot) {
      deps.ensureDaySnapshot(account, dayWindow(clock, now), now, currentEquity)
    }
    const snapshots = ledger.queryAll({ kind: 'accountSnapshots', account: account.id }) as AccountSnapshot[]
    const cashflows = ledger.queryAll({ kind: 'cashflows', account: account.id }) as Cashflow[]
    const live = orders.filter((order) => order.state === 'working' || order.state === 'partial')
    return {
      account,
      limits: data.limits.filter((limit) => limit.accountId === account.id),
      rows: ledger.journalRows(),
      positions,
      orders,
      trades: ledger.queryAll({ kind: 'trades', account: account.id }) as Trade[],
      leaves: bookLeaves({
        positions,
        liveOrders: live,
        accounts: [account],
        specs,
        prices,
        classOf: () => null,
      }),
      specs,
      lossPrices,
      snapshots,
      cashflows,
      currentEquity,
      clock,
      now,
    }
  }

  const resetText = (end: number): string => {
    const parts = clock.parts(end)
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:00`
  }

  const lockMessage = (lock: AccountLock, window: { end: number }): Message => {
    return /*i18n*/ {
      id: 'execution.risk.lockMessage',
      message: '风控{mode}：{reason}；{reset} 解除',
      values: { mode: MODE_TEXT[lock.mode], reason: lock.reason, reset: resetText(window.end) },
    }
  }

  /**
   * 重新评估一个账户：过了日界线的锁解除；状态型限额越限就下锁（只升不降），撤掉会加仓的挂单；「仅通知」的越限每天提示一次。
   * 没有变化就不写存储（定时器每秒都会调它）。
   */
  function sync(
    account: Account,
    extra?: { prices?: Prices; instrument?: string },
    write = true,
  ): { evaluation: AccountEvaluation; context: EvalContext; lock: AccountLock | null } {
    const { data } = store.read()
    const context = contextOf(account, data, { ...extra, ensureSnapshot: write })
    const evaluation = evaluateAccount(context)
    const day = evaluation.window.key
    const old = data.locks[account.id] ?? null
    let desired: { mode: 'reduceOnly' | 'lock'; limit: Limit; current: string } | null = null
    const notify: { limit: Limit; current: string }[] = []
    for (const status of evaluation.statuses) {
      if (status.level !== 'breached' || status.current === null || LIMIT_INFO[status.limit.kind].type !== 'state')
        continue
      if (status.limit.action === 'notify') {
        if (data.notified[`${status.limit.kind}@${account.id}`] !== day)
          notify.push({ limit: status.limit, current: status.current })
        continue
      }
      const mode = status.limit.action as 'reduceOnly' | 'lock'
      if (!desired || MODE_RANK[mode] > MODE_RANK[desired.mode])
        desired = { mode, limit: status.limit, current: status.current }
    }
    const stale = old !== null && old.day !== day
    const keep = old !== null && !stale ? old : null
    const upgrade = desired !== null && (keep === null || MODE_RANK[desired.mode] > MODE_RANK[keep.mode])
    if (!stale && !upgrade && notify.length === 0) return { evaluation, context, lock: keep }

    const candidate: AccountLock | null =
      upgrade && desired
        ? {
            mode: desired.mode,
            key: `${desired.limit.kind}@${account.id}`,
            kind: desired.limit.kind,
            since: context.now,
            day,
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 锁的原因存进风控存储，是存档文字，不随界面语言变
            reason: `${messageText(limitName(desired.limit.kind))} ${plain(limitText(desired.limit, account))} 已越限，当前 ${shortNumber(desired.current)}（估算）`,
          }
        : null
    // 预检（界面渲染时调）只看不写：写存储和通知界面是副作用，渲染里不能做
    if (!write) return { evaluation, context, lock: candidate ?? (stale ? null : keep) }

    store.update((current) => {
      const next: RiskData = {
        ...current,
        locks: { ...current.locks },
        notified: { ...current.notified },
        history: [...current.history],
      }
      let history = next.history
      if (old !== null && stale) {
        delete next.locks[account.id]
        history = history.map((entry) =>
          entry.accountId === account.id && entry.releasedAt === null && entry.action !== 'notify'
            ? { ...entry, releasedAt: context.now }
            : entry,
        )
      }
      const entryOf = (limit: Limit, currentValue: string): HistoryEntry => ({
        id: `h-${deps.newId()}`,
        time: context.now,
        accountId: account.id,
        kind: limit.kind,
        limit: limit.value,
        current: currentValue,
        action: limit.action,
        releasedAt: limit.action === 'notify' ? context.now : null,
      })
      if (candidate && desired) {
        next.locks[account.id] = candidate
        history = [...history, entryOf(desired.limit, desired.current)]
      }
      for (const item of notify) {
        next.notified[`${item.limit.kind}@${account.id}`] = day
        history = [...history, entryOf(item.limit, item.current)]
      }
      next.history = history.slice(-HISTORY_MAX)
      return { data: next, result: null }
    })
    const lock = candidate ?? (stale ? null : keep)
    if (candidate) {
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 写进被撤订单的备注，是存档文字，不随界面语言变
      const why = `风控${messageText(MODE_TEXT[candidate.mode])}：撤掉会加仓的挂单`
      const cancelled = deps.cancelIncreasing(account.id, why)
      log.warn(
        'execution',
        `账户「${account.name}」${candidate.reason}，${messageText(MODE_TEXT[candidate.mode])}${cancelled > 0 ? `，撤了 ${cancelled} 张开仓挂单` : ''}`,
      )
    }
    if (candidate || stale || notify.length > 0) deps.onChange()
    return { evaluation, context, lock }
  }

  /** 校验一张会成交的单（下单、接受待确认、反手、改大量）：null 是放行。 */
  /** ownId：这张单已经先记进台账了，不把它自己算成挂着的单。 */
  function check(account: Account, intent: OrderIntent, write = true, ownId?: string): GatewayResult | null {
    const { evaluation, context, lock } = sync(account, { instrument: intent.instrument }, write)
    const net = context.positions
      .filter((row) => row.instrument === intent.instrument)
      .reduce((sum, row) => sum.plus(dec(row.qty)), ZERO)
    const increases = increasesPosition(
      intent,
      net,
      restingSameSideQty(context.orders, account.id, intent.instrument, intent.side, ownId),
    )
    if (lock) {
      const text = lockMessage(lock, evaluation.window)
      if (lock.mode === 'lock') return reject('risk', text)
      if (increases)
        return reject(
          'risk',
          /*i18n*/ {
            id: 'execution.risk.increasesOnlyClose',
            message: '{text}。这张单会加仓，只能平仓或减仓',
            values: { text },
          },
        )
    }
    const verdict = checkPretrade(context, intent, evaluation)
    if (!verdict.ok) {
      log.warn('execution', `风控拦下了一张单：${messageText(verdict.message)}`)
      return reject(
        'risk',
        /*i18n*/ { id: 'execution.risk.blocked', message: '风控拦下：{message}', values: { message: verdict.message } },
      )
    }
    return null
  }

  /** 改单：锁定时拒；只许减仓时，会加仓的委托不许改；改大数量按多出来的量过事前型限额。 */
  function checkAmend(account: Account, order: Order, qtyDelta: Dec | null, intent: OrderIntent): GatewayResult | null {
    const { evaluation, context, lock } = sync(account, { instrument: order.instrument })
    const net = context.positions
      .filter((row) => row.instrument === order.instrument)
      .reduce((sum, row) => sum.plus(dec(row.qty)), ZERO)
    const increases = increasesPosition(
      { side: order.side, qty: dec(order.qty).minus(dec(order.filledQty)) },
      net,
      restingSameSideQty(context.orders, account.id, order.instrument, order.side, order.id),
    )
    if (lock) {
      const text = lockMessage(lock, evaluation.window)
      if (lock.mode === 'lock') return reject('risk', text)
      if (increases)
        return reject(
          'risk',
          /*i18n*/ {
            id: 'execution.risk.amendIncreases',
            message: '{text}。这张订单会加仓，只能撤掉',
            values: { text },
          },
        )
    }
    if (qtyDelta === null || !qtyDelta.gt(0) || !increases) return null
    const verdict = checkPretrade(context, intent, evaluation)
    return verdict.ok
      ? null
      : reject(
          'risk',
          /*i18n*/ {
            id: 'execution.risk.blocked',
            message: '风控拦下：{message}',
            values: { message: verdict.message },
          },
        )
  }

  function view(account: Account, prices?: Prices): AccountRiskView {
    const { data, status } = store.read()
    const context = contextOf(account, data, { prices })
    const evaluation = evaluateAccount(context)
    const lock = data.locks[account.id]
    return {
      accountId: account.id,
      enforced: deps.venueFor(account) !== undefined,
      limits: context.limits as Limit[],
      evaluation,
      lock: lock && lock.day === evaluation.window.key ? lock : null,
      pending: data.pending.filter((item) => item.accountId === account.id && item.expiresAt > wallNow()),
      history: data.history.filter((entry) => entry.accountId === account.id),
      status,
    }
  }

  /** 如果设了这条限额，现在的使用度是多少（确认对话框用：设得比今天已经亏的还小，要红字提醒）。算不出是 null。 */
  function probe(account: Account, limit: Limit, prices?: Prices): LimitStatus | null {
    const { data } = store.read()
    const context = contextOf(account, data, { prices })
    const trial = {
      ...context,
      limits: [...context.limits.filter((item) => item.kind !== limit.kind), limit],
    }
    return evaluateAccount(trial).statuses.find((status) => status.limit.kind === limit.kind) ?? null
  }

  function action(request: RiskAction): RiskActionResult {
    if (request.type === 'limit.set' || request.type === 'limit.delete') {
      const accountId = request.type === 'limit.set' ? request.limit?.accountId : request.accountId
      const account = typeof accountId === 'string' ? deps.accountOf(accountId) : undefined
      if (!account || account.archivedAt !== null)
        return {
          ok: false,
          code: 'invalid',
          message: /*i18n*/ { id: 'execution.risk.noAccount', message: '没有这个账户，或者账户已归档' },
        }
    }
    const result = store.update((current) => {
      const applied = applyRiskAction(current, request, wallNow(), deps.newId)
      return { data: applied.ok ? applied.data : current, result: applied }
    })
    if (result === null)
      return {
        ok: false,
        code: 'invalid',
        message: /*i18n*/ {
          id: 'execution.risk.storageUnreadableReset',
          message: '风控存储读不出来：先在设置里重置，不会悄悄当作没有限额',
        },
      }
    if (result.ok) {
      log.info('execution', `风控限额：${messageText(result.message)}`)
      deps.onChange()
    }
    return result
  }

  function syncAll() {
    const { data } = store.read()
    const ids = new Set(data.limits.map((limit) => limit.accountId))
    for (const id of Object.keys(data.locks)) ids.add(id)
    for (const id of ids) {
      const account = deps.accountOf(id)
      const target = account ? deps.venueFor(account) : undefined
      if (account && account.archivedAt === null && target?.check(account).ok) sync(account)
    }
    if (deps.ensureDaySnapshot && deps.equityOf) {
      const specs = specsMap()
      for (const account of ledger.queryAll({ kind: 'accounts' }) as Account[]) {
        if (account.archivedAt !== null || ids.has(account.id)) continue
        const target = deps.venueFor(account)
        if (!target?.check(account).ok && !account.venue) continue
        const positions = ledger.derive().positions(account.id)
        const lossPrices = lossPricesOf(account, positions)
        const now = nowOf(account)
        const equity = deps.equityOf(account, positions, specs, lossPrices, now)
        deps.ensureDaySnapshot(account, dayWindow(clock, now), now, equity)
      }
    }
  }

  return {
    check,
    checkAmend,
    sync,
    syncAll,
    view,
    probe,
    action,
    status: (): RiskStatus => store.read().status,
    data: (): RiskData => store.read().data,
    reset() {
      store.reset()
      deps.onChange()
    },
    /** 这个动作的文字，给界面。 */
    actionText: (action: LimitAction): Message =>
      action === 'notify' ? /*i18n*/ { id: 'execution.risk.notifyOnly', message: '仅通知' } : MODE_TEXT[action],
  }
}

const limitText = (limit: Limit, account: Account): Message | string => {
  const unit = LIMIT_INFO[limit.kind].unit
  return unit === 'money'
    ? `${limit.value} ${account.currency}`
    : unit === 'percent'
      ? `${limit.value}%`
      : /*i18n*/ { id: 'execution.risk.countValue', message: '{value} 笔', values: { value: limit.value } }
}

const plain = (text: Message | string): string => (typeof text === 'string' ? text : messageText(text))

const shortNumber = (value: string): string => {
  const [whole = '', fraction] = value.split('.')
  return fraction ? `${whole}.${fraction.slice(0, 2)}` : whole
}
