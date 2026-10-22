// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { EquityCurve, indexTicks, valueTicks, type EquityCurvePoint } from './EquityCurve'

const point = (equity: number, drawdown: number, index: number): EquityCurvePoint => ({
  equity,
  drawdown,
  title: `第 ${index} 笔`,
  equityText: equity.toFixed(2),
  drawdownText: drawdown.toFixed(2),
})
const axis = (value: number) => value.toFixed(2)
const render = (points: EquityCurvePoint[]) =>
  renderToStaticMarkup(
    <EquityCurve points={points} title="权益曲线" hint="口径" name="权益" axis={axis} label="曲线" />,
  )

describe('EquityCurve 的刻度', () => {
  it('横轴刻度是整齐的序号，相邻不挤（至少 56px），起点 0 一定有', () => {
    expect(indexTicks(6, 500)).toEqual([0, 1, 2, 3, 4, 5])
    expect(indexTicks(101, 500)).toEqual([0, 20, 40, 60, 80, 100])
    expect(indexTicks(1, 500)).toEqual([0])
  })

  it('纵轴刻度落在范围里，是 1、2、5 的整数倍', () => {
    expect(valueTicks(9990, 10030)).toEqual([9990, 10000, 10010, 10020, 10030])
    expect(valueTicks(-0.3, 1.1)).toEqual([0, 0.5, 1])
  })
})

describe('EquityCurve 的画法（组件卡 EquityCurve）', () => {
  const points = [point(100, 0, 0), point(110, 0, 1), point(104, -6, 2), point(120, 0, 3)]

  it('回撤面是点阵纹理（pattern），不是实色；权益线单独一条；末点橙色并标最终值', () => {
    const html = render(points)
    const pattern = html.match(/<pattern id="([^"]+)"/)?.[1]
    expect(pattern).toBeTruthy()
    expect(html).toContain(`class="k-eq-dd"`)
    expect(html).toMatch(
      new RegExp(`class="k-eq-dd"[^>]*fill="url\\(#${pattern}\\)"|fill="url\\(#${pattern}\\)"[^>]*class="k-eq-dd"`),
    )
    expect(html.match(/class="k-eq-line"/g)).toHaveLength(1)
    expect(html.match(/class="k-eq-end"/g)).toHaveLength(1)
    // 其余不标数值：只有末点那一个标签（轴上的刻度不算）
    expect(html.match(/class="k-eq-end-label"[^>]*>([^<]*)</)?.[1]).toBe('120.00')
    expect(html.match(/k-eq-end-label/g)).toHaveLength(1)
  })

  it('标题一行只写名字，后面是图例；口径放在悬停提示里，不占一行', () => {
    const html = render(points)
    expect(html).toContain('<h4 class="k-eq-title" title="口径">权益曲线</h4>')
    expect(html.match(/class="k-eq-legend"[\s\S]*?<\/div>/)![0]).not.toMatch(/初始资金|横轴/)
  })

  it('没有回撤（一直在创新高）：没有回撤面，只留 0 线', () => {
    const html = render([point(100, 0, 0), point(110, 0, 1)])
    expect(html).not.toContain('k-eq-dd')
    expect(html).toContain('k-eq-line')
  })

  it('一条平线（还没有盈亏）也画得出，不除以 0', () => {
    const html = render([point(100, 0, 0), point(100, 0, 1)])
    expect(html).not.toMatch(/NaN|Infinity/)
  })

  it('没有点就什么都不画', () => {
    expect(render([])).toBe('')
  })
})
