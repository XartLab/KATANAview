// SPDX-License-Identifier: AGPL-3.0-only
// 几张表里哪一张停住，件上都要写「停在几点 · 原因」（决策记录 0037、#3124）：接线漏一张，旧数就会冒充新数。
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { createBoardDensityComponents } from './board-density-catalog'
import { unavailable } from './format'

// A2UI 的画面要在 effect 里才画出来，静态渲染是空的：只把「注册一个件」换成原样交回，渲染的还是目录里写的那个函数。
vi.mock('@a2ui/react/v0_9', async (load) => ({
  ...(await load<object>()),
  createComponentImplementation: (api: { name: string }, Render: unknown) => ({ name: api.name, Render }),
}))

beforeAll(() => activateLocale('zh-CN'))

type Piece = { name: string; Render: (input: { props: Record<string, unknown> }) => ReactNode }

const sealedAt = Date.parse('2026-12-25T09:40:00+08:00')
const row = { symbol: '600001.XSHG', name: '票甲', firstSealedAt: sealedAt, reasons: '机器人', streak: 1 }
const table = (stale: boolean) => ({
  rows: [row],
  asOf: sealedAt,
  ...(stale ? { stale: { at: sealedAt, reason: { id: 'x', message: '上游超时' } } } : {}),
})

const render = (component: string, keys: readonly string[], stale: string | null): string => {
  const pieces = createBoardDensityComponents({
    source: () => null,
    link: () => {},
    dataset: () => null,
  }) as unknown as readonly Piece[]
  const { Render } = pieces.find((piece) => piece.name === component)!
  const props = Object.fromEntries(keys.map((key) => [key, table(key === stale)]))
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <Render props={props} />
    </I18nProvider>,
  )
}

describe.each([
  ['MarketHead', ['indices', 'breadth', 'sentiment', 'history', 'intraday']],
  ['ThemeLanes', ['reasons', 'limitUp', 'matrix']],
  ['SealOutcome', ['prev', 'limitUp', 'broken', 'limitDown']],
])('%s', (component, keys) => {
  it('都好时不写', () => {
    const html = render(component, keys, null)
    expect(html).toContain('data-testid')
    expect(html).not.toContain('kc-stale-note')
  })
  it.each(keys)('%s 停住时写停在几点', (key) => {
    expect(render(component, keys, key)).toMatch(/kc-stale-note.*停在 .*上游超时/)
  })
})

describe('MarketHead 没有数', () => {
  const keys = ['indices', 'breadth', 'sentiment', 'history', 'intraday']
  const headWith = (value: unknown) => {
    const pieces = createBoardDensityComponents({
      source: () => null,
      link: () => {},
      dataset: () => null,
    }) as unknown as readonly Piece[]
    const { Render } = pieces.find((piece) => piece.name === 'MarketHead')!
    return renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <Render props={Object.fromEntries(keys.map((key) => [key, value]))} />
      </I18nProvider>,
    )
  }
  it('表取到了一行也没有、或带着原因：下面说一次为什么', () => {
    expect(headWith({ rows: [] }).match(/kc-mh-note">没有数据</g)).toHaveLength(1)
    expect(headWith(unavailable('没有连接 A 股数据'))).toContain('kc-mh-note">没有连接 A 股数据<')
  })
  it('数还在路上不写', () => {
    expect(headWith(undefined)).not.toContain('kc-mh-note')
  })
})
