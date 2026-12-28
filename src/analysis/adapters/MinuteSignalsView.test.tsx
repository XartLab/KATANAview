// SPDX-License-Identifier: AGPL-3.0-only
// 「分钟信号」件（#3043）：今天页的读数四组、涨跌着色、放量比琥珀、这一天的问题；空态（没选品种、不是 A 股）；
// 回放页的依据一句、没触发写原因、覆盖格。行由市场包的同一套函数造（cn-minute-rows.ts），这里只看画出来的。
import { minuteFeatureRows, minuteReplayRows } from '@katanaview/market/cn-minute-rows'
import type { MinuteDay } from '@katanaview/market/cn-minute-features'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { defaultReplayParams, minuteDayOf, replayOf } from '../minute-signals-model'
import { MinuteReplayView, type MinuteReplayProps } from './MinuteReplayView'
import { MinuteSignalsView, type MinuteSignalsProps } from './MinuteSignalsView'

beforeAll(() => activateLocale('zh-CN'))

const AFTER_CLOSE = Date.parse('2026-12-22T16:00:00+08:00')
const closes = [10, 10.1, 10.3, 10.1, 10.25, 10.4, 10.45]
const day: MinuteDay = {
  symbol: '600001.XSHG',
  date: '2026-12-22',
  prevClose: 10,
  limitUp: 11,
  limitDown: 9,
  bars: closes.map((close, index) => ({
    clock: `09:${String(31 + index).padStart(2, '0')}`,
    open: close,
    high: close,
    low: close,
    close,
    volume: index === 5 ? 900 : 100,
    amount: close * (index === 5 ? 900 : 100),
  })),
}

/** 表里的比例是百分数；query 会换成小数（functions.ts），这里照样换了再给件。 */
const asQueried = (rows: Record<string, unknown>[]) =>
  rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        typeof value === 'number' && /Dist$|^pct/.test(key) ? value / 100 : value,
      ]),
    ),
  )

