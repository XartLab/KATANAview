// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { ScoreCycleView } from './ScoreCycleView'

const render = (node: ReactNode) =>
  renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>).replaceAll('<!-- -->', '')

const STAGES = [{ id: 'rally', name: '主升', tone: 'ok' as const }]
const LINES = [
  { value: 70, label: '70 强势', band: '强势' },
  { value: 55, label: '55 偏强', band: '偏强' },
  { value: 45, label: '45 震荡', band: '震荡' },
  { value: 30, label: '30 偏弱', band: '偏弱' },
]
const days = (scores: number[]) =>
  scores.map((score, index) => ({ date: `2026-12-0${index + 1}`, score, stage: 'rally' }))

describe('ScoreCycleView 的仪表名（#2644 浏览器走查：仪表别再写一遍读数名）', () => {
  it('阈值线带档名时，仪表写今天所在的档与它的范围', () => {
    const html = render(
      <ScoreCycleView
        title="环境综合分"
        scoreName="环境综合分"
        days={days([60, 97])}
        stages={STAGES}
        metrics={[]}
        thresholds={LINES}
        floorBand="弱势"
      />,
    )
    expect(html).toContain('强势 · 70 以上')
    const low = render(
      <ScoreCycleView
        title="环境综合分"
        scoreName="环境综合分"
        days={days([60, 18])}
        stages={STAGES}
        metrics={[]}
        thresholds={LINES}
        floorBand="弱势"
      />,
    )
    expect(low).toContain('弱势 · 30 以下')
    const mid = render(
      <ScoreCycleView
        title="环境综合分"
        scoreName="环境综合分"
        days={days([60, 50])}
        stages={STAGES}
        metrics={[]}
        thresholds={LINES}
      />,
    )
    expect(mid).toContain('震荡 · 45 到 55')
  })
})
