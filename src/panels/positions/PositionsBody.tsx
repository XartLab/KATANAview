// SPDX-License-Identifier: AGPL-3.0-only
import { earliest, stoppedText } from '../ledger-tables/position-risk'
import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { legsNotional, needsConfirm } from '../kit/order/confirm-rule'
import { parseSort } from '../kit/table/data-table-model'
import { DataTable } from '../kit/table/DataTable'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { MenuEntry, PanelContext } from '../kit/types'
import { LedgerFrame, NoAccountsHint } from '../ledger-tables/LedgerFrame'
import { blankEntries } from '../ledger-tables/ledger-tools'
import { sign } from '../ledger-tables/ledger-view'
import { useToday } from '../ledger-tables/use-today'
import { textOptions } from '../../i18n/text'
import {
  BOOK_VIEWS,
  SIM_TAG_HINT,
  SIM_TAG_NAME,
  bookView,
  buildBook,
  groupBook,
  type BookTree,
  withPnlShare,
  groupIds,
  startsExpanded,
  viewName,
  visibleRows,
  type BookRow,
  type BookTotals,
} from '../ledger-tables/position-book'
import { scopeOf } from '../ledger-tables/book-overview'
import { CloseControlsContext, type CloseControls } from './close-context'
import { BookHeader } from './BookHeader'
import { useBookOverview } from '../ledger-tables/use-book-overview'
import {
  ACTION_NAME,
  availability,
  planClose,
  runClose,
  askedAgain,
  sentText,
  untouchedText,
  uniqueLegs,
  type CloseAction,
} from '../ledger-tables/position-close'
import type { Account, InstrumentSpec } from '@katanaview/ledger'
import { breakevenPrice, protectAvailability } from '../ledger-tables/position-protect'
import { moneyText, positionColumns, todayPositionColumns, todayPositionSpecs } from './positions-columns'
import { lotAvailability } from '../ledger-tables/lot-reminders'
import { useAlertBook } from '../../connections/service/use-alert-mirror'

// 仓位簿（目录「表格」组的「仓位」，#237 起，#333 对齐 PositionBook 卡）：持了什么、分布在哪、赚亏多少。
// 五种视角、聚合规则、列的固定顺序见 position-book.ts 与 positions-columns.tsx。
// 点叶行：同联动组的图换到那个品种（照自选表的做法，ATAS 的颜色联动）；点分组行：展开 / 折叠（品种分组行同时换图）。
// 行为参照（读自 TradingView 帮助「What is the account manager」，2026-10-16）：仓位页列出当前账户的活跃仓位，
// 列因券商而异，汇总行给未实现 / 已实现盈亏；ATAS 的 Positions 页（help.atas.net，trading-from-main-window）那次没读到，聚合与展开待核对。

const columnIds = positionColumns.map((column) => column.id)
const todayColumnIds = todayPositionColumns.map((column) => column.id)

function Foot({
  totals,
  view,
  hint,
  stopped,
}: {
  totals: BookTotals
  view: string
  hint: boolean
  stopped: string | null
}) {
  const { t } = useLingui()
  // 一个都算不出来写「—」，不写 0
  const money = (list: BookTotals['openPnl']) => moneyText(list.length > 0 ? list : null, true)
  const pnl = totals.openPnl[0]
  return (
    <div className="kc-pb-foot">
      {stopped && (
        <span className="kc-lt-strip-stopped" role="status" data-slot="price-stopped">
          {stopped}
        </span>
      )}
      <span>{t`${plural(totals.instruments, { other: '# 品种' })} · ${plural(totals.rows, { other: '# 行' })}`}</span>
      <span>{t`视角 ${view}`}</span>
      <span className="kc-pb-sum">
        <Trans>
          合计市值 <b>{money(totals.marketValue)}</b>
        </Trans>
        {totals.notional.length > 0 && (
          <>
            {' · '}
            <Trans>
              名义 <b>{money(totals.notional)}</b>
            </Trans>
          </>
        )}
        {' · '}
        <Trans>
          浮盈 <b className={pnl ? `is-${sign(pnl.amount) ?? 'flat'}` : undefined}>{money(totals.openPnl)}</b>
        </Trans>
        {totals.missing > 0 && totals.estimated && (
          <span
            className="kc-pb-tag is-warn"
            title={t({
              message: `${plural(totals.missing, { other: '# 个仓位没有行情，没算进合计' })}`,
              context: 'tooltip',
            })}
          >
            {t`缺 ${totals.missing}`}
          </span>
        )}
        {totals.estimated && (
          <span className="kc-pb-tag" title={t({ message: '用实时价算出来的，不是对账后的数', context: 'tooltip' })}>
            {t`估算`}
          </span>
        )}
      </span>
      {hint && (
        <span className="kc-pb-hint">
          {t`没联动：给仓位簿和图表选同一个联动组（左上角的圆点），点一行就在那张图上打开。`}
        </span>
      )}
    </div>
  )
}

