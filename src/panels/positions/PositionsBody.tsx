import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import { useDirectory } from '../../connections/data-sources'
import type { Ledger } from '../../ledger/ledger-store'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { parseSort } from '../kit/data-table-model'
import { DataTable } from '../kit/DataTable'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { MenuEntry, PanelContext } from '../kit/types'
import { LedgerFrame, NoAccounts } from '../ledger-tables/LedgerFrame'
import { blankEntries } from '../ledger-tables/ledger-tools'
import { readAccounts, readLiveOrders, readPositions, readSpecs, sign } from '../ledger-tables/ledger-view'
import { useLedgerRead, usePrices } from '../ledger-tables/use-ledger'
import {
  BOOK_VIEWS,
  SIM_TAG_HINT,
  bookView,
  buildBook,
  groupIds,
  startsExpanded,
  viewName,
  visibleRows,
  type BookRow,
  type BookTotals,
} from './position-book'
import { CloseControlsContext, type CloseControls } from './close-context'
import {
  ACTION_NAME,
  availability,
  planClose,
  runClose,
  sentText,
  uniqueLegs,
  type CloseAction,
} from './position-close'
import { moneyText, positionColumns } from './positions-columns'
import { PROTECT_OFF } from './ProtectButton'

// 仓位簿（目录「表格」组的「仓位」，#237 起，#333 对齐 PositionBook 卡）：持了什么、分布在哪、赚亏多少。
// 五种视角、聚合规则、列的固定顺序见 position-book.ts 与 positions-columns.tsx。
// 点叶行：同联动组的图换到那个品种（照自选表的做法，ATAS 的颜色联动）；点分组行：展开 / 折叠（品种分组行同时换图）。
// 行为参照（读自 TradingView 帮助「What is the account manager」，2026-10-16）：仓位页列出当前账户的活跃仓位，
// 列因券商而异，汇总行给未实现 / 已实现盈亏；ATAS 的 Positions 页（help.atas.net，trading-from-main-window）那次没读到，聚合与展开待核对。

const readBundle = (ledger: Ledger) => ({
  accounts: readAccounts(ledger),
  positions: readPositions(ledger),
  specs: readSpecs(ledger),
  liveOrders: readLiveOrders(ledger),
})

const columnIds = positionColumns.map((column) => column.id)

function Foot({ totals, view, hint }: { totals: BookTotals; view: string; hint: boolean }) {
  // 一个都算不出来写「—」，不写 0
  const money = (list: BookTotals['openPnl']) => moneyText(list.length > 0 ? list : null, true)
  const pnl = totals.openPnl[0]
  return (
    <div className="kc-pb-foot">
      <span>
        {totals.instruments} 品种 · {totals.rows} 行
      </span>
      <span>视角 {view}</span>
      <span className="kc-pb-sum">
        合计市值 <b>{money(totals.marketValue)}</b>
        {totals.notional.length > 0 && (
          <>
            {' · '}名义 <b>{money(totals.notional)}</b>
          </>
        )}
        {' · '}浮盈 <b className={pnl ? `is-${sign(pnl.amount) ?? 'flat'}` : undefined}>{money(totals.openPnl)}</b>
        {totals.missing > 0 && totals.estimated && (
          <span className="kc-pb-tag is-est" title={`${totals.missing} 个仓位没有行情，没算进合计`}>
            缺 {totals.missing}
          </span>
        )}
        {totals.estimated && (
          <span className="kc-pb-tag is-est" title="用实时价算出来的，不是对账后的数">
            估算
          </span>
        )}
      </span>
      {hint && (
        <span className="kc-pb-hint">
          没联动：给仓位簿和图表选同一个联动组（左上角的圆点），点一行就在那张图上打开。
        </span>
      )}
    </div>
  )
}

