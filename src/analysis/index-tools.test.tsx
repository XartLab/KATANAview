// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { open, resolve, table } from './ashare-test-env'
import { minuteSeries } from './index-charts'
import { tableData } from './table-rows'
import { CandlesView } from './views/CandlesView'
import { IntradayView } from './views/IntradayView'

// 指数页的三个工具（#2661）：走真实的函数链（模拟的 A 股数据集，固定时钟 2026-09-30 20:00，见 ashare-test-env.ts），
// 读数与空态按件真的渲染出来的字扫（图表包的图在浏览器里才画，服务端渲染只出读数与空态）。

beforeAll(() => activateLocale('zh-CN'))

const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
const render = (node: React.ReactNode) => text(renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>))

describe('指数页的工具（#2661）', () => {
  it('日 K：取联动品种的日 K；读数写选中那天（交易日）的收盘与涨跌幅，没选是最新一天', async () => {
    const run = open('cn-index-daily', { symbol: '000001.XSHG' })
    const raw = await resolve<unknown>(
      run.context,
      run.component('chart').rows,
      (got) => !!got && 'rows' in (got as object),
    )
    const rows = tableData(raw).rows
    expect(rows).toHaveLength(120)
    expect(rows.at(-1)!.date).toBe('2026-09-30')
    const latest = render(<CandlesView rows={rows} selected={null} onPick={() => {}} label="" reason={null} />)
    expect(latest).toContain('2026-09-30 最新')
    const picked = render(<CandlesView rows={rows} selected="2026-09-28" onPick={() => {}} label="" reason={null} />)
    expect(picked).toContain('2026-09-28 选中')
  })

  it('日 K 没选品种：提示先选一只，不画空图', () => {
    expect(
      render(<CandlesView rows={[]} selected={null} label="" reason={null} empty="先在指数表里点一只指数" />),
    ).toBe('先在指数表里点一只指数')
  })

  it('分时（按日）：取交易日那天、联动品种的分时，读数写昨收与均价；上游只给 5 天，更早的日子写原因不画图', async () => {
    const run = open('cn-index-intraday', { symbol: '399006.XSHE', tradeDate: '2026-09-28' })
    const raw = await resolve<unknown>(
      run.context,
      run.component('chart').rows,
      (got) => !!got && 'rows' in (got as object),
    )
    const series = minuteSeries(tableData(raw).rows)
    expect(series.map((item) => item.symbol)).toEqual(['399006.XSHE'])
    const html = render(
      <IntradayView
        series={series}
        mode="single"
        highlight={null}
        names={{ ChiNext: '创业板指' }}
        label=""
        reason={null}
        empty=""
      />,
    )
    expect(html).toContain('创业板指 · 2026-09-28 15:00')
    expect(html).toMatch(/昨收 [\d,]+\.\d{2}/)
    expect(html).toMatch(/均价 [\d,]+\.\d{2}/)

    const old = open('cn-index-intraday', { symbol: '399006.XSHE', tradeDate: '2026-09-01' })
    const failed = tableData(
      await resolve<unknown>(old.context, old.component('chart').rows, (got) => got !== undefined),
    )
    expect(failed.rows).toEqual([])
    const empty = render(
      <IntradayView
        series={[]}
        mode="single"
        highlight={null}
        names={{}}
        label=""
        reason={failed.reason}
        empty="2026-09-01 的分时取不到"
      />,
    )
    expect(empty).toContain('2026-09-01 的分时取不到')
    expect(empty).toContain('只给最近 5 个交易日')
  })

  it('分时对比：四只指数（不含算成交额的深证综指），右边按收盘强弱从强到弱排', async () => {
    const run = open('cn-index-compare', { tradeDate: '2026-09-29' })
    const rows = await table(run.context, run.component('chart').rows, (got) => got.length > 0)
    const series = minuteSeries(rows)
    expect(series.map((item) => item.symbol)).toEqual(['000001.XSHG', '399001.XSHE', '399006.XSHE', '000688.XSHG'])
    const closes = series
      .map((item) => ({ symbol: item.symbol, change: item.points.at(-1)!.price / item.prevClose! - 1 }))
      .sort((a, b) => b.change - a.change)
    const names = { 'SSE Composite': '上证', 'SZSE Component': '深成', ChiNext: '创业板', 'STAR 50': '科创' }
    const html = render(
      <IntradayView
        series={series}
        mode="compare"
        highlight="000001.XSHG"
        names={names}
        label=""
        reason={null}
        empty=""
      />,
    )
    const order = closes.map((item) => names[series.find((s) => s.symbol === item.symbol)!.name as keyof typeof names])
    const positions = order.map((name) => html.lastIndexOf(name))
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
  })

  // 最坏情况（break-ui，数据走件的入口，不在界面里放开关）：超长带 *ST 的名字、没有昨收与成交额（北交所一类）、只有一根、涨跌为 0。
  it('最坏情况：缺昨收、缺成交额写「—」不写 0；涨跌为 0 不上涨跌色；只有一根日 K 也有读数', () => {
    const at = Date.parse('2026-10-20T09:31:00+08:00')
    const series = minuteSeries([
      {
        symbol: '899050.BJSE',
        name: '*ST 北交所某某超长简称科技股份有限公司',
        time: at,
        price: 1400,
        prevClose: null,
        amount: null,
      },
    ])
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <IntradayView series={series} mode="single" highlight={null} names={{}} label="" reason={null} empty="" />
      </I18nProvider>,
    )
    expect(text(html)).toContain('*ST 北交所某某超长简称科技股份有限公司 · 2026-10-20 09:31')
    expect(text(html)).toContain('均价 — 昨收 — 分钟额 — 累计额 —')
    expect(html).not.toMatch(/kc-an-idx-(big|chg) is-(up|down)/)
    const one = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <CandlesView
          rows={[{ date: '2026-10-20', open: 1, high: 1, low: 1, close: 1 }]}
          selected={null}
          label=""
          reason={null}
        />
      </I18nProvider>,
    )
    expect(text(one)).toContain('2026-10-20 1 — 开 1 高 1 低 1')
  })

  it('当日盘面：选中那天（往日）的涨跌家数、成交额、涨停跌停按存档回算；到那天为止 20 个交易日的走势', async () => {
    const run = open('cn-index-day', { tradeDate: '2026-08-20' })
    const rows = await table(run.context, run.component('trend').rows, (got) => got.length > 0)
    expect(rows).toHaveLength(20)
    expect(rows.at(-1)!.date).toBe('2026-08-20')
    const limitUp = await resolve<unknown>(run.context, run.component('up').value, (got) => typeof got === 'number')
    expect(limitUp).toBe(rows.at(-1)!.limitUp)
    const amount = await resolve<unknown>(run.context, run.component('amount').value, (got) => typeof got === 'number')
    expect(amount).toBeGreaterThan(1e12)
    const latest = open('cn-index-day')
    const last = await table(latest.context, latest.component('trend').rows, (got) => got.length > 0)
    expect(last.at(-1)!.date).toBe('2026-09-30')
  })

  it('日 K 的起止日期：没选时框里是实际画的范围（第一根到最后一根），写「最近 N 根」；选了给回到默认的按钮', () => {
    const rows = ['2026-09-28', '2026-09-29', '2026-09-30'].map((date) => ({
      date,
      open: 1,
      high: 1,
      low: 1,
      close: 1,
    }))
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <CandlesView rows={rows} range={null} onRange={() => {}} selected={null} label="" reason={null} />
      </I18nProvider>,
    )
    expect(html).toContain('value="2026-09-28"')
    expect(html).toContain('value="2026-09-30"')
    expect(text(html)).toContain('最近 3 根')
    const picked = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <CandlesView
          rows={rows}
          range={{ start: '2026-09-28', end: '2026-09-30' }}
          onRange={() => {}}
          selected={null}
          label=""
          reason={null}
        />
      </I18nProvider>,
    )
    expect(text(picked)).toContain('回到最近 120 根')
  })
})
