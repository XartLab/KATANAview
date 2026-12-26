// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { Problem } from '../../i18n/problem'
import { PulseLack } from './PulseLack'

beforeAll(() => activateLocale('zh-CN'))
const html = (reason: string | Problem) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PulseLack reason={reason} readings={{ broken: 15, sealRate: 0.62, turnover: null }} />
    </I18nProvider>,
  )

describe('涨跌家数取不到时的报头（#3124）', () => {
  it('写一句人话和多久再试，服务的原话只在悬停里；没有的数不占位置', () => {
    const [sub, seconds] = ['push2delay 上游回了 502', 60]
    const out = html(msg`${sub}，${seconds} 秒后重试`)
    expect(out).toContain('涨跌家数暂时取不到，60 秒后再试')
    expect(out).toMatch(/title="push2delay 上游回了 502[^"]*"/)
    expect(out.replaceAll(/title="[^"]*"/g, '')).not.toContain('502')
    expect(out).toContain('62%')
    expect(out).not.toContain('两市成交额')
  })
  it('本来就没有这天的：不说会再试', () => {
    expect(html('2026-12-26 不是交易日')).toContain('没有这天的涨跌家数')
  })
})
