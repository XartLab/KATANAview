// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Order placement (human, limit-up, external engine), reduce-only checks, and order amendment.
 */
import {
  type Ledger,
  canon,
  dec,
  isMultiple,
  normalize,
  parseDec,
  ZERO,
  type Dec,
  type Account,
  type InstrumentSpec,
  type MarginMode,
  type Intent,
  type IntentBy,
  type IntentRequest,
  type IntentVerdict,
  type Order,
  type OrderType,
  type Side,
  type Trade,
  type TriggerPxType,
  exitLegOf,
  type ExitLegName,
  messageText,
  type Logger,
} from '@katanaview/ledger'
import { checkEngineOrder, type EngineBlock, type EngineCall } from '../engine-intake.ts'
import { limitUpBlock, type LimitUpApproval } from '../limit-up-intake.ts'
import { restingSameSideQty, type OrderIntent } from '../risk/evaluate.ts'
import { classifyAmend, classifyPlace, type RiskChange } from '../classify.ts'
import { pickArrival } from '../arrival.ts'
import {
  reject,
  type GatewayResult,
  type Message,
  type OrderRequest,
  type Venue,
  type VenueUpdate,
} from '../types.ts'
import { at } from '../at.ts'
import {
  type GatewayDeps,
  isRecord,
  type Prepared,
  type By,
  allowedBy,
  actorResult,
  isLiveOrder,
  type LegMode,
  type HumanTrace,
  type ProtectionInput,
  type UpdateOrdersFn,
  type LedgerWriteFn,
} from './types.ts'

/** Dependency contract for createOrderSubmit. */
export interface OrderSubmitDeps {
  readonly deps: GatewayDeps
  readonly ledger: Ledger
  readonly write: LedgerWriteFn
  readonly updateOrders: UpdateOrdersFn
  readonly log: Logger
  readonly wallNow: () => number
  readonly lockEngaged: () => boolean
  readonly lockGate: (exposure: RiskChange | null) => GatewayResult | null
  readonly accountOf: (id: unknown) => Account | undefined
  readonly ordersOf: (accountId?: string) => Order[]
  readonly orderOf: (id: unknown) => Order | undefined
  readonly venueFor: (account: Account) => Venue | undefined
  readonly ensureSpec: (instrument: string) => InstrumentSpec | null
  readonly netQty: (accountId: string, instrument: string) => string
  readonly riskBlock: (prepared: Prepared, side: Side, qty: string, increases: boolean, dropOrder?: string) => GatewayResult | null
  readonly marginBlock: (account: Account, spec: InstrumentSpec, order: { side: Side; qty: string; price: string | null }, opts?: { dropOrder?: string; checkCash?: boolean }) => GatewayResult | null
  readonly marginBlockFor: (prepared: Prepared, side: Side, qty?: string) => GatewayResult | null
  readonly marginDeferred: (prepared: Prepared, side: Side) => boolean
  readonly prepare: (request: OrderRequest) => Prepared | GatewayResult
  readonly priceOf: (raw: string | null | undefined, spec: InstrumentSpec, field: Message) => string | GatewayResult
  readonly triggerOf: (target: Venue, raw: TriggerPxType | null | undefined, leg: ExitLegName) => TriggerPxType | null | GatewayResult
  readonly persist: (update: VenueUpdate) => void
  readonly legGroup: (mode: LegMode, entryId: string) => string
  readonly isBracketLeg: (order: Order) => boolean
  readonly legKeyOf: (order: Order) => ExitLegName
  readonly legRow: (entry: { side: Side; qty: string }, key: ExitLegName, price: string, now: number, trigger?: TriggerPxType | null) => Record<string, unknown>
  readonly legModeOf: (target: Venue, entry: Order | null) => LegMode | null
  readonly bracketParentOf: (order: Order) => Order | null
  readonly guardsOf: (accountId: string, instrument: string) => Order[]
  readonly remote: (account: Account) => boolean
  readonly protectsPosition: (account: Account, order: Order) => boolean
  readonly wrongExitSide: (account: Account, order: Order) => boolean
  readonly setBrackets: (entryId: string, input: ProtectionInput, by: By) => GatewayResult
  readonly checkAmendRisk: (
    account: Account,
    order: Order,
    qtyDelta: Dec | null,
    intent: OrderIntent,
  ) => GatewayResult | null
}

/**
 * Order placement (human, limit-up, external engine), reduce-only checks, and order amendment.
 */
