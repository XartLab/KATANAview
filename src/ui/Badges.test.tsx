// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { Badges } from './Badges'

const render = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

afterEach(async () => {
  await activateLocale('zh-CN')
})

describe('Badges 品种名后的徽标', () => {
  it('科创板：一个「科」，名字与悬停都是全称和幅度', () => {
    const html = render(<Badges instrument={{ board: 'star' }} />)
    const badge = html.match(/<span[^>]+>科<\/span>/g)
    expect(badge).toHaveLength(1)
    for (const attribute of ['role="img"', 'aria-label="科创板：涨跌幅 20%"', 'title="科创板：涨跌幅 20%"'])
      expect(badge![0]).toContain(attribute)
  })

  it('创业板 ST：创、ST 两个，ST 没有幅度只写全称', () => {
    const html = render(<Badges instrument={{ board: 'chinext', flags: ['st'] }} />)
    expect(html).toContain('aria-label="创业板：涨跌幅 20%"')
    const badge = html.match(/<span[^>]+>ST<\/span>/)?.[0]
    expect(badge).toContain('title="风险警示"')
    expect(badge).toContain('aria-label="风险警示"')
  })

  it('北交所写 30%', () => {
    expect(render(<Badges instrument={{ board: 'bse' }} />)).toContain('北交所：涨跌幅 30%')
  })

  it('主板、没有板块的品种、没有品种：什么都不画', () => {
    expect(render(<Badges instrument={{ board: 'main' }} />)).toBe('')
    expect(render(<Badges instrument={{}} />)).toBe('')
    expect(render(<Badges instrument={null} />)).toBe('')
  })

  it('切英文后全称是英文', async () => {
    await activateLocale('en')
    expect(render(<Badges instrument={{ board: 'star' }} />)).toContain('aria-label="STAR Market: price limit 20%"')
  })
})
