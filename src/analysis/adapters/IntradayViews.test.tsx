// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { displayZone, setDisplayZone } from '../../time/current'
import type { TableData } from '../table-rows'
import { IntradaySignalsView } from './IntradaySignalsView'
import { QuotesGridView } from './QuotesGridView'
import { SpeedBoardView } from './SpeedBoardView'

const render = (node: ReactNode) =>
  renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>).replaceAll('<!-- -->', '')

const data = (rows: TableData['rows']): TableData => ({
  rows,
  fields: null,
  reason: null,
  stale: null,
  exchangeZone: 'Asia/Shanghai',
  cn: true,
})

// 最坏情况的行（break-ui）：超长中文简称、*ST、8 位小数、缺值。
const signalRows = [
  {
    symbol: '600001.XSHG',
    name: '*ST超长中文简称测试股份有限公司',
    signals: 'limitDown,newLow,volumeSurge',
    changePercent: -5,
    last: 2.85,
    volumeRatio: 3.12345678,
    turnoverRate: null,
    amount: null,
  },
  {
    symbol: '300001.XSHE',
    name: '创业板甲',
    signals: 'limitUp',
    changePercent: 20,
    last: 24,
    volumeRatio: 1,
    turnoverRate: 3,
    amount: 1e9,
  },
]

describe('盘中异动三件的画法', () => {
  it('信号聚合：芯片带全市场计数，徽标按优先级并排、各有颜色；选了信号写「m / n 只」', () => {
    const html = render(
      <IntradaySignalsView
        data={data(signalRows)}
        feed={null}
        view="signals"
        picks={['volumeSurge']}
        kind="all"
        incomplete="日线存档没好"
        onView={() => {}}
        onLink={() => {}}
      />,
    )
    expect(html).toContain('信号聚合')
    expect(html).toContain('1 / 2 只')
    expect(html).toMatch(/放量<\/span><span class="k-chip-count">1<\/span>/)
    expect(html).toContain('日线存档没好')
    // 筛完只剩 *ST 那只：徽标三枚，跌停与新低是跌色。
    expect(html).toContain('*ST超长中文简称测试股份有限公司')
    expect(html).not.toContain('创业板甲')
    expect(html).toContain('kc-an-badge is-down">跌停')
    expect(html).toContain('kc-an-badge is-down">60日新低')
    expect(html).toContain('kc-an-badge is-neutral">放量')
  })

  it('时间流：类型写名字，按四组筛', () => {
    const feed = data([
      { time: 1, name: '甲', typeName: '封涨停板', kind: 'limit', changePercent: 10, symbol: 'a' },
      { time: 2, name: '乙', typeName: '火箭发射', kind: 'up', changePercent: 3, symbol: 'b' },
    ])
    const html = render(
      <IntradaySignalsView
        data={data([])}
        feed={feed}
        view="feed"
        picks={[]}
        kind="limit"
        incomplete={null}
        onKind={() => {}}
        onLink={() => {}}
      />,
    )
    expect(html).toContain('封涨停板')
    expect(html).not.toContain('火箭发射')
    expect(html).toContain('1 条')
  })

  it('时间流的钟点按北京时间写：显示时区选「本地」、机器在 UTC 时也一样（transform 出来的表没有数据集名，不能落到机器时区）', () => {
    const before = displayZone()
    setDisplayZone('local')
    try {
      // 北京时间 2026-10-15 09:31:02 = UTC 01:31:02；单测进程的 TZ 是 UTC。
      const feed = data([
        {
          time: Date.parse('2026-10-15T01:31:02Z'),
          name: '甲',
          typeName: '火箭发射',
          kind: 'up',
          changePercent: 0.065,
          symbol: 'a',
        },
      ])
      feed.exchangeZone = null
      const html = render(
        <IntradaySignalsView
          data={data([])}
          feed={feed}
          view="feed"
          picks={[]}
          kind="all"
          incomplete={null}
          onLink={() => {}}
        />,
      )
      expect(html).toContain('09:31:02')
      expect(html).not.toContain('01:31:02')
    } finally {
      setDisplayZone(before)
    }
  })

  it('涨速：表头写样本时长；样本不够时写攒了几分钟', () => {
    const html = render(
      <SpeedBoardView
        data={data([
          { symbol: 'a', name: '甲', speed: 1.5, sampleMinutes: 5 },
          { symbol: 'b', name: '乙', speed: -1, sampleMinutes: 6 },
        ])}
        direction="up"
        onLink={() => {}}
      />,
    )
    expect(html).toContain('涨速 · 5–6 分钟')
    const waiting = render(
      <SpeedBoardView
        data={data([{ symbol: 'a', name: '甲', speed: null, sampleMinutes: 3 }])}
        direction="down"
        onLink={() => {}}
      />,
    )
    expect(waiting).toContain('样本 3 分钟')
  })

  it('行情明细：交易所筛完写只数', () => {
    const rows = [
      { symbol: '600001.XSHG', name: '沪甲', changePercent: 1 },
      { symbol: '000001.XSHE', name: '深甲', changePercent: 2 },
    ]
    const html = render(
      <QuotesGridView data={data(rows)} venue="XSHE" sort="amount" order="asc" onVenue={() => {}} onLink={() => {}} />,
    )
    expect(html).toContain('1 只')
    expect(html).toContain('深交所')
  })
})
