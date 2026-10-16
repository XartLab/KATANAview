import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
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
import { moneyText, positionColumns } from './positions-columns'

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
  const everything = groupIds(tree)
  const foldEntries = (): MenuEntry[] => [
    { type: 'item', label: '展开全部', onSelect: () => setExpanded(everything, true) },
    { type: 'item', label: '折叠全部', onSelect: () => setExpanded(everything, false) },
  ]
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
      { type: 'item', label: '平仓', hint: '下单还没接', disabled: true, onSelect: () => {} },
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
        </>
      )}
    </LedgerFrame>
  )
}
