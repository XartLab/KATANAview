// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { catalogItem } from '../catalog'
import { resolveSettings } from '../kit/config'
import type { PanelAction, PanelContext } from '../kit/types'
import { isBuilt, specFor } from '../registry'
import { HelpBody } from './HelpBody'
import { helpSpec } from './spec'

const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const fakeCtx = (settings: Record<string, string> = {}) => {
  const actions: PanelAction[] = []
  const ctx = {
    instance: { id: 'help-1' },
    settings: resolveSettings(helpSpec, settings),
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return { ok: true }
    },
  } as unknown as PanelContext
  return { ctx, actions }
}

describe('帮助面板的契约', () => {
  it('目录「工具」组里有「帮助」，已登记', () => {
    expect(catalogItem('help')).toMatchObject({ name: '帮助', source: 'KATANA' })
    expect(isBuilt('help')).toBe(true)
    expect(specFor('help')).toBe(helpSpec)
  })

  it('状态只有 doc、anchor 两项，默认是目录页；不进设置页', () => {
    expect(resolveSettings(helpSpec, {})).toEqual({ doc: '', anchor: '' })
    expect(helpSpec.tabs).toEqual([])
  })

  it('目录工具点了回到目录页：先清锚点再清文档', () => {
    const { ctx, actions } = fakeCtx({ doc: 'screener', anchor: 'x' })
    const tool = helpSpec.tools!.find((item) => item.id === 'directory')!
    expect(renderToStaticMarkup(<>{tool.render(ctx)}</>)).toContain('目录')
    ;(
      (tool.render(ctx) as { props: { onClick: () => void } }).props as {
        onClick: () => void
      }
    ).onClick()
    expect(actions).toEqual([
      { type: 'set', key: 'anchor', value: '' },
      { type: 'set', key: 'doc', value: '' },
    ])
  })

  it('界面文案跟着语言：英文下是 Help 的说法', async () => {
    const { ctx } = fakeCtx({ doc: 'nope' })
    try {
      await activateLocale('en')
      expect(renderToStaticMarkup(<HelpBody ctx={ctx} />)).toContain('Back to contents')
      expect(helpSpec.tools![0].label).toBe('Contents')
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('指到没打包的文档时写「没有这篇文档」，不画假内容', () => {
    const { ctx } = fakeCtx({ doc: 'nope' })
    const html = renderToStaticMarkup(<HelpBody ctx={ctx} />)
    expect(html).toContain('没有这篇文档')
    expect(html).toContain('回到目录')
  })
})
