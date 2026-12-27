// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Position protection (TP/SL), entry-attached bracket management, and cancel-replace with native brackets.
 */
import {
  type Ledger,
  canon,
  D,
  dec,
  isMultiple,
  parseDec,
  type Dec,
  type Account,
  type InstrumentSpec,
  type Order,
  type OrderType,
  type Side,
  type TriggerPxType,
  BRACKET_TAG,
  exitLegOf,
  legComment,
  PROTECTION_TAG,
  PROTECTION_WATCH_MODES,
  type ProtectionWatchMode,
  EXIT_LEG_TEXT,
  type ExitLegName,
  messageText,
  type Logger,
} from '@katanaview/ledger'
import type { EngineCall } from '../engine-intake.ts'
import { classifyProtection, type RiskChange } from '../classify.ts'
import {
  reject,
  type GatewayResult,
  type Message,
  type OrderRequest,
  type Tif,
  type Venue,
  type VenueUpdate,
} from '../types.ts'
import { at } from '../at.ts'
import {
  type GatewayState,
  DIR_ABOVE,
  DIR_BELOW,
  HELD_PREFIX,
  type GatewayDeps,
  type Prepared,
  type By,
  allowedBy,
  actorResult,
  isLiveOrder,
  type LegMode,
  type HumanTrace,
  type ProtectionLevel,
  type ProtectionInput,
  type PositionProtection,
  type UpdateOrdersFn,
  type LedgerWriteFn,
  type VenueExitsApi,
} from './types.ts'

/** Dependency contract for createProtectionBrackets. */
export interface ProtectionBracketsDeps {
  readonly deps: GatewayDeps
  readonly ledger: Ledger
  readonly write: LedgerWriteFn
  readonly updateOrders: UpdateOrdersFn
  readonly log: Logger
  readonly wallNow: () => number
  readonly venue: Venue
  readonly paperVenue: Venue | null
  readonly bump: (patch?: Partial<GatewayState>) => void
  readonly lockEngaged: () => boolean
  readonly lockGate: (exposure: RiskChange | null) => GatewayResult | null
  readonly accountOf: (id: unknown) => Account | undefined
  readonly ordersOf: (accountId?: string) => Order[]
  readonly orderOf: (id: unknown) => Order | undefined
  readonly venueFor: (account: Account) => Venue | undefined
  readonly ensureSpec: (instrument: string) => InstrumentSpec | null
  readonly netQty: (accountId: string, instrument: string) => string
  readonly priceOf: (raw: string | null | undefined, spec: InstrumentSpec, field: Message) => string | GatewayResult
  readonly triggerOf: (target: Venue, raw: TriggerPxType | null | undefined, leg: ExitLegName) => TriggerPxType | null | GatewayResult
  readonly exits: VenueExitsApi
  readonly replacing: Map<string, { at: number; resume: () => void }>
  readonly persist: (update: VenueUpdate) => void
  readonly persistNow: (update: VenueUpdate) => void
  readonly isProtection: (order: Order) => boolean
  readonly legGroup: (mode: LegMode, entryId: string) => string
  readonly isBracketLeg: (order: Order) => boolean
  readonly legKeyOf: (order: Order) => ExitLegName
  readonly legsOfEntry: (entry: Order) => Order[]
  readonly legKind: (key: ExitLegName) => 'limit' | 'stop'
  readonly legRow: (entry: { side: Side; qty: string }, key: ExitLegName, price: string, now: number, trigger?: TriggerPxType | null) => Record<string, unknown>
  readonly legPosSide: (account: Account, entry: { side: Side }) => { posSide?: 'long' | 'short' }
  readonly legModeOf: (target: Venue, entry: Order | null) => LegMode | null
  readonly syncHeldLegs: (entryId: string) => void
  readonly endLeg: (leg: Order, target: Venue, now: number, why: string) => void
  readonly protectsPosition: (account: Account, order: Order) => boolean
  readonly wrongExitSide: (account: Account, order: Order) => boolean
  readonly sweepProtection: (account: Account, instrument: string, target: Venue, keep?: ReadonlySet<string>) => void
  readonly submitAll: (prepared: Prepared, request: OrderRequest, extras?: { comment?: string; trace?: HumanTrace; instanceId?: string }) => GatewayResult
  readonly place: (request: OrderRequest, by: By, agent?: string) => GatewayResult
  readonly amend: (orderId: string, patch: { price?: string | null; stopPrice?: string | null; qty?: string }, by: By | 'engine', engine?: EngineCall) => GatewayResult
  readonly opensOnly: (order: Order) => boolean
  readonly cancelOrder: (order: Order, reason?: string) => GatewayResult
}

