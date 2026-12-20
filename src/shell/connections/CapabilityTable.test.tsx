// SPDX-License-Identifier: AGPL-3.0-only
// 连接详情里的能力与一致性检查表（#2258）：每个 schema 一行，写来源、轮询间隔、历史与实时各自过没过；没核对的事列出来。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { CustomSourceSummary } from '../../connections/sources/custom-sources'
import { activateLocale, i18n } from '../../i18n/i18n'
import { CapabilityTable } from './CapabilityTable'

beforeAll(() => activateLocale('zh-CN'))

const SOURCE: CustomSourceSummary = {
  id: 'demo',
  name: 'Demo',
  text: '',
  datasets: [],
  auth: 'none',
  tokenStored: false,
  venue: 'DEMOEX',
  schemas: [
    { schema: 'ohlcv-1m', history: true, file: null, poll: 5 },
    { schema: 'trades', history: true, file: 'dbn', poll: null },
  ],
  admission: {
    ok: false,
    at: 1,
    schemas: [
      { schema: 'ohlcv-1m', mode: 'history', ok: true },
      { schema: 'ohlcv-1m', mode: 'live', ok: false },
      { schema: 'trades', mode: 'history', ok: true },
    ],
    failures: [],
    notes: ['ohlcv-1m 实时：订阅后没有新的记录'],
  },
}

const cellsOf = (html: string) =>
  [...html.matchAll(/<tr><th[^>]*scope="row">([^<]*)<\/th>(.*?)<\/tr>/g)].map((match) => [
    match[1],
    ...[...match[2]!.matchAll(/<td>([^<]*)<\/td>/g)].map((cell) => cell[1]),
  ])

describe('能力与一致性检查表', () => {
  it('每个 schema 一行：来源、实时（轮询间隔或无）、历史检查、实时检查（没有轮询的是横线）', () => {
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <CapabilityTable source={SOURCE} />
      </I18nProvider>,
    )
    expect(cellsOf(html)).toEqual([
      ['ohlcv-1m', 'HTTP', '轮询，间隔 5 秒', '通过', '不合格'],
      ['trades', '本地文件（dbn）', '无', '通过', '—'],
    ])
    expect(html).toContain('ohlcv-1m 实时：订阅后没有新的记录')
  })

  it('没有存下的检查结果：检查列是横线，不写「通过」', () => {
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <CapabilityTable source={{ ...SOURCE, admission: null }} />
      </I18nProvider>,
    )
    expect(cellsOf(html)[0]).toEqual(['ohlcv-1m', 'HTTP', '轮询，间隔 5 秒', '—', '—'])
  })
})
