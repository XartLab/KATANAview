// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../../i18n/i18n'
import { EquityCurve, fitRange, timeTicks, timeX, valueTicks, type EquityCurvePoint } from './EquityCurve'

const T0 = Date.UTC(2026, 9, 8, 3)
const point = (equity: number, drawdown: number, index: number): EquityCurvePoint => ({
  time: T0 + index * 60_000,
  equity,
  drawdown,
  title: `第 ${index} 笔`,
  equityText: equity.toFixed(2),
  drawdownText: drawdown.toFixed(2),
})
const axis = (value: number) => value.toFixed(2)
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const render = (points: EquityCurvePoint[]) =>
  renderToStaticMarkup(
    <EquityCurve points={points} title="权益曲线" hint="口径" name="权益" axis={axis} label="曲线" zone="utc" />,
  )

describe('EquityCurve 的刻度', () => {
  it('横轴是时间：点按时刻摆，间隔不同间距就不同；只有一个时刻放中间（#725）', () => {
    expect(timeX(T0, T0, T0 + 60_000, 40, 500)).toBe(40)
    expect(timeX(T0 + 15_000, T0, T0 + 60_000, 40, 500)).toBe(165)
    expect(timeX(T0 + 60_000, T0, T0 + 60_000, 40, 500)).toBe(540)
    expect(timeX(T0, T0, T0, 40, 500)).toBe(290)
  })

  it('横轴刻度是时间（图表包的 TimeMarks）：整点、整分，写 时:分，跨日写日期；相邻至少隔 56px', () => {
    // 03:00 → 05:00，500px：两小时，刻度落在整点或整十五分上，文字是 时:分
    const ticks = timeTicks(T0, T0 + 2 * 3_600_000, 500, 'utc')
    expect(ticks.length).toBeGreaterThan(2)
    expect(ticks.map((tick) => tick.label)).toContain('04:00')
    for (const tick of ticks) expect(tick.label).toMatch(/^\d{2}:\d{2}$/)
    const xs = ticks.map((tick) => timeX(tick.time, T0, T0 + 2 * 3_600_000, 0, 500))
    for (let k = 1; k < xs.length; k++) expect(xs[k] - xs[k - 1]).toBeGreaterThanOrEqual(56 - 1e-9)
    // 跨过零点：那一格写日期，不写 00:00
    const night = timeTicks(Date.UTC(2026, 9, 8, 22), Date.UTC(2026, 9, 9, 2), 500, 'utc')
    expect(night.find((tick) => tick.time === Date.UTC(2026, 9, 9))!.label).not.toBe('00:00')
    // 按显示时区写：同一刻在 UTC+8 是 12:00
    expect(timeTicks(T0, T0 + 2 * 3_600_000, 500, 'Asia/Shanghai').map((tick) => tick.label)).toContain('12:00')
    expect(timeTicks(T0, T0, 500, 'utc')).toEqual([])
  })

  it('纵轴刻度落在范围里，是 1、2、5 的整数倍', () => {
    expect(valueTicks(9990, 10030)).toEqual([9990, 10000, 10010, 10020, 10030])
    expect(valueTicks(-0.3, 1.1)).toEqual([0, 0.5, 1])
  })
})

describe('EquityCurve 的画法（组件卡 EquityCurve）', () => {
  const points = [point(100, 0, 0), point(110, 0, 1), point(104, -6, 2), point(120, 0, 3)]

  it('回撤是从 0 线往下的实心面积（不是点阵）；权益线单独一条；末点橙色并标最终值', () => {
    const html = render(points)
    expect(html).not.toContain('<pattern')
    expect(html).toContain(`class="kc-eq-dd"`)
    expect(html).not.toMatch(/class="kc-eq-dd"[^>]*fill=/)
    expect(html.match(/class="kc-eq-line"/g)).toHaveLength(1)
    expect(html.match(/class="kc-eq-end"/g)).toHaveLength(1)
    // 其余不标数值：只有末点那一个标签（轴上的刻度不算）
    expect(html.match(/class="kc-eq-end-label"[^>]*>([^<]*)</)?.[1]).toBe('120.00')
    expect(html.match(/kc-eq-end-label/g)).toHaveLength(1)
  })

  it('标题一行只写名字，后面是图例；口径放在悬停提示里，不占一行', () => {
    const html = render(points)
    expect(html).toContain('<h4 class="kc-eq-title" title="口径">权益曲线</h4>')
    expect(html.match(/class="kc-eq-legend"[\s\S]*?<\/div>/)![0]).not.toMatch(/初始资金|横轴/)
  })

  it('没有回撤（一直在创新高）：没有回撤面，只留 0 线', () => {
    const html = render([point(100, 0, 0), point(110, 0, 1)])
    expect(html).not.toContain('kc-eq-dd')
    expect(html).toContain('kc-eq-line')
  })

  it('一条平线（还没有盈亏）也画得出，不除以 0', () => {
    const html = render([point(100, 0, 0), point(100, 0, 1)])
    expect(html).not.toMatch(/NaN|Infinity/)
  })

  it('没有点就什么都不画', () => {
    expect(render([])).toBe('')
  })
})

