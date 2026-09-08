'use client'

// PanelType: 'order'（沿用旧 order-ticket 的 type 字符串——本面板是其升级替代，见 issue #16）
// 面板内 4+1 tab：持仓 / 挂单 / 成交 / 账户 + Bot Activity（占位）。
// 数据 = 集中式 PAPER mock 契约（lib/paper-broker.ts），面板自身不造数据：
//   - 持仓/挂单/成交/账户结构：subscribePaperBroker(seed, cb) 拿一次性确定性快照
//   - 持仓浮盈亏：订阅 kd-feed 的 quote lane（每个持仓 symbol 各订阅一路），
//     每次 tick 用 computePositionPnl 纯函数重算，不自建 setInterval（铁律）
// 表格：DataTable 契约（components/terminal/primitives），D-002 交易类控件默认锁定：
//   所有 onRowActivate 都不传，行不可激活、不触发任何交易副作用。
// 涨跌色一律走 value-up/value-down class（D-004：转发 --term-up/--term-down）。
// 虚拟化不需要（fixture 行数 < 100）。

import { useEffect, useMemo, useState } from 'react'
import { DataTable, type ColumnDef } from '../primitives'
import { subscribeLane } from '@/lib/kd-feed'
import {
  computePositionPnl,
  subscribePaperBroker,
  type Account,
  type Fill,
  type Order,
  type PaperBrokerFixture,
  type Position,
  type PositionWithPnl,
} from '@/lib/paper-broker'
import { fmtChange, fmtPct, fmtPrice } from '@/lib/market-data'

import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

type TabKey = 'positions' | 'orders' | 'fills' | 'account' | 'bot'

const TABS: { key: TabKey; label: string; icon: string }[] = [
  { key: 'positions', label: '持仓', icon: 'account_balance_wallet' },
  { key: 'orders', label: '挂单', icon: 'pending_actions' },
  { key: 'fills', label: '成交', icon: 'receipt_long' },
  { key: 'account', label: '账户', icon: 'account_balance' },
  { key: 'bot', label: 'Bot Activity', icon: 'smart_toy' },
]

const FIXTURE_SEED = 'positions-orders-default'

/** 用最新价 map 重算全部持仓的浮盈亏（纯函数组合，price 缺失时回落到 position.last） */
function withLivePrices(positions: Position[], lastPrices: Map<string, number>): PositionWithPnl[] {
  return positions.map((p) => computePositionPnl(p, lastPrices.get(p.symbol) ?? p.last))
}

export function PositionsOrdersPanel({ onClose }: { onClose?: () => void }) {
  const [tab, setTab] = useState<TabKey>('positions')
  const [fixture, setFixture] = useState<PaperBrokerFixture | null>(null)
  const [lastPrices, setLastPrices] = useState<Map<string, number>>(new Map())

  // 一次性拿确定性快照（结构本身不跳动）
  useEffect(() => {
    return subscribePaperBroker(FIXTURE_SEED, (f) => {
      setFixture(f)
      setLastPrices(new Map(f.positions.map((p) => [p.symbol, p.last])))
    })
  }, [])

  // 持仓浮盈亏跳动：每个持仓 symbol 各订阅一路 kd-feed quote lane，禁止面板自建 setInterval
  useEffect(() => {
    if (!fixture) return
    const unsubs = fixture.positions.map((p) =>
      subscribeLane(p.symbol, 'quote', (frame) => {
        const { price } = frame as { price: number; prevClose: number }
        setLastPrices((prev) => {
          const next = new Map(prev)
          next.set(p.symbol, price)
          return next
        })
      }),
    )
    return () => unsubs.forEach((u) => u())
  }, [fixture])

  const positionsWithPnl = useMemo(() => {
    if (!fixture) return []
    return withLivePrices(fixture.positions, lastPrices)
  }, [fixture, lastPrices])

  const totalPnl = useMemo(() => positionsWithPnl.reduce((a, p) => a + p.pnl, 0), [positionsWithPnl])

  return (
    <PanelShell
      icon="swap_horiz"
      title="持仓 & 订单"
      hint="PAPER"
      onClose={onClose}
      bodyClassName="po-body"
    >
      <div className="kd-order-safety-block no-drag" role="note">
        <md-icon aria-hidden="true">block</md-icon>
        <span>Broker: 未连接 · Live Trading Disabled · AI Execution Forbidden · PAPER 模拟盘</span>
      </div>

      <div className="po-tabbar no-drag" role="tablist" aria-label="持仓订单标签页">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={`po-tab${tab === t.key ? ' po-tab-active' : ''}`}
            onClick={() => setTab(t.key)}
          >
            <md-icon aria-hidden="true">{t.icon}</md-icon>
            <span className="po-tab-label">{t.label}</span>
          </button>
        ))}
      </div>

      <div className="po-tab-body">
        {!fixture ? (
          <PoEmpty icon="hourglass_empty" text="加载中…" />
        ) : tab === 'positions' ? (
          <PositionsTab positions={positionsWithPnl} totalPnl={totalPnl} />
        ) : tab === 'orders' ? (
          <OrdersTab orders={fixture.orders} />
        ) : tab === 'fills' ? (
          <FillsTab fills={fixture.fills} />
        ) : tab === 'account' ? (
          <AccountTab account={fixture.account} totalPnl={totalPnl} />
        ) : (
          <PoEmpty icon="smart_toy" text="Bot Activity 即将上线 · 暂无自动化交易记录" />
        )}
      </div>
    </PanelShell>
  )
}

