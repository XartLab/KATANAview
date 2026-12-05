// SPDX-License-Identifier: AGPL-3.0-only
// 台阶线（#2666）：每个值拆成格头与格尾两个点，缺的格两个点都是 null（线在那里断开），不插值；表格里画得出、缺得出。
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { I18nProvider } from '@lingui/react'
import { i18n } from '../i18n/i18n'
import { DataTable } from './adapters/DataTable'
import { StepTrailView } from './adapters/StepTrailView'
import { filledSteps, parseSteps, slotOf, stepSeries } from './step-series'

describe('stepSeries', () => {
  it('一格两个点：格头与下一格头前 1 毫秒同值（平台），相邻格之间是竖线', () => {
    expect(stepSeries([1, 2])).toEqual({
      values: [1, 1, 2, 2],
      times: [0, 59_999, 60_000, 119_999],
      domain: [0, 120_000],
    })
  })

  it('缺的格两个点都是 null：线断开，不拿前后两格连起来', () => {
    const { values, times } = stepSeries([1, null, 3])
    expect(values).toEqual([1, 1, null, null, 3, 3])
    // 断点两侧不相连：前一段止于第 1 格头之前，后一段起于第 2 格头。
    expect(times[1]).toBeLessThan(60_000)
    expect(times[4]).toBe(120_000)
  })

  it('时间换回第几格；有值的格数', () => {
    expect([0, 59_999, 60_000, 600_000].map(slotOf)).toEqual([0, 0, 1, 10])
    expect(filledSteps([1, null, null, 2])).toBe(2)
  })

  it('parseSteps：数或 null 的数组；别的写法给空数组', () => {
    expect(parseSteps('[1,null,-2.5]')).toEqual([1, null, -2.5])
    expect(parseSteps('[1,"x"]')).toEqual([])
    expect(parseSteps('oops')).toEqual([])
    expect(parseSteps(null)).toEqual([])
  })
})

describe('台阶线的格与大图', () => {
  const render = (node: React.ReactNode) => {
    i18n.loadAndActivate({ locale: 'en', messages: {} })
    return renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
  }

  it('steps 列：有值画台阶线，没有写「—」；复制的文字里缺的格写「—」', () => {
    const html = render(
      <DataTable
        columns={[
          { key: 'name', label: 'Name', format: 'text' },
          { key: 'trail', label: 'Auction', item: 'steps', map: { '0': '09:15' } },
        ]}
        sections={[
          {
            key: 'all',
            rows: [
              { name: 'A', trail: '[1,null,3]' },
              { name: 'B', trail: null },
            ],
          },
        ]}
      />,
    )
    expect(html.match(/kc-an-steps-trigger/g)).toHaveLength(1)
  })

  it('大图：画图并写最后的值与缺几分钟；一格都没有写没有快照', () => {
    const slots = Array.from({ length: 3 }, (_, at) => `09:1${5 + at}`)
    const html = render(<StepTrailView name="Sim" code="605990" steps={[1, null, 2.5]} slots={slots} caption="c" />)
    expect(html).toContain('kc-an-trail-chart')
    expect(html).toContain('+2.50%')
    expect(html).toContain('kc-an-trail-gap')
    expect(
      render(<StepTrailView name="Sim" code="605990" steps={[null, null, null]} slots={slots} caption="c" />),
    ).not.toContain('kc-an-trail-chart')
  })
})
