// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { I18nProvider } from '@lingui/react'
import { activateLocale, i18n } from '../../../i18n/i18n'
import { DrawingRail } from './drawing-rail/DrawingRail'
import type { DrawingRailProps } from './drawing-rail/rail-contract'

beforeAll(() => activateLocale('zh-CN'))

it('收起后留一个能再打开的键', () => {
  const props: Pick<DrawingRailProps, 'groups' | 'state'> = {
    groups: [],
    state: { collapsed: true, favorites: [] } as never,
  }
  const html = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <DrawingRail {...(props as DrawingRailProps)} />
    </I18nProvider>,
  )
  expect(html).toContain('aria-label="展开绘图栏"')
  expect(html).not.toContain('kc-drawing-rail')
})