function PoEmpty({ icon, text }: { icon: string; text: string }) {
  return (
    <div className="po-empty" role="status">
      <md-icon aria-hidden="true" className="po-empty-icon">
        {icon}
      </md-icon>
      <span className="md-typescale-body-small">{text}</span>
    </div>
  );
}

/* ---------- 持仓 tab ----------
 * D-002：本表不传 onRowActivate。点击行/按 Enter 都不会触发任何交易副作用；
 * DataTable 在 onRowActivate 缺省时直接禁用行激活路径（无 cursor:pointer、无
 * roving tabindex、无 Enter/Space 绑定），与基线行为一致（基线里 <tr> 也没有
 * onClick，本来就不可点）。
 */
function PositionsTab({ positions, totalPnl }: { positions: PositionWithPnl[]; totalPnl: number }) {
  const columns = useMemo<ColumnDef<PositionWithPnl>[]>(
    () => [
      {
        id: 'symbol',
        header: '代码',
        cell: (info) => {
          const p = info.row.original
          return (
            <>
              <span className="cell-symbol md-typescale-label-medium">{p.symbol}</span>
              <span className="cell-name md-typescale-body-small">{p.name}</span>
            </>
          )
        },
      },
      { id: 'side', header: '方向',
        cell: (info) => {
          const s = info.row.original.side
          return <span className={s === 'long' ? 'value-up' : 'value-down'}>{s === 'long' ? '多' : '空'}</span>
        },
      },
      { id: 'qty', header: '数量', align: 'right',
        cell: (info) => <span className="num md-typescale-body-small">{info.row.original.qty}</span> },
      { id: 'avgCost', header: '成本', align: 'right',
        cell: (info) => <span className="num md-typescale-body-small">{fmtPrice(info.row.original.avgCost)}</span> },
      { id: 'last', header: '现价', align: 'right',
        cell: (info) => <span className="num md-typescale-body-small">{fmtPrice(info.row.original.last)}</span> },
      { id: 'pnl', header: '浮动盈亏', align: 'right',
        cell: (info) => {
          const p = info.row.original
          return (
            <span className={`num md-typescale-body-small ${p.pnl >= 0 ? 'value-up' : 'value-down'}`}>
              <span>{fmtChange(p.pnl)}</span>
              <span className="cell-pct">{fmtPct(p.pnlPct)}</span>
            </span>
          )
        },
      },
      { id: 'marketValue', header: '市值', align: 'right',
        cell: (info) => <span className="num md-typescale-body-small">{fmtPrice(info.row.original.marketValue)}</span> },
    ],
    [],
  )

  if (positions.length === 0) return <PoEmpty icon="account_balance_wallet" text="暂无持仓" />
  return (
    <div className="po-tab-scroll">
      <div className="positions-head md-typescale-label-medium">
        <span>持仓（{positions.length}）</span>
        <span className={totalPnl >= 0 ? 'value-up' : 'value-down'}>总浮动盈亏 {fmtChange(totalPnl)}</span>
      </div>
      <DataTable<PositionWithPnl>
        columns={columns}
        rows={positions}
        dense
        caption="当前持仓列表（PAPER 模拟盘，只读）"
        emptyLabel="暂无持仓"
      />
    </div>
  )
}

const ORDER_STATUS_LABEL: Record<Order['status'], string> = {
  working: '挂单中',
  filled: '已成交',
  cancelled: '已撤单',
  rejected: '已拒绝',
}

