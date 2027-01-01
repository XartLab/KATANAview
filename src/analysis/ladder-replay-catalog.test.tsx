// SPDX-License-Identifier: AGPL-3.0-only
// 涨停池没到、没取到，炸板池却有票：不许画成「0 只封住、封板率 0%」。
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { unavailable } from './format'
import { createLadderReplayComponents } from './ladder-replay-catalog'

vi.mock('@a2ui/react/v0_9', async (load) => ({
  ...(await load<object>()),
  createComponentImplementation: (api: { name: string }, Render: unknown) => ({ name: api.name, Render }),
}))

beforeAll(() => activateLocale('zh-CN'))

type Piece = { name: string; Render: (input: { props: Record<string, unknown> }) => ReactNode }

const sealedAt = Date.parse('2026-12-31T09:40:00+08:00')
const table = (name: string) => ({
  rows: [{ symbol: '600001.XSHG', name, firstSealedAt: sealedAt, lastSealedAt: sealedAt, streak: 1, openCount: 1 }],
  asOf: Date.parse('2026-12-31T15:00:00+08:00'),
})

const render = (component: string, ladder: unknown): string => {
  const pieces = createLadderReplayComponents({
    source: () => null,
    link: () => {},
    dataset: () => null,
  } as never) as unknown as readonly Piece[]
  const { Render } = pieces.find((piece) => piece.name === component)!
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <Render props={{ ladder, broken: table('炸开的票'), changes: { rows: [] }, reasons: { rows: [] } }} />
    </I18nProvider>,
  )
}

describe.each(['LadderReplay', 'Mainline'])('%s：涨停池不在', (component) => {
  it('没到：只写正在读取', () => {
    const html = render(component, undefined)
    expect(html).toContain('正在读取')
    expect(html).not.toMatch(/封板率|还没有主线|只封住/)
  })
  it('没取到：写原因，不写 0', () => {
    const html = render(component, unavailable('上游超时'))
    expect(html).toContain('上游超时')
    expect(html).not.toMatch(/封板率|还没有主线|只封住/)
  })
  it('到了：照常画', () => {
    expect(render(component, table('封住的票'))).not.toMatch(/正在读取|上游超时/)
  })
})
