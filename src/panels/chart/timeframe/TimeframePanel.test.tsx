// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import { PanelHostContext, type PanelHost, type Prefs } from '../../kit/host'
import type { PanelContext, Settings } from '../../kit/types'
import { TimeframePanel } from './TimeframePanel'
import { activateLocale, i18n } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

// 渲染用到 useLingui 的组件要包 I18nProvider。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

// 周期面板的结构与无障碍名字（行、星、删除图标、节头的折叠状态）；点击的行为在 e2e/chart-timeframe.spec.ts 里测。

function render(settings: Settings, prefs: Partial<Prefs> = {}) {
  const store = createStore({
    prefs: { timeframeFolds: [], customIntervals: [], ...prefs } as Prefs,
    workspace: { workspaces: [] },
  })
  const host = { store } as unknown as PanelHost
  const ctx = {
    settings: {
      barType: 'time',
      timeframe: 'M5',
      favoriteTimeframes: ['M5', 'H1', 'D'],
      loadDays: 1,
      chartType: 'candles',
      ...settings,
    },
    instance: { config: { layers: [] } },
  } as unknown as PanelContext
  return renderToStaticMarkup(
    <PanelHostContext value={host}>
      <TimeframePanel ctx={ctx} onPicked={() => {}} onAdd={() => {}} />
    </PanelHostContext>,
  )
}

/** 一节的 HTML：从它的 role=group 到下一节。 */
const sectionOf = (html: string, name: string) => {
  const start = html.indexOf(`role="group" aria-label="${name}"`)
  expect(start).toBeGreaterThan(-1)
  const next = html.indexOf('role="group"', start + 1)
  return html.slice(start, next === -1 ? undefined : next)
}

describe('周期面板', () => {
  it('按工具栏排序显示收藏周期快捷键，未收藏的周期不显示', () => {
    const html = render({ favoriteTimeframes: ['H1', 'M5'] })
    expect(sectionOf(html, '分钟')).toMatch(/5 分钟<\/button>.*?<kbd[^>]*>1<\/kbd>/)
    expect(sectionOf(html, '小时')).toMatch(/1 小时<\/button>.*?<kbd[^>]*>2<\/kbd>/)
    expect(sectionOf(html, '日以上')).not.toContain('<kbd')
  })

  it('顶上有「添加自定义…」，十三个节按顺序排下来', () => {
    const html = render({})
    expect(html.indexOf('添加自定义…')).toBeLessThan(html.indexOf('role="group"'))
    const names = [...html.matchAll(/role="group" aria-label="([^"]+)"/g)].map((match) => match[1])
    expect(names).toEqual([
      '秒',
      '分钟',
      '小时',
      '日以上',
      'Tick',
      'Volume',
      'Delta',
      '范围图',
      '砖形图',
      'Reversal',
      '新价线图表',
      '卡吉图',
      '点数图',
    ])
  })

  it('行上写全称；当前的那行打勾、标 aria-current', () => {
    const minutes = sectionOf(render({}), '分钟')
    expect(minutes).toContain('5 分钟')
    expect(minutes).toContain('45 分钟')
    expect(minutes.match(/aria-current="true"/g)).toHaveLength(1)
    expect(minutes).toMatch(/aria-current="true"[^>]*>(?:<span[^>]*>✓<\/span>)5 分钟/)
  })

  it('每行一颗星，有读得出的名字，收藏的按下；点星不是选行（星是行主按钮的兄弟，不是它的子元素）', () => {
    const minutes = sectionOf(render({}), '分钟')
    expect(minutes).toMatch(/aria-pressed="true" aria-label="收藏 5 分钟"/)
    expect(minutes).toMatch(/aria-pressed="false" aria-label="收藏 15 分钟"/)
    expect(minutes.match(/aria-label="收藏 /g)).toHaveLength(8)
    expect(minutes).not.toMatch(/<button[^>]*kc-tf-pick[^>]*>(?:(?!<\/button>).)*kc-tf-star/)
  })

  it('非时间柱也能收藏，行上写「种类 大小」', () => {
    const html = render({ favoriteTimeframes: ['M5', 'range:100'] })
    const range = sectionOf(html, '范围图')
    expect(range).toContain('范围图 100')
    expect(range).toMatch(/aria-pressed="true" aria-label="收藏 范围图 100"/)
    expect(range).toMatch(/aria-pressed="false" aria-label="收藏 范围图 10"/)
    expect(sectionOf(html, 'Reversal')).toContain('Reversal 7/4')
  })

  it('自定义的周期出现在对应的节里，带「删除」图标；预设行没有', () => {
    const html = render({}, { customIntervals: ['tick:37'] })
    const tick = sectionOf(html, 'Tick')
    expect(tick).toContain('Tick 37')
    expect(tick).toContain('aria-label="删除 Tick 37"')
    expect(html.match(/aria-label="删除 /g)).toHaveLength(1)
  })

  it('时间柱的自定义周期出现在对应的节里，行上写中文全称、带「删除」图标；预设的 5 秒、3 小时、6 月在面板里', () => {
    const html = render({}, { customIntervals: ['M7', 'S7', 'H5', 'W2'] })
    const minutes = sectionOf(html, '分钟')
    expect(minutes).toContain('7 分钟')
    expect(minutes).toContain('aria-label="删除 7 分钟"')
    expect(sectionOf(html, '秒')).toContain('aria-label="删除 7 秒"')
    expect(sectionOf(html, '小时')).toContain('aria-label="删除 5 小时"')
    expect(sectionOf(html, '日以上')).toContain('aria-label="删除 2 周"')
    expect(html.match(/aria-label="删除 /g)).toHaveLength(4)
    expect(sectionOf(html, '秒')).toContain('5 秒')
    expect(sectionOf(html, '小时')).toContain('3 小时')
    expect(sectionOf(html, '日以上')).toContain('6 月')
  })

  it('折叠的节：节头 aria-expanded=false，列表 hidden；别的节展开', () => {
    const html = render({}, { timeframeFolds: ['minutes'] })
    expect(sectionOf(html, '分钟')).toMatch(/aria-expanded="false"/)
    expect(sectionOf(html, '分钟')).toMatch(/<ul[^>]* hidden=""/)
    expect(sectionOf(html, '小时')).toMatch(/aria-expanded="true"/)
    expect(sectionOf(html, '小时')).not.toMatch(/<ul[^>]* hidden=""/)
  })

  it('当前大小不在预设里（设置里手改的）：列在它那一节里并打勾', () => {
    const tick = sectionOf(render({ barType: 'tick', barSize: 37 }), 'Tick')
    expect(tick).toMatch(/aria-current="true"[^>]*>(?:<span[^>]*>✓<\/span>)Tick 37/)
  })

  it('「加载天数」只在图从逐笔建柱时出现，是个有名字的数字框', () => {
    expect(render({})).not.toContain('加载天数')
    const html = render({ barType: 'tick', barSize: 500, loadDays: 3 })
    expect(html).toContain('加载天数')
    expect(html).toMatch(/aria-label="加载天数"[^>]*value="3"/)
  })
})
