// SPDX-License-Identifier: AGPL-3.0-only
// 看盘「盘中」四格改用组件库件的画法：答案跟框的、拖的那一段对得上；没有数、取不到、正在读时写清楚；最长的名字不丢。
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { LadderMark, ReplayStock } from '../ladder-replay-model'
import type { FlowBoard } from '../money-shift-model'
import { sealRowOf } from '../seal-book-model'
import { BoardStockContext } from './board-focus'
import { minuteOfClock } from './day-tape'
import { LadderBoardView } from './LadderBoardView'
import type { LadderReplayProps } from './LadderReplayView'
import { MoneyRankView } from './MoneyRankView'
import type { MoneyShiftProps } from './MoneyShiftView'
import { SealBoardView } from './SealBoardView'
import type { SealBookProps } from './SealBookView'
import { TurnoverBoardView } from './TurnoverBoardView'

beforeAll(() => activateLocale('zh-CN'))

const html = (node: ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const words = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const LONG = '名字特别长长长长长长长长长长长长长长的板块'

it('时刻换交易分钟：午休两头都是 120，盘前盘后夹到两端', () => {
  expect(['09:00', '09:30', '11:30', '12:10', '13:00', '13:01', '15:00', '15:30'].map(minuteOfClock)).toEqual([
    0, 0, 120, 120, 120, 121, 240, 240,
  ])
})

describe('资金轮动', () => {
  const board = (name: string, perMinute: number, change = 0): FlowBoard => ({
    code: `c-${name}`,
    name,
    trail: Array.from({ length: 61 }, (_, m) => ({ m, net: m * perMinute * 1e8, change: (change * m) / 60 })),
  })
  const boards = [board('证券', 0.5, 1), board('白酒', 0.2, -1), board('半导体', -0.4), board('融资融券', 9)]
  const render = (props: Partial<MoneyShiftProps> = {}) =>
    html(
      <MoneyRankView
        boards={boards.slice(0, 3)}
        empty="没有快照"
        boardType="industry"
        asOf={null}
        minutes={30}
        labels={false}
        picked=""
        stocks={undefined}
        {...props}
      />,
    )
  it('个股那一行一直在：没点板块写怎么看；点开的个股里右栏那只标出来', () => {
    expect(words(render())).toContain('点一个板块看个股')
    const stocks = [{ symbol: '600001.XSHG', name: '甲', change: 0.1, sealed: true }] as unknown as NonNullable<
      MoneyShiftProps['stocks']
    >
    const page = html(
      <BoardStockContext value="600001.XSHG">
        <MoneyRankView
          boards={boards.slice(0, 3)}
          empty="没有快照"
          boardType="industry"
          asOf={null}
          minutes={30}
          labels={false}
          picked="证券"
          stocks={stocks}
        />
      </BoardStockContext>,
    )
    expect(page).toMatch(/<button[^>]*aria-pressed="true"[^>]*>.*甲/)
  })
  it('近 30 分钟：框、两边的名次、合计', () => {
    const text = words(render())
    expect(text).toContain('10:00–10:30')
    expect(text).toMatch(/流出 半导体 .*12\.00 ?亿/)
    expect(text).toMatch(/流入，合计净流入 9\.00 ?亿 证券 .*15\.00 ?亿 白酒/)
  })
  it('概念：不是题材的藏着、不合计', () => {
    const hidden = words(render({ boardType: 'concept', boards }))
    expect(hidden).not.toContain('融资融券')
    expect(hidden).not.toContain('合计')
  })
  it('布局里存着的时间窗口和「只看题材」不读：新画法没有开关能改回来', () => {
    expect(render({ minutes: 60, labels: true, boardType: 'concept', boards })).toBe(
      render({ boardType: 'concept', boards }),
    )
  })
  it('只剩行业、概念两个钮，没有重放和时间窗口', () => {
    const page = render({ boardType: 'concept', boards })
    // 名次行本身是按钮，不算。
    expect(page.match(/<button(?![^>]*k-twr-row)/g)).toHaveLength(2)
  })
  it('没有数据写原因；名字很长时全名在提示里', () => {
    expect(render({ boards: [] })).toContain('没有快照')
    expect(render({ boards: [board(LONG, 1)] })).toContain(`title="${LONG}"`)
  })
  it('点中的板块：正在读、取不到、没有上榜的、多了写只数', () => {
    expect(words(render())).toContain('点一个板块看个股')
    expect(words(render({ picked: '证券' }))).toContain('正在读取个股')
    expect(render({ picked: '证券', stocksReason: '新浪连不上' })).toContain('新浪连不上')
    expect(render({ picked: '证券', stocks: [] })).toContain('没有上榜个股')
    const stocks = Array.from({ length: 5 }, (_, i) => ({
      symbol: `${i}`,
      name: `票${i}`,
      change: 0.01,
      sealed: i === 0,
    }))
    const many = words(render({ picked: '证券', stocks: stocks as unknown as MoneyShiftProps['stocks'] }))
    expect(many).toMatch(/票0 .*涨停/)
    expect(many).toContain('另有 2 只')
  })
})

describe('连板回放', () => {
  const stock = (name: string, tier: number, marks: LadderMark[], more: Partial<ReplayStock> = {}): ReplayStock => ({
    code: name,
    name,
    tier,
    sealed: marks.at(-1)?.sealed ?? false,
    down: false,
    change: 0.021,
    topics: [],
    industry: '机器人',
    sealAmount: null,
    span: null,
    marks,
    auction: false,
    vague: null,
    ...more,
  })
  const seal = (m: number): LadderMark => ({ m, sealed: true })
  const stocks = [
    stock('三板甲', 3, [seal(0)], {
      auction: true,
      sealAmount: 3.2e8,
      topics: ['减速器'],
      span: { days: 5, boards: 3 },
    }),
    stock('没接上', 3, []),
    stock('炸了丙', 1, [seal(5), { m: 60, sealed: false }]),
    stock('首板丁', 1, [seal(30)]),
  ]
  const render = (props: Partial<LadderReplayProps> = {}) =>
    html(
      <LadderBoardView
        stocks={stocks}
        empty="这一天没有涨停"
        day="2026-12-24"
        end={240}
        exact
        group="theme"
        firsts
        {...props}
      />,
    )
  it('先列封住的，没封住的收着只写只数', () => {
    const page = render()
    const text = words(page)
    expect(text).toContain('封住 2 只')
    expect(text).toContain('炸板 1 只')
    expect(text).toContain('没封住 2')
    expect(page).toContain('data-code="三板甲"')
    expect(page).not.toContain('data-code="没接上"')
    expect(text).toMatch(/三板甲 5 天 3 板 .*竞价 3\.20 ?亿 .*封住/)
  })
  it('布局里存着的分组和「连板」不读：首板照常显示，按题材写', () => {
    const old = render({ group: 'industry', firsts: false })
    expect(old).toBe(render())
    expect(old).toContain('data-code="首板丁"')
    expect(words(old)).toContain('题材')
    expect(words(old)).not.toContain('只看一个')
  })
  it('没有逐笔、正在读、没有涨停各写各的', () => {
    expect(render({ exact: false })).toContain('没有逐笔的封、开时刻')
    expect(render({ exact: false, reason: '东财连不上' })).toContain('东财连不上')
    expect(render({ loading: true })).toContain('正在读取逐笔')
    expect(render({ stocks: [] })).toContain('这一天没有涨停')
  })
})

describe('封板盘口', () => {
  const at = (hhmm: string) => Date.parse(`2026-12-07T${hhmm}:00+08:00`)
  const raw = (name: string, patch: Record<string, unknown> = {}) => ({
    symbol: `${name}.XSHG`,
    name,
    side: 'up',
    streak: 2,
    status: 'real',
    limitPrice: 11,
    qty: 1e6,
    amount: 1e7,
    against: 0,
    depthAt: at('10:00'),
    opens: 0,
    drops: 0,
    eventCount: 0,
    events: '[]',
    trail: JSON.stringify([
      [at('09:31'), 1e7],
      [at('10:00'), 1e7],
    ]),
    poolSealAmount: 1e7,
    ...patch,
  })
  const render = (rows: Record<string, unknown>[], props: Partial<SealBookProps> = {}) =>
    html(
      <SealBoardView
        rows={rows.flatMap((row) => sealRowOf(row) ?? [])}
        asOf={at('10:00')}
        thin={5}
        side="up"
        view="hold"
        metric="amount"
        sort="seal"
        {...props}
      />,
    )
  const thin = raw('变薄', {
    trail: JSON.stringify([
      [at('09:31'), 1e7],
      [at('10:00'), 2e6],
    ]),
    amount: 2e6,
  })
  it('有五档：门槛一变，不稳的只数跟着变', () => {
    expect(words(render([raw('厚的'), thin]))).toContain('1 只不稳')
    expect(words(render([raw('厚的'), thin], { thin: 1.5 }))).toContain('0 只不稳')
  })
  it('没有五档：写一行原因，不画两条拖动条', () => {
    const none = raw('甲', { status: 'pending', reason: 'historical', trail: null, qty: null, amount: null })
    const page = render([none])
    expect(page).toContain('data-reason="historical"')
    expect(page).not.toContain('role="slider"')
    expect(words(page)).toContain('涨停 1')
  })
  it('空的写哪一侧没有；取不到写原因', () => {
    expect(render([])).toContain('这一天没有涨停')
    expect(render([], { side: 'down' })).toContain('这一天没有跌停')
    expect(render([], { reason: '上游超时' })).toContain('上游超时')
  })
})

describe('预测成交', () => {
  const row = (status: string, projected: number | null) => ({
    clock: '10:30',
    cumAmount: 6e11,
    prevTotal: 1.2e12,
    projected,
    status,
    profileDays: 5,
  })
  const render = (rows: unknown[], more: { reason?: string } = {}) =>
    html(
      <TurnoverBoardView
        {...({ rows, reason: null, stale: null, prevChange: 0.0214, prevRedRate: 0.68, ...more } as Parameters<
          typeof TurnoverBoardView
        >[0])}
      />,
    )
  it('写预测、依据和昨日涨停今日', () => {
    const text = words(render([row('ok', 1.3e12)]))
    expect(text).toContain('估算 · 按近 5 日分时节奏')
    expect(text).toMatch(/昨日涨停今日 \+2\.14%/)
    expect(text).toContain('68%')
  })
  it('算不了写为什么，不给数；没有分时写原因', () => {
    expect(render([row('too_early', null)])).toContain('开盘太早，暂不估算')
    expect(render([row('few_days', null)])).toContain('近几日分时只有 5 天')
    expect(render([], { reason: '上游超时' })).toContain('上游超时')
    expect(render([])).toContain('还没有分时')
  })
})

describe('右栏那只票在格子里点亮', () => {
  const ladder = (selected: string | null) =>
    html(
      <BoardStockContext value={selected}>
        <LadderBoardView
          stocks={[
            {
              code: '600001.XSHG',
              name: '甲',
              tier: 2,
              sealed: true,
              down: false,
              change: 0.1,
              topics: [],
              industry: '机器人',
              sealAmount: null,
              span: null,
              marks: [{ m: 0, sealed: true }],
              auction: false,
              vague: null,
            },
          ]}
          empty="这一天没有涨停"
          day="2026-12-24"
          end={240}
          exact
          group="theme"
          firsts
        />
      </BoardStockContext>,
    )
  it('连板回放：那一行 aria-selected；没选时没有', () => {
    expect(ladder('600001.XSHG')).toContain('aria-selected="true"')
    expect(ladder(null)).not.toContain('aria-selected="true"')
  })
})