describe('EquityCurve 的对照曲线（#2170）', () => {
  const points = [point(100, 0, 0), point(110, 0, 1), point(105, -5, 2)]
  const references = [
    { id: 'buyHold', name: '买入持有', values: [100, 103, 120], texts: ['100.00', '103.00', '120.00'] },
    { id: 'bench', name: '沪深 300', values: [null, 100, 90], texts: ['—', '100.00', '90.00'] },
  ]

  it('每条对照线一条路径，null 处断开（从 M 重新起笔），图例里有名字', () => {
    const html = renderToStaticMarkup(
      <EquityCurve
        points={points}
        title="权益曲线"
        name="权益"
        axis={axis}
        label="曲线"
        zone="utc"
        references={references}
      />,
    )
    expect(html).toContain('data-reference="buyHold"')
    expect(html).toContain('沪深 300')
    const bench =
      /<path[^>]*data-reference="bench"[^>]*d="([^"]*)"/.exec(html) ??
      /d="([^"]*)"[^>]*data-reference="bench"/.exec(html)
    // 第一点没有值：路径只有一次起笔，后面接线。
    expect(bench?.[1].match(/M/g)?.length).toBe(1)
    expect(bench?.[1].match(/L/g)?.length).toBe(1)
  })

  it('纵轴范围把对照线算进去（买入持有到 120，高于权益的最高 110）', () => {
    const html = (refs: typeof references) =>
      renderToStaticMarkup(
        <EquityCurve
          points={points}
          title="权益曲线"
          name="权益"
          axis={axis}
          label="曲线"
          zone="utc"
          references={refs}
        />,
      )
    expect(html(references)).toContain('120.00')
    expect(html([])).not.toContain('120.00')
  })
})

describe('EquityCurve 不跟组件库抢类名', () => {
  it('画出来的类名没有一个是 @katana-ui/react 的 equity-curve.css 里定义的（同名会让策略报告里的净盈亏图被挤成一条窄带）', () => {
    const theme = readFileSync('node_modules/@katana-ui/react/src/theme/equity-curve.css', 'utf8')
    const theirs = new Set((theme.match(/\.k-[a-z0-9-]+/g) ?? []).map((name) => name.slice(1)))
    expect(theirs.size).toBeGreaterThan(5)
    const html = renderToStaticMarkup(
      <EquityCurve
        points={[point(100, 0, 0), point(90, -10, 1), point(120, 0, 2)]}
        title="权益曲线"
        name="权益"
        axis={axis}
        label="曲线"
        zone="utc"
        references={[{ id: 'buyHold', name: '买入持有', values: [100, 95, 110], texts: ['', '', ''] }]}
        baseline={{ value: 100, label: '起始资金' }}
        readout={() => <span>读数</span>}
        select={{ range: null, label: '选一段', onPick: () => {}, onBrush: () => {}, onClear: () => {} }}
      />,
    )
    const ours = new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((match) => match[1].split(' ')))
    expect([...ours].filter((name) => theirs.has(name))).toEqual([])
    expect(ours.has('kc-eq')).toBe(true)
  })
})

describe('EquityCurve 纵轴贴着看得见的线', () => {
  it('范围只包住数值本身，不强行带 0；一条平线上下各留一格', () => {
    const { low, high } = fitRange([9900, 10100])
    expect(low).toBeGreaterThan(9500)
    expect(high).toBeLessThan(10500)
    const flat = fitRange([100, 100])
    expect(flat.low).toBeLessThan(100)
    expect(flat.high).toBeGreaterThan(100)
  })

  const points = [point(100, 0, 0), point(110, 0, 1), point(105, -5, 2)]
  const zero = { id: 'zero', name: '亏光那条', values: [0, 0, 0], texts: ['0', '0', '0'] }
  const draw = (hidden: string[]) =>
    renderToStaticMarkup(
      <EquityCurve
        points={points}
        title="权益曲线"
        name="权益"
        axis={axis}
        label="曲线"
        zone="utc"
        references={[zero]}
        defaultHidden={hidden}
      />,
    )

  it('图例里每条对照线是一个开关；关掉的不画，也不撑大纵轴', () => {
    const on = draw([])
    expect(on).toContain('data-reference="zero"')
    expect(on).toMatch(/<button[^>]*data-reference-toggle="zero"[^>]*aria-pressed="true"/)
    expect(on).toContain('>0.00<')
    const off = draw(['zero'])
    expect(off).not.toContain('<path class="kc-eq-ref kc-eq-ref-1" data-reference="zero"')
    expect(off).toMatch(/<button[^>]*data-reference-toggle="zero"[^>]*aria-pressed="false"/)
    expect(off).not.toContain('>0.00<')
  })

  it('起始资金画一条虚的参考线，在范围外就不画', () => {
    const render = (value: number) =>
      renderToStaticMarkup(
        <EquityCurve
          points={points}
          title="权益曲线"
          name="权益"
          axis={axis}
          label="曲线"
          zone="utc"
          baseline={{ value, label: '起始资金' }}
        />,
      )
    expect(render(100)).toContain('kc-eq-base')
    expect(render(100)).toContain('起始资金')
    expect(render(5000)).not.toContain('kc-eq-base')
  })

  it('最深的回撤在图上标出数字和起止日期', () => {
    const html = renderToStaticMarkup(
      <EquityCurve
        points={points}
        title="权益曲线"
        name="权益"
        axis={axis}
        label="曲线"
        zone="utc"
        drawdownNote="最深 -5.00 · 10-08 → 10-09"
      />,
    )
    expect(html).toMatch(/class="kc-eq-dd-note"[^>]*>最深 -5\.00 · 10-08 → 10-09</)
  })
})
