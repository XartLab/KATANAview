// SPDX-License-Identifier: AGPL-3.0-only
// 情绪雷达（#2670）：中心总分按格子里存的口径从六个维度分重算；改过口径标「自定义口径」；缺数不给总分。
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { EmotionRadarView } from './EmotionRadarView'

const render = (node: ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const values = { index: 20, profit: 40, money: 60, speculation: 90, resilience: 30, mainline: 50 }
const score = (html: string) => /data-slot="emotion-score">([^<]*)</.exec(html)?.[1]
const level = (html: string) => /data-slot="emotion-level">([^<]*)</.exec(html)?.[1]

describe('EmotionRadarView', () => {
  it('出厂口径：等权平均 48，落在震荡（45 到 55）', () => {
    const html = render(<EmotionRadarView values={values} tuning="" onTuning={() => {}} />)
    expect(score(html)).toBe('48')
    expect(level(html)).toBe('震荡')
    expect(html).toContain('TSP 出厂口径')
    expect(html).not.toContain('data-slot="emotion-custom"')
    expect(html).toContain('aria-expanded="false"')
    expect(html.match(/class="k-radar-label-value"[^>]*>([^<]*)</g)).toHaveLength(6)
  })

  it('自定义权重：只看投机时总分是 90、档位强势，标「自定义口径」并写明按自定义权重算', () => {
    const tuning = JSON.stringify({ weights: { index: 0, profit: 0, money: 0, resilience: 0, mainline: 0 } })
    const html = render(<EmotionRadarView values={values} tuning={tuning} onTuning={() => {}} />)
    expect(score(html)).toBe('90')
    expect(level(html)).toBe('强势')
    expect(html).toContain('data-slot="emotion-custom"')
    expect(html).toContain('总分按自定义权重算')
  })

  it('自定义档位线：同样 48 分，偏强线降到 40 就是「偏强」', () => {
    const tuning = JSON.stringify({ thresholds: { warm: 40, neutral: 35 } })
    expect(level(render(<EmotionRadarView values={values} tuning={tuning} />))).toBe('偏强')
  })

  it('有维度缺数不给总分，写缺哪一维；没绑参数不出「调口径」', () => {
    const html = render(<EmotionRadarView values={{ ...values, money: null }} tuning="" />)
    expect(score(html)).toBe('—')
    expect(level(html)).toBe('缺1维')
    expect(html).toContain('缺资金')
    expect(html).not.toContain('aria-expanded')
  })

  it('缺数维度的权重设为 0 也不给总分', () => {
    const tuning = JSON.stringify({ weights: { money: 0 } })
    const html = render(<EmotionRadarView values={{ ...values, money: null }} tuning={tuning} onTuning={() => {}} />)
    expect(score(html)).toBe('—')
    expect(level(html)).toBe('缺1维')
    expect(html).toContain('缺资金')
  })

  it.each(['{oops', '{"weights":{"index":-1}}'])('读不懂的口径 %s：不给总分、不标出厂，给恢复出厂', (tuning) => {
    const html = render(<EmotionRadarView values={values} tuning={tuning} onTuning={() => {}} />)
    expect(score(html)).toBe('—')
    expect(level(html)).toBe('口径无效')
    expect(html).not.toContain('TSP 出厂口径<span')
    expect(html).toContain('data-slot="emotion-invalid"')
    expect(html).toContain('恢复 TSP 出厂口径')
    expect(html).not.toContain('调口径')
  })

  // 主线的情绪温度件写「往日没有 / 取数中」并标停住的表（决策记录 0037），换成雷达后两样都要留着。
  it.each([
    ['loading', '取数中'],
    ['past', '往日没有'],
    ['failed', '行情没取到'],
  ] as const)('没有总分且知道原因（%s）：中心写「%s」，不写缺几维', (kind, word) => {
    const empty = Object.fromEntries(Object.keys(values).map((key) => [key, null]))
    const html = render(<EmotionRadarView values={empty} tuning="" lack={{ kind, detail: '' }} />)
    expect(score(html)).toBe('—')
    expect(level(html)).toBe(word)
  })

  it('分数取自停住的表：照画，下面写停住的说明', () => {
    const stale = { at: 0, reason: { id: 'x', message: '上游超时' } }
    const html = render(<EmotionRadarView values={values} tuning="" stale={stale} />)
    expect(score(html)).toBe('48')
    expect(html).toContain('上游超时')
  })

  // 读不懂的口径不回退出厂：轴的读数（标签与悬停读数同一段话）只报分数或缺数原因，不报任何权重。
  it.each(['{oops', '{"weights":{"index":3,"money":-1}}'])('口径无效 %s 时轴读数不带权重', (tuning) => {
    const html = render(<EmotionRadarView values={{ ...values, money: null }} tuning={tuning} onTuning={() => {}} />)
    expect(html).toContain('指数 20 分')
    expect(html).toContain('资金：缺数')
    expect(html).not.toContain('权重')
  })
})
