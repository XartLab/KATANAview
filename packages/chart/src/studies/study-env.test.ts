// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { ChartModel } from '../model/chart-model'
import type { StudyMarket } from '../model/types'
import golden from './fixtures/tsp-volume-price.json'
import type { StudyEnv } from './types'
import { emptyOutput, type StudyDef } from './types'

// 引擎把图表的涨跌色、周期、品种规则、「现在」交给指标（StudyEnv），这几样变了就重算；读数里的说明（StudyOutput.notes）
// 按宿主的 labels 换成当前语言。数据：金样例里的盘中一例（tick-stock-panel@51f0929 真跑出来的日 K）。

const sample = golden.cases.find((item) => item.name === 'intraday-morning')!
const bars = sample.bars.map(({ date, ...row }) => ({ time: Date.parse(`${date}T00:00:00Z`), ...row }))
const CN: StudyMarket = {
  priceLimitPercent: 10,
  timeZone: 'Asia/Shanghai',
  tradingSessions: [
    { from: '09:30', to: '11:30' },
    { from: '13:00', to: '15:00' },
  ],
}

describe('StudyEnv', () => {
  it('引擎给指标的环境：涨跌色、周期、规则、现在；变了就重算，同一分钟里不重算', () => {
    const seen: StudyEnv[] = []
    const probe: StudyDef = {
      id: 'probe',
      title: 'Probe',
      short: 'P',
      overlay: false,
      precision: 2,
      clock: 'minute',
      inputs: [],
      compute: (_bars, _inputs, env) => {
        seen.push(env)
        return emptyOutput()
      },
    }
    let now = Date.parse(`${sample.today}T10:07:10+08:00`)
    const model = new ChartModel({ colors: { up: '#f2607c', down: '#5fae8c' }, intervalMs: 86_400_000, market: CN })
    model.now = () => now
    model.setData(bars)
    model.setStudies([{ id: 'p', type: 'probe', def: probe }])
    model.ensureStudies()
    expect(seen.at(-1)).toMatchObject({
      colors: { up: '#f2607c', down: '#5fae8c' },
      intervalMs: 86_400_000,
      market: CN,
      now,
    })
    now += 20_000
    model.ensureStudies()
    expect(seen).toHaveLength(1)
    now += 40_000
    model.ensureStudies()
    expect(seen).toHaveLength(2)
    model.applyOptions({ colors: { up: '#5fae8c', down: '#f2607c' } })
    model.ensureStudies()
    expect(seen.at(-1)!.colors).toEqual({ up: '#5fae8c', down: '#f2607c' })
  })

  it('量比盘中那一根的说明进读数，按 labels 换成当前语言；别的根没有', () => {
    const model = new ChartModel({
      intervalMs: 86_400_000,
      market: CN,
      localization: {
        locale: 'zh-CN',
        labels: (id, values) =>
          id === 'study.volume-ratio.text.projected' ? `折算中 · 已过 ${values?.n} 分钟` : undefined,
      },
    })
    model.now = () => Date.parse(`${sample.today}T10:07:40+08:00`)
    model.setData(bars)
    model.setStudies([{ id: 'vr', type: 'volume-ratio' }])
    expect(model.studyReadout(null)[0].note).toBe('折算中 · 已过 37 分钟')
    expect(model.studyReadout(0)[0].note).toBeNull()
  })
})
