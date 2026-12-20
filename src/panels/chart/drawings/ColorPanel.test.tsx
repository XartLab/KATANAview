// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import { PanelHostContext, type PanelHost, type Prefs } from '../../kit/host'
import { ColorPanel } from './ColorPanel'
import { ColorPopover } from './ColorPopover'
import { COLOR_ROWS } from './drawing-palette'
import { LineEndSelect } from './LineEndSelect'
import { StylePopover } from './StylePopover'
import { WidthPopover } from './WidthPopover'

// 颜色面板与样式弹层的结构（色块的数量与名字、选中项、自定义颜色、可选的几节）；点击与取色的行为在 e2e/chart-drawings.spec.ts 里测。

beforeAll(async () => {
  await activateLocale('zh-CN')
})

function host(customColors: string[] = []) {
  const store = createStore({ prefs: { drawingTools: { customColors } } as Prefs, workspace: { workspaces: [] } })
  return { store } as unknown as PanelHost
}
const render = (node: React.ReactNode, customColors?: string[]) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PanelHostContext value={host(customColors)}>{node}</PanelHostContext>
    </I18nProvider>,
  )

describe('颜色面板', () => {
  it('八行十列的色块，一行自定义（只有「+」），再是不透明度', () => {
    const html = render(<ColorPanel value="#2962FF" onChange={() => {}} />)
    expect(COLOR_ROWS).toHaveLength(8)
    const swatches = [
      ...html.matchAll(
        /class="kc-cp-swatch"[^>]*aria-label="(#[0-9A-F]{6})"|aria-label="(#[0-9A-F]{6})"[^>]*class="kc-cp-swatch"/g,
      ),
    ]
    expect(swatches).toHaveLength(80)
    expect(html).toContain('aria-label="添加自定义颜色"')
    expect(html).toContain('不透明度')
    expect(html).not.toContain('粗细')
  })

  it('当前色的色块按下（只比十六进制，不管透明度）', () => {
    const html = render(<ColorPanel value="rgba(41, 98, 255, 0.5)" onChange={() => {}} />)
    const pressed = [...html.matchAll(/aria-label="(#[0-9A-F]{6})"[^>]*aria-pressed="true"/g)].map((match) => match[1])
    expect(pressed).toEqual(['#2962FF'])
  })

  it('颜色不一致（空串）时没有色块按下', () => {
    expect(render(<ColorPanel value="" onChange={() => {}} />)).not.toContain('aria-pressed="true"')
  })

  it('自定义颜色排在调色板后面，也能按下', () => {
    const html = render(<ColorPanel value="#123456" onChange={() => {}} />, ['#123456'])
    expect(html).toContain('aria-label="#123456" aria-pressed="true"')
  })

  it('noOpacity 去掉不透明度一节；给了粗细、线型才画那两节', () => {
    const plain = render(<ColorPanel value="#2962FF" onChange={() => {}} noOpacity />)
    expect(plain).not.toContain('不透明度')
    const full = render(
      <ColorPanel
        value="#2962FF"
        onChange={() => {}}
        thickness={2}
        onThickness={() => {}}
        lineStyle="dashed"
        onLineStyle={() => {}}
      />,
    )
    expect(full).toContain('aria-label="粗细"')
    expect(full).toMatch(/aria-checked="true"[^>]*aria-label="2px"|aria-label="2px"[^>]*aria-checked="true"/)
    expect(full).toMatch(/aria-label="虚线"/)
  })
})

describe('样式弹层的触发件', () => {
  it('颜色、线宽、线型、线端各有名字，弹层关着时不画内容', () => {
    const html = render(
      <>
        <ColorPopover value="#2962FF" onChange={() => {}} label="线条颜色">
          色
        </ColorPopover>
        <WidthPopover value={2} onPick={() => {}}>
          宽
        </WidthPopover>
        <StylePopover value="solid" onPick={() => {}}>
          型
        </StylePopover>
        <LineEndSelect side="right" value={1} onChange={() => {}} />
      </>,
    )
    for (const name of ['线条颜色', '线宽', '线型', '右端']) expect(html).toContain(`aria-label="${name}"`)
    expect(html).not.toContain('kc-cp-swatch')
  })
})
