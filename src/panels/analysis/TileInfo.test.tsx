// SPDX-License-Identifier: AGPL-3.0-only
// 看板没有来源行以后（#3124），取数出了什么事只剩格头这一处说：没取到、备用来源要有字，表不全要变色并念得出来。
import { msg } from '@lingui/core/macro'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { FetchFreshness } from '../../analysis/fetching'
import { activateLocale, i18n } from '../../i18n/i18n'
import { TileInfo } from './TileInfo'

beforeAll(() => activateLocale('zh-CN'))

const fresh = (over: Partial<FetchFreshness>): FetchFreshness => ({
  name: 'cn.indices',
  dataset: 'cn.indices',
  source: null,
  since: null,
  session: 'always',
  lastSuccessAt: 1000,
  lastErrorAt: null,
  lastError: null,
  periodMs: 60_000,
  origin: { provider: 'tencent', fallback: null, incomplete: null },
  ...over,
})
const render = (over: Partial<FetchFreshness>) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <TileInfo name="涨停明细" note="" queries={[fresh(over)]} />
    </I18nProvider>,
  )

describe('格头的 ⓘ', () => {
  it('都好：只有图标，没有警示', () => {
    expect(render({})).not.toContain('data-trouble')
  })
  it('没取到、用了备用来源：格头直接写出来', () => {
    expect(render({ lastErrorAt: 2000, lastError: msg`连不上` })).toMatch(/data-trouble="error".*<span>没取到<\/span>/)
    const fallback = { provider: 'eastmoney', fallback: 'x', incomplete: null }
    expect(render({ origin: fallback })).toMatch(/data-trouble="fallback".*<span>备用来源<\/span>/)
  })
  it('那天本来就没有：不当故障报，只变色', () => {
    const html = render({ lastErrorAt: 2000, lastError: msg`没有存档`, absent: true })
    expect(html).toContain('data-trouble="absent"')
    expect(html).not.toContain('没取到')
  })
  it('表不全：变色，念得出来', () => {
    const incomplete = { provider: 'eastmoney', fallback: null, incomplete: 'x' }
    const html = render({ origin: incomplete })
    expect(html).toContain('data-trouble="incomplete"')
    expect(html).toContain('aria-label="「涨停明细」的说明：数据不全"')
  })
})