export function PositionsBody({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const bundle = useLedgerRead(readBundle)
  const instruments = useMemo(
    () => [...new Set([...bundle.positions, ...bundle.liveOrders].map((entry) => entry.instrument))],
    [bundle.positions, bundle.liveOrders],
  )
  const prices = usePrices(instruments)
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  // 回放账户开着还是结束了决定「平仓」能不能下单：订阅 Gateway 的版本，变了重算
  useSelector(host.execution.store, (state) => state.version)
  const replayId = host.execution.replayAccount()?.id ?? null
  const directory = useDirectory(connections)
  const view = bookView(ctx.settings.view)
  const tree = useMemo(
    () =>
      buildBook(
        {
          ...bundle,
          prices,
          // 资产类别从品种目录取；目录没连上、查不到的归「其他」
          classOf: (instrument) => directory?.byRef.get(instrument)?.category ?? null,
          pricePlaces: (instrument) => directory?.byRef.get(instrument)?.precision ?? null,
        },
        view,
      ),
    [bundle, prices, directory, view],
  )

  // 展开状态只记用户点过的分组，换视角就清空（默认值跟着视角走）。由视角推导的状态在渲染时调整。
  const [picked, setPicked] = useState<{ view: string; open: ReadonlyMap<string, boolean> }>({
    view,
    open: new Map(),
  })
  if (picked.view !== view) setPicked({ view, open: new Map() })
  const open = picked.view === view ? picked.open : new Map<string, boolean>()
  const isExpanded = (row: BookRow) => open.get(row.id) ?? startsExpanded(view)
  const setExpanded = (ids: readonly string[], value: boolean) =>
    setPicked({ view, open: new Map([...open, ...ids.map((id) => [id, value] as const)]) })

  const sort = parseSort(ctx.settings.sort, columnIds)
  const rows = useMemo(
    () => visibleRows(tree, sort, (row) => open.get(row.id) ?? startsExpanded(view)),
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
  const oneTap = ctx.settings.oneTap === true
  const accountMap = useMemo(() => new Map(bundle.accounts.map((account) => [account.id, account])), [bundle.accounts])
  const plansFor = (rows: readonly BookRow[], action: CloseAction) =>
    planClose(
      rows.flatMap((row) => row.legs),
      action,
      accountMap,
      { accountId: replayId },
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
        why: `${ACTION_NAME[action]}：手工 / 导入账户只记已经发生的成交，不下单。已预填反方向、${action === 'reverse' ? '两倍' : '同'}数量，价格填你实际成交的价。${more > 0 ? `还有 ${more} 条要逐条补录。` : ''}`,
      })
    }
    if (oneTap) {
      const { result, sent } = runClose(host.execution, action, plans)
      return setNotice(result.ok ? { text: sentText(action, sent), bad: false } : { text: result.message, bad: true })
    }
    ctx.openPanelDialog('close', { action, legs: plans.map((plan) => plan.leg) })
  }
  const closeControls: CloseControls = {
    availability: (row, action) => availability(plansFor([row], action), action),
    start: (row, action) => beginClose([row], action),
  }
  const everything = groupIds(tree)
  const foldEntries = (): MenuEntry[] => [
    { type: 'item', label: '展开全部', onSelect: () => setExpanded(everything, true) },
    { type: 'item', label: '折叠全部', onSelect: () => setExpanded(everything, false) },
  ]
  const unavailable = () => undefined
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
    // 照 2026-10-17 TradingView Paper Trading 仓位行右键：保护持仓 · 平仓 · 反手 · 新建订单 · 交易设置
    return [
      {
        type: 'item',
        label: '保护持仓…',
        hint: many ? '一次只能保护一条仓位' : PROTECT_OFF,
        disabled: true,
        onSelect: unavailable,
      },
      entry('close', many ? `平仓（${legs.length} 条）` : '平仓'),
      ...(many ? [] : [entry('reverse', '反手')]),
      {
        type: 'item',
        label: '新建订单…',
        hint: '下单面板接入后可用（后面的 PR）',
        disabled: true,
        onSelect: unavailable,
      },
      { type: 'separator' },
      { type: 'item', label: '交易设置…', onSelect: () => ctx.openSettings('trading') },
    ]
  }
  const rowMenu = (picked: BookRow[]): MenuEntry[] => {
    const one = picked.length === 1 ? picked[0] : null
    return [
      {
        type: 'item',
        label: '在图上打开',
        hint: ctx.instance.group === null ? '先联动' : undefined,
        disabled: one === null || one.instrument === null,
        onSelect: () => one && openChart(one),
      },
      ...(one?.kind === 'group'
        ? [
            {
              type: 'item' as const,
              label: isExpanded(one) ? '折叠' : '展开',
              onSelect: () => setExpanded([one.id], !isExpanded(one)),
            },
          ]
        : []),
      ...closeEntries(picked),
      { type: 'separator' },
      ...foldEntries(),
    ]
  }

  return (
    <LedgerFrame ctx={ctx}>
      {bundle.accounts.length === 0 ? (
        <NoAccounts ctx={ctx} />
      ) : tree.totals.rows === 0 ? (
        <PanelState
          tag="空"
          title="现在没有持仓"
          actions={
            <Button variant="primary" onClick={() => ctx.openPanelDialog('execution')}>
              补录成交…
            </Button>
          }
        >
          <p>持仓从成交算出来：买入多于卖出是多头，反过来是空头，平完就从这里消失（已平的成交在交易表里）。</p>
        </PanelState>
      ) : (
        <>
          <div className="kc-pb-bar">
            <span className="kc-pb-bar-label">视角</span>
            <Segmented
              size="sm"
              label="视角"
              value={view}
              options={BOOK_VIEWS}
              onValue={(value) => ctx.dispatch({ type: 'set', key: 'view', value })}
            />
            {notice && (
              <span className={`kc-pb-notice${notice.bad ? ' is-bad' : ''}`} role="status">
                {notice.text}
              </span>
            )}
            <span className="kc-pb-set" aria-label="仓位所在的账户">
              账户
              {tree.accounts.map((account) => (
                <span
                  key={account.id}
                  className="kc-pb-set-item"
                  title={`${account.name}${account.sim ? `（${SIM_TAG_HINT[account.sim]}）` : ''}`}
                >
                  <span className="kc-pb-acc">{account.code}</span>
                  {account.sim && <span className="kc-pb-tag is-sim">{account.sim}</span>}
                </span>
              ))}
            </span>
          </div>
          <CloseControlsContext.Provider value={closeControls}>
            <DataTable
              ctx={ctx}
              columns={positionColumns}
              rows={rows}
              rowId={(row) => row.id}
              label={`仓位簿 · 按${viewName(view)}`}
              exportName="positions"
              presorted
              rowTree={(row) => ({ level: row.level + 1, expanded: row.kind === 'group' ? row.expanded : undefined })}
              rowClass={(row) => `kc-pb-row is-${row.kind}${row.holdings === 0 ? ' is-flight' : ''}`}
              onOpen={onOpen}
              isOpened={(row) => row.instrument !== null && row.instrument === ctx.instance.symbol}
              menu={rowMenu}
              panelMenu={() => [...blankEntries(ctx), { type: 'separator' }, ...foldEntries()]}
              foot={<Foot totals={tree.totals} view={viewName(view)} hint={ctx.instance.group === null} />}
            />
          </CloseControlsContext.Provider>
        </>
      )}
    </LedgerFrame>
  )
}
