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

it('引擎镜像的成交都缺基准：不画分组，写明 0/N 笔能算，不猜价', () => {
  const page = html([1, 2, 3].map((n) => fill(n, { bench: null })))
  expect(page).toContain('没有一笔能算滑点，不猜基准价')
  expect(page).toContain('0/3 笔能算')
  expect(page).toContain('缺基准价 3')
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
