// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { InstrumentSpec, Order, Trade } from '@katanaview/ledger'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { TraceOrderButton } from './TraceOrderButton'
import type { OrderTableRow } from './ledger-view'
import { buildOrderProgress } from './order-progress'
import { OrderProgressCell, progressLabel } from './OrderProgressCell'

function snapshot(filledQty: string, accountId = 'paper', conflict = false) {
  const crypto = accountId === 'spot'
  const market = { accountId, instrument: crypto ? 'BTC-USDT' : '600000.XSHG', side: 'buy', deletedAt: null }
  const parent = { ...market, id: 'parent', qty: crypto ? '1' : '200', filledQty: '0', avgPrice: null } as Order
  const child = { ...parent, id: 'child', parentId: parent.id, filledQty, avgPrice: '10' }
  const fill = { ...market, id: 't', kind: 'fill', orderId: child.id, qty: filledQty, price: '10' } as Trade
  const trades = filledQty === '0' ? [] : [fill]
  if (conflict) trades.push({ ...fill, id: 'mixed', orderId: parent.id })
  const node = buildOrderProgress([parent, child], trades, new Map(), new Map()).get(parent.id)!
  const spec = crypto ? { kind: 'spot', base: 'BTC', contractSize: '1' } : { kind: 'stock' }
  return { node, places: crypto ? 8 : 0, spec: spec as InstrumentSpec }
}

const render = (props: ReturnType<typeof snapshot>, mode: 'row' | 'summary' | 'detail') =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <OrderProgressCell {...props} mode={mode} />
    </I18nProvider>,
  )

it('委托行、追踪摘要、子单明细共用同一个进度和读屏值', () => {
  for (const [qty, value, left] of [
    ['0', 0, '200'],
    ['100', 50, '100'],
    ['200', 100, '0'],
  ] as const) {
    const props = snapshot(qty)
    expect(progressLabel(props)).toMatchObject({ ratio: qty + ' / 200 股', remaining: left + ' 股', value })
    for (const mode of ['row', 'summary', 'detail'] as const) {
      const html = render(props, mode)
      expect(html).toContain('aria-valuenow="' + value + '"')
      expect(html).toContain('aria-valuetext="' + progressLabel(props).text + '"')
      expect(html).toContain('data-scope="parent"')
      expect(html).toBe(render(props, mode))
    }
  }
})
it('母单和子单同时有成交时撤下百分比，呈现冲突原因', () => {
  const html = render(snapshot('200', 'paper', true), 'summary')
  expect(html).toContain('母子单成交口径冲突')
  expect(html).not.toContain('role="progressbar"')
  expect(html).not.toContain('kc-op-percent')
})
it('BTC 剩下一聪时不会报满，极小成交保留实际数量', () => {
  const first = snapshot('0.00000001', 'spot')
  expect(progressLabel(first)).toMatchObject({ ratio: '0.00000001 / 1 BTC', percent: '<0.1%' })
  const last = render(snapshot('0.99999999', 'spot'), 'row')
  expect(last).toContain('aria-valuenow="99.9"')
  expect(last).toContain('余 0.00000001 BTC')
})

it('J11 同一委托行的进度入口与行尾追踪操作名称不冲突', () => {
  const props = snapshot('100')
  const html = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <OrderProgressCell {...props} mode="row" onTrace={() => {}} />
      <TraceOrderButton row={{ id: props.node.order.id } as OrderTableRow} />
    </I18nProvider>,
  )
  expect(html).toContain('aria-label="查看 600000 的成交进度 · 母单')
  expect(html).toContain('>追踪</button>')
  expect(html.match(/追踪/g)).toHaveLength(1)
})
