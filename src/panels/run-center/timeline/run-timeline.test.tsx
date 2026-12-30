// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineHistory, HistoryCondition } from '@katanaview/market/wire/engine-history'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import { receiptRange } from './timeline-model'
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
const render = (loaded: EngineHistory, timeline?: TimelineEvents) =>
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
      />
    </I18nProvider>,
  )

it('竖线那一刻：状态和为什么、仓位、权益、最近的决定', () => {
  const html = render(history(T + 60 * MIN))
  expect(html).toContain('运行中，不能开仓：指标还没热好')
  expect(html).toContain('2 原量（单位未知）')
  expect(html).not.toContain('2 张')
  expect(html).toContain('10001.00 USDT')
  expect(html).toContain('下单被引擎拦下')
  expect(html).toContain('指标没热好 1 段 1 小时')
  expect(html).toContain('有记录的时间里 0% 能开仓')
})

it('离线回看按记录时的口径展示直连币数和合约张数', () => {
  const data = history(T + 60 * MIN)
  const leg = data.instances[0]!.positions[0]!.legs[0]!
  leg.unit = { multiplier: '0.01' }
  expect(render(data)).toContain('BTC-USDT-SWAP.OKX 多 <span title="2 张">0.02 BTC</span>')
  leg.unit = 'base'
  leg.quantity = '0.02'
  expect(render(data)).toContain('0.02 BTC')
  expect(render(data)).not.toContain('0.02 张')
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

it('拖选保留首尾同秒成交，且不越过原时段', () => {
  expect(receiptRange(T + 1300, T + 2550, T, T + MIN)).toEqual([T + 1000, T + 2999])
  expect(receiptRange(T + 1300, T + 2550, T + 1200, T + 2600)).toEqual([T + 1200, T + 2600])
})

it('此前选中的回执在时段外时，只展示时段内的回执', () => {
  const html = render(history(T + 60 * MIN), {
    events: [
      { id: 'out', at: T + 61 * MIN, kind: 'alert', label: '越界', detail: '拒单', ref: 'OUT-1' },
      { id: 'in', at: T + MIN, kind: 'alert', label: '时段内', detail: '拒单', ref: 'IN-1' },
    ],
    missing: 0,
    picked: 'out',
    pick: () => {},
    inspect: () => {},
  })
  expect(html).toContain('IN-1')
  expect(html).not.toContain('OUT-1')
})