function OrdersTab({ orders }: { orders: Order[] }) {
  const columns = useMemo<ColumnDef<Order>[]>(
    () => [
      { id: 'symbol', header: '代码',
        cell: (info) => <span className="cell-symbol md-typescale-label-medium">{info.row.original.symbol}</span> },
      { id: 'side', header: '方向',
        cell: (info) => {
          const s = info.row.original.side
          return <span className={s === 'buy' ? 'value-up' : 'value-down'}>{s === 'buy' ? '买' : '卖'}</span>
        },
      },
      { id: 'type', header: '类型',
        cell: (info) => <span className="md-typescale-body-small">{info.row.original.type.toUpperCase()}</span> },
      { id: 'qty', header: '数量', align: 'right',
        cell: (info) => <span className="num md-typescale-body-small">{info.row.original.qty}</span> },
      { id: 'price', header: '价格', align: 'right',
        cell: (info) => {
          const p = info.row.original.price
          return <span className="num md-typescale-body-small">{p != null ? fmtPrice(p) : '市价'}</span>
        },
      },
      { id: 'status', header: '状态',
        cell: (info) => <span className="md-typescale-body-small">{ORDER_STATUS_LABEL[info.row.original.status]}</span> },
    ],
    [],
  )

  if (orders.length === 0) return <PoEmpty icon="pending_actions" text="暂无挂单" />
  return (
    <div className="po-tab-scroll">
      <DataTable<Order>
        columns={columns}
        rows={orders}
        dense
        caption="挂单列表（PAPER 模拟盘，只读）"
        emptyLabel="暂无挂单"
      />
    </div>
  )
}

function FillsTab({ fills }: { fills: Fill[] }) {
  const columns = useMemo<ColumnDef<Fill>[]>(
    () => [
      { id: 'symbol', header: '代码',
        cell: (info) => <span className="cell-symbol md-typescale-label-medium">{info.row.original.symbol}</span> },
      { id: 'side', header: '方向',
        cell: (info) => {
          const s = info.row.original.side
          return <span className={s === 'buy' ? 'value-up' : 'value-down'}>{s === 'buy' ? '买' : '卖'}</span>
        },
      },
      { id: 'qty', header: '数量', align: 'right',
        cell: (info) => <span className="num md-typescale-body-small">{info.row.original.qty}</span> },
      { id: 'price', header: '成交价', align: 'right',
        cell: (info) => <span className="num md-typescale-body-small">{fmtPrice(info.row.original.price)}</span> },
      { id: 'commission', header: '手续费', align: 'right',
        cell: (info) => <span className="num md-typescale-body-small">{fmtPrice(info.row.original.commission)}</span> },
      { id: 'filledAt', header: '成交时间',
        cell: (info) => <span className="md-typescale-body-small num">{info.row.original.filledAt.slice(11, 19)}</span> },
    ],
    [],
  )

  if (fills.length === 0) return <PoEmpty icon="receipt_long" text="暂无成交记录" />
  return (
    <div className="po-tab-scroll">
      <DataTable<Fill>
        columns={columns}
        rows={fills}
        dense
        caption="成交记录（PAPER 模拟盘）"
        emptyLabel="暂无成交记录"
      />
    </div>
  )
}

function AccountTab({ account, totalPnl }: { account: Account; totalPnl: number }) {
  const rows: { label: string; value: string; tone?: 'up' | 'down' }[] = [
    { label: '经纪商', value: account.broker },
    { label: '净值 Equity', value: `${fmtPrice(account.equity)} ${account.currency}` },
    { label: '现金余额', value: `${fmtPrice(account.cashBalance)} ${account.currency}` },
    { label: '已用保证金', value: `${fmtPrice(account.marginUsed)} ${account.currency}` },
    { label: '可用保证金', value: `${fmtPrice(account.marginAvailable)} ${account.currency}` },
    {
      label: '当日已实现盈亏',
      value: fmtChange(account.realizedPnlToday),
      tone: account.realizedPnlToday >= 0 ? 'up' : 'down',
    },
    { label: '持仓浮动盈亏', value: fmtChange(totalPnl), tone: totalPnl >= 0 ? 'up' : 'down' },
  ]
  return (
    <div className="po-tab-scroll po-account">
      {rows.map((r) => (
        <div className="po-account-row" key={r.label}>
          <span className="po-account-label md-typescale-body-small">{r.label}</span>
          <span
            className={`po-account-value md-typescale-label-large ${
              r.tone === 'up' ? 'value-up' : r.tone === 'down' ? 'value-down' : ''
            }`}
          >
            {r.value}
          </span>
        </div>
      ))}
    </div>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance。
// type 沿用旧 'order'（本面板是 order-ticket 的升级替代——见 issue #16 报告说明）;
// commands 新增 POS/ORDERS 别名，PORT/TRADE 旧别名保留指向本面板（不留悬空命令）。
export const POSITIONS_ORDERS_SPEC: PanelSpec<'order'> = {
  type: 'order',
  component: PositionsOrdersPanel,
  meta: {
    label: '持仓 & 订单',
    icon: 'swap_horiz',
    w: 5,
    h: 12,
    minW: 4,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'local', mode: 'FIXTURE' },
  },
  commands: ['PORT', 'TRADE', 'POS', 'ORDERS'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
