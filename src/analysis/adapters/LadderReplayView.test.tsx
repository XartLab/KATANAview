// SPDX-License-Identifier: AGPL-3.0-only
// 「连板回放」画法：答案跟梯队对得上；没有票、没有逐笔时刻、还在读时写清楚。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { LadderMark, ReplayStock } from '../ladder-replay-model'
import { LadderReplayView, type LadderReplayProps } from './LadderReplayView'

beforeAll(() => activateLocale('zh-CN'))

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
const drop = (m: number): LadderMark => ({ m, sealed: false })
const stocks = [
  stock('三板甲', 3, [seal(0)], { auction: true, sealAmount: 3.2e8, topics: ['减速器'], span: { days: 5, boards: 3 } }),
  stock('没接上', 3, []),
  stock('回封乙', 2, [seal(10), drop(20), seal(30)]),
  stock('炸了丙', 1, [seal(5), drop(60)]),
]
const render = (props: Partial<LadderReplayProps> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <LadderReplayView
        stocks={stocks}
        empty="这一天没有涨停"
        day="2026-12-24"
        end={240}
        exact
        group="theme"
        firsts
        {...props}
      />
    </I18nProvider>,
  )
const text = (props?: Partial<LadderReplayProps>) =>
  render(props)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

describe('连板回放', () => {
  it('一档没封住的多了只露 8 只，其余收着，下一档不被挤走', () => {
    const many = Array.from({ length: 30 }, (_, index) => stock(`昨板${index}`, 2, []))
    const page = text({ stocks: [...many, stock('今天首板', 1, [seal(5)])] })
    expect(page).toContain('昨板7')
    expect(page).not.toContain('昨板8 ')
    expect(page).toContain('还有 22 只')
    expect(page).toContain('今天首板')
  })

  it('答案：封住、炸板、封板率、昨天涨停晋级、最高连板', () => {
    const say = text()
    expect(say).toContain('封板率 67%')
    expect(say).toContain('昨天涨停晋级 2/3')
    expect(say).toContain('最高连板 3 板 三板甲')
    expect(say).not.toContain('此刻封住的')
  })
  it('最高连板有好几只：先写板数，再写两个名字和总只数', () => {
    const say = text({ stocks: ['甲一', '乙二', '丙三'].map((name) => stock(name, 4, [seal(5)])) })
    expect(say).toContain('最高连板 4 板 甲一、乙二 等 3 只')
  })
  it('开盘后第一分钟封上的写 09:30，不写竞价', () => {
    expect(text({ stocks: [stock('开盘封', 1, [seal(0)])] })).toMatch(/开盘封 09:30/)
  })
  it('票上写清楚：竞价封的、回封、几点炸的、几天几板、封单', () => {
    const say = text()
    expect(say).toMatch(/三板甲 竞价 3\.20亿 5 天 3 板 减速器/)
    expect(say).toMatch(/回封乙 回封 10:00/)
    expect(say).toMatch(/炸了丙 炸 10:30/)
    expect(say).toMatch(/没接上 \+2\.1%/)
  })
  it('只看连板：不列首板，上面的只数照算', () => {
    const say = text({ firsts: false })
    expect(say).not.toContain('首板')
    expect(say).toContain('封板率 67%')
  })
  it('没有题材时只按行业分，不给切换', () => {
    const html = render({ stocks: stocks.map((item) => ({ ...item, topics: [] })) })
    expect(html).not.toContain('分组方式')
    expect(html).toContain('机器人')
  })
  it('没有票写原因；没有逐笔时刻、取不到、还在读分开写', () => {
    expect(text({ stocks: [] })).toContain('这一天没有涨停')
    expect(text({ exact: false })).toContain('这一天没有逐笔的封、开时刻；炸过板的个股')
    expect(text({ exact: false, reason: '东方财富连不上' })).toContain('东方财富连不上；炸过板的个股')
    expect(text({ exact: false, loading: true })).toContain('正在读取逐笔的封、开时刻')
  })
})
