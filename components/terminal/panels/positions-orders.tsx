'use client'

// PanelType: 'order'（沿用旧 order-ticket 的 type 字符串——本面板是其升级替代，见 issue #16）
// 面板内 4+1 tab：持仓 / 挂单 / 成交 / 账户 + Bot Activity（占位）。
// 数据 = 集中式 PAPER mock 契约（lib/paper-broker.ts），面板自身不造数据：
//   - 持仓/挂单/成交/账户结构：subscribePaperBroker(seed, cb) 拿一次性确定性快照
//   - 持仓浮盈亏：订阅 kd-feed 的 quote lane（每个持仓 symbol 各订阅一路），
//     每次 tick 用 computePositionPnl 纯函数重算，不自建 setInterval（铁律）
// 表格：语义化 <table> + 仓内 data-table 样式惯例，虚拟化不需要（fixture 行数 < 100）。
// Glide Data Grid：仅在此注释里标注 adapter 槽位——若后续接入真实经纪商推送且行数上千，
// 表格渲染层可换成 Glide Data Grid（列虚拟化），subscribePaperBroker 的订阅面 API 不必变。

import { useEffect, useMemo, useState } from 'react'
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
      setLastPrices(new Map<string, number>(f.positions.map((p: Position): [string, number] => [p.symbol, p.last])))
    })
  }, [])

  // 持仓浮盈亏跳动：每个持仓 symbol 各订阅一路 kd-feed quote lane，禁止面板自建 setInterval
  useEffect(() => {
    if (!fixture) return
    const unsubs: Array<() => void> = fixture.positions.map((p: Position) =>
      subscribeLane(p.symbol, 'quote', (frame: unknown) => {
        const { price } = frame as { price: number; prevClose: number }
        setLastPrices((prev: Map<string, number>) => {
          const next = new Map(prev)
          next.set(p.symbol, price)
          return next
        })
      }),
    )
    return () => unsubs.forEach((u: () => void) => u())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixture])

  const positionsWithPnl = useMemo(() => {
    if (!fixture) return []
    return withLivePrices(fixture.positions, lastPrices)
  }, [fixture, lastPrices])

  const totalPnl = useMemo(() => positionsWithPnl.reduce((a: number, p: PositionWithPnl) => a + p.pnl, 0), [positionsWithPnl])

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
  )
}

function PositionsTab({ positions, totalPnl }: { positions: PositionWithPnl[]; totalPnl: number }) {
  if (positions.length === 0) return <PoEmpty icon="account_balance_wallet" text="暂无持仓" />
  return (
    <div className="po-tab-scroll">
      <div className="positions-head md-typescale-label-medium">
        <span>持仓（{positions.length}）</span>
        <span className={totalPnl >= 0 ? 'value-up' : 'value-down'}>总浮动盈亏 {fmtChange(totalPnl)}</span>
      </div>
      <table className="data-table">
        <thead>
          <tr className="md-typescale-label-small">
            <th scope="col">代码</th>
            <th scope="col">方向</th>
            <th scope="col" className="num">数量</th>
            <th scope="col" className="num">成本</th>
            <th scope="col" className="num">现价</th>
            <th scope="col" className="num">浮动盈亏</th>
            <th scope="col" className="num">市值</th>
          </tr>
        </thead>
        <tbody>
          {positions.map((p) => (
            <tr key={p.symbol}>
              <td>
                <span className="cell-symbol md-typescale-label-medium">{p.symbol}</span>
                <span className="cell-name md-typescale-body-small">{p.name}</span>
              </td>
              <td className={p.side === 'long' ? 'value-up' : 'value-down'}>{p.side === 'long' ? '多' : '空'}</td>
              <td className="num md-typescale-body-small">{p.qty}</td>
              <td className="num md-typescale-body-small">{fmtPrice(p.avgCost)}</td>
              <td className="num md-typescale-body-small">{fmtPrice(p.last)}</td>
              <td className={`num md-typescale-body-small ${p.pnl >= 0 ? 'value-up' : 'value-down'}`}>
                <span>{fmtChange(p.pnl)}</span>
                <span className="cell-pct">{fmtPct(p.pnlPct)}</span>
              </td>
              <td className="num md-typescale-body-small">{fmtPrice(p.marketValue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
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
  if (orders.length === 0) return <PoEmpty icon="pending_actions" text="暂无挂单" />
  return (
    <div className="po-tab-scroll">
      <table className="data-table">
        <thead>
          <tr className="md-typescale-label-small">
            <th scope="col">代码</th>
            <th scope="col">方向</th>
            <th scope="col">类型</th>
            <th scope="col" className="num">数量</th>
            <th scope="col" className="num">价格</th>
            <th scope="col">状态</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.id}>
              <td className="cell-symbol md-typescale-label-medium">{o.symbol}</td>
              <td className={o.side === 'buy' ? 'value-up' : 'value-down'}>{o.side === 'buy' ? '买' : '卖'}</td>
              <td className="md-typescale-body-small">{o.type.toUpperCase()}</td>
              <td className="num md-typescale-body-small">{o.qty}</td>
              <td className="num md-typescale-body-small">{o.price != null ? fmtPrice(o.price) : '市价'}</td>
              <td className="md-typescale-body-small">{ORDER_STATUS_LABEL[o.status]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function FillsTab({ fills }: { fills: Fill[] }) {
  if (fills.length === 0) return <PoEmpty icon="receipt_long" text="暂无成交记录" />
  return (
    <div className="po-tab-scroll">
      <table className="data-table">
        <thead>
          <tr className="md-typescale-label-small">
            <th scope="col">代码</th>
            <th scope="col">方向</th>
            <th scope="col" className="num">数量</th>
            <th scope="col" className="num">成交价</th>
            <th scope="col" className="num">手续费</th>
            <th scope="col">成交时间</th>
          </tr>
        </thead>
        <tbody>
          {fills.map((f) => (
            <tr key={f.id}>
              <td className="cell-symbol md-typescale-label-medium">{f.symbol}</td>
              <td className={f.side === 'buy' ? 'value-up' : 'value-down'}>{f.side === 'buy' ? '买' : '卖'}</td>
              <td className="num md-typescale-body-small">{f.qty}</td>
              <td className="num md-typescale-body-small">{fmtPrice(f.price)}</td>
              <td className="num md-typescale-body-small">{fmtPrice(f.commission)}</td>
              <td className="md-typescale-body-small num">{f.filledAt.slice(11, 19)}</td>
            </tr>
          ))}
        </tbody>
      </table>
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
