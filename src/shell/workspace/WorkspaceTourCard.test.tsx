// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { TOUR_STEPS } from './workspace-tour'
import { WorkspaceTourCard } from './WorkspaceTourCard'

// 工作区教程（#2290）的卡片：第几步、标题、要点、按钮。贴在哪个元素上、Esc 与点外面的行为在浏览器里才看得到。

beforeAll(async () => {
  await activateLocale('zh-CN')
})

const render = (step: number) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <WorkspaceTourCard step={step} onBack={() => {}} onNext={() => {}} onSkip={() => {}} />
    </I18nProvider>,
  )
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const buttons = (html: string) =>
  [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map(([, attrs, label]) => ({
    label,
    disabled: /\sdisabled=""/.test(attrs ?? ''),
  }))

describe('工作区教程的卡片', () => {
  it('照 OKX 是 3 步：格子与页签、联动组、布局与添加面板', () => {
    expect(TOUR_STEPS.map((step) => step.id)).toEqual(['panes', 'link', 'layout'])
    for (const [step, variant] of ['slice-in', 'voltron', 'build-on'].entries()) {
      expect(render(step)).toContain(`data-variant="${variant}"`)
    }
    expect(text(render(0))).toContain('格子与页签')
    expect(text(render(1))).toContain('联动组')
    expect(text(render(2))).toContain('布局与添加面板')
  })

  it('第一步：写着第 1 步共 3 步，讲拖页签合并与拆分；能跳过，「上一步」灰着', () => {
    const html = render(0)
    expect(text(html)).toContain('第 1 步，共 3 步')
    expect(text(html)).toContain('落在中间并成页签，落在上下左右边拆出新格')
    expect(buttons(html)).toEqual([
      { label: '跳过', disabled: false },
      { label: '上一步', disabled: true },
      { label: '下一步', disabled: false },
    ])
  })

  it('中间一步讲联动组 A–D 与组内同步，能回上一步', () => {
    const html = render(1)
    expect(text(html)).toContain('第 2 步，共 3 步')
    expect(text(html)).toContain('联动组 A–D')
    expect(text(html)).toContain('组内同步')
    expect(buttons(html).find((button) => button.label === '上一步')).toEqual({ label: '上一步', disabled: false })
  })

  it('最后一步是「完成」，不再有「跳过」；讲布局、新建与没连行情时去哪连接，并说怎么再看', () => {
    const html = render(2)
    expect(text(html)).toContain('第 3 步，共 3 步')
    expect(text(html)).toContain('1–9 张图')
    expect(text(html)).toContain('从模板新建')
    expect(text(html)).toContain('菜单›连接')
    expect(text(html)).toContain('菜单 › 帮助 › 工作区教程')
    expect(buttons(html).map((button) => button.label)).toEqual(['上一步', '完成'])
  })

  it('第几步与标题在读屏的通告区里（polite），换步时念得出来；按钮不在里面', () => {
    for (const step of TOUR_STEPS.keys()) {
      const live = /<div aria-live="polite" aria-atomic="true">(.*?)<\/div>/.exec(render(step))?.[1] ?? ''
      expect(text(live)).toContain(`第 ${step + 1} 步，共 ${TOUR_STEPS.length} 步`)
      expect(live).toContain('<h2 class="kc-tour-title">')
      expect(live).not.toContain('<button')
    }
  })

  it('步数越界什么都不画', () => {
    expect(render(TOUR_STEPS.length)).toBe('')
  })
})
