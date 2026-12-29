// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineHistory, HistoryCondition } from '@katanaview/market/wire/engine-history'
import { I18nProvider } from '@lingui/react'
import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import { TimelineView, type TimelineEvents } from './RunTimeline'

beforeAll(() => activateLocale('zh-CN'))

const T = Date.UTC(2026, 11, 26, 4)
const MIN = 60_000
const run: HistoryCondition = { state: 'running', account: 'A', canOpen: true, reason: null }
const history = (to: number): EngineHistory => ({
  from: T,
  source: 'e',
  at: T + 60 * MIN,
  service: [{ since: T, until: to }],
  engine: [{ since: T, until: to }],
  instances: [
    {
      id: 'a',
      symbols: ['BTC-USDT-SWAP.OKX'],
      spans: [{ since: T, until: to, ...run, canOpen: false, reason: '指标还没热好' }],
      positions: [{ at: T, legs: [{ instrumentId: 'BTC-USDT-SWAP.OKX', side: 'LONG', quantity: '2' }] }],
      decisions: [{ at: T, decision: { bar_ts: T, reason: 'refused' } }],
      pnl: [{ at: T, unrealized: '1.5', today: '0' }],
      errors: [],
    },
  ],
  equity: [{ at: T, equity: '10001', currency: 'USDT' }],
  broken: null,
})
const render = (
  loaded: EngineHistory,
  timeline?: TimelineEvents,
  instruments?: ComponentProps<typeof TimelineView>['instruments'],
) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <TimelineView
        loaded={{ history: loaded, from: T, to: T + 60 * MIN }}
        error={null}
        span={60 * MIN}
        setSpan={() => {}}
        end={null}
        setEnd={() => {}}
        instances={['a']}
        selected="a"
        onSelect={() => {}}
        linkId={null}
        locate={undefined}
        timeline={timeline}
        instruments={instruments}
      />
    </I18nProvider>,
  )

it('竖线那一刻：状态和为什么、仓位、权益、最近的决定', () => {
  const html = render(history(T + 60 * MIN))
  expect(html).toContain('运行中，不能开仓：指标还没热好')
  expect(html).toContain('BTC-USDT-SWAP.OKX 多 <span title="读不到合约乘数，没有折成币数">2 张</span>')
  expect(html).toContain('10001.00 USDT')
  expect(html).toContain('下单被引擎拦下')
  expect(html).toContain('指标没热好 1 段 1 小时')
  expect(html).toContain('有记录的时间里 0% 能开仓')
})

it('仓位按快照里的合约乘数折成币数，张数在悬停里', () => {
  const spec = { instrumentId: 'BTC-USDT-SWAP.OKX', multiplier: '0.01', priceIncrement: '0.1', sizeIncrement: '1' }
  expect(render(history(T + 60 * MIN), undefined, [spec])).toContain(
    'BTC-USDT-SWAP.OKX 多 <span title="2 张">0.02 BTC</span>',
  )
})

it('记录断了以后，不拿断开前的仓位和权益当现在的', () => {
  const html = render(history(T + 30 * MIN))
  expect(html).toContain('没有记录（服务没在记）')
  expect(html).not.toContain('10001.00 USDT')
  expect(html).not.toContain('BTC-USDT-SWAP.OKX 多')
  expect(html).toContain('各实例合计不知道 30 分')
})

it('原来的事件还在：标在带上，能往前往后翻、去查审计', () => {
  const html = render(history(T + 60 * MIN), {
    events: [{ id: 'x', at: T + MIN, kind: 'alert', label: '下单被拦', detail: '交易锁', ref: 'KT-1' }],
    missing: 0,
    picked: null,
    pick: () => {},
    inspect: () => {},
  })
  expect(html).toContain('data-kind="alert"')
  expect(html).toContain('下单被拦 · 交易锁')
  expect(html).toContain('KT-1')
  expect(html).toContain('查看审计')
})

it('写不进盘：写明记录没存上', () => {
  expect(render({ ...history(T + 60 * MIN), broken: 'ENOSPC' })).toContain('记录没存上（不影响引擎和下单）：ENOSPC')
})

it('同名实例重建以后，不拿旧实例的浮盈和决定当它的；账户权益照给', () => {
  const all = history(T + 60 * MIN)
  const [old] = all.instances
  const spans = [
    { ...old.spans[0], until: T + 30 * MIN },
    { ...old.spans[0], since: T + 30 * MIN + 1000 },
  ]
  const html = render({ ...all, instances: [{ ...old, spans }] })
  expect(html).not.toContain('1.50（')
  expect(html).not.toContain('下单被引擎拦下')
  expect(html).toContain('10001.00 USDT')
  // 首尾相接的两段是同一个实例换了状态：照旧给。
  const joined = [spans[0], { ...spans[1], since: spans[0].until, canOpen: true, reason: null }]
  expect(render({ ...all, instances: [{ ...old, spans: joined }] })).toContain('1.50（')
})
