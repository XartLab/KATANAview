// SPDX-License-Identifier: AGPL-3.0-only
// 体检清单的一条（#2787）：点开是仓库里存的原始那一行与判据原文；停牌没有勾选框；重取的结果写成句子。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import type { HealthIssue } from '../../connections/data-health'
import { i18n } from '../../i18n/i18n'
import { HealthIssueRow } from './HealthIssueRow'

const render = (issue: HealthIssue, extra: Partial<Parameters<typeof HealthIssueRow>[0]> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <HealthIssueRow
        issue={issue}
        checked={false}
        onCheck={() => {}}
        expanded
        onToggle={() => {}}
        batch={undefined}
        onShow={() => {}}
        canSelect
        {...extra}
      />
    </I18nProvider>,
  )

const bad: HealthIssue = {
  id: 'bad-row|ohlcv-1d|605990.XSHG|2026-10-09',
  kind: 'bad-row',
  schema: 'ohlcv-1d',
  instrument: '605990.XSHG',
  date: '2026-10-09',
  source: 'sim',
  hits: [
    { check: 'high-below', undetermined: false },
    { check: 'low-above', undetermined: true },
  ],
  row: { open: 18.6, high: 18.59, low: 18.2, close: 18.4, volume: 30000 },
}

describe('体检清单的一条', () => {
  it('点开：原始行五个数照存的写，判据原文逐条列，无法判定的注明', () => {
    const html = render(bad)
    for (const value of ['18.6', '18.59', '18.2', '18.4', '30000']) expect(html).toContain(`<td>${value}</td>`)
    expect(html).toContain('最高价小于开盘价、收盘价或最低价')
    expect(html).toContain('最低价大于开盘价、收盘价或最高价')
    expect(html).toContain('（有缺值，无法判定，按坏行算）')
    expect(html).toContain('来源：sim')
    expect(html).toContain('role="checkbox"')
  })

  it('停牌：没有勾选框、写为什么算停牌；分钟缺口写根数', () => {
    const halted = render({ ...bad, id: 'h', kind: 'halted', hits: [], halt: 'zero-price' })
    expect(halted).not.toContain('role="checkbox"')
    expect(halted).toContain('为什么算停牌')
    expect(halted).toContain('停牌零价：成交量 0，开高低都是 0')
    const minute = render({
      ...bad,
      id: 'm',
      kind: 'minute-gap',
      schema: 'ohlcv-1m',
      hits: undefined,
      row: undefined,
      minute: { actual: 150, expected: 240, missing: 90, first: '09:30', last: '13:59' },
    })
    expect(minute).toContain('150 / 240 根，缺 90 根')
    expect(minute).toContain('有 150 根，不到应有 240 根的 90%')
  })

  it('重取结果：好了 / 源给的还是这样 / 取不到', () => {
    expect(
      render(bad, { batch: { state: 'done', reply: { ok: true, value: { result: 'fixed', rows: 1 } } } }),
    ).toContain('好了：重取 1 行，体检不再报')
    expect(
      render(bad, { batch: { state: 'done', reply: { ok: true, value: { result: 'failed', reason: '502' } } } }),
    ).toContain('取不到：502')
  })
})
