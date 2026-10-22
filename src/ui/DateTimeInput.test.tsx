// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { DateTimeInput } from './DateTimeInput'

// 日期时间输入（#368）：不管浏览器语言，写成 年-月-日 与 24 小时制；没填是 年-月-日 / ––:–– 的占位。

const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const text = (html: string) => html.replace(/<[^>]+>/g, '')
const noop = () => {}

describe('日期时间输入', () => {
  it('日期写成 YYYY-MM-DD，时刻 HH:mm，带秒时 HH:mm:ss', () => {
    expect(text(renderToStaticMarkup(<DateTimeInput label="转到" date="2026-01-05" onDate={noop} />))).toBe(
      '2026-01-05',
    )
    const both = renderToStaticMarkup(
      <DateTimeInput label="转到" date="2026-01-05" onDate={noop} time="09:05" onTime={noop} />,
    )
    expect(text(both)).toBe('2026-01-0509:05')
    const seconds = renderToStaticMarkup(
      <DateTimeInput label="成交" date="2026-01-05" onDate={noop} time="09:05:07" onTime={noop} seconds />,
    )
    expect(text(seconds)).toBe('2026-01-0509:05:07')
  })

  it('没填时是占位；读屏名是「<label>的日期」「<label>的时刻」，日历按钮是「选<label>的日期」', () => {
    const html = renderToStaticMarkup(<DateTimeInput label="起" date="" onDate={noop} time="" onTime={noop} />)
    expect(text(html)).toBe('年-月-日––:––')
    expect(html).toContain('aria-label="起的日期"')
    expect(html).toContain('aria-label="起的时刻"')
    expect(html).toContain('aria-label="选起的日期"')
  })

  it('英文界面：格式照旧是 年-月-日，读屏名与占位写英文', async () => {
    try {
      await activateLocale('en')
      const html = renderToStaticMarkup(<DateTimeInput label="From" date="" onDate={noop} time="" onTime={noop} />)
      expect(text(html)).toBe('yyyy-mm-dd––:––')
      expect(html).toContain('aria-label="From date"')
      expect(html).toContain('aria-label="From time"')
      expect(html).toContain('aria-label="Pick From date"')
      expect(text(renderToStaticMarkup(<DateTimeInput label="Go" date="2026-01-05" onDate={noop} />))).toBe(
        '2026-01-05',
      )
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