/** OKX 的永续一份一行（全仓 / 逐仓会抵成零），所在的分组默认就展开。 */
const listsBooks = (row: BookRow): boolean => row.legs.some((leg) => leg.mode)

type Slots = {
  /** 账户面板的「全部账户」：切换账户放头部最前，「账户表」放最后；这时不再画单个账户的净值条 */
  lead?: ReactNode
  tail?: ReactNode
}
export function PositionsBody({ ctx, ...slots }: { ctx: PanelContext } & Slots) {
  return ctx.settings.todayView ? <TodayPositions ctx={ctx} /> : <AllPositions ctx={ctx} {...slots} />
}

function TodayPositions({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const { held, riskOf, lotOf, data, ambiguous, issue } = useToday(ctx)
  const view = bookView(ctx.settings.view)
  const tree = useMemo(() => groupBook(held, view, riskOf, lotOf), [held, view, riskOf, lotOf])
  if (issue || !held.length)
    return <PanelState title={issue ?? (ambiguous ? t`均价仓或混合仓无法按策略拆分，已排除` : t`当前范围没有持仓`)} />
  return (
    <PositionTable
      ctx={ctx}
      tree={tree}
      accounts={data.accounts}
      stopped={stoppedText(earliest(held.map((l) => l.stoppedAt)))}
    />
  )
}

function AllPositions({ ctx, lead, tail }: { ctx: PanelContext } & Slots) {
  const { input, scope, scopes, by, overviewOf, directory } = useBookOverview(ctx.settings.scope, ctx.settings.splitBy)
  const view = bookView(ctx.settings.view)
  const { margins } = input
  const stopped = stoppedText(earliest([...margins.values()].map((view) => view?.priceStoppedAt ?? null)))
  const tree = useMemo(() => buildBook(input, view, margins), [input, view, margins])
  const overview = useMemo(() => overviewOf(tree.leaves, margins), [overviewOf, tree, margins])
  return (
    <PositionTable
      ctx={ctx}
      tree={tree}
      accounts={input.accounts}
      scoped={input.accounts.filter((account) => scopeOf(account) === scope)}
      stopped={stopped}
      strip={lead === undefined}
      header={
        overview.accounts.length > 0 && (
          <BookHeader
            lead={lead}
            tail={tail}
            overview={overview}
            scope={scope}
            scopes={scopes}
            onScope={(value) => ctx.dispatch({ type: 'set', key: 'scope', value })}
            by={by}
            onBy={(value) => ctx.dispatch({ type: 'set', key: 'splitBy', value })}
            privacy={ctx.settings.privacy === true}
            onPick={(symbol) => symbol !== ctx.instance.symbol && ctx.dispatch({ type: 'symbol', symbol })}
            nameOf={(ref) => directory?.byRef.get(ref)?.name}
          />
        )
      }
    />
  )
}

function PositionTable({
  ctx,
  tree,
  accounts,
  scoped = accounts,
  stopped,
  strip = false,
  header,
}: {
  ctx: PanelContext
  tree: BookTree
  accounts: readonly Account[]
  /** 头部选中的那些账户；没有头部就是全部 */
  scoped?: readonly Account[]
  stopped: string | null
  strip?: boolean
  header?: ReactNode
}) {
  const { i18n, t } = useLingui()
  const host = usePanelHost()
  const today = !!ctx.settings.todayView
  const { view } = tree
  // 回放账户开着还是结束了决定「平仓」能不能下单：订阅 Gateway 的版本，变了重算
  useSelector(host.execution.store, (state) => state.version)
  const replayId = host.execution.replayAccount()?.id ?? null

  // 展开状态只记用户点过的分组，换视角就清空（默认值跟着视角走）。由视角推导的状态在渲染时调整。
  const [picked, setPicked] = useState<{ view: string; open: ReadonlyMap<string, boolean> }>({
    view,
    open: new Map(),
  })
  if (picked.view !== view) setPicked({ view, open: new Map() })
  const open = picked.view === view ? picked.open : new Map<string, boolean>()
  const isExpanded = (row: BookRow) => open.get(row.id) ?? (startsExpanded(view) || listsBooks(row))
  const setExpanded = (ids: readonly string[], value: boolean) =>
    setPicked({ view, open: new Map([...open, ...ids.map((id) => [id, value] as const)]) })

  const sort = parseSort(ctx.settings.sort, today ? todayColumnIds : columnIds)
  const rows = useMemo(
    () => withPnlShare(visibleRows(tree, sort, isExpanded)),
    // oxlint-disable-next-line react/exhaustive-deps
    [tree, sort?.id, sort?.desc, open, view],
  )

  const openChart = (row: BookRow) => {
    if (row.instrument !== null && row.instrument !== ctx.instance.symbol)
      ctx.dispatch({ type: 'symbol', symbol: row.instrument })
  }
  const onOpen = (row: BookRow) => {
    openChart(row)
    if (row.kind === 'group') setExpanded([row.id], !isExpanded(row))
  }
  // ---- 平仓、反手、全平（#349）：行尾的 ✕、右键菜单、分组行都从这里走 ----
  const accountMap = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts])
  const live = { accountId: replayId, tradable: (account: Account) => host.execution.tradable(account) }
  const plansFor = (rows: readonly BookRow[], action: CloseAction) =>
    planClose(
      rows.flatMap((row) => row.legs),
      action,
      accountMap,
      live,
    )
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 6000)
    return () => clearTimeout(timer)
  }, [notice])
  const beginClose = (rows: readonly BookRow[], action: CloseAction) => {
    const plans = plansFor(rows, action)
    const state = availability(plans, action)
    if (!state.ok) return setNotice({ text: state.why, bad: true })
    const sendable = plans.filter((plan) => plan.route === 'gateway')
    if (sendable.length === 0) {
      // 手工、导入账户：不下单，打开补录成交，预填反方向、同数量；价格由用户填实际成交价
      const [first] = plans.filter((plan) => plan.route === 'ledger')
      const more = plans.filter((plan) => plan.route === 'ledger').length - 1
      return ctx.openPanelDialog('execution', {
        accountId: first.leg.accountId,
        instrument: first.leg.instrument,
        side: first.side,
        qty: first.qty,
        why:
          (action === 'reverse'
            ? t`${i18n._(ACTION_NAME[action])}：手工 / 导入账户只记已经发生的成交，不下单。已预填反方向、两倍数量，价格填你实际成交的价。`
            : t`${i18n._(ACTION_NAME[action])}：手工 / 导入账户只记已经发生的成交，不下单。已预填反方向、同数量，价格填你实际成交的价。`) +
          (more > 0 ? t`${plural(more, { other: '还有 # 条要逐条补录。' })}` : ''),
      })
    }
    if (
      // 现货要人定卖多少，一定要弹
      !sendable.some((plan) => plan.spot) &&
      !needsConfirm(
        host,
        legsNotional(
          host,
          plans.map((plan) => plan.leg),
          action === 'reverse' ? 2 : 1,
        ),
        action === 'reverse' && plans.some((plan) => accountMap.get(plan.leg.accountId)?.source === 'live')
          ? 'live'
          : undefined,
      )
    ) {
      void runClose(host.execution, action, plans).then(({ result, sent }) => {
        const again = askedAgain(
          plans.map((plan) => plan.leg),
          result,
        )
        // 仓位刚变了：没变的已经发了，变了的照新的数量让人确认
        if (again) return ctx.openPanelDialog('close', { action, legs: again })
        const exchange = plans.some((plan) => accountMap.get(plan.leg.accountId)?.source !== 'replay')
        const text =
          result.ok && !result.unrecorded && !result.leftover
            ? sentText(action, sent, exchange)
            : (result.message ?? '')
        const untouched = untouchedText(plans)
        setNotice({ text: untouched ? `${text} · ${untouched}` : text, bad: !result.ok })
      })
      return
    }
    ctx.openPanelDialog('close', { action, legs: plans.map((plan) => plan.leg) })
  }
  // ---- 保护仓位（#1732 F3）：叶行行尾 ✎、右键「保护仓位…」 ----
  const protectState = (row: BookRow) =>
    row.kind === 'leaf'
      ? protectAvailability(row.legs, accountMap.get(row.legs[0]?.accountId ?? ''), live)
      : { ok: false, why: t`分组行里有几条仓位，展开后在单条仓位上设` }
  const beginProtect = (row: BookRow) => {
    const [leg] = row.legs
    if (leg) ctx.openPanelDialog('protect', { accountId: leg.accountId, instrument: leg.instrument })
  }
  // 保本（#1732 F7，ATAS 的 Breakeven）：止损移到开仓均价（按最小价位取整到不亏的一边），直接经网关设，结果写在视角条右边
  const breakeven = (row: BookRow) => {
    const [leg] = row.legs
    if (!leg || row.avgPrice === null) return
    const tick = (host.ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find(
      (spec) => spec.ref === leg.instrument,
    )?.tickSize
    void host.execution
      .setProtection(leg.accountId, leg.instrument, { stopLoss: breakevenPrice(row.avgPrice, leg.qty, tick) })
      .then((result) =>
        setNotice(result.ok ? { text: t`止损已移到开仓价`, bad: false } : { text: result.message, bad: true }),
      )
  }
  // ---- 持仓提醒（#3067）：A 股多头叶行行尾的铃、右键「设持仓提醒…」 ----
  const alertBook = useAlertBook()
  const lotState = (row: BookRow) =>
    row.kind === 'leaf' && row.legs.length === 1
      ? lotAvailability(row.legs[0]!, accountMap.get(row.legs[0]!.accountId), alertBook.alerts)
      : null
  const beginLots = (row: BookRow) => {
    const [leg] = row.legs
    if (leg) ctx.openPanelDialog('lots', { accountId: leg.accountId, instrument: leg.instrument })
  }
  // 盈亏数字（点或右键）：列出构成它的成交，每笔能追踪（#1992）
  const pnlFills = (row: BookRow) => ctx.openPanelDialog('pnl', { sources: row.sources, label: row.main })
  const closeControls: CloseControls = {
    availability: (row, action) => availability(plansFor([row], action), action),
    start: today ? undefined : (row, action) => beginClose([row], action),
    protectState,
    protect: beginProtect,
    pnlFills,
    lotState,
    lots: beginLots,
  }
  const everything = groupIds(tree)
  const foldEntries = (): MenuEntry[] => [
    { type: 'item', label: t`展开全部`, onSelect: () => setExpanded(everything, true) },
    { type: 'item', label: t`折叠全部`, onSelect: () => setExpanded(everything, false) },
  ]
  const lotEntries = (one: BookRow | null): MenuEntry[] => {
    const state = one ? lotState(one) : null
    if (!one || !state) return []
    return [
      {
        type: 'item',
        label: t`设持仓提醒…`,
        hint: state.ok ? undefined : state.why,
        disabled: !state.ok,
        onSelect: () => beginLots(one),
      },
    ]
  }
  const closeEntries = (picked: BookRow[]): MenuEntry[] => {
    const legs = uniqueLegs(picked.flatMap((row) => row.legs))
    const many = legs.length > 1
    const entry = (action: CloseAction, label: string): MenuEntry => {
      const state = availability(plansFor(picked, action), action)
      return {
        type: 'item',
        label,
        hint: state.ok ? undefined : state.why,
        disabled: !state.ok,
        onSelect: () => beginClose(picked, action),
      }
    }
    // 照 2026-10-17 TradingView Paper Trading 仓位行右键：持仓操作在前（保护仓位、平仓、反手）
    const one = picked.length === 1 ? picked[0] : null
    const protect = one ? protectState(one) : { ok: false, why: t`一次只能保护一条仓位` }
    return [
      ...(legs.length > 0
        ? [
            {
              type: 'item' as const,
              label: t`保护仓位…`,
              hint: protect.ok ? undefined : protect.why,
              disabled: !protect.ok,
              onSelect: () => one && beginProtect(one),
            },
            {
              type: 'item' as const,
              label: t`保本（止损移到开仓价）`,
              hint: protect.ok ? undefined : protect.why,
              disabled: !protect.ok || one?.avgPrice === null,
              onSelect: () => one && breakeven(one),
            },
          ]
        : []),
      ...lotEntries(one),
      ...(today ? [] : [entry('close', many ? t`${plural(legs.length, { other: '平仓 # 个仓位' })}` : t`平仓`)]),
      ...(today || many ? [] : [entry('reverse', t`反手`)]),
    ]
  }
  const rowMenu = (picked: BookRow[]): MenuEntry[] => {
    const one = picked.length === 1 ? picked[0] : null
    return [
      ...closeEntries(picked),
      { type: 'separator' },
      {
        type: 'item',
        label: t`在图上打开`,
        hint: ctx.instance.group === null ? t`先联动` : undefined,
        disabled: one === null || one.instrument === null,
        onSelect: () => one && openChart(one),
      },
      ...(one?.kind === 'group'
        ? [
            {
              type: 'item' as const,
              label: isExpanded(one) ? t`折叠` : t`展开`,
              onSelect: () => setExpanded([one.id], !isExpanded(one)),
            },
          ]
        : []),
      {
        type: 'item',
        label: t`盈亏由哪些成交构成…`,
        disabled: one === null || one.sources.length === 0,
        onSelect: () => one && pnlFills(one),
      },
      { type: 'item', label: t`交易设置…`, onSelect: () => ctx.openSettings('trading') },
    ]
  }

  return (
    <LedgerFrame ctx={ctx} strip={strip}>
      {header}
      {accounts.length === 0 ? (
        <NoAccountsHint ctx={ctx} />
      ) : tree.totals.rows === 0 && scoped.every((account) => account.venue != null) ? (
        // 只有交易所账户：仓位以交易所为准，不许手工补录（#1459 决定 5），不给补录按钮（#1689）。
        <PanelState title={t`这个账户现在没有持仓`} />
      ) : tree.totals.rows === 0 ? (
        <PanelState
          title={t`现在没有仓位`}
          actions={
            <Button variant="primary" onClick={() => ctx.openPanelDialog('execution')}>
              {t`补录成交…`}
            </Button>
          }
        >
          <p>{t`仓位从成交算出来：买入多于卖出是多头，反过来是空头，平完就从这里消失（已平的成交在交易表里）。`}</p>
        </PanelState>
      ) : (
        <>
          <div className="kc-pb-bar">
            <span className="kc-pb-bar-label">{t`视角`}</span>
            <Segmented
              size="sm"
              label={t`视角`}
              value={view}
              options={textOptions(BOOK_VIEWS)}
              onValue={(value) => ctx.dispatch({ type: 'set', key: 'view', value })}
            />
            {notice && (
              <span className={`kc-pb-notice${notice.bad ? ' is-bad' : ''}`} role="status">
                {notice.text}
              </span>
            )}
            <span className="kc-pb-set" aria-label={t`仓位所在的账户`}>
              {t`账户`}
              {tree.accounts.map((account) => (
                <span
                  key={account.id}
                  className="kc-pb-set-item"
                  title={account.sim ? t`${account.name}（${i18n._(SIM_TAG_HINT[account.sim])}）` : account.name}
                >
                  <span className="kc-pb-acc">{account.code}</span>
                  {account.sim && (
                    <span className={`kc-pb-tag is-sim${account.sim === 'LIVE' ? ' is-live' : ''}`}>
                      {i18n._(SIM_TAG_NAME[account.sim])}
                    </span>
                  )}
                  {account.stale && <span className="kc-pb-tag is-warn">{t`数据可能过期`}</span>}
                </span>
              ))}
            </span>
          </div>
          <CloseControlsContext.Provider value={closeControls}>
            <DataTable
              ctx={ctx}
              columns={today ? todayPositionColumns : positionColumns}
              columnSpecs={today ? todayPositionSpecs : undefined}
              fixedLayout={today}
              rows={rows}
              rowId={(row) => row.id}
              label={t`仓位簿 · 按${viewName(view)}`}
              exportName="positions"
              presorted
              rowTree={(row) => ({ level: row.level + 1, expanded: row.kind === 'group' ? row.expanded : undefined })}
              rowClass={(row) => `kc-pb-row is-${row.kind}${row.holdings === 0 ? ' is-flight' : ''}`}
              onOpen={onOpen}
              isOpened={(row) => row.instrument !== null && row.instrument === ctx.instance.symbol}
              menu={rowMenu}
              extrasFirst
              menuTail={foldEntries}
              panelMenu={() => blankEntries(ctx)}
              foot={
                today ? undefined : (
                  <Foot
                    totals={tree.totals}
                    view={viewName(view)}
                    hint={ctx.instance.group === null}
                    stopped={stopped}
                  />
                )
              }
            />
          </CloseControlsContext.Provider>
        </>
      )}
    </LedgerFrame>
  )
}
