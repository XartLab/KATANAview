// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { displayZone, setDisplayZone } from '../../time/current'
import type { TableData } from '../table-rows'
import { keptOnly } from '../intraday-model'
import { LibraryViewContext } from './board-cell'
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

const NOW = Date.parse('2026-10-15T02:42:10Z')
const signals = (props: Partial<Parameters<typeof IntradaySignalsView>[0]> = {}) =>
  render(
    <IntradaySignalsView
      data={data(signalRows)}
      feed={null}
      view="signals"
      picks={[]}
      kinds={[]}
      asOf={NOW}
      incomplete={null}
      onLink={() => {}}
      {...props}
    />,
  )
const move = (type: string, typeName: string, kind: string, time = '2026-10-15T01:31:02Z') => ({
  time: Date.parse(time),
  name: typeName,
  type,
  typeName,
  kind,
  changePercent: 0.1,
  symbol: '600001.XSHG',
})

describe('盘中异动三件的画法', () => {
  it('信号聚合：芯片带全市场计数，徽标按优先级并排、各有颜色；选了信号写「m / n 只」', () => {
    const html = signals({ picks: ['volumeSurge'], incomplete: '存档没有 10-14' })
    expect(html).toContain('1 / 2 只')
    expect(html).toContain('10:42 更新')
    expect(html).toMatch(/放量<\/span><span class="k-chip-count">1<\/span>/)
    expect(html).toMatch(/title="存档没有 10-14"[^>]*>日线存档还没备齐/)
    // 筛完只剩 *ST 那只：徽标三枚，跌停与新低是跌色、放量中性。
    expect(html).toContain('*ST超长中文简称测试股份有限公司')
    expect(html).not.toContain('创业板甲')
    expect(html).toMatch(/is-down">跌停<.*is-down is-quiet">新低<.*is-neutral is-quiet">放量</)
  })

  it('没有票命中的芯片淡掉，选着的留着能取消', () => {
    const chip = (html: string, name: string) => html.match(new RegExp(`<button title="${name}"[^>]*>`))![0]
    const html = signals({ picks: ['recovery'] })
    expect(chip(html, '炸板')).toContain('aria-disabled="true"')
    expect(chip(html, '翘板')).not.toContain('disabled')
    expect(html).toContain('没有票命中选的信号')
  })

  it('时间流：类型写名字、按选的组筛、胶囊按类着色', () => {
    const feed = data([move('limit_up_seal', '封涨停板', 'limit'), move('rocket_launch', '火箭发射', 'up')])
    const html = signals({ feed, view: 'feed', kinds: ['limit'] })
    expect(html).toMatch(/data-slot="move-type" data-tone="up"[^>]*>封涨停板</)
    expect(html).not.toMatch(/data-slot="move-type"[^>]*>火箭发射</)
    expect(html).toContain('+10.00%')
  })

  it('时间流的钟点按北京时间写：显示时区选「本地」、机器在 UTC 时也一样', () => {
    const before = displayZone()
    setDisplayZone('local')
    try {
      const feed = data([move('rocket_launch', '火箭发射', 'up')])
      // transform 出来的表没有数据集名，也就没有交易所时区；不能落到机器时区（单测进程的 TZ 是 UTC）。
      feed.exchangeZone = null
      const html = signals({ feed, view: 'feed' })
      expect(html).toContain('09:31:02')
      expect(html).not.toContain('01:31:02')
    } finally {
      setDisplayZone(before)
    }
  })

  it('时间流条数超过画得下的：写画了几条、一共几条', () => {
    const feed = data(
      Array.from({ length: 230 }, (_, i) => ({
        ...move('rocket_launch', '火箭发射', 'up'),
        symbol: `${600000 + i}.XSHG`,
      })),
    )
    expect(signals({ feed, view: 'feed' })).toContain('200 / 230 条')
  })

  it('涨速：周末、假日看的是上一交易日的，写明是哪一天；当天的只写时刻', () => {
    const speed = (asOf: number) =>
      render(<SpeedBoardView data={data([])} direction="up" asOf={asOf} onLink={() => {}} />)
    expect(speed(Date.parse('2026-12-04T15:00:00+08:00'))).toContain('交易日 12-04 · 15:00 更新')
    expect(speed(Date.now())).not.toContain('交易日')
  })

  it('涨速：表头写样本时长；样本不够时写攒了几分钟', () => {
    const speed = (rows: TableData['rows'], direction: 'up' | 'down') =>
      render(<SpeedBoardView data={data(rows)} direction={direction} asOf={NOW} onLink={() => {}} />)
    const html = speed(
      [
        { symbol: 'a', name: '甲', speed: 0.015, sampleMinutes: 5 },
        { symbol: 'b', name: '乙', speed: -0.01, sampleMinutes: 6 },
      ],
      'up',
    )
    expect(html).toContain('涨速 · 5–6分')
    const waiting = speed([{ symbol: 'a', name: '甲', speed: null, sampleMinutes: 3 }], 'down')
    expect(waiting).toContain('样本 3 分钟')
    expect(waiting).toContain('已攒 3 分钟的行情')
  })

  it('行情明细：交易所筛完写只数', () => {
    const rows = [
      { symbol: '600001.XSHG', name: '沪甲', changePercent: 0.01 },
      { symbol: '000001.XSHE', name: '深甲', changePercent: 0.02 },
    ]
    const html = render(
      <QuotesGridView data={data(rows)} venue="XSHE" sort="amount" order="asc" asOf={NOW} onLink={() => {}} />,
    )
    expect(html).toContain('1 只')
    expect(html).not.toContain('沪甲')
  })
})

describe('盘中异动在看盘「盘中」：没有芯片，只有全部和只看一类', () => {
  const page = () =>
    render(
      <LibraryViewContext value>
        <IntradaySignalsView
          data={data(signalRows)}
          feed={null}
          view="signals"
          picks={['limitUp']}
          kinds={[]}
          asOf={null}
          incomplete={null}
          onLink={() => {}}
        />
      </LibraryViewContext>,
    )
  it('默认全部：不画芯片，布局里存着的筛选不读', () => {
    const html = page()
    expect(html).not.toContain('按信号筛')
    expect(html).not.toContain('只看')
    expect(html).toContain(`${signalRows.length} 只`)
  })
  it('选中的那类一只都没有了回到全部', () => {
    expect(keptOnly<string>('broken', { broken: 23, limitUp: 1 })).toBe('broken')
    expect(keptOnly<string>('broken', { broken: 0, limitUp: 1 })).toBeNull()
    expect(keptOnly(null, { broken: 0 })).toBeNull()
  })
})
