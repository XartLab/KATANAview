// SPDX-License-Identifier: AGPL-3.0-only
import { dec } from '@katanaview/ledger'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import { CostPane } from './CostPane'
import type { CostFill } from './execution-cost'
import type { StrategyView } from './types'

beforeAll(() => activateLocale('zh-CN'))

const fill = (n: number, over: Partial<CostFill> = {}): CostFill => ({
  key: `F${n}`,
  order: `O${n}`,
  instrument: 'BTCUSDT-PERP.OKX',
  side: 'buy',
  time: Date.UTC(2026, 11, 1, 3),
  qty: '1',
  price: '100.1',
  fees: [],
  bench: { price: '100', basis: 'mid', time: 5, dataTime: null },
  spec: { kind: 'linear', contractSize: '1', quote: 'USDT' },
  ...over,
})

const html = (costFills: CostFill[], fillsTruncated = false) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <CostPane
        view={{ selected: { fills: [], fillsTruncated }, costFills } as unknown as StrategyView}
        gross={new Map()}
        fills={null}
      />
    </I18nProvider>,
  )

it('一笔滑点都算不出：首屏改成手续费，写明 0/N 笔能算，仍然能按批看', () => {
  const fees = [{ kind: 'commission' as const, amount: '0.1', currency: 'USDT' }]
  const rows = [1, 2, 3].map((n) => fill(n, { bench: null, fees }))
  const page = renderToString(
    <I18nProvider i18n={i18n}>
      <CostPane
        view={{ selected: { fills: [] }, costFills: rows } as unknown as StrategyView}
        gross={new Map([['USDT', dec('10')]])}
        fills={null}
      />
    </I18nProvider>,
  )
  expect(page).toContain('手续费共 0.30 USDT，占毛盈亏 3.0%')
  expect(page).toContain('0/3 笔能算')
  expect(page).toContain('缺基准价 3')
  expect(page).toContain('OKX')
  expect(page).not.toContain('没有一笔能算滑点')
})

it('当时的成交没存到单独写；还在查时有提示', () => {
  const rows = [fill(1, { bench: null, benchMissing: 'not_stored' }), fill(2, { bench: null })]
  const page = renderToString(
    <I18nProvider i18n={i18n}>
      <CostPane
        view={{ selected: { fills: [] }, costFills: rows, costPending: true } as unknown as StrategyView}
        gross={new Map()}
        fills={null}
      />
    </I18nProvider>,
  )
  expect(page).toContain('当时的成交没存到 1')
  expect(page).toContain('正在查下单前的成交价')
})

it('事后查的成交价单列一种基准，写明按成交时刻、只反映盘口跨价', () => {
  const bench = { price: '100', basis: 'before_fill' as const, time: 10, dataTime: 4 }
  const page = html([1, 2, 3, 4, 5].map((n) => fill(n, { bench })))
  expect(page).toContain('成交前最近的市价（事后查的）')
  expect(page).toContain('按成交时刻，只反映盘口跨价，不含等待成本')
})

it('样本不到 5 笔不下结论；能算的和缺基准的分开数', () => {
  const page = html([fill(1), fill(2), fill(3, { bench: null })], true)
  expect(page).toContain('只有 2 笔能算，不到 5 笔，先不下结论')
  expect(page).toContain('2/3 笔能算')
  expect(page).toContain('只含已知成交')
})

it('够 5 笔给结论、共花、基点、占毛盈亏', () => {
  const page = renderToString(
    <I18nProvider i18n={i18n}>
      <CostPane
        view={{ selected: { fills: [] }, costFills: [1, 2, 3, 4, 5].map((n) => fill(n)) } as unknown as StrategyView}
        gross={new Map([['USDT', dec('10')]])}
        fills={null}
      />
    </I18nProvider>,
  )
  expect(page).toContain('多付最多的是 OKX 买单、订单 &lt;1千 USDT 的那批，平均 +10.0 基点')
  expect(page).toContain('0.50 USDT')
  expect(page).toContain('5.0%')
})
