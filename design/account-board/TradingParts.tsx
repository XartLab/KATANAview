// SPDX-License-Identifier: AGPL-3.0-only
// KatanaUI v0.8.0（MIT），2026-12-22 核对 packages/react/gallery/usage 下的
// ToggleGroup、ExposureSlider、RulerSlider、PositionCalculator、PositionsTable、OrdersTable 示例。
// DecimalField 对齐本仓 order-ticket/StepField。只读白板数据，输入与计算只在原件内生效。
import { useState } from 'react'
import { useSelector } from '@tanstack/react-store'
import { ExposureSlider, RulerSlider, ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import { DecimalField } from '@katana-ui/react/quant'
import { OrdersTable, PositionCalculatorPanel, PositionsTable } from '@katana-ui/react/blocks'
import { exitPricesOf, formatMoneyAmount, formatPrice } from '@katanaview/ledger'
import { BTC_PERP } from '@katanaview/ledger/testing'
import { accountDetails } from '../../src/panels/accounts/account-data'
import { accountLabels } from '../../src/panels/accounts/account-labels'
import { readAccounts, readLiveOrders, readPositions, readSpecs } from '../../src/panels/ledger-tables/ledger-view'
import { AccountParts } from './AccountParts'
import { boardPrices, type BoardBook } from './book'
import './trading-parts.css'

export const TRADE_PARTS: [string, string, number, number, number, number][] = [
  ['account', '模拟账户 · ToggleGroup', 290, 40, 0, 0],
  ['side', '买卖方向 · ToggleGroup', 290, 40, 380, 0],
  ['action', '开仓与平仓 · ToggleGroup', 290, 40, 760, 0],
  ['mode', '保证金模式 · ToggleGroup', 290, 40, 1140, 0],
  ['price', '限价 · DecimalField', 290, 40, 0, 130],
  ['qty', '数量 · DecimalField', 290, 40, 380, 130],
  ['takeProfit', '止盈触发价 · DecimalField', 290, 40, 760, 130],
  ['stopLoss', '止损触发价 · DecimalField', 290, 40, 1140, 130],
  ['leverage', '杠杆 · RulerSlider', 290, 120, 0, 260],
  ['exposure', '净敞口 · ExposureSlider', 290, 120, 380, 260],
  ['portion', '仓位比例 · RulerSlider', 290, 120, 760, 260],
  ['sizing', '下单单位 · ToggleGroup', 290, 120, 1140, 260],
  ['calculator', '仓位试算 · PositionCalculatorPanel', 390, 420, 0, 470],
  ['equity', '账户权益与风险率 · AccountEquity', 950, 160, 480, 470],
  ['limits', '交易风控 · AccountSection / DataGrid', 950, 200, 480, 720],
  ['positions', '当前持仓 · PositionsTable', 1430, 160, 0, 1010],
  ['orders', '当前挂单 · OrdersTable', 1430, 180, 0, 1260],
]

function Switches({ label, items, initial }: { label: string; items: string[]; initial?: string }) {
  const [value, setValue] = useState(initial ?? items[0])
  return (
    <ToggleGroup fullWidth aria-label={label} value={value} onValueChange={setValue}>
      {items.map((text) => (
        <ToggleGroupItem key={text} value={text}>
          {text}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

function Decimal({ label, initial, qty = false }: { label: string; initial: string; qty?: boolean }) {
  const [value, setValue] = useState(initial)
  return (
    <DecimalField
      label={label}
      value={value}
      onValueChange={setValue}
      step={qty ? BTC_PERP.qtyStep : BTC_PERP.tickSize}
      base={qty ? BTC_PERP.qtyStep : String(boardPrices.get(BTC_PERP.ref))}
      unit={qty ? BTC_PERP.base : BTC_PERP.quote}
      placeholder="未设置"
      labels={{ decrease: label + '减一格', increase: label + '加一格' }}
    />
  )
}

export function TradingParts({ id, book }: { id: string; book: BoardBook }) {
  const selected = useSelector(book.selected, (s) => s.id)
  useSelector(book.ledger.store, (s) => s.version)
  return (
    <div className="kb-trading-part" key={selected} data-part={id}>
      <Part id={id} book={book} selected={selected} />
    </div>
  )
}

function Part({ id, book, selected }: { id: string; book: BoardBook; selected: string }) {
  if (id === 'account')
    return (
      <ToggleGroup
        fullWidth
        aria-label="白板模拟账户"
        value={selected}
        onValueChange={(next) => { if (book.accounts.some((account) => account.id === next)) book.selected.setState(() => ({ id: next })) }}
      >
        {book.accounts.map((item) => (
          <ToggleGroupItem key={item.id} value={item.id}>
            {item.name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    )
  if (id === 'equity' || id === 'limits') return <AccountParts book={book} part={id} />
  if (id === 'action') return <Switches label="开平" items={['开仓', '平仓']} />
  if (id === 'sizing') return <Switches label="下单单位" items={['成本', '数量', '风险金额']} />
  if (id === 'portion')
    return <RulerSlider label="仓位比例" min={0} max={100} majorEvery={25} format={(v) => v + '%'} />
  const { ledger, gateway } = book
  const account = readAccounts(ledger).find((item) => item.id === selected)
  if (!account) return null
  const positions = readPositions(ledger)
  const liveOrders = readLiveOrders(ledger)
  const { ref, base, quote, tickSize, qtyStep, contractSize } = BTC_PERP
  const held = positions.find((p) => p.accountId === selected && p.instrument === ref && p.lots.length)
  const setting = gateway.margin.setting(selected, ref)
  const last = boardPrices.get(ref)
  const qty = Number(held?.qty ?? 0)
  const side = qty < 0 ? 'sell' : 'buy'
  const pending = liveOrders.find((o) => o.accountId === selected && o.instrument === ref)
  if (id === 'mode')
    return (
      <Switches label="保证金模式" items={['全仓', '逐仓']} initial={setting?.mode === 'isolated' ? '逐仓' : '全仓'} />
    )
  if (id === 'side')
    return <Switches label="买卖方向" items={['买入', '卖出']} initial={pending?.side === 'sell' ? '卖出' : '买入'} />
  if (id === 'price') return <Decimal label="限价" initial={pending?.price ?? ''} />
  if (id === 'qty') return <Decimal label="数量" qty initial={pending?.qty ?? ''} />
  if (id === 'takeProfit' || id === 'stopLoss') {
    const exits = held && exitPricesOf(liveOrders, selected, ref, held.qty)
    return <Decimal label={id === 'takeProfit' ? '止盈触发价' : '止损触发价'} initial={exits?.[id] ?? ''} />
  }
  if (id === 'leverage')
    return setting ? (
      <RulerSlider
        label="杠杆倍数"
        min={1}
        max={setting.maxLeverage}
        defaultValue={setting.leverage}
        format={(v) => v + '×'}
      />
    ) : null
  if (id === 'exposure')
    return held ? (
      <ExposureSlider
        label="净敞口"
        min={-Math.abs(qty)}
        max={Math.abs(qty)}
        step={Number(qtyStep)}
        defaultValue={qty}
        tone="pnl"
        format={(n) => n + ' ' + base}
      />
    ) : null
  if (id === 'calculator') {
    if (!account.paper || !held?.avgPrice || !setting || !last) return null
    const fee = Number(account.paper.commissionRate)
    return (
      <PositionCalculatorPanel
        instrument={{
          contractValue: Number(contractSize),
          lotSize: Number(qtyStep),
          tickSize: Number(tickSize),
          quote,
          sizeUnit: base,
        }}
        fees={{ open: fee, close: fee }}
        defaultSide={side}
        defaultEntry={Number(held.avgPrice)}
        defaultExit={last}
        defaultContracts={Math.abs(qty)}
        defaultLeverage={setting.leverage}
        locale="zh-CN"
        labels={{
          side: '方向',
          buy: '做多',
          sell: '做空',
          entry: '开仓价',
          exit: '平仓价',
          size: '数量',
          leverage: '杠杆',
          pnl: '盈亏',
          roe: '保证金收益率',
          liquidation: '强平价',
          estimate: '估算',
          breakeven: '盈亏平衡价',
        }}
      />
    )
  }
  const view = accountDetails(
    {
      accounts: [account],
      positions,
      liveOrders,
      specs: readSpecs(ledger),
      prices: new Map([...boardPrices].map(([ref, price]) => [ref, String(price)])),
      classOf: () => null,
    },
    account,
    ledger.derive().summary(selected) ?? undefined,
    gateway.margin.account(selected),
  )
  const labels = accountLabels()
  if (id === 'positions')
    return (
      <PositionsTable
        positions={view.positions}
        labels={labels.POSITIONS_LABELS}
        formatAmount={(value) => (Number.isFinite(value) ? formatMoneyAmount(String(value), account.currency) : '—')}
        formatPrice={(value, row) =>
          Number.isFinite(value) ? formatPrice(String(value), row.pricePrecision ?? null) : '—'
        }
        hideTotals={view.positions.some((row) => row.margin === null || !Number.isFinite(row.unrealizedPnl))}
      />
    )
  if (id === 'orders') return <OrdersTable orders={view.orders} labels={labels.ORDERS_LABELS} />
  return null
}
