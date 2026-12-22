// SPDX-License-Identifier: AGPL-3.0-only
import type { PaneInfo, StudyHud, StudyReadout } from '@katanaview/chart'
import { I18nProvider } from '@lingui/react'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import { ChartHud } from './ChartHud'
import { hudCards } from './hud'
import { HudCard } from './HudCard'
import { HudStack } from './HudStack'

// 指标的 HUD 读数卡（#589）的结构：卡头、一格一个 LCD 读数窗、颜色只给 tone（落到 token）；在图上看得见、随指针变的在 e2e/chart-hud.spec.ts 里测。

beforeAll(async () => {
  await activateLocale('zh-CN')
})

const render = (node: React.ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const card = (anchor: StudyHud['anchor'], title?: string): StudyHud => ({
  anchor,
  ...(title ? { title } : {}),
  tiles: [
    { label: '趋势', text: '上行', color: 'up' },
    { label: 'RSI', text: '61' },
    { label: '回撤', text: '-2.1%', color: 'down' },
    { label: '波动', text: '1.8%', color: 'warn' },
    { label: '关注', text: '', color: 'accent' },
  ],
})

const readout = (id: string, hud: StudyHud | null): StudyReadout => ({
  id,
  pane: 'main',
  values: [],
  missing: null,
  hud,
  note: null,
})

const pane: PaneInfo = {
  id: 'main',
  top: 0,
  height: 300,
  left: 0,
  right: 60,
  collapsed: false,
  maximized: false,
  up: false,
  down: false,
}

describe('HUD 读数卡', () => {
  it('卡头 + 一格一个 LCD 读数窗：标签、值，颜色走 tone 类不写色值；空值写「—」', () => {
    const html = render(<HudCard hud={card('top-right', '市场')} />)
    expect(html).toMatch(
      /<div class="kc-hud" role="group" style="--hud-cols:4" aria-labelledby="([^"]+)"><span class="kc-hud-title" id="\1">市场<\/span>/,
    )
    expect(html).toContain(
      '<span class="k-lcd fill tone-up"><span class="t">趋势</span><span class="v"><span class="k-live-flash">上行</span></span></span>',
    )
    expect(html).toContain(
      '<span class="k-lcd fill tone-neutral"><span class="t">RSI</span><span class="v"><span class="k-live-flash">61</span></span></span>',
    )
    expect(html).toContain('class="k-lcd fill tone-down"')
    expect(html).toContain('class="k-lcd fill tone-warn"')
    expect(html).toContain(
      '<span class="k-lcd fill is-empty"><span class="t">关注</span><span class="v">—</span></span>',
    )
    // 颜色不进内联样式：只有 tone 类，类的颜色在样式表里落到 token。
    expect(html).not.toMatch(/color:|#[0-9a-f]{3,8}\b|rgb/i)
  })

  it('tone 类的颜色都是 token', () => {
    // 读数窗的样式搬进了 @katana-ui/react（#1860）；新版（#2470）颜色读 characteristics（--k-*）与语义 token，不再直接读色阶（--pnl-up、--signal-*）。
    const css = readFileSync(
      join(dirname(createRequire(import.meta.url).resolve('@katana-ui/react')), '../src/theme/lcd.css'),
      'utf8',
    )
    for (const [tone, token] of [
      ['up', '--k-tone-up-foreground'],
      ['down', '--k-tone-down-foreground'],
      ['accent', '--accent'],
      ['warn', '--k-status-warn-foreground'],
    ])
      expect(css).toContain(`.k-lcd.tone-${tone} .v {\n  color: var(${token});\n}`)
  })

  it('没有卡头时读屏名字是「指标读数」', () => {
    const html = render(<HudCard hud={card('top-right')} />)
    expect(html).toContain('aria-label="指标读数"')
    expect(html).not.toContain('kc-hud-title')
  })

  it('同一个角的卡按指标的先后排；没有卡、空卡、别的角的不进来', () => {
    const studies = [
      readout('a', card('top-right', 'A')),
      readout('b', null),
      readout('c', card('bottom-left', 'C')),
      readout('d', { anchor: 'top-right', tiles: [] }),
      readout('e', card('top-right', 'E')),
    ]
    expect(hudCards(studies, 'top-right').map((item) => item.id)).toEqual(['a', 'e'])
    const html = render(<HudStack studies={studies} anchor="top-right" />)
    expect(html.indexOf('>A<')).toBeLessThan(html.indexOf('>E<'))
    expect(html).toContain('class="kc-hud-stack is-top-right"')
    expect(render(<HudStack studies={studies} anchor="top-left" />)).toBe('')
  })

  it('主图上的一层让开价格轴，左上角不归它管（排在图例里）；主图收起时不画', () => {
    const studies = [readout('a', card('top-right', 'A')), readout('b', card('top-left', 'B'))]
    const html = render(<ChartHud studies={studies} pane={pane} last />)
    expect(html).toContain(
      'class="kc-hud-layer is-last" style="top:0;height:300px;left:0;right:60px;--hud-layer-top:0px"',
    )
    expect(html).toContain('is-top-right')
    expect(html).not.toContain('>B<')
    expect(render(<ChartHud studies={[studies[1]]} pane={pane} last />)).toBe('')
    expect(render(<ChartHud studies={studies} pane={{ ...pane, collapsed: true }} last />)).toBe('')
  })

  it('切到英文时无卡头的读屏名字跟着换', async () => {
    await activateLocale('en')
    try {
      expect(render(<HudCard hud={card('top-right')} />)).toContain('aria-label="Indicator readout"')
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
