// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { Loading } from './Loading'
import { LoadingBoundary } from './LoadingBoundary'
import { LoadingSkeleton } from './LoadingSkeleton'

const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

beforeAll(() => activateLocale('zh-CN'))

// 结构：骨架的角色、读屏文字、行宽；内容没等过就不带揭示的类。计时与揭示的时机在 loading-gate.test.ts 与 e2e/analysis.spec.ts。

describe('LoadingSkeleton', () => {
  it('role=status、aria-busy，读屏读 label，三行宽度 40/100/70，高 12px 的块由样式给', () => {
    const html = renderToStaticMarkup(<LoadingSkeleton label="正在载入分析组件" lines={3} />)
    expect(html).toContain('role="status"')
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('正在载入分析组件')
    expect([...html.matchAll(/width:(\d+)%/g)].map((match) => match[1])).toEqual(['40', '100', '70'])
  })
})

describe('Loading', () => {
  it('没在等：内容直接出现，不带揭示', () => {
    const html = renderToStaticMarkup(
      <Loading pending={false}>
        <p>表</p>
      </Loading>,
    )
    expect(html).toContain('<p>表</p>')
    expect(html).not.toContain('is-reveal')
  })
  it('在等：刚开始不出骨架，内容也不挂载', () => {
    const html = renderToStaticMarkup(
      <Loading pending>
        <p>表</p>
      </Loading>,
    )
    expect(html).toBe('')
  })
  it('不给 label 时读屏读默认的「正在载入」', () => {
    expect(renderToStaticMarkup(<LoadingSkeleton lines={3} />)).toContain('正在载入')
    expect(renderToStaticMarkup(<LoadingSkeleton label="X" lines={3} />)).not.toContain('正在载入')
  })
  it('fill 给撑满父级的类', () => {
    expect(renderToStaticMarkup(<LoadingBoundary fill>内容</LoadingBoundary>)).toContain('is-fill')
  })
})
