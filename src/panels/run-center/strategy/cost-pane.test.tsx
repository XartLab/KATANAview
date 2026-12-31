// SPDX-License-Identifier: AGPL-3.0-only
import { dec } from '@katanaview/ledger'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import { CostPane, CostView } from './CostPane'
import { costReport, groupCosts, type CostFill } from './execution-cost'
import { fillKey } from './selection'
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

it('缺基准的成交另有入口，手续费不进入有基准的合计', () => {
  const page = html([fill(1), fill(2, { bench: null, fees: [{ kind: 'commission', amount: '3', currency: 'USDT' }] })])
  expect(page).toContain('品种')
  expect(page).toContain('下单时中间价 · USDT · 1')
  expect(page).toContain('只算手续费 · USDT · 1')
  expect(page).toContain('滑点 0.10 + 手续费 0.00')
  expect(page).toContain('不能算的成交另付 3.00 USDT，未并入')
})

it.each([
  ['600000.XSHG', 'CNY'],
  ['BTCUSDT-PERP.OKX', 'USDT'],
])('%s 按品种展开批次和订单，台账无关联或另一基准不能继承追踪入口', (instrument, quote) => {
  const row = fill(1, {
    instrument,
    ledgerOrderId: 'ledger-41',
    spec: { kind: quote === 'CNY' ? 'stock' : 'linear', contractSize: '1', quote },
  })
  const [group] = groupCosts(costReport([row]).sections[0].rows, ['venue', 'instrument'], () => 0)
  const board = { instrumentId: instrument, clientOrderId: 'C-1', tradeId: 'F-1' }
  const show = (current: CostFill, level: 'all' | 'group' | 'detail') =>
    renderToString(
      <I18nProvider i18n={i18n}>
        <CostView
          view={{ selected: { fills: [board] }, costFills: [current] } as unknown as StrategyView}
          gross={new Map()}
          path={{
            section: `mid:${quote}`,
            dimensions: ['venue', 'instrument'],
            drill:
              level === 'all' ? undefined : { group: group.key, order: level === 'detail' ? row.order : undefined },
          }}
          openFills={() => {}}
          navigate={() => {}}
        />
      </I18nProvider>,
    )
  row.key = fillKey(board)
  const page = show(row, 'all')
  expect(page).toContain(instrument)
  expect(page).not.toContain(`${instrument.split('.').at(-1)} · ${instrument}`)
  expect(show(row, 'group')).toContain('这一批的订单')
  const detail = show(row, 'detail')
  expect(detail).toContain('C-1')
  expect(detail).toContain('在图上看这张订单')
  expect(detail).toContain('在图上看这一刻')
  expect(detail).toContain('查看订单追踪')
  expect(detail).toContain(`返回 ${instrument}`)
  const missing = show({ ...row, ledgerOrderId: undefined }, 'detail')
  expect(missing).toContain('缺少对应台账记录')
  expect(missing).not.toContain('查看订单追踪')
  const fallback = show({ ...row, bench: null }, 'detail')
  expect(fallback).toContain('滑点算不出')
  expect(fallback).toContain('同类订单成本')
  expect(fallback).not.toContain('查看订单追踪')
})

it('同币的手续费分组缺一笔合约规格，金额未知不能算成大单或用部分金额计算基点', () => {
  const fees = [{ kind: 'commission' as const, amount: '1', currency: 'USDT' }]
  const rows = [fill(1), fill(2, { bench: null, fees }), fill(3, { spec: null, fees })]
  const [section] = costReport(rows).feeSections
  expect(section.stats).toMatchObject({ fee: '2', costBps: null })
  const page = renderToString(
    <I18nProvider i18n={i18n}>
      <CostView
        view={{ selected: { fills: [] }, costFills: rows } as unknown as StrategyView}
        gross={new Map()}
        path={{ section: 'none:USDT', dimensions: ['size'] }}
        openFills={() => {}}
        navigate={() => {}}
      />
    </I18nProvider>,
  )
  expect(page).toContain('订单大小 —')
  expect(page).not.toContain('订单 &gt;10万')
  expect(page).toContain('手续费共 2.00 USDT')
})

it('手续费不能按计价币全额核算时，分列原币、保留滑点，不报最贵一组', () => {
  const page = html([
    fill(1, { fees: [{ kind: 'commission', amount: '0.001', currency: 'BTC' }] }),
    ...Array.from({ length: 5 }, (_, i) => fill(i + 2)),
  ])
  expect(page).toContain('异币费用未折算，暂不比较损耗')
  expect(page).toContain('BTC')
  expect(page).not.toContain('多付最多')
  expect(page).not.toContain('滑点 0.60 + 手续费 0.00')
})

it('成交未报手续费时保留滑点，暂不排名和计算占比', () => {
  const page = html([fill(1, { fees: null }), ...Array.from({ length: 5 }, (_, i) => fill(i + 2))])
  expect(page).toContain('缺 1 笔手续费，暂不比较损耗')
  expect(page).not.toContain('多付最多')
  expect(page).not.toContain('滑点 0.60 + 手续费 0.00')
})
