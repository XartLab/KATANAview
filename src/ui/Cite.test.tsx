// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { formatDateTime } from '../time/format'
import { Cite, CitePanel, type Source } from './Cite'

const render = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

beforeAll(() => activateLocale('zh-CN'))

const AS_OF = Date.UTC(2026, 9, 22, 7, 0)
const AVAILABLE = Date.UTC(2026, 9, 22, 7, 30)
const official: Source = {
  kind: 'dataset',
  id: 'cn.limitUp',
  name: '涨停池',
  provider: '交易所',
  official: true,
  asOf: AS_OF,
  availableAt: AVAILABLE,
  fields: ['symbol', 'pct'],
}
const unofficial: Source = { ...official, id: 'cn.ladder', name: '连板梯队', provider: '东方财富', official: false }
const external: Source = { kind: 'external', id: '新闻', name: '某财经早报' }
const fn: Source = { kind: 'function', id: 'stats', name: 'stats' }

describe('Cite 来源角标', () => {
  it('官方数据集：药丸写来源名，前面一盏绿灯', () => {
    const html = render(<Cite sources={[official]} />)
    expect(html).toContain('class="k-cite"')
    expect(html).toContain('>涨停池</span>')
    expect(html).toContain('k-led ok sm')
    expect(html).toContain('aria-label="来源：涨停池"')
    expect(html).not.toContain('k-cite-more')
  })

  it('非官方数据集：琥珀灯', () => {
    const html = render(<Cite sources={[unofficial]} />)
    expect(html).toContain('k-led warn sm')
    expect(html).not.toContain('k-led ok')
  })

  it('external：底色区分、前面是「外」字标，没有灯', () => {
    const html = render(<Cite sources={[external]} />)
    expect(html).toContain('k-cite is-external')
    expect(html).toContain('class="k-cite-ext" role="img" aria-label="外部来源">外</span>')
    expect(html).not.toContain('k-led')
    expect(html).toContain('aria-label="外部来源：某财经早报"')
  })

  it('function：没有灯也没有外字标', () => {
    const html = render(<Cite sources={[fn]} />)
    expect(html).toContain('>stats</span>')
    expect(html).not.toContain('k-led')
    expect(html).not.toContain('k-cite-ext')
  })

  it('多个来源：写第一个的名字加 +N，读屏读全部', () => {
    const html = render(<Cite sources={[official, unofficial, external]} />)
    expect(html).toContain('>涨停池</span>')
    expect(html).toContain('<span class="k-cite-more">+2</span>')
    expect(html).toContain('aria-label="来源：涨停池、连板梯队、某财经早报"')
  })

  it('没有来源：什么都不画', () => {
    expect(render(<Cite sources={[]} />)).toBe('')
  })
})

describe('Cite 弹层内容', () => {
  it('数据集：来源名、提供方、官方与否，两行时间，字段，打开原表', () => {
    const html = render(<CitePanel sources={[official]} onOpen={() => {}} />)
    expect(html).toContain('涨停池')
    expect(html).toContain('交易所')
    expect(html).toContain('官方')
    expect(html).toContain(formatDateTime(AS_OF))
    expect(html).toContain(formatDateTime(AVAILABLE))
    expect(html).toContain('数据时点')
    expect(html).toContain('可得时点')
    expect(html).toContain('<li>symbol</li><li>pct</li>')
    expect(html).toContain('打开原表')
  })

  it('非官方写「非官方」', () => {
    expect(render(<CitePanel sources={[unofficial]} />)).toContain('非官方')
  })

  it('external 没有「打开原表」，也没有时间，写明不是平台数据', () => {
    const html = render(<CitePanel sources={[external]} onOpen={() => {}} />)
    expect(html).not.toContain('打开原表')
    expect(html).not.toContain('数据时点')
    expect(html).toContain('不是平台数据')
  })

  it('调用方没给 onOpen：不画动作', () => {
    expect(render(<CitePanel sources={[official]} />)).not.toContain('打开原表')
  })

  it('字段太多：列前若干个，其余写「等 N 个」', () => {
    const many = { ...official, fields: Array.from({ length: 20 }, (_, i) => `f${i}`) }
    const html = render(<CitePanel sources={[many]} />)
    expect(html).toContain('<li>f11</li>')
    expect(html).not.toContain('<li>f12</li>')
    expect(html).toContain('等 8 个')
  })

  it('不渲染任何链接', () => {
    const html = render(<CitePanel sources={[official, external]} onOpen={() => {}} />)
    expect(html).not.toContain('<a ')
    expect(html).not.toContain('href')
  })
})
