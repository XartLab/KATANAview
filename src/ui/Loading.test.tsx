// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { Loading } from './Loading'
import { OrbitLoadingBoundary } from './OrbitLoadingBoundary'
import { OrbitLoadingView } from './OrbitLoadingView'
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
    expect(renderToStaticMarkup(<OrbitLoadingBoundary fill>内容</OrbitLoadingBoundary>)).toContain('is-fill')
  })
  it('等待时用组件库的圆形加载，数据到达后卸载', () => {
    expect(renderToStaticMarkup(<Loading phase="slow" />)).toContain('data-slot="motion-loader"')
    expect(renderToStaticMarkup(<Loading pending={false}>内容</Loading>)).not.toContain('motion-loader')
  })
})

// 画法按所处的一段（#1234）：计时在 loading-gate.test.ts，这里看每一段画了什么；点重试用 e2e/analysis.spec.ts 的真实点击。
const view = (
  phase: 'loading' | 'slow' | 'timeout' | null,
  extra: Partial<Parameters<typeof OrbitLoadingView>[0]> = {},
) =>
  renderToStaticMarkup(
    <OrbitLoadingView
      phase={phase}
      what="涨停池"
      source="本机服务"
      rows={3}
      measured={false}
      fill={false}
      {...extra}
    />,
  )

describe('LoadingView', () => {
  it('没到 500ms：什么也不画；撑满时只留一个空的行区给量高度', () => {
    expect(view(null)).toBe('')
    const filled = view(null, { fill: true })
    expect(filled).toContain('k-loading-area')
    expect(filled).not.toContain('k-loading-line')
    expect(filled).not.toContain('k-loading-caption')
  })
  it('出骨架：caption「加载 数据集名 · 来源」，LED on（小灯，不是 warn），骨架在', () => {
    const html = view('loading')
    expect(html).toContain('加载 涨停池 · 本机服务')
    expect(html).toMatch(/k-led on sm|k-led on/)
    expect(html).not.toContain('k-led warn')
    expect(html).toContain('k-loading-line')
    expect(html).not.toContain('k-loading-bar')
  })
  it('拿不到来源就省掉「 · 来源」', () => {
    const html = view('loading', { source: null })
    expect(html).toContain('加载 涨停池<')
    expect(view('slow', { source: null })).toContain('仍在加载<')
  })
  it('2s：caption 换成「仍在加载 · 来源」，LED 与骨架不变', () => {
    const html = view('slow')
    expect(html).toContain('仍在加载 · 本机服务')
    expect(html).not.toContain('加载 涨停池')
    expect(html).toContain('k-led on')
    expect(html).toContain('k-loading-line')
  })
  it('10s：琥珀条（LED warn、「点重试 · 来源 10 秒无回应」、重试按钮），骨架还在', () => {
    const html = view('timeout', { onRetry: () => {} })
    expect(html).toContain('k-loading-bar')
    expect(html).toContain('k-led warn')
    expect(html).toContain('点重试 · 本机服务 10 秒无回应')
    expect(html).toContain('重试</button>')
    expect(html).toContain('is-timeout')
    expect(html).toContain('k-loading-line')
    expect(html).not.toContain('k-loading-caption')
  })
  it('10s 没有来源：「点重试 · 10 秒无回应」；没给 onRetry 就没有按钮', () => {
    const html = view('timeout', { source: null })
    expect(html).toContain('点重试 · 10 秒无回应')
    expect(html).not.toContain('<button')
  })
  it('真表头在 caption 与行区之间；骨架按给的行数画，量出来的行数按行高排', () => {
    const html = view('loading', { header: <table className="head" />, rows: 7, measured: true, fill: true })
    expect(html.indexOf('k-loading-caption')).toBeLessThan(html.indexOf('class="head"'))
    expect(html.indexOf('class="head"')).toBeLessThan(html.indexOf('k-loading-area'))
    expect([...html.matchAll(/k-loading-line/g)]).toHaveLength(7)
    expect(html).toContain('is-rows')
  })
  it('点重试调用 onRetry', () => {
    let tree: ReactElement | null = null
    let retried = 0
    function Probe() {
      // 直接调用 LoadingView 取它返回的元素树（它的 hook 在 Probe 的渲染里跑），再找重试按钮点一下。
      // 应用里的 LoadingView 只补文字、返回包里的 LoadingView 元素（#1860）：再把那个元素的函数调一次，取到真正画出来的树。
      const outer = OrbitLoadingView({
        phase: 'timeout',
        what: '涨停池',
        source: '本机服务',
        rows: 3,
        measured: false,
        fill: false,
        onRetry: () => {
          retried += 1
        },
      }) as ReactElement<Record<string, unknown>>
      tree = (outer.type as (props: Record<string, unknown>) => ReactElement)(outer.props)
      return null
    }
    renderToStaticMarkup(<Probe />)
    const find = (node: unknown): { onClick?: () => void } | null => {
      if (Array.isArray(node)) return node.map(find).find(Boolean) ?? null
      if (typeof node !== 'object' || node === null || !('props' in node)) return null
      const element = node as ReactElement<{ children?: unknown; onClick?: () => void }>
      if (typeof element.props.onClick === 'function') return element.props
      return find(element.props.children)
    }
    find(tree)?.onClick?.()
    expect(retried).toBe(1)
  })
})

describe('晚到的数据', () => {
  it('Loading 一旦不再 pending，错误态（琥珀条）就不在，内容直接出现', () => {
    const html = renderToStaticMarkup(
      <Loading pending={false} what="涨停池" source="本机服务" onRetry={() => {}}>
        <p>表</p>
      </Loading>,
    )
    expect(html).toContain('<p>表</p>')
    expect(html).not.toContain('k-loading-bar')
    expect(html).not.toContain('k-loading-wait')
  })
})
