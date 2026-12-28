// SPDX-License-Identifier: AGPL-3.0-only
import { unavailable } from './format'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../i18n/i18n'
import { formatDateTime } from '../time/format'
import type { AnalysisDefinition } from './definition'
import { RawDataView } from './RawDataView'
import { createRawLog } from './raw-log'

// 原数一栏（#660）：来源、数据时点、原单位的表头；取不到写原因；最后列出读数从哪来。

const NOW = Date.UTC(2026, 9, 22, 7, 30)
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const definition = {
  name: 't',
  components: [
    { id: 'root', component: 'Column', children: ['a'] },
    { id: 'a', component: 'Stat', label: '涨停数', value: { '@call': 'query', args: { dataset: 'cn.sentiment' } } },
  ],
} as unknown as AnalysisDefinition
const render = (log: ReturnType<typeof createRawLog>) =>
  text(
    renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <RawDataView log={log} definition={definition} />
      </I18nProvider>,
    ),
  )

describe('原数一栏', () => {
  it('数据集的一条：名字、来源（备源写口径差）、数据时点、原单位的表头与原样的值', () => {
    const log = createRawLog()
    log
      .record(
        'query',
        { dataset: 'cn.sentiment', params: { count: 1 } },
        {
          name: '市场情绪',
          fields: [
            { name: 'time', label: '时间', type: 'time', role: 'time' },
            { name: 'upPercent', label: '上涨占比', type: 'number', unit: '%', role: 'percent' },
          ],
        },
      )
      .set({
        source: { provider: 'eastmoney', fallback: true, difference: '口径不同' },
        asOf: NOW,
        availableAt: NOW + 60_000,
        rows: [{ time: NOW, upPercent: 61.5 }],
      })
    const out = render(log)
    expect(out).toContain('市场情绪 · cn.sentiment')
    expect(out).toContain('eastmoney（备源：口径不同）')
    // A 股的数据集（cn.*）的时刻照交易所所在的北京时间写，不随浏览器时区变成 UTC（#2204）。
    expect(out).toContain(`数据时点 ${formatDateTime(NOW, 'Asia/Shanghai')}`)
    expect(out).toContain(`拿得到的时刻 ${formatDateTime(NOW + 60_000, 'Asia/Shanghai')}`)
    expect(out).toContain('数据时点 2026-10-22 15:30:00')
    expect(out).toContain('上涨占比 (%)')
    expect(out).toContain('61.5')
    expect(out).toContain('{&quot;count&quot;:1}')
    expect(out).toContain('涨停数 · value query(dataset: &quot;cn.sentiment&quot;)')
  })

  it('取不到写原因，还没到写还没取到，没有取数的工具照实说', () => {
    const log = createRawLog()
    expect(render(log)).toContain('这份工具没有取数')
    log.record('closes', { symbol: 'A' }).set(unavailable('上游超时'))
    log.record('quote', { symbol: 'B' })
    const out = render(log)
    expect(out).toContain('取不到：上游超时')
    expect(out).toContain('还没取到')
  })
})