/**
 * Position protection (TP/SL), entry-attached bracket management, and cancel-replace with native brackets.
 */
export function createProtectionBrackets(ctx: ProtectionBracketsDeps) {
  const {
    deps,
    ledger,
    write,
    updateOrders,
    log,
    wallNow,
    venue,
    paperVenue,
    bump,
    lockEngaged,
    lockGate,
    accountOf,
    ordersOf,
    orderOf,
    venueFor,
    ensureSpec,
    netQty,
    priceOf,
    triggerOf,
    exits,
    replacing,
    persist,
    persistNow,
    isProtection,
    legGroup,
    isBracketLeg,
    legKeyOf,
    legsOfEntry,
    legKind,
    legRow,
    legPosSide,
    legModeOf,
    syncHeldLegs,
    endLeg,
    protectsPosition,
    wrongExitSide,
    sweepProtection,
    submitAll,
    place,
    amend,
    opensOnly,
    cancelOrder,
  } = ctx

  // ---- 保护单（持仓上的止盈止损） ----

  function protectionGroup(order: Order) {
    return order.parentId ?? (order.exchangeOrderId?.startsWith('oco:') ? order.exchangeOrderId.slice(4) : order.id)
  }

  /** 输入里给了的触发价类型（按腿）：null 是最新价；没给的腿不在里面。不合法或场所没有的类型拒。 */
  function triggersOf(target: Venue, input: ProtectionInput): Map<ExitLegName, TriggerPxType | null> | GatewayResult {
    const out = new Map<ExitLegName, TriggerPxType | null>()
    for (const key of ['takeProfit', 'stopLoss'] as const) {
      const value = input[`${key}Trigger` as const]
      if (value === undefined) continue
      const type = triggerOf(target, value, key)
      if (type !== null && typeof type === 'object') return type
      out.set(key, type)
    }
    return out
  }

  /** 一至四档是模拟盘票据的约定。先验证完整快照与每一档，再挂新单，所有新腿成功才撤旧单。 */
  function replaceLevels(
    account: Account,
    target: Venue,
    spec: InstrumentSpec,
    held: Dec,
    last: string,
    exits: Order[],
    input: PositionProtection,
  ): GatewayResult {
    const { levels, expectedExits } = input
    if (
      !levels ||
      !Array.isArray(levels) ||
      levels.length < 1 ||
      levels.length > 4 ||
      input.takeProfit !== undefined ||
      input.stopLoss !== undefined ||
      input.takeProfitTrigger !== undefined ||
      input.stopLossTrigger !== undefined
    )
      return reject('invalid', /*i18n*/ { id: 'execution.levels.invalid', message: '请单独提交一至四组成对的止盈止损' })
    if (
      !parseDec(input.positionQty)?.eq(held) ||
      !Array.isArray(expectedExits) ||
      expectedExits.length !== exits.length ||
      !exits.every((order) => expectedExits.some((expected) => expected?.id === order.id && expected.rev === order.rev))
    )
      return reject('position', /*i18n*/ { id: 'execution.levels.stale', message: '持仓或保护单已变化，请刷新后重试' })

    const long = held.gt(0)
    const checked: ProtectionLevel[] = []
    let total = dec('0')
    for (const level of levels) {
      const qty = parseDec(level?.qty)
      if (!qty?.gt(0) || !isMultiple(qty, dec(spec.qtyStep)))
        return reject(
          'invalid',
          /*i18n*/ { id: 'execution.invalid.badQtyStep', message: 'qty 要是大于 0、符合数量步长的十进制字符串' },
        )
      total = total.plus(qty)
      if (total.gt(held.abs()))
        return reject('position', /*i18n*/ { id: 'execution.levels.tooMuch', message: '保护总量不能超过当前持仓' })
      const takeProfit = priceOf(level.takeProfit, 'takeProfit', spec)
      if (typeof takeProfit !== 'string') return takeProfit
      const stopLoss = priceOf(level.stopLoss, 'stopLoss', spec)
      if (typeof stopLoss !== 'string') return stopLoss
      const wrong =
        wrongExitSide('takeProfit', long, takeProfit, last) ?? wrongExitSide('stopLoss', long, stopLoss, last)
      if (wrong) return wrong
      checked.push({ qty: canon(qty), takeProfit, stopLoss })
    }
    // 锁住时逐个旧止损价比较覆盖量。只要任一价位的保护减弱，就不能用换档绕过交易锁。
    if (lockEngaged()) {
      const stops = exits.filter((order) => order.type === 'stop' && order.stopPrice !== null)
      for (const stop of stops) {
        const covers = (price: string) =>
          classifyProtection({ current: dec(stop.stopPrice!), next: dec(price) }, long) !== 'increase'
        // 几张加起来可以比仓位大（触发时按净仓截断），覆盖量最多算到仓位
        const before = D.min(
          held.abs(),
          stops
            .filter((old) => covers(old.stopPrice!))
            .reduce((sum, old) => sum.plus(old.qty).minus(old.filledQty), dec('0')),
        )
        const after = checked
          .filter((level) => covers(level.stopLoss))
          .reduce((sum, level) => sum.plus(level.qty), dec('0'))
        if (after.lt(before)) {
          const locked = lockGate('increase')
          if (locked) return locked
        }
      }
    }
    const added: string[] = []
    for (const level of checked) {
      let root: string | null = null
      for (const key of ['takeProfit', 'stopLoss'] as const) {
        const made = submitProtection(
          target,
          account,
          spec.ref,
          long ? 'sell' : 'buy',
          { key, type: legKind(key) },
          level[key],
          level.qty,
          root ? { link: 'oco', parentId: root } : null,
          undefined,
          input.watchMode,
        )
        if (!made.ok || !made.id) {
          for (const id of added) {
            const order = orderOf(id)
            if (order && isLiveOrder(order)) cancelOrder(order)
          }
          return made
        }
        added.push(made.id)
        root = made.id
      }
    }
    for (const order of exits) {
      const result = cancelOrder(order)
      if (!result.ok) return result
    }
    bump()
    return { ok: true }
  }

  function submitProtection(
    target: Venue,
    account: Account,
    instrument: string,
    side: Side,
    leg: { key: ExitLegName; type: OrderType },
    price: string,
    qty: string,
    group: { link: 'oco' | 'bracket'; parentId: string } | null,
    trigger?: TriggerPxType | null,
    watchMode?: ProtectionWatchMode,
  ): GatewayResult {
    const accountId = account.id
    const now = target.now(account)
    if (now === null) return reject('ended', /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' })
    const effectiveTrigger =
      trigger ?? (watchMode === 'mark' && target.triggerPxTypes?.includes('mark') ? ('mark' as const) : undefined)
    const added = write({
      type: 'order.add',
      account: accountId,
      orders: [
        {
          instrument,
          side,
          type: leg.type,
          tif: 'GTC',
          qty,
          price: leg.type === 'limit' ? price : null,
          stopPrice: leg.type === 'stop' ? price : null,
          ...(effectiveTrigger ? { triggerPxType: effectiveTrigger } : {}),
          // 重启后靠它认出是保护单接着看，不记就只能撤掉，仓位没了止损
          reduceOnly: true,
          exit: {
            leg: leg.key,
            protection: group?.link !== 'bracket',
            ...(watchMode ? { watchMode } : {}),
          },
          state: 'working',
          createdAt: now,
          ...(group?.link === 'bracket'
            ? { parentId: group.parentId, exchangeOrderId: legGroup('venue', group.parentId) }
            : group
              ? { exchangeOrderId: `oco:${group.parentId}` }
              : {}),
          comment: legComment(group?.link === 'bracket' ? BRACKET_TAG : PROTECTION_TAG, leg.key),
        },
      ],
    })
    if (!added.ok || !added.ids)
      return reject(
        'ledger',
        added.ok ? /*i18n*/ { id: 'execution.ledger.noOrderId', message: '台账没有返回订单号' } : added.message,
      )
    const id = at(added.ids, 0)
    deps.inflight?.before([{ id, accountId, venue: target.id }])
    const sent = target.submit(
      {
        id,
        accountId,
        instrument,
        side,
        type: leg.type,
        qty,
        price: leg.type === 'limit' ? price : null,
        stopPrice: leg.type === 'stop' ? price : null,
        ...(effectiveTrigger ? { triggerPxType: effectiveTrigger } : {}),
        parentId: group?.parentId ?? null,
        link: group?.link ?? null,
        // 保护单只平仓：不带只减仓的话，仓位平掉后留着的触发单会反向开新仓（k-atana#3851）
        reduceOnly: true,
      },
      account,
    )
    deps.inflight?.after([id])
    if (!sent.ok) {
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
      const comment = `场所拒绝：${messageText(sent.message)}`
      updateOrders([{ id, patch: { state: 'rejected', endedAt: now, comment } }])
      return reject(sent.code, sent.message)
    }
    return { ok: true, id }
  }

  /**
   * 给持仓设止盈、止损（照 TradingView 在图上把持仓线上的止盈止损拖出来）：量是现在的持仓量，方向与持仓相反；
   * 止盈是限价单，止损是止损单；两张二选一（一张成交完另一张撤）。字符串是设置（已有的改价，没有的新建），null 是撤掉这一边，不给是不动。
   * 持仓平了、反向了，保护单自己撤（sweepProtection）。持仓后来变大，已有的保护单不跟着变大（待核对：TradingView 怎么处理）。
   */
  function setProtection(accountId: string, instrument: string, input: PositionProtection, by: By): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const account = accountOf(accountId)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    const target = venueFor(account)
    const cryptoPaper = account.source === 'paper' && account.paper?.market === 'crypto'
    if (
      input.levels !== undefined &&
      (!cryptoPaper || target !== paperVenue || deps.paper?.rules.market(instrument) !== 'crypto')
    )
      return reject('venue', /*i18n*/ { id: 'execution.levels.paperOnly', message: '分档保护仅用于本机加密货币模拟盘' })
    if (!target) return reject('venue', /*i18n*/ { id: 'execution.venue.accountNoVenue', message: '这个账户没有场所' })
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)
    const spec = ensureSpec(instrument)
    if (!spec)
      return reject(
        'unknown',
        /*i18n*/ { id: 'execution.unknown.instrument', message: '不认得品种 {instrument}', values: { instrument } },
      )
    if (input.watchMode !== undefined && !PROTECTION_WATCH_MODES.includes(input.watchMode))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.badWatchMode',
          message: 'watchMode 是 last、mark 或 bid_ask',
        },
      )
    const triggers = triggersOf(target, input)
    if (!(triggers instanceof Map)) return triggers
    // 下面只读净持仓那一腿：双向持仓账户会读成没有仓位，照实说
    if (account.positionMode === 'hedge')
      return reject(
        'position',
        /*i18n*/ {
          id: 'execution.protection.hedge',
          message: '这个账户是双向持仓，已有持仓的止盈止损暂时设不了；可以随开仓单一起带',
        },
      )
    const held = dec(netQty(accountId, instrument))
    if (held.isZero())
      return reject(
        'position',
        /*i18n*/ {
          id: 'execution.protection.noPosition',
          message: '{instrument} 没有仓位，没有可保护的',
          values: { instrument },
        },
      )
    const long = held.gt(0)
    const side: Side = long ? 'sell' : 'buy'
    const last = target.lastPrice(account, instrument)
    const working = ordersOf(accountId).filter((order) => isLiveOrder(order) && order.instrument === instrument)
    const exits = working.filter((order) => protectsPosition(account, order))
    const coversPosition = (order: Order) => order.side === side && dec(order.qty).minus(order.filledQty).eq(held.abs())
    // 部分成交的入场单还有活附件时，另挂一组保护会重复占用仓位。已结束但仅覆盖部分仓位的附件可逐单改或整体换档。
    if (cryptoPaper) {
      const partial = new Set(working.filter((order) => order.state === 'partial').map((order) => order.id))
      const pending = working.some((order) => order.parentId && partial.has(order.parentId) && isBracketLeg(order))
      const needsLevels =
        new Set(exits.map(protectionGroup)).size > 1 ||
        exits.some((order) => !isProtection(order) && !coversPosition(order))
      if (pending || (input.levels === undefined && needsLevels))
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.invalid.multiplePaperExits',
            message: '同一仓位有多张同类保护单，请在图上逐单修改',
          },
        )
    }
    if (input.levels !== undefined) {
      if (last === null)
        return reject(
          'invalid',
          /*i18n*/ { id: 'execution.levels.noLast', message: '缺少最新价，无法判断分档保护方向' },
        )
      return replaceLevels(account, target, spec, held, last, exits, input)
    }
    const legs = [
      {
        key: 'takeProfit' as const,
        type: 'limit' as const,
      },
      {
        key: 'stopLoss' as const,
        type: 'stop' as const,
      },
    ]
    const live = exits.filter(isProtection)
    // 只原地修改覆盖全仓的随单保护。部分仓位各自的保护单仍按单号独立管理。
    const attached =
      account.source === 'paper' ? exits.filter((order) => !isProtection(order) && coversPosition(order)) : []
    const existing = (type: OrderType) =>
      live.find((order) => order.type === type) ?? attached.find((order) => order.type === type)
    // 先校验全部，再动手：设两边时第二边不合法，第一边也不留。
    const checked = new Map<string, string>()
    for (const leg of legs) {
      const value = input[leg.key]
      if (value === undefined) continue
      if (
        !live.some((order) => order.type === leg.type) &&
        attached.filter((order) => order.type === leg.type).length > 1
      )
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.invalid.multiplePaperExits',
            message: '同一仓位有多张同类保护单，请在图上逐单修改',
          },
        )
      if (value === null) continue
      const price = priceOf(value, leg.key, spec)
      if (typeof price !== 'string') return price
      const invalid = wrongExitSide(leg.key, long, price, last)
      if (invalid) return invalid
      checked.set(leg.key, price)
    }
    if (
      checked.size === 0 &&
      legs.every((leg) => input[leg.key] !== null || !existing(leg.type)) &&
      !legs.some((leg) => triggers.has(leg.key) && existing(leg.type))
    )
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.noProtection', message: '没有要设置的止盈止损' })
    if (lockEngaged()) {
      // 新设或收紧止损是减少；移除、放松止损是增加；止盈不影响敞口（classify.ts）
      const oldStop = existing('stop')
      const newStop = checked.get('stopLoss')
      const gated = lockGate(
        classifyProtection(
          {
            current: oldStop?.stopPrice ? dec(oldStop.stopPrice) : null,
            next: input.stopLoss === undefined ? undefined : input.stopLoss === null ? null : dec(newStop!),
          },
          long,
        ),
      )
      if (gated) return gated
    }
    for (const leg of legs) {
      const value = input[leg.key]
      const old = existing(leg.type)
      if (value === null) {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        if (old) cancelOrder(old, `${EXIT_LEG_TEXT[leg.key]}已撤销`)
        continue
      }
      const price = checked.get(leg.key)
      const trigger = triggers.get(leg.key)
      if (price === undefined && !(old && trigger !== undefined)) continue
      if (old) {
        const patch = {
          ...(price === undefined ? {} : leg.type === 'limit' ? { price } : { stopPrice: price }),
          ...(trigger === undefined || (trigger ?? 'last') === (old.triggerPxType ?? 'last')
            ? {}
            : { triggerPxType: trigger ?? ('last' as const) }),
        }
        if (Object.keys(patch).length === 0) continue
        const amended = target.amend(old.id, patch)
        if (!amended.ok) return reject(amended.code, amended.message)
        if (amended.update) persist(amended.update)
        continue
      }
      if (price === undefined) continue
      // 组里已经有一张就接在它后面，没有就自己当组首。
      const sibling = ordersOf(accountId).find(
        (order) => isLiveOrder(order) && order.instrument === instrument && isProtection(order),
      )
      const root = sibling
        ? sibling.exchangeOrderId?.startsWith('oco:')
          ? sibling.exchangeOrderId.slice(4)
          : sibling.id
        : null
      const qty = cryptoPaper && sibling ? dec(sibling.qty).minus(sibling.filledQty) : held.abs()
      // 成交后补随单保护的另一腿，仍归原入场单。另开 OCO 组会在部分平仓时被当成第二档撤掉。
      const entryId = cryptoPaper ? attached[0]?.parentId : null
      const made = submitProtection(
        target,
        account,
        instrument,
        side,
        leg,
        price,
        canon(qty),
        entryId ? { link: 'bracket', parentId: entryId } : root ? { link: 'oco', parentId: root } : null,
        trigger,
        input.watchMode,
      )
      if (!made.ok) return made
    }
    bump()
    return { ok: true }
  }

  // ---- 括号单（挂着的入场单上的止盈止损） ----

  /**
   * 给一张挂着的入场单挂、改、撤止盈止损（照 TradingView 从委托药丸上拖出 TP / SL）：字符串是设置（已有的改价，没有的新建），null 撤那一边，不给不动。
   * 腿的量跟入场单已成交的量走（没成交时睡着），二选一；入场单一手没成交就撤了，腿跟着撤。下单面板带止盈止损下的新单走同一套腿（submitAll）。
   * 场所怎么接见 legModeOf：回放、模拟盘自己认 link；OKX 下单时带了腿的改交易所侧那一对，没带过的网关代管；QMT 不能挂。
   */
  function setBrackets(orderId: string, given: ProtectionInput, by: By): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const entry = orderOf(orderId)
    if (!entry) return reject('unknown', /*i18n*/ { id: 'execution.unknown.order', message: '没有这张订单' })
    if (!isLiveOrder(entry))
      return reject(
        'ended',
        /*i18n*/ { id: 'execution.ended.orderEnded', message: '这张订单已经{state}', values: { state: entry.state } },
      )
    if (exitLegOf(entry) !== null || isBracketLeg(entry))
      return reject('invalid', /*i18n*/ { id: 'execution.brackets.onExit', message: '止盈止损单上不能再挂止盈止损' })
    const account = accountOf(entry.accountId)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    const target = venueFor(account)
    if (!target) return reject('venue', /*i18n*/ { id: 'execution.venue.accountNoVenue', message: '这个账户没有场所' })
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)
    const triggers = triggersOf(target, given)
    if (!(triggers instanceof Map)) return triggers
    // 只改触发价类型、没给价：价取现有那条腿的
    const input: ProtectionInput = { ...given }
    for (const key of ['takeProfit', 'stopLoss'] as const) {
      if (input[key] !== undefined || !triggers.has(key)) continue
      const leg = legsOfEntry(entry).find((item) => isLiveOrder(item) && legKeyOf(item) === key)
      if (leg) input[key] = key === 'takeProfit' ? leg.price : leg.stopPrice
    }
    const mode = legModeOf(target, entry)
    if (mode === null)
      return reject(
        'venue',
        /*i18n*/ { id: 'execution.brackets.unsupported', message: '这个账户的场所不能给挂单挂止盈止损' },
      )
    const replaceable = mode === 'held' && canReplaceWithAttached(entry, target, input)
    const heldTriggerLast = () =>
      mode === 'held' && triggers.get('takeProfit')
        ? reject(
            'invalid',
            /*i18n*/ {
              id: 'execution.brackets.heldTriggerLast',
              message:
                '网关代管的止盈是只减仓限价单，只能按最新价；要按标记价、指数价触发，得随单挂（打开「原生随单止盈止损」，且这张单没成交）',
            },
          )
        : null
    if (!replaceable) {
      const blocked = heldTriggerLast()
      if (blocked) return blocked
    }
    const spec = ensureSpec(entry.instrument)
    if (!spec) return reject('unknown', /*i18n*/ { id: 'execution.unknown.instrumentShort', message: '不认得品种' })
    const buy = entry.side === 'buy'
    const reference = entry.price ?? entry.stopPrice
    const checked = new Map<ExitLegName, string>()
    for (const key of ['takeProfit', 'stopLoss'] as const) {
      const value = input[key]
      if (value === undefined || value === null) continue
      const price = priceOf(value, key, spec)
      if (typeof price !== 'string') return price
      if (reference !== null) {
        // 买单的止盈在入场价上方、止损在下方；卖单反过来（同下单时带止盈止损的校验）
        const above = dec(price).gt(dec(reference))
        const wantAbove = key === 'takeProfit' ? buy : !buy
        if (above !== wantAbove || dec(price).eq(dec(reference)))
          return reject(
            'invalid',
            key === 'takeProfit'
              ? /*i18n*/ {
                  id: 'execution.invalid.takeProfitSide',
                  message: '止盈价要{direction}入场价 {reference}',
                  values: { direction: wantAbove ? DIR_ABOVE : DIR_BELOW, reference },
                }
              : /*i18n*/ {
                  id: 'execution.invalid.stopLossSide',
                  message: '止损价要{direction}入场价 {reference}',
                  values: { direction: wantAbove ? DIR_ABOVE : DIR_BELOW, reference },
                },
          )
      }
      checked.set(key, price)
    }
    const live = legsOfEntry(entry).filter(isLiveOrder)
    const existing = (key: ExitLegName) => live.find((leg) => legKeyOf(leg) === key)
    if (
      checked.size === 0 &&
      (['takeProfit', 'stopLoss'] as const).every((key) => input[key] !== null || !existing(key))
    )
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.noProtection', message: '没有要设置的止盈止损' })
    if (lockEngaged()) {
      // 同持仓的保护单：新设或收紧止损是减少，撤掉、放松止损是增加，止盈不影响敞口
      const oldStop = existing('stopLoss')
      // 现货卖单带的买入止损触发会把卖掉的再买回来，不是保护：撤掉、放松它都不算增加
      const guards = oldStop?.stopPrice && !opensOnly(oldStop) ? dec(oldStop.stopPrice) : null
      const gated = lockGate(
        classifyProtection(
          {
            current: guards,
            next:
              input.stopLoss === undefined ? undefined : input.stopLoss === null ? null : dec(checked.get('stopLoss')!),
          },
          buy,
        ),
      )
      if (gated) return gated
    }
    if (replaceable) {
      const replaced = replaceWithAttached(entry, input)
      if (replaced) return replaced
      const blocked = heldTriggerLast()
      if (blocked) return blocked
    }
    const now = target.now(account)
    if (now === null) return reject('ended', /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' })

    const added = new Map<ExitLegName, string>()
    for (const key of ['takeProfit', 'stopLoss'] as const) {
      const price = checked.get(key)
      if (price === undefined || existing(key)) continue
      const wrote = write({
        type: 'order.add',
        account: account.id,
        orders: [{ ...legRow(entry, key, price, now, triggers.get(key) ?? null), instrument: entry.instrument }],
      })
      if (!wrote.ok || !wrote.ids)
        return reject(
          'ledger',
          wrote.ok ? /*i18n*/ { id: 'execution.ledger.noOrderId', message: '台账没有返回订单号' } : wrote.message,
        )
      const id = at(wrote.ids, 0)
      updateOrders([{ id, patch: { exchangeOrderId: legGroup(mode, entry.id), parentId: entry.id } }])
      added.set(key, id)
    }
    const failAdded = (message: Message, ids: readonly string[] = [...added.values()]) => {
      if (ids.length > 0)
        updateOrders(ids.map((id) => ({
            id,
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
            patch: { state: 'rejected' as const, endedAt: now, comment: `场所拒绝：${messageText(message)}` },
          })))
    }

    if (mode === 'native') {
      // 交易所侧那一对一个请求改完：加的、改的给价，撤的给 null
      if (!target.amendBracket) {
        const message = /*i18n*/ { id: 'execution.brackets.unsupported', message: '这个账户的场所不能给挂单挂止盈止损' }
        failAdded(message)
        return reject('venue', message)
      }
      const legs: Parameters<NonNullable<Venue['amendBracket']>>[1] = {}
      // 给了类型就带上；没给的现有腿带台账里记着的（OKX 改价时类型要一并带）
      const triggerField = (key: ExitLegName, id: string): { triggerPxType?: TriggerPxType } => {
        const type = triggers.has(key) ? triggers.get(key) : orderOf(id)?.triggerPxType
        return type ? { triggerPxType: type } : {}
      }
      const tp = input.takeProfit
      if (tp !== undefined) {
        const id = added.get('takeProfit') ?? existing('takeProfit')?.id
        if (tp === null) {
          if (existing('takeProfit')) legs.takeProfit = null
        } else if (id) legs.takeProfit = { id, price: checked.get('takeProfit')!, ...triggerField('takeProfit', id) }
      }
      const sl = input.stopLoss
      if (sl !== undefined) {
        const id = added.get('stopLoss') ?? existing('stopLoss')?.id
        if (sl === null) {
          if (existing('stopLoss')) legs.stopLoss = null
        } else if (id) legs.stopLoss = { id, stopPrice: checked.get('stopLoss')!, ...triggerField('stopLoss', id) }
      }
      const sent = target.amendBracket(entry.id, legs)
      if (!sent.ok) {
        failAdded(sent.message)
        return reject(sent.code, sent.message)
      }
      if (sent.update) persistNow(sent.update)
      bump()
      return { ok: true, id: entry.id, ids: [...added.values()] }
    }

    for (const key of ['takeProfit', 'stopLoss'] as const) {
      const value = input[key]
      const old = existing(key)
      if (value === undefined) continue
      if (value === null) {
        if (!old) continue
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
        const why = `${EXIT_LEG_TEXT[key]}已撤销`
        if (mode === 'held') endLeg(old, now, why)
        else {
          const result = cancelOrder(old, why)
          if (!result.ok) return result
        }
        continue
      }
      const price = checked.get(key)!
      const trigger = triggers.get(key)
      const changedTrigger = trigger !== undefined && (trigger ?? 'last') !== (old?.triggerPxType ?? 'last')
      const patch = {
        ...((key === 'takeProfit' ? old?.price : old?.stopPrice) === price
          ? {}
          : key === 'takeProfit'
            ? { price }
            : { stopPrice: price }),
        ...(changedTrigger ? { triggerPxType: trigger ?? ('last' as const) } : {}),
      }
      if (old) {
        if (Object.keys(patch).length === 0) continue
        if (mode === 'held' && old.exchangeOrderId?.startsWith(HELD_PREFIX)) {
          updateOrders([{ id: old.id, patch }])
          continue
        }
        const amended = target.amend(old.id, patch)
        if (!amended.ok) return reject(amended.code, amended.message)
        if (amended.update) persistNow(amended.update)
        continue
      }
      const id = added.get(key)!
      if (mode === 'held') continue
      deps.inflight?.before([{ id, accountId: account.id, venue: target.id }])
      const row = legRow(entry, key, price, now, triggers.get(key) ?? null)
      const sent = target.submit(
        {
          id,
          accountId: account.id,
          instrument: entry.instrument,
          side: row.side,
          type: row.type,
          qty: entry.qty,
          price: row.price,
          stopPrice: row.stopPrice,
          ...('triggerPxType' in row ? { triggerPxType: row.triggerPxType } : {}),
          parentId: entry.id,
          link: 'bracket',
          reduceOnly: true,
          ...legPosSide(account, entry),
        },
        account,
      )
      if (!sent.ok || !sent.pending) deps.inflight?.after([id])
      if (!sent.ok) {
        failAdded(sent.message, [id])
        return reject(sent.code, sent.message)
      }
    }
    // 代管的腿：入场单已经有成交的，新挂的这就按成交量发出去
    if (mode === 'held') syncHeldLegs(entry.id)
    bump()
    log.info(
      'execution',
      `${entry.id} 的止盈止损：${[...checked].map(([key, price]) => `${EXIT_LEG_TEXT[key]} ${price}`).join('、') || '撤销'}`,
    )
    return { ok: true, id: entry.id, ids: [...added.values()] }
  }

  // ---- 挂单上加止盈止损：撤了重挂，带上随单的 ----

  /** 等着撤单确认再重挂的入场单：撤成了（一手没成交）才重挂，别的情形不动。超时的丢掉，免得用户后来自己撤单时被当成这一次。 */
  const REPLACE_WAIT_MS = 15_000

  function settleReplacements() {
    for (const [id, item] of replacing) {
      const order = orderOf(id)
      if (order && isLiveOrder(order)) {
        if (wallNow() - item.at > REPLACE_WAIT_MS) replacing.delete(id)
        continue
      }
      replacing.delete(id)
      if (order?.state === 'canceled' && dec(order.filledQty).isZero()) item.resume()
      else log.warn('execution', `${id} 撤单时已有成交或没撤成，不重挂`)
    }
  }

  /**
   * 能不能撤了入场单带 attachAlgoOrds 重挂：场所能随单挂、这张是没成交的普通限价单、没挂过腿、不是减仓单、没锁、给的是要设的价。
   * 减仓单（方向与持仓相反）台账里不记 reduceOnly，宁可不换。
   */
  function canReplaceWithAttached(entry: Order, target: Venue, input: ProtectionInput): boolean {
    if (input.nativeAttach !== true || !target.nativeBracket || lockEngaged()) return false
    if (entry.type !== 'limit' || entry.price === null || entry.state !== 'working') return false
    if (!dec(entry.filledQty).isZero() || legsOfEntry(entry).some(isLiveOrder)) return false
    if (input.takeProfit === null || input.stopLoss === null) return false
    if (input.takeProfit === undefined && input.stopLoss === undefined) return false
    const held = dec(netQty(entry.accountId, entry.instrument))
    return held.isZero() || (entry.side === 'buy') === held.gt(0)
  }

  /** 撤入场单，撤成了再下一张一样的、带上腿；重挂被拒就下回原样的单、腿由网关代管。返回 null 是撤单没发出去，调用方照旧代管。 */
  function replaceWithAttached(entry: Order, input: ProtectionInput): GatewayResult | null {
    const request: OrderRequest = {
      account: entry.accountId,
      instrument: entry.instrument,
      side: entry.side,
      type: 'limit',
      qty: entry.qty,
      price: entry.price,
      tif: (entry.tif ?? 'GTC') as Tif,
      comment: entry.comment,
    }
    const legs = {
      ...(typeof input.takeProfit === 'string' ? { takeProfit: input.takeProfit } : {}),
      ...(typeof input.stopLoss === 'string' ? { stopLoss: input.stopLoss } : {}),
      ...(input.takeProfitTrigger ? { takeProfitTrigger: input.takeProfitTrigger } : {}),
      ...(input.stopLossTrigger ? { stopLossTrigger: input.stopLossTrigger } : {}),
    }
    let placedIds: string[] = []
    replacing.set(entry.id, {
      at: wallNow(),
      resume: () => {
        const attached = place({ ...request, ...legs }, 'ui')
        if (attached.ok) {
          placedIds = attached.ids ?? []
          log.info('execution', `${entry.id} 撤了重挂，带随单止盈止损：${attached.id}`)
          return
        }
        log.warn(
          'execution',
          `${entry.id} 带随单止盈止损重挂被拒（${messageText(attached.message)}），改回原样重挂、腿由网关代管`,
        )
        const plain = place(request, 'ui')
        if (plain.ok && plain.id) setBrackets(plain.id, { ...input, nativeAttach: false }, 'ui')
        else log.error('execution', `${entry.id} 重挂失败：${plain.ok ? '' : messageText(plain.message)}`)
      },
    })
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
    const canceled = cancelOrder(entry, '改为随单止盈止损：撤了重挂')
    if (!canceled.ok) {
      replacing.delete(entry.id)
      return null
    }
    bump()
    return { ok: true, id: entry.id, ids: placedIds }
  }


  return {
    protectionGroup,
    triggersOf,
    replaceLevels,
    submitProtection,
    setProtection,
    setBrackets,
    settleReplacements,
    canReplaceWithAttached,
    replaceWithAttached,
  }
}

/** Public contract returned by createProtectionBrackets. */
export type ProtectionBrackets = ReturnType<typeof createProtectionBrackets>