const render = (node: React.ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const base: MinuteSignalsProps = {
  page: 'today',
  onPage: () => {},
  symbol: '600001.XSHG',
  status: 'ready',
  reason: null,
  day: null,
  live: false,
  replay: null,
}

describe('今天', () => {
  const built = minuteFeatureRows('600001.XSHG', '甲股份', [{ ...day, bars: day.bars }], AFTER_CLOSE)!
  const view = minuteDayOf(asQueried(built.rows))!

  it('读数四组写最后一根：比昨收按涨色，放量比 ≥ 3 倍用琥珀；报头写品种与全天几根', () => {
    const html = render(<MinuteSignalsView {...base} day={view} />)
    expect(html).toContain('09:37 走完时的读数')
    expect(html).toContain('甲股份')
    expect(html).toContain('全天 7 根')
    expect(html).toMatch(/class="is-up"[^>]*>\+4\.50%/)
    expect(html).toContain('比昨收')
    expect(html).toContain('kc-ms-chart-price')
  })

  it('定时重取失败、留着上一次的读数时写「停在 … · 原因」并给重试（#3046 评审）', () => {
    const stale = { at: Date.parse('2026-12-22T10:15:00Z'), reason: { id: 'x', message: '腾讯分时回了空响应' } }
    const html = render(<MinuteSignalsView {...base} day={view} stale={stale} onRetry={() => {}} />)
    expect(html).toContain('腾讯分时回了空响应')
    expect(html).toContain('停在')
    expect(html).toMatch(/<button[^>]*>重试<\/button>/)
  })

  it('这一天的问题写成小签与一句话', () => {
    const html = render(<MinuteSignalsView {...base} day={{ ...view, issues: ['oneWord'] }} />)
    expect(html).toContain('一字板')
    expect(html).toContain('放量比与距高低照实写')
  })

  it('空态：没选品种、不是 A 股、取不到各写各的', () => {
    expect(render(<MinuteSignalsView {...base} symbol={null} />)).toContain('在联动组里选一只沪深京 A 股')
    expect(render(<MinuteSignalsView {...base} symbol="BTCUSDT.BINANCE" />)).toContain('不是。')
    expect(render(<MinuteSignalsView {...base} status="error" reason="腾讯分时回了空响应" />)).toContain(
      '腾讯分时回了空响应',
    )
  })
})

describe('回放', () => {
  const params = {
    ...defaultReplayParams('2026-12-22'),
    feature: 'pctVsPrevClose',
    op: 'crossUp',
    threshold: 2,
  } as const
  const rows = minuteReplayRows(
    { ...params, symbols: ['600001.XSHG', '600002.XSHG'], start: '2026-12-18', end: '2026-12-22' },
    [
      { symbol: '600001.XSHG', name: '甲股份', days: [day] },
      { symbol: '600002.XSHG', name: null, days: [], error: '腾讯分时回了空响应（可能被限流）' },
    ],
    AFTER_CLOSE,
  )
  const props: MinuteReplayProps = {
    params,
    onParams: () => {},
    watchlist: ['600001.XSHG'],
    manual: { symbols: [], bad: [], dropped: 0 },
    today: '2026-12-22',
    run: { status: 'done', view: replayOf(rows, params) },
    onRun: () => {},
    onExport: () => {},
    onPick: () => {},
    selected: null,
  }

  it('小结写触发几次、几只触发、覆盖几只 × 日与回看到哪天', () => {
    const html = render(<MinuteReplayView {...props} />)
    expect(html).toContain('相对昨收 上穿 +2.00%')
    expect(html).toMatch(/触发.*<b>2<\/b>/)
    expect(html).toContain('回看到 2026-12-22')
  })

  it('依据格只写判定关系（上穿 阈值），读数与前一根不再写一遍', () => {
    const html = render(<MinuteReplayView {...props} />)
    expect(html).toMatch(/class="kc-ms-basis">上穿 <i>\+2\.00%<\/i>/)
    expect(html).not.toMatch(/class="kc-ms-basis">[^<]*这一根/)
  })

  it('没触发的标的单列写原因（取数出错带原话），覆盖格按状态上色', () => {
    const html = render(<MinuteReplayView {...props} />)
    expect(html).toContain('没触发 · 1 只')
    expect(html).toContain('取数出错：腾讯分时回了空响应（可能被限流）')
    expect(html).toContain('class="is-hit"')
    expect(html).toContain('class="is-error"')
    expect(html).toContain('class="is-outOfRange"')
  })

  it('标的为空、区间过长时「回放」按不下去并写为什么', () => {
    const empty = render(<MinuteReplayView {...props} watchlist={[]} run={{ status: 'idle' }} />)
    expect(empty).toContain('这个面板跟的自选列表里没有 A 股')
    const long = render(<MinuteReplayView {...props} params={{ ...params, start: '2026-09-01' }} />)
    expect(long).toContain('区间最长 60 天')
  })
})

describe('只有每分钟收盘价与涨跌停的算法', () => {
  const closeOnly: MinuteDay = { ...day, ohlc: false }
  const replay = (feature: 'pctVsPrevClose' | 'dayHighDist' | 'limitUpDist', threshold: number) => {
    const params = { ...defaultReplayParams('2026-12-22'), feature, op: 'gte' as const, threshold }
    const rows = minuteReplayRows(
      { ...params, symbols: ['600001.XSHG'], start: '2026-12-22', end: '2026-12-22' },
      [{ symbol: '600001.XSHG', name: '甲股份', days: [closeOnly] }],
      AFTER_CLOSE,
    )
    const view = replayOf(rows, params)
    return render(
      <MinuteReplayView
        params={params}
        onParams={() => {}}
        watchlist={[]}
        manual={{ symbols: [], bad: [], dropped: 0 }}
        today="2026-12-22"
        run={{ status: 'done', view }}
        onRun={() => {}}
        onExport={() => {}}
        onPick={() => {}}
        selected={null}
      />,
    )
  }

  it('触发列表与小结都写明来自只有每分钟收盘价的日子', () => {
    const html = replay('pctVsPrevClose', 4)
    expect(html).toContain('其中 1 次只有每分钟收盘价')
  })

  it('要真实高低价的特征写判断不了', () => {
    expect(replay('dayHighDist', -1)).toContain('判断不了')
    const built = minuteFeatureRows('600001.XSHG', '甲股份', [closeOnly], AFTER_CLOSE)!
    const html = render(<MinuteSignalsView {...base} day={minuteDayOf(asQueried(built.rows))} />)
    expect(html).toContain('判断不了')
    expect(html).toContain('只有每分钟收盘价')
    expect(html).toContain('涨跌停按现在的名字算')
  })

  it('回放用到涨跌停价时写明按现在的名字算', () => {
    expect(replay('limitUpDist', -6)).toContain('涨跌停按现在的名字算')
  })

  it('小结写明几只 × 日开高低齐全、几只 × 日只有收盘价；一分钟 K 没取到写原因', () => {
    const html = replay('pctVsPrevClose', 4)
    expect(html).toContain('开高低齐全 <b>0</b>')
    expect(html).toContain('只有每分钟收盘价 <b>1</b>')
    const built = minuteFeatureRows(
      '600001.XSHG',
      '甲股份',
      [{ ...closeOnly, barsError: '上游超时', limitUp: null, limitDown: null, limitError: '日 K 超时' }],
      AFTER_CLOSE,
    )!
    const today = render(<MinuteSignalsView {...base} day={minuteDayOf(asQueried(built.rows))} />)
    expect(today).toContain('上游超时')
    expect(today).toContain('日 K 超时')
  })
})
