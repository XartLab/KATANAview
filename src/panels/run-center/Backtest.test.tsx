// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { Backtest } from './Backtest'
import { GridDetail, GridList } from './BacktestGrids'
import { ReadError, RunDetail, RunList } from './BacktestRuns'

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

  it('按月列出收益、平仓笔数和净盈亏，算不出的月收益写横线，老引擎没有这项就不出表', () => {
    const render = (result: Record<string, unknown>) =>
      renderToStaticMarkup(<Backtest state={{ running: false, outcome: { ok: true, result } }} />)
    const out = render({
      metrics: {},
      monthly: [
        { month: '2024-01', return: 0.1, trades: 0, net_pnl: 0 },
        { month: '2024-02', return: null, trades: 3, net_pnl: -11.5 },
      ],
    })
    for (const piece of [
      '<td>2024-01</td><td>10.00%</td><td>0</td><td>0.00</td>',
      '<td>2024-02</td><td>—</td><td>3</td><td>-11.50</td>',
    ])
      expect(out).toContain(piece)
    expect(render({ metrics: {} })).not.toContain('按月')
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

describe('回测记录', () => {
  it('列表一行一次回测，空的时候说怎么得到第一条', () => {
    const out = renderToStaticMarkup(
      <RunList
        rows={[{ run_id: 'a', strategy: 'tsmom@1', symbol: 'BTC', from: '2020-01-01T00:00:00Z', total_return: 0.5 }]}
        onPick={() => {}}
      />,
    )
    for (const piece of ['tsmom@1', '2020-01-01', '50.00%']) expect(out).toContain(piece)
    expect(renderToStaticMarkup(<RunList rows={[]} onPick={() => {}} />)).toContain('先回测')
  })

  it('启动前那份结果也写明：缺资金费的段、做了哪些近似、表单里哪些没算进去', () => {
    const out = renderToStaticMarkup(
      <Backtest
        notIncluded={['回撤线', '分批止盈']}
        state={{
          running: false,
          outcome: {
            ok: true,
            result: {
              metrics: { total_return: 0.1, trades: 3 },
              funding_gaps: [
                { symbol: 'BTCUSDT', from: 'a', to: 'b', effect: 'zero' },
                { symbol: 'BTCUSDT', from: 'c', to: 'd', effect: 'excluded' },
              ],
              assumptions: ['涨停按收盘价成交'],
            },
          },
        }}
      />,
    )
    for (const piece of ['按 0 算', '这段没进回测', '涨停按收盘价成交', '没算表单里的 回撤线、分批止盈'])
      expect(out).toContain(piece)
  })

  it('详情带换手、费用、资金费缺口和成交', () => {
    const out = renderToStaticMarkup(
      <RunDetail
        doc={{
          metrics: { total_return: 0.1, turnover: 12.5, fees_and_slippage: 0.01 },
          funding: { total: -3.5 },
          capital: '10000',
          currency: 'USDT',
          params: { lookback: 20 },
          funding_gaps: [{ symbol: 'BTCUSDT', from: 'a', to: 'b', effect: 'zero' }],
          trades: [{ opened_at: '2024-01-02T03:04:00+00:00', side: 'long', open: true, qty: 0.30000000000000004 }],
          trades_total: 1,
        }}
      />,
    )
    for (const piece of ['12.50 倍', '1.00%', '-3.5', 'lookback=20', '按 0 算', '2024-01-02 03:04', '做多', '0.3<'])
      expect(out).toContain(piece)
    expect(out).not.toContain('没有换手')
  })

  it('旧结果没有换手和费用时说明白，老引擎说要更新', () => {
    expect(renderToStaticMarkup(<RunDetail doc={{ metrics: {} }} />)).toContain('没有换手和费用')
    const old = renderToStaticMarkup(
      <ReadError outcome={{ ok: false, code: 'unsupported', message: "unknown command 'backtest'" }} />,
    )
    expect(old).toContain('这个版本的 k-atana 还没有回测记录命令，请更新 k-atana 后再看')
  })
})

describe('没有成交与出错记录', () => {
  const show = (result: Record<string, unknown>) =>
    renderToStaticMarkup(<Backtest state={{ running: false, outcome: { ok: true, result } }} />)

  it('0 笔时一行说原因，引擎没记原因就只说没有成交，还有没平的仓不说', () => {
    const why = show({ metrics: { trades: 0, turnover: 0 }, errors: ['数量低于最小下单量'] })
    expect(why).toContain('没有成交：数量低于最小下单量')
    expect(why.split('数量低于最小下单量')).toHaveLength(2)
    expect(show({ metrics: { trades: 0 }, errors: [] })).toContain('没有成交')
    expect(show({ metrics: { trades: 0, turnover: 1 } })).not.toContain('没有成交')
    expect(show({ metrics: { trades: 0 }, trades: [{ open: true }] })).not.toContain('没有成交')
  })

  it('列表按行里的 errors 标记：有的标出来，空表不标，null 或没这一项显示没记', () => {
    const row = (errors: unknown) =>
      renderToStaticMarkup(<RunList rows={[{ run_id: 'a', errors }]} onPick={() => {}} />)
    expect(row(['拒单'])).toContain('有出错记录')
    expect(row(['拒单'])).toContain('title="拒单"')
    expect(row([])).not.toContain('出错记录')
    for (const old of [row(null), row(undefined)]) {
      expect(old).toContain('出错记录 —')
      expect(old).not.toContain('有出错记录')
    }
  })
})

describe('列表里的换手和费用', () => {
  it('和单次结果同名同单位；旧结果包缺或是 null 显示横线，不当 0', () => {
    const row = (more: Record<string, unknown>) =>
      renderToStaticMarkup(<RunList rows={[{ run_id: 'a', ...more }]} onPick={() => {}} />)
    const full = row({ turnover: 12.5, fees_and_slippage: 0.01 })
    for (const piece of ['12.50 倍', '1.00%']) expect(full).toContain(piece)
    for (const old of [row({}), row({ turnover: null, fees_and_slippage: null })]) {
      expect(old).not.toContain('0.00')
      expect(old).not.toContain(' 倍')
    }
  })
})

describe('参数扫描', () => {
  it('列表：没指定开始日写数据第一天', () => {
    const out = renderToStaticMarkup(
      <GridList rows={[{ grid_id: 'g1', from: null, to: '2025-02-03', trials: 6, failed: 2 }]} onPick={() => {}} />,
    )
    for (const piece of ['g1', '数据第一天', '2025-02-03', 'kc-run-runs-bad']) expect(out).toContain(piece)
  })

  it('失败的组只写原因；资金费按计价币；带样本外', () => {
    const out = renderToStaticMarkup(
      <GridDetail
        doc={{
          strategy: 's@1',
          from: null,
          trials: [
            { trial_id: 'a', status: 'error', error: '至少 2', params: { n: 0 }, metrics: { total_return: 0.9 } },
            {
              trial_id: 'b',
              status: 'ok',
              params: { n: 10 },
              metrics: { total_return: 0.1, turnover: 4, fees_and_slippage: 0.003 },
            },
            {
              trial_id: 'c',
              status: 'ok',
              params: { n: 20 },
              metrics: { turnover: 5, fees_and_slippage: 0.004 },
              funding: { total: -3.5 },
              capital: '10000',
            },
          ],
          walk_forward: { out_of_sample: { total_return: -0.007 }, folds: [{ params: { n: 10 } }] },
        }}
      />,
    )
    for (const piece of [
      '跑失败：至少 2',
      '4.00 倍',
      '0.30%',
      '-3.5（计价币）',
      '样本外合计只用来检验',
      '10000',
      '-0.70%',
    ])
      expect(out).toContain(piece)
    expect(out).not.toContain('90.00%')
  })
})

describe('参数扫描每组的品种、周期和末日', () => {
  it('跑成和跑失败的组都显示，旧网格没有就是横线', () => {
    const show = (more: Record<string, unknown>) =>
      renderToStaticMarkup(<GridDetail doc={{ trials: [{ trial_id: 'a', status: 'error', ...more }] }} />)
    const full = show({ symbol: 'ETHUSDT', interval: '4h', to: '2025-01-31' })
    for (const piece of ['ETHUSDT', '>4h<', '2025-01-31']) expect(full).toContain(piece)
    expect(show({}).split('<td>—</td>')).toHaveLength(4)
  })
})
