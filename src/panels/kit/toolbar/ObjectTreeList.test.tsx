// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import type { ChartObjectRow } from '../drawing/chart-objects'
import { ObjectTreeList } from './ObjectTreeList'

const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

beforeAll(() => activateLocale('zh-CN'))

const drawing = (id: string, group?: string): ChartObjectRow => ({
  id,
  section: 'drawing',
  name: `线 ${id}`,
  hidden: false,
  locked: false,
  ...(group ? { group } : {}),
})

describe('对象树的绘图分组（#896）', () => {
  it('组在第一个组员的位置出现一次，组员排在组名下面；不在组里的照旧一行一个', () => {
    const groups = {
      select: vi.fn(),
      patch: vi.fn(),
      remove: vi.fn(),
      rename: vi.fn(),
      dissolve: vi.fn(),
      canRemove: () => true,
    }
    const html = renderToStaticMarkup(
      <ObjectTreeList
        selectedIds={['a']}
        rows={[drawing('a'), drawing('b', '突破'), drawing('c'), drawing('d', '突破')]}
        onHidden={() => {}}
        onLocked={() => {}}
        onRemove={() => {}}
        onSelect={() => {}}
        groups={groups}
      />,
    )
    const order = [...html.matchAll(/data-(object|group)="([^"]+)"/g)].map((match) => `${match[1]}:${match[2]}`)
    expect(order).toEqual(['object:a', 'group:突破', 'object:b', 'object:d', 'object:c'])
    expect(html).toContain('aria-label="分组 突破"')
    expect(html).toContain('解散分组')
    expect(html).toContain('aria-label="主图"')
    expect(html).toContain('data-slot="collapsible-trigger"')
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('搜索对象')
    expect(html).not.toContain('图上没有指标')
    expect(html).not.toContain('aria-label="指标"')
  })
})