export function createOrderSubmit(ctx: OrderSubmitDeps) {
  const {
    deps,
    ledger,
    write,
    updateOrders,
    log,
    wallNow,
    lockEngaged,
    lockGate,
    accountOf,
    ordersOf,
    orderOf,
    venueFor,
    ensureSpec,
    netQty,
    riskBlock,
    marginBlock,
    marginBlockFor,
    marginDeferred,
    prepare,
    priceOf,
    triggerOf,
    persist,
    legGroup,
    isBracketLeg,
    legKeyOf,
    legRow,
    legModeOf,
    bracketParentOf,
    guardsOf,
    remote,
    protectsPosition,
    wrongExitSide,
    setBrackets,
    checkAmendRisk,
  } = ctx

  // ---- 下单 ----

  /** 只减仓的单平的是哪条腿：双向持仓卖平多、买平空，净持仓不分腿。 */
  /** 这个方向的单能减的那几份（OKX 报了全仓、逐仓才有）；别的账户是空的。 */
  const booksToReduce = (account: Account, instrument: string, side: Side) =>
    (account.venue?.positions ?? []).filter(
      (book) => book.instrument === instrument && dec(book.qty).isNegative() === (side === 'buy'),
    )
  const exitOf = (account: Account, instrument: string, side: Side) => {
    // 减的是哪份就用哪份的保证金模式，不看账户里存的
    const [book] = booksToReduce(account, instrument, side)
    return {
      leg: account.positionMode === 'hedge' ? (side === 'sell' ? ('long' as const) : ('short' as const)) : null,
      ...(book ? { marginMode: book.mode } : {}),
    }
  }

  /** entry 之后可以跟括号单的出场单；返回入场单的 id。 */
  function submitAll(
    prepared: Prepared,
    entries: { side: Side; type: OrderType; qty: string; price: string | null; stopPrice: string | null }[],
    withBracket: boolean,
    fillCheck = false,
    provenance?: { by: IntentBy; intentId: string; clientId: string | null },
    /** 平仓（只减仓）：双向持仓账户要指明平的是哪条腿（#407 第 5 条）；净持仓账户 leg 是 null。 */
    exit?: { leg: 'long' | 'short' | null; marginMode?: MarginMode | undefined },
    /** 反手（模拟盘、回放）：一张单平掉再反向开。 */
    flips = false,
  ): GatewayResult {
    const { account, venue: target, takeProfit, stopLoss, takeProfitTrigger, stopLossTrigger, comment } = prepared
    const instrument = prepared.spec.ref
    const now = target.now(account)
    if (now === null) return reject('ended', /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' })
    const entry = at(entries, 0)
    const wantsLegs = withBracket && (takeProfit !== null || stopLoss !== null)
    const mode = wantsLegs ? legModeOf(target, null) : null
    if (wantsLegs && mode === null)
      return reject(
        'venue',
        /*i18n*/ { id: 'execution.brackets.unsupported', message: '这个账户的场所不能给挂单挂止盈止损' },
      )
    // 括号单的腿与挂着以后再挂（setBrackets）是同一种行：legRow
    const legs = (
      [
        ['takeProfit', takeProfit],
        ['stopLoss', stopLoss],
      ] as const
    ).flatMap(([key, price]) =>
      wantsLegs && price !== null
        ? [legRow(entry, key, price, now, key === 'takeProfit' ? takeProfitTrigger : stopLossTrigger)]
        : [],
    )
    const inputs = [{ ...entry, comment }, ...legs]
    const added = write({
      type: 'order.add',
      account: account.id,
      orders: inputs.map((input, index) => ({
        instrument,
        side: input.side,
        type: input.type,
        tif: index === 0 ? prepared.tif : 'GTC',
        qty: input.qty,
        price: input.price,
        stopPrice: input.stopPrice,
        ...('triggerPxType' in input ? { triggerPxType: input.triggerPxType } : {}),
        ...(index > 0 || exit ? { reduceOnly: true } : {}),
        ...(index === 0 && prepared.ocoGroupId ? { ocoGroupId: prepared.ocoGroupId } : {}),
        ...(index === 0 && prepared.closeOnTrigger ? { closeOnTrigger: true } : {}),
        ...('exit' in input ? { exit: input.exit } : {}),
        state: 'working' as const,
        createdAt: now,
        comment: input.comment,
        // 引擎的单记下谁决定的、指向哪条意图、引擎自己的委托号；只有入场那一张（第一张）带
        ...(provenance && input === inputs[0] ? provenance : {}),
      })),
    })
    if (!added.ok || !added.ids)
      return reject(
        'ledger',
        added.ok ? /*i18n*/ { id: 'execution.ledger.noOrderId', message: '台账没有返回订单号' } : added.message,
      )
    const ids = added.ids
    // 出场单记下它属于哪张入场单：接着继续上次的回放交易时据此接回括号单。
    if (ids.length > 1)
      updateOrders(ids.slice(1).map((id) => ({
          id,
          patch: { exchangeOrderId: legGroup(mode ?? 'venue', at(ids, 0)), parentId: at(ids, 0) },
        })))
    // 订单先落盘，再发给场所：在途记录和事务提交都在 before 里；回话之后 after 清掉
    deps.inflight?.before(ids.map((id) => ({ id, accountId: account.id, venue: target.id })))
    // 双向持仓账户每张单都指明腿：开多 = buy + long、开空 = sell + short；平仓的单（exit）指明平的那条腿
    const hedge = account.positionMode === 'hedge'
    const leg: 'long' | 'short' | null = !hedge ? null : exit ? exit.leg : entry.side === 'buy' ? 'long' : 'short'
    const nativeExits = mode === 'native' && inputs.length > 1
    // 代管的腿（held）先留在台账，入场单成交了才发（syncHeldLegs）
    const sendCount = nativeExits || mode === 'held' ? 1 : inputs.length
    const pendingIds: string[] = []
    for (let index = 0; index < sendCount; index += 1) {
      const input = at(inputs, index)
      const sent = target.submit(
        {
          id: at(ids, index),
          accountId: account.id,
          instrument,
          side: input.side,
          type: input.type,
          qty: input.qty,
          price: input.price,
          stopPrice: input.stopPrice,
          ...('triggerPxType' in input ? { triggerPxType: input.triggerPxType } : {}),
          parentId: index === 0 ? null : at(ids, 0),
          link: index === 0 ? null : 'bracket',
          ...(index === 0 && fillCheck ? { fillCheck: true } : {}),
          ...(flips ? { flips: true } : {}),
          ...(index === 0 ? { tif: prepared.tif } : {}),
          ...(index === 0 && prepared.ocoGroupId ? { ocoGroupId: prepared.ocoGroupId } : {}),
          ...(index === 0 && prepared.closeOnTrigger ? { closeOnTrigger: true } : {}),
          // 出场单（括号单的止盈止损）永远只减仓
          ...(index > 0 || exit ? { reduceOnly: true } : {}),
          ...(leg !== null ? { posSide: leg } : {}),
          ...(exit?.marginMode ? { marginMode: exit.marginMode } : {}),
          ...(index === 0 && nativeExits
            ? {
                bracket: {
                  ...(takeProfit !== null
                    ? {
                        takeProfit: {
                          id: at(ids, 1),
                          price: takeProfit,
                          ...(takeProfitTrigger ? { triggerPxType: takeProfitTrigger } : {}),
                        },
                      }
                    : {}),
                  ...(stopLoss !== null
                    ? {
                        stopLoss: {
                          id: at(ids, takeProfit !== null ? 2 : 1),
                          stopPrice: stopLoss,
                          ...(stopLossTrigger ? { triggerPxType: stopLossTrigger } : {}),
                        },
                      }
                    : {}),
                },
              }
            : {}),
        },
        account,
      )
      if (sent.ok && sent.pending) pendingIds.push(at(ids, index))
      if (!sent.ok) {
        // 场所没收：把已经写进台账的这几张标成被拒绝（理由写在备注里），已经交给场所的撤掉。
        for (let done = 0; done < index; done += 1) target.cancel(at(ids, done), messageText(sent.message))
        updateOrders(ids.map((id) => ({
            id,
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
            patch: { state: 'rejected' as const, endedAt: now, comment: `场所拒绝：${messageText(sent.message)}` },
          })))
        deps.inflight?.after(ids)
        return reject(sent.code, sent.message)
      }
    }
    // 异步场所（交易所）的单还在路上：在途记录留着，等场所回话（VenueUpdate.settled）再清；交给原生括号的出场单跟着入场单走
    deps.inflight?.after(ids.filter((id) => !pendingIds.includes(id)))
    log.info(
      'execution',
      `${account.name} ${entry.side === 'buy' ? '买' : '卖'} ${entry.qty} ${instrument}（${entry.type}${entry.price ? ` @${entry.price}` : ''}${entry.stopPrice ? ` 触发 ${entry.stopPrice}` : ''}）已提交${inputs.length > 1 ? '，带括号单' : ''}`,
    )
    return { ok: true, id: at(ids, 0), ids }
  }

  /** 这张单成交后对敞口的影响（锁着时放不放行）：括号单按增加算，见 classify.ts。 */
  function placeExposure(prepared: Prepared, side: Side, qty = prepared.qty, reduceOnly = false): RiskChange {
    const { account, spec } = prepared
    return classifyPlace(
      { side, qty: dec(qty), withExits: prepared.takeProfit !== null || prepared.stopLoss !== null },
      dec(netQty(account.id, spec.ref)),
      // 只减仓的单开不出反向仓：挂着的止损不占它的额度，锁着时照样能平。
      reduceOnly ? ZERO : restingSameSideQty(ordersOf(account.id), account.id, spec.ref, side),
    )
  }

  /**
   * 只减仓的单（下单面板「平仓」页签）：成交后会加仓或开出反向仓位就拒，平仓永远不会开出反方向。
   * 双向持仓账户按要平的那条腿判（卖平多、买平空），净持仓按净仓判；同向挂着的减仓单先占掉额度（同交易锁的判据）。
   */
  function reduceOnlyBlock(prepared: Prepared, side: Side): GatewayResult | null {
    if (prepared.takeProfit !== null || prepared.stopLoss !== null)
      return reject('invalid', /*i18n*/ { id: 'execution.reduceOnly.noExits', message: '只减仓的单不能带止盈止损' })
    const { account, spec } = prepared
    const net =
      account.positionMode === 'hedge'
        ? (() => {
            const leg = side === 'sell' ? 'long' : 'short'
            const held = ledger
              .derive()
              .positions(account.id)
              .filter((row) => row.instrument === spec.ref && row.leg === leg)
              .reduce((sum, row) => sum.plus(dec(row.qty).abs()), dec('0'))
            return leg === 'long' ? held : held.negated()
          })()
        : dec(netQty(account.id, spec.ref))
    // 市价平仓不跟只减仓的止损抢额度：止损没触发前不占可平量，触发时按剩下的仓位减量
    const guards =
      prepared.price === null && prepared.stopPrice === null ? guardsOf(account.id, spec.ref).map(({ id }) => id) : []
    const others = ordersOf(account.id).filter(({ id }) => !guards.includes(id))
    const resting = restingSameSideQty(others, account.id, spec.ref, side)
    if (classifyPlace({ side, qty: dec(prepared.qty), withExits: false }, net, resting) === 'reduce') return null
    return reject(
      'position',
      /*i18n*/ {
        id: 'execution.reduceOnly.grows',
        message: '只减仓：这张单会加仓或开出反向仓位（{instrument} 可平的不够），没下',
        values: { instrument: spec.ref },
      },
    )
  }

  /**
   * 下单。by 是 'ui'（人在界面上点的）、'accepted'（Agent 提交、人接受了的）或 'engine'（Nautilus 下单策略的意图，#1490，
   * 必须带 engine：实例编号、状态和额度）。
   */
  function place(
    request: OrderRequest,
    by: By | 'engine',
    engine?: EngineCall,
    accepted?: { agent: string },
  ): GatewayResult {
    if (by === 'engine') return placeEngine(request, engine)
    if (!allowedBy(by)) return actorResult()
    // 人与被接受的 Agent 的单也记意图（#1992）：放行的挂在单上，被拦的也记，订单追踪才有「谁发起、为什么没下」
    const trace: HumanTrace = {
      by: by === 'ui' ? 'human' : 'assistant_approved',
      agent: accepted?.agent ?? null,
      intentId: null,
    }
    const result = placeChecked(request, trace)
    return result.ok || trace.intentId !== null ? result : recordHumanRejected(request, trace, result)
  }

  /**
   * 打板草稿下单（#2453）：没有确认凭据的、不是本机 A 股模拟账户的，在这里就拒，不碰任何场所（limit-up-intake.ts）；
   * 放行的跟人手下的单走同一段检查（交易锁、账户限额、资金、A 股规则、意图记录）。
   */
  function placeLimitUp(request: OrderRequest, approval: LimitUpApproval): GatewayResult {
    const account = isRecord(request) ? accountOf(request.account) : undefined
    const blocked = limitUpBlock(isRecord(request) ? request : {}, approval, account, account && venueFor(account))
    if (blocked) return reject(blocked.code, blocked.message, blocked.rule)
    return place(request, 'ui')
  }

  /** 决定那一刻的到达价：场所给的行情快照按 pickArrival 的顺序取（中间价 → 最新成交 → 标记价），陈旧或没有就不记（滑点算不出）。 */
  function arrivalFor(target: Venue | undefined, account: Account, instrument: string, time: number) {
    return pickArrival(target?.quote?.(account, instrument), time)
  }

  /** 记一条人或被接受的 Agent 的意图；记不进去返回 null，不影响下单。 */
  function recordHumanIntent(
    trace: HumanTrace,
    account: Account,
    target: Venue | undefined,
    instrument: string,
    request: IntentRequest,
    verdict: IntentVerdict,
    rulesHit: string[],
    reason: Message | null,
  ): string | null {
    const time = target?.now(account) ?? wallNow()
    const assistant = trace.by === 'assistant_approved'
    const written = write({
      type: 'intent.add',
      account: account.id,
      intents: [
        {
          instrument,
          time,
          by: trace.by,
          ...(assistant
            ? {
                agent: trace.agent ?? 'agent',
                approvedBy: 'ui',
                approvedAt: time,
                verdict: verdict === 'allowed' ? 'approved' : verdict,
              }
            : { verdict }),
          rulesHit,
          ...(reason ? { reason } : {}),
          request,
          arrival: arrivalFor(target, account, instrument, time),
        },
      ],
    })
    return written.ok && written.ids ? (written.ids[0] ?? null) : null
  }

  /** 被拦下的人工单：能认出账户和品种的，记一条被拒的意图（命中的规则与网关的原话）。 */
  function recordHumanRejected(request: unknown, trace: HumanTrace, result: GatewayResult): GatewayResult {
    if (result.ok || !isRecord(request)) return result
    const account = accountOf(request.account)
    const qty = normalize(request.qty)
    if (
      account &&
      typeof request.instrument === 'string' &&
      (request.side === 'buy' || request.side === 'sell') &&
      ['market', 'limit', 'stop', 'stop_limit'].includes(request.type as string) &&
      qty !== null
    ) {
      const price = request.price === undefined || request.price === null ? null : normalize(request.price)
      const stopPrice =
        request.stopPrice === undefined || request.stopPrice === null ? null : normalize(request.stopPrice)
      recordHumanIntent(
        trace,
        account,
        venueFor(account),
        request.instrument,
        { side: request.side, type: request.type as OrderType, qty, price, stopPrice, reduceOnly: false },
        'rejected',
        [result.rule ?? result.code],
        result.message,
      )
    }
    return result
  }

  function placeChecked(request: OrderRequest, trace: HumanTrace): GatewayResult {
    const prepared = prepare(request)
    if (lockEngaged()) {
      // 请求本身都校验不过，分类算不出：按增加处理
      const gated = lockGate(
        'account' in prepared ? placeExposure(prepared, request.side, prepared.qty, request.reduceOnly === true) : null,
      )
      if (gated) return gated
    }
    if (!('account' in prepared)) return prepared
    // 净持仓里方向与仓位相反、不超过仓位的条件单就是平仓用的：带上只减仓，仓位先没了再触发也不会反向开仓（#1991）
    const net = dec(netQty(prepared.account.id, prepared.spec.ref))
    const closing =
      (request.type === 'stop' || request.type === 'stop_limit') &&
      prepared.account.positionMode !== 'hedge' &&
      prepared.spec.allowShort !== false &&
      prepared.takeProfit === null &&
      prepared.stopLoss === null &&
      dec(prepared.qty).lte(request.side === 'sell' ? net : net.negated())
    const reduceOnly = request.reduceOnly === true || closing
    if (request.reduceOnly === true) {
      const { account } = prepared
      const all = (account.venue?.positions ?? []).filter((book) => book.instrument === request.instrument)
      const books = account.positionMode === 'hedge' ? booksToReduce(account, request.instrument, request.side) : all
      if (books.length > 1)
        return reject(
          'position',
          /*i18n*/ {
            id: 'execution.reduceOnly.manyBooks',
            message: '这个品种有全仓、逐仓几份仓位，分不清减哪一份；到仓位表里选一份平',
          },
        )
      const grows = reduceOnlyBlock(prepared, request.side)
      if (grows) return grows
    }
    const deferred = marginDeferred(prepared, request.side)
    const blocked = riskBlock(prepared, request.side) ?? (deferred ? null : marginBlockFor(prepared, request.side))
    if (blocked) return blocked
    const intentId = recordHumanIntent(
      trace,
      prepared.account,
      prepared.venue,
      prepared.spec.ref,
      {
        side: request.side,
        type: request.type,
        qty: prepared.qty,
        price: prepared.price,
        stopPrice: prepared.stopPrice,
        reduceOnly,
      },
      'allowed',
      [],
      null,
    )
    trace.intentId = intentId
    const result = submitAll(
      prepared,
      [
        {
          side: request.side,
          type: request.type,
          qty: prepared.qty,
          price: prepared.price,
          stopPrice: prepared.stopPrice,
        },
      ],
      true,
      deferred,
      intentId === null ? undefined : { by: trace.by, intentId, clientId: null },
      reduceOnly ? exitOf(prepared.account, request.instrument, request.side) : undefined,
    )
    // 意图先记了「放行」，可场所同步拒了、没有生成委托：改成被拒并补原话，否则这条意图既没有单、订单表也看不到它
    if (!result.ok && intentId !== null)
      write({
        type: 'intent.update',
        updates: [
          {
            id: intentId,
            patch: { verdict: 'rejected', rulesHit: [result.rule ?? result.code], reason: result.message },
          },
        ],
      })
    return result
  }

  // ---- 引擎的下单意图（#1490，ADR 0042 第 1 条） ----
  // Nautilus 的下单策略把意图交给服务，服务调下面三个入口（place/amend/cancel 的 by 是 'engine'，并带实例编号、状态、额度）。
  // 检查顺序：交易锁 → 0021 账户限额 → 实例额度与状态（engine-intake.ts）→ 保证金。每张引擎的单在台账里记一条意图（by strategy，
  // 策略编号就是实例编号），放行的挂在单上，被拒的也记（verdict rejected，rulesHit 写命中的是哪一项）：复盘追得到是哪个实例、为什么没下。

  const instanceBlockMessage = (block: EngineBlock, call: EngineCall): Message => {
    switch (block.rule) {
      case 'reduce_only':
        return /*i18n*/ {
          id: 'execution.engine.reduceOnlyGrows',
          message: '这张单声明只减仓，可它会让实例的仓位变大或反向',
        }
      case 'instance_state': {
        if (call.state === 'no_account')
          return /*i18n*/ { id: 'execution.engine.noAccount', message: '引擎还没报账户，先不放行加仓' }
        const names: Record<string, Message> = {
          paused: /*i18n*/ { id: 'execution.engine.state.paused', message: '暂停' },
          risk_paused: /*i18n*/ { id: 'execution.engine.state.riskPaused', message: '风控暂停' },
          entries_stopped: /*i18n*/ { id: 'execution.engine.state.entriesStopped', message: '只停开仓' },
          stopped: /*i18n*/ { id: 'execution.engine.state.stopped', message: '已停' },
          error: /*i18n*/ { id: 'execution.engine.state.error', message: '出错' },
        }
        const state = call.state ?? ''
        return /*i18n*/ {
          id: 'execution.engine.stateBlocked',
          message: '实例{state}，只放行减仓单，这张单会加仓',
          values: {
            state: names[state] ?? (state || /*i18n*/ { id: 'execution.engine.state.unknown', message: '状态未知' }),
          },
        }
      }
      case 'max_position':
        return /*i18n*/ {
          id: 'execution.engine.maxPosition',
          message: '超过实例的最大仓位 {limit}：这张单（含挂着的同向单）成交后仓位会到 {value}',
          values: { limit: block.limit ?? '', value: block.value ?? '' },
        }
      case 'max_order_notional':
        return block.value === null
          ? /*i18n*/ {
              id: 'execution.engine.noPriceNotional',
              message: '没有价格，算不出单笔名义价值，核对不了实例的单笔名义上限 {limit}',
              values: { limit: block.limit ?? '' },
            }
          : /*i18n*/ {
              id: 'execution.engine.maxNotional',
              message: '超过实例的单笔名义上限 {limit}：这张单名义价值 {value}',
              values: { limit: block.limit ?? '', value: block.value ?? '' },
            }
      case 'instance':
        return /*i18n*/ { id: 'execution.engine.needsInstance', message: '引擎来的单要带实例编号' }
    }
  }

  const intentsOf = (accountId: string): Intent[] =>
    ledger.queryAll({ kind: 'intents', account: accountId }) as Intent[]

  /** 这个实例名下的委托（意图的策略编号等于实例编号）。 */
  function instanceOrders(accountId: string, instance: string): Order[] {
    const mine = new Set(
      intentsOf(accountId)
        .filter((item) => item.by === 'strategy' && item.strategyId === instance)
        .map((item) => item.id),
    )
    return ordersOf(accountId).filter((order) => typeof order.intentId === 'string' && mine.has(order.intentId))
  }

  /** 这个实例在这个品种上的净持仓：它名下的委托的成交（买为正）。 */
  function instanceNet(accountId: string, instrument: string, orders: readonly Order[]): Dec {
    const ids = new Set(orders.map((order) => order.id))
    let net = ZERO
    for (const trade of ledger.queryAll({ kind: 'trades', account: accountId }) as Trade[]) {
      if (trade.kind !== 'fill' || trade.instrument !== instrument || trade.orderId === null) continue
      if (!ids.has(trade.orderId)) continue
      net = trade.side === 'buy' ? net.plus(dec(trade.qty)) : net.minus(dec(trade.qty))
    }
    return net
  }

  /** 记一条引擎单的意图；记不进去（请求本身有毛病）返回 null，不影响结果。 */
  function recordEngineIntent(
    account: Account,
    target: Venue | undefined,
    instrument: string,
    instance: string,
    request: IntentRequest,
    verdict: IntentVerdict,
    rulesHit: string[],
  ): string | null {
    const written = write({
      type: 'intent.add',
      account: account.id,
      intents: [
        {
          instrument,
          time: target?.now(account) ?? wallNow(),
          by: 'strategy',
          strategyId: instance,
          verdict,
          rulesHit,
          request,
          arrival: arrivalFor(target, account, instrument, target?.now(account) ?? wallNow()),
        },
      ],
    })
    return written.ok && written.ids ? (written.ids[0] ?? null) : null
  }

  /** 引擎的单被拒：能认出账户和品种的，记一条被拒的意图。 */
  function engineRejected(
    request: unknown,
    instance: string,
    result: GatewayResult,
    rule: string | null,
    reduceOnly: boolean,
  ): GatewayResult {
    if (result.ok || !isRecord(request)) return result
    const account = accountOf(request.account)
    const qty = normalize(request.qty)
    const price = request.price === undefined || request.price === null ? null : normalize(request.price)
    const stopPrice =
      request.stopPrice === undefined || request.stopPrice === null ? null : normalize(request.stopPrice)
    if (
      account &&
      typeof request.instrument === 'string' &&
      (request.side === 'buy' || request.side === 'sell') &&
      ['market', 'limit', 'stop', 'stop_limit'].includes(request.type as string) &&
      qty !== null
    )
      recordEngineIntent(
        account,
        venueFor(account),
        request.instrument,
        instance,
        { side: request.side, type: request.type as OrderType, qty, price, stopPrice, reduceOnly },
        'rejected',
        [rule ?? result.code],
      )
    return rule === null || result.ok ? result : { ...result, rule }
  }

  function placeEngine(request: OrderRequest, call: EngineCall | undefined): GatewayResult {
    const instance = call?.instance
    if (typeof instance !== 'string' || instance.length === 0)
      return reject('instance', instanceBlockMessage({ rule: 'instance', value: null, limit: null }, {}), 'instance')
    const engine = call as EngineCall
    const fail = (result: GatewayResult, rule: string | null = null) =>
      engineRejected(request, instance, result, rule, engine.reduceOnly === true)
    // 同一个实例拿同一个引擎委托号再来一次（重试）：还是那张单，不重复下。只在这个实例名下找（#1495，跟改单、撤单的
    // engineOrderId 一个查法）：别的实例碰巧用了同一个委托号，不能拿到它的单、回 ok 而自己的单没下出去。
    if (engine.clientOrderId && isRecord(request) && typeof request.account === 'string') {
      const again = engineOrderId(request.account, instance, engine.clientOrderId)
      if (again !== null) return { ok: true, id: again }
    }
    if (isRecord(request)) {
      const account = accountOf(request.account)
      if (
        account &&
        account.archivedAt === null &&
        !venueFor(account) &&
        account.source !== 'manual' &&
        account.source !== 'import'
      )
        return fail(
          reject(
            'venue',
            /*i18n*/ {
              id: 'execution.venue.engineNoVenue',
              message: '这个账户的场所还没接（#407）：{source} 账户的引擎单暂时不能下',
              values: { source: account.source },
            },
          ),
          'venue',
        )
    }
    const prepared = prepare(request)
    if (lockEngaged()) {
      const gated = lockGate('account' in prepared ? placeExposure(prepared, request.side) : null)
      if (gated) return fail(gated, 'lock')
    }
    if (!('account' in prepared)) return fail(prepared)
    const { account, spec } = prepared
    const risked = riskBlock(prepared, request.side)
    if (risked) return fail(risked, 'account_limit')
    // 实例额度与状态
    const mine = instanceOrders(account.id, instance)
    const facts = {
      side: request.side,
      qty: dec(prepared.qty),
      price: prepared.price ?? prepared.stopPrice ?? prepared.venue.lastPrice(account, spec.ref),
      contractSize: dec(spec.contractSize),
      net: instanceNet(account.id, spec.ref, mine),
      resting: restingSameSideQty(mine, account.id, spec.ref, request.side),
    }
    const blocked = checkEngineOrder(engine, facts)
    if (blocked)
      return fail(
        reject(
          blocked.rule === 'max_position' || blocked.rule === 'max_order_notional' ? 'budget' : 'instance',
          instanceBlockMessage(blocked, engine),
          blocked.rule,
        ),
        blocked.rule,
      )
    const deferred = marginDeferred(prepared, request.side)
    const margin = deferred ? null : marginBlockFor(prepared, request.side)
    if (margin) return fail(margin, 'margin')
    const intentId = recordEngineIntent(
      account,
      prepared.venue,
      spec.ref,
      instance,
      {
        side: request.side,
        type: request.type,
        qty: prepared.qty,
        price: prepared.price,
        stopPrice: prepared.stopPrice,
        reduceOnly: engine.reduceOnly === true,
      },
      'allowed',
      [],
    )
    if (intentId === null)
      return fail(
        reject('ledger', /*i18n*/ { id: 'execution.ledger.intentNotRecorded', message: '台账没有记下这条意图' }),
      )
    return submitAll(
      prepared,
      [
        {
          side: request.side,
          type: request.type,
          qty: prepared.qty,
          price: prepared.price,
          stopPrice: prepared.stopPrice,
        },
      ],
      false,
      deferred,
      { by: 'strategy', intentId, clientId: engine.clientOrderId ?? null },
      engine.reduceOnly === true ? exitOf(account, request.instrument, request.side) : undefined,
    )
  }

  /** 引擎的委托号 → 台账里的委托号；只认这个实例名下的（别的实例、人下的单引擎碰不到）。 */
  function engineOrderId(accountId: string, instance: string, clientOrderId: string): string | null {
    return instanceOrders(accountId, instance).find((order) => order.clientId === clientOrderId)?.id ?? null
  }

  /**
   * 引擎下的单（意图 by 为 strategy、带引擎委托号）和它们的成交，按台账读，不另存（#1493）：服务据此给引擎推 order.update、order.fill。
   * 墓碑（已删的）不算。
   */
  function engineBook(): { order: Order; instance: string; fills: Trade[] }[] {
    const out: { order: Order; instance: string; fills: Trade[] }[] = []
    for (const account of ledger.queryAll({ kind: 'accounts' }) as Account[]) {
      const owners = new Map<string, string>()
      for (const intent of intentsOf(account.id))
        if (intent.by === 'strategy' && typeof intent.strategyId === 'string') owners.set(intent.id, intent.strategyId)
      if (owners.size === 0) continue
      const trades = (ledger.queryAll({ kind: 'trades', account: account.id }) as Trade[]).filter(
        (trade) => trade.kind === 'fill',
      )
      for (const order of ordersOf(account.id)) {
        const instance = typeof order.intentId === 'string' ? owners.get(order.intentId) : undefined
        if (instance === undefined || typeof order.clientId !== 'string') continue
        out.push({ order, instance, fills: trades.filter((trade) => trade.orderId === order.id) })
      }
    }
    return out
  }

  /** 引擎改、撤的委托必须是这个实例名下的。 */
  function engineOwns(order: Order, call: EngineCall | undefined): GatewayResult | null {
    if (typeof call?.instance !== 'string' || call.instance.length === 0)
      return reject(
        'instance',
        /*i18n*/ { id: 'execution.engine.needsInstance', message: '引擎来的单要带实例编号' },
        'instance',
      )
    return instanceOrders(order.accountId, call.instance).some((item) => item.id === order.id)
      ? null
      : reject(
          'instance',
          /*i18n*/ {
            id: 'execution.engine.notOwnOrder',
            message: '这张订单不是实例 {instance} 下的',
            values: { instance: call.instance },
          },
          'instance',
        )
  }

  function amend(
    orderId: string,
    patch: { qty?: string; price?: string; stopPrice?: string; triggerPxType?: TriggerPxType },
    by: By | 'engine',
    engine?: EngineCall,
  ): GatewayResult {
    if (by === 'engine') {
      const own = (() => {
        const found = orderOf(orderId)
        return found ? engineOwns(found, engine) : null
      })()
      if (own) return own
    } else if (!allowedBy(by)) return actorResult()
    const order = orderOf(orderId)
    // 挂着的入场单上的止盈止损改价走 setBrackets（交易所侧那一对、代管的腿都在那里接）
    const parent = order ? bracketParentOf(order) : null
    if (order && parent && by !== 'engine' && patch.qty === undefined) {
      const price = patch.price ?? patch.stopPrice
      const key = legKeyOf(order)
      if (price !== undefined || patch.triggerPxType !== undefined)
        return setBrackets(
          parent.id,
          {
            ...(price === undefined ? {} : { [key]: price }),
            ...(patch.triggerPxType === undefined ? {} : { [`${key}Trigger`]: patch.triggerPxType }),
          },
          by,
        )
    }
    if (!order)
      return reject(
        lockEngaged() ? 'locked' : 'unknown',
        lockEngaged()
          ? /*i18n*/ { id: 'execution.lock.reduceOnly', message: '交易已锁定，只许减仓' }
          : /*i18n*/ { id: 'execution.unknown.order', message: '没有这张订单' },
      )
    const account = accountOf(order.accountId)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    const target = venueFor(account)
    if (!target) return reject('venue', /*i18n*/ { id: 'execution.venue.accountNoVenue', message: '这个账户没有场所' })
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)
    if (!isLiveOrder(order))
      return reject(
        'ended',
        /*i18n*/ {
          id: 'execution.ended.cannotAmend',
          message: '这张订单已经{state}，不能改',
          values: { state: order.state },
        },
      )
    if (!target.knows(orderId))
      return reject(
        'ended',
        /*i18n*/ { id: 'execution.ended.venueLostOrder', message: '场所里没有这张订单（上一次页面留下的），撤掉它' },
      )
    const spec = ensureSpec(order.instrument)
    if (!spec) return reject('unknown', /*i18n*/ { id: 'execution.unknown.instrumentShort', message: '不认得品种' })
    const clean: { qty?: string; price?: string; stopPrice?: string; triggerPxType?: TriggerPxType } = {}
    if (patch.triggerPxType !== undefined) {
      if (exitLegOf(order) === null && !isBracketLeg(order))
        return reject(
          'invalid',
          /*i18n*/ { id: 'execution.invalid.triggerOnlyLegs', message: '只有止盈止损单能选触发价类型' },
        )
      const type = triggerOf(target, patch.triggerPxType, 'triggerPxType')
      if (type !== null && typeof type === 'object') return type
      clean.triggerPxType = type ?? 'last'
    }
    if (patch.qty !== undefined) {
      const qty = normalize(patch.qty)
      if (qty === null || !parseDec(qty)!.gt(0) || !isMultiple(parseDec(qty)!, parseDec(spec.qtyStep)!))
        return reject(
          'invalid',
          /*i18n*/ { id: 'execution.invalid.badQtyStep', message: 'qty 要是大于 0、符合数量步长的十进制字符串' },
        )
      if (
        account.source === 'paper' &&
        account.paper?.market === 'crypto' &&
        protectsPosition(account, order) &&
        !dec(qty).eq(order.qty)
      )
        return reject(
          'invalid',
          /*i18n*/ { id: 'execution.levels.pairQty', message: '请在分档保护中一起修改止盈止损数量' },
        )
      clean.qty = qty
    }
    for (const field of ['price', 'stopPrice'] as const) {
      if (patch[field] === undefined) continue
      const checked = priceOf(patch[field], field, spec)
      if (typeof checked !== 'string') return checked
      if (account.source === 'paper' && protectsPosition(account, order)) {
        const invalid = wrongExitSide(
          legKeyOf(order),
          order.side === 'sell',
          checked,
          target.lastPrice(account, order.instrument),
        )
        if (invalid) return invalid
      }
      clean[field] = checked
    }
    if (Object.keys(clean).length === 0)
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.nothingToAmend', message: '没有要改的' })
    if (lockEngaged()) {
      const gated = lockGate(
        classifyAmend(
          order,
          {
            qty: clean.qty === undefined ? undefined : dec(clean.qty),
            price: clean.price === undefined ? undefined : dec(clean.price),
            stopPrice: clean.stopPrice === undefined ? undefined : dec(clean.stopPrice),
          },
          dec(netQty(account.id, order.instrument)),
          restingSameSideQty(ordersOf(account.id), account.id, order.instrument, order.side, order.id),
        ),
      )
      if (gated) return gated
    }
    if (by === 'engine') {
      // 改大数量等于加仓：按多出来的量过实例这一关（缩量、只改价不加仓，放行）
      const growth = clean.qty === undefined ? null : dec(clean.qty).minus(dec(order.qty))
      if (engine && growth !== null && growth.gt(0)) {
        const mine = instanceOrders(account.id, engine.instance ?? '')
        const grown = checkEngineOrder(engine, {
          side: order.side,
          qty: growth,
          price:
            clean.price ??
            clean.stopPrice ??
            order.price ??
            order.stopPrice ??
            target.lastPrice(account, order.instrument),
          contractSize: dec(spec.contractSize),
          net: instanceNet(account.id, order.instrument, mine),
          resting: restingSameSideQty(mine, account.id, order.instrument, order.side),
        })
        if (grown)
          return reject(
            grown.rule === 'max_position' || grown.rule === 'max_order_notional' ? 'budget' : 'instance',
            instanceBlockMessage(grown, engine),
            grown.rule,
          )
      }
    }
    const delta = clean.qty === undefined ? null : dec(clean.qty).minus(dec(order.qty))
    const blocked = checkAmendRisk(account, order, delta, {
      instrument: order.instrument,
      side: order.side,
      qty: delta !== null && delta.gt(0) ? delta : dec(order.qty),
      price:
        clean.price ?? clean.stopPrice ?? order.price ?? order.stopPrice ?? target.lastPrice(account, order.instrument),
      spec,
    })
    if (blocked) return blocked
    // 改量、改价之后这张单要押的保证金变了：把它换成改后的样子再查一遍（出场单不占保证金，不查）
    if (exitLegOf(order) === null) {
      const short = marginBlock(
        account,
        spec,
        {
          side: order.side,
          qty: canon(dec(clean.qty ?? order.qty).minus(dec(order.filledQty))),
          price: clean.price ?? clean.stopPrice ?? order.price ?? order.stopPrice,
        },
        { dropOrder: order.id },
      )
      if (short) return short
    }
    const result = target.amend(orderId, clean)
    if (!result.ok) return reject(result.code, result.message)
    if (result.update) persist(result.update)
    return { ok: true, id: orderId }
  }


  return {
    booksToReduce,
    exitOf,
    submitAll,
    placeExposure,
    reduceOnlyBlock,
    place,
    placeLimitUp,
    placeChecked,
    intentsOf,
    instanceOrders,
    instanceNet,
    placeEngine,
    engineOrderId,
    engineBook,
    engineOwns,
    amend,
  }
}

/** Public contract returned by createOrderSubmit. */
export type OrderSubmit = ReturnType<typeof createOrderSubmit>

