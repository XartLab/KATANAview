// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { Backtest } from './Backtest'

await activateLocale('zh-CN')
const renderToStaticMarkup = (node: ReactElement) =>
  renderToString(<I18nProvider i18n={i18n}>{node}</I18nProvider>).replaceAll('<!-- -->', '')

describe('回测结果', () => {
  it('比率按百分数写，算不出的写横线，留出期提示和错误照原文', () => {
    const out = renderToStaticMarkup(
      <Backtest
        state={{
          running: false,
          outcome: {
            ok: true,
            result: {
              run_id: 'r1',
              data: { symbol: 'BTC', first: '2020-01-01T00:00:00+00:00', last: '2026-01-01T00:00:00+00:00' },
              metrics: { total_return: 0.1234, sharpe: null, trades: 7 },
              costs: { taker: '0.0005', slippage_bps: 2, fee_source: 'OKX 永续 lv1, 费率表读取于 2026-12-01' },
              holdout: [{ notice: '动用了留出期' }],
              errors: ['资金费缺三天'],
            },
          },
        }}
      />,
    )
    for (const piece of [
      '12.34%',
      '—',
      '7',
      '动用了留出期',
      '资金费缺三天',
      '0.05%',
      '不是预期收益',
      '费率表读取于 2026-12-01',
      '2020-01-01 到 2026-01-01',
    ])
      expect(out).toContain(piece)
  })

  it('没填引擎连接时说怎么办', () => {
    const out = renderToStaticMarkup(
      <Backtest state={{ running: false, outcome: { ok: false, code: 'no_connection', message: '' } }} />,
    )
    expect(out).toContain('策略引擎')
  })

  it('失败显示原文', () => {
    const out = renderToStaticMarkup(
      <Backtest state={{ running: false, outcome: { ok: false, message: '只支持日线' } }} />,
    )
    expect(out).toContain('只支持日线')
  })
})
