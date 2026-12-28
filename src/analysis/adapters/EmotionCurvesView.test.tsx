// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { daysOf } from '../emotion-curves-model'
import { EmotionCurvesView, type EmotionCurvesProps } from './EmotionCurvesView'

beforeAll(() => activateLocale('zh-CN'))

const rows = [
  { date: '2026-11-17', maxStreak: 3, pressureHeight: 1, bigLoss: 2, bigGain: 1, limitUp: 30, missing: null },
  { date: '2026-11-18', maxStreak: null, pressureHeight: null, bigLoss: null, bigGain: null, missing: 'no archive' },
  { date: '2026-11-19', maxStreak: 4, pressureHeight: 0, bigLoss: 0, bigGain: 3, limitUp: 41, missing: null },
]

const base: EmotionCurvesProps = {
  days: daysOf(rows, null),
  pending: false,
  curves: ['maxStreak', 'pressureHeight', 'bigLoss', 'bigGain'],
  window: '30',
  indexOptions: [['000001.XSHG', '上证指数']],
  indexes: [],
  expanded: null,
  members: { rows: [], pending: false },
}
const render = (props: Partial<EmotionCurvesProps> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <EmotionCurvesView {...base} {...props} />
    </I18nProvider>,
  )
const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0

describe('情绪走势件（#2703）', () => {
  it('四条曲线分两栏；缺档那天整列标出来，表里四项写「—」与原因', () => {
    const html = render()
    expect(count(html, /class="kc-ec-pane"/g)).toBe(2)
    expect(count(html, /class="kc-ec-gap"/g)).toBe(1)
    expect(html).toContain('no archive')
    expect(count(html, /<td data-key="bigLoss">—<\/td>/g)).toBe(1)
  })

  it('能点开的数只给大于 0 的：大面 2、压力高度 1、大肉 1 与 3 各一个钮，0 不给点', () => {
    const html = render()
    expect(count(html, /class="kc-ec-count"/g)).toBe(4)
    expect(html).toContain('2026-11-17 大面 2：看是哪几只票')
    expect(html).not.toContain('2026-11-19 大面 0')
  })

  it('叠指数：每天一根 K 线，没有的那天不画；涨跌按收盘对开盘上色', () => {
    const html = render({
      indexes: [
        {
          symbol: '000001.XSHG',
          name: '上证指数',
          candles: [
            { open: 3000, high: 3020, low: 2990, close: 3010 },
            null,
            { open: 3010, high: 3015, low: 2950, close: 2960 },
          ],
        },
      ],
    })
    expect(count(html, /class="kc-ec-candle"/g)).toBe(2)
    expect(html).toContain('data-tone="up"')
    expect(html).toContain('data-tone="down"')
    expect(html).toContain('上证指数')
  })

  it('取不到日 K 的指数不占栏，收成图下一行说明（原因保留）；没有缺的日子时不出「缺什么」列', () => {
    const html = render({
      days: daysOf([rows[0]!, rows[2]!], null),
      indexes: [{ symbol: '399006.XSHE', name: '创业板指', reason: '没有连接提供 399006.XSHE 的日 K' }],
    })
    expect(count(html, /class="kc-ec-pane"/g)).toBe(2)
    expect(html).toContain('创业板指：')
    expect(html).toContain('没有连接提供 399006.XSHE 的日 K')
    expect(html).not.toContain('缺什么')
    expect(render()).toContain('缺什么')
  })

  it('压力高度为 0 但那天有跌停或大面（清单不空）时也能点开（#2708 Codex P2）', () => {
    const html = render({
      days: daysOf(
        [{ date: '2026-11-20', maxStreak: 2, pressureHeight: 0, bigLoss: 0, bigGain: 0, limitDown: 3, missing: null }],
        null,
      ),
    })
    expect(html).toContain('2026-11-20 压力高度 0：看是哪几只票')
    expect(html).not.toContain('2026-11-20 大面 0')
  })

  it('点开的那天就地列出票（按回撤从大到小），明细还不是那天时写「正在取」', () => {
    const members = {
      pending: false,
      rows: [
        { symbol: '600001.XSHG', name: '甲', board: 'main', date: '2026-11-17', bigLoss: true, drawdownPercent: 0.11 },
        {
          symbol: '300001.XSHE',
          name: '乙',
          board: 'chinext',
          date: '2026-11-17',
          bigLoss: true,
          drawdownPercent: 0.25,
        },
      ],
    }
    const open = render({ expanded: { date: '2026-11-17', kind: 'bigLoss' }, members })
    expect(open.indexOf('乙')).toBeLessThan(open.indexOf('甲'))
    expect(open).toContain('创业板')
    const stale = render({ expanded: { date: '2026-11-19', kind: 'bigGain' }, members })
    expect(stale).toContain('正在取这一天的票')
  })
})
