// SPDX-License-Identifier: AGPL-3.0-only
import { boardStat, type BoardMemberInput } from '@katanaview/market/cn-board-strength'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { BoardStrengthData } from '../use-board-strength'
import { BoardStrengthView, type BoardStrengthViewProps } from './BoardStrengthView'

beforeAll(() => activateLocale('zh-CN'))

const member = (symbol: string, name: string, changePercent: number | null, streak: number | null = 0) =>
  ({
    symbol,
    name,
    changePercent,
    turnoverRate: 3,
    amount: 5e8,
    floatMarketCap: 80e8,
    marketCap: 100e8,
    volumeRatio: null,
    streak,
    limitUp: streak === null ? null : streak > 0,
  }) satisfies BoardMemberInput

const boards = [
  boardStat('机器人', [
    member('A', '甲', 10, 2),
    member('B', '*ST 乙', 5),
    member('C', '丙', -1),
    member('D', '停牌', null),
  ]),
  boardStat('白酒', [member('E', '戊', -3), member('F', '己', -6)]),
  boardStat('光伏', [member('G', '庚', 1)]),
]

const data: BoardStrengthData = {
  candidates: boards.map((stat) => ({ code: stat.name, name: stat.name })),
  entries: boards.map((stat) => ({ status: 'ok' as const, candidate: { code: stat.name, name: stat.name }, rows: [] })),
  stats: boards,
  streak: { status: 'ok', streaks: new Map() },
}

const props: BoardStrengthViewProps = {
  status: 'ready',
  boardType: 'concept',
  sort: 'strength',
  data,
  linked: null,
}

const render = (override: Partial<BoardStrengthViewProps> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <BoardStrengthView {...props} {...override} />
    </I18nProvider>,
  )

describe('概念强度件', () => {
  it('两榜：领涨主线按强度，领跌方向不重复领涨主线里的板块；每行有强度、均涨幅、上涨占比、前三龙头', () => {
    const html = render()
    const leading = html.slice(html.indexOf('data-testid="bs-leading"'), html.indexOf('data-testid="bs-falling"'))
    const falling = html.slice(html.indexOf('data-testid="bs-falling"'), html.indexOf('data-testid="bs-matrix"'))
    expect([...leading.matchAll(/data-board="([^"]+)"/g)].map((match) => match[1])).toEqual(['机器人', '光伏'])
    expect([...falling.matchAll(/data-board="([^"]+)"/g)].map((match) => match[1])).toEqual(['白酒'])
    // 机器人：3 只有行情，2 涨 1 跌，上涨占比 67%，覆盖 75%（一只停牌），前三龙头是甲、*ST 乙、丙。
    const robot = leading.slice(leading.indexOf('data-board="机器人"'))
    expect(robot).toContain('67%')
    expect(robot).toContain('75%')
    expect([...robot.slice(0, robot.indexOf('</li>')).matchAll(/data-symbol="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'A',
      'B',
      'C',
    ])
  })

  it('缺项与覆盖率写在上面；成分表按龙头分排，拆解条只画有值的段，停牌的写「—」', () => {
    const html = render({ linked: '机器人' })
    expect(html).toContain('龙头分缺 量比')
    expect(html).toContain('1 个板块有成分没有行情')
    const members = html.slice(html.indexOf('data-testid="bs-members"'))
    expect(members).toContain('data-board="机器人"')
    expect([...members.matchAll(/data-symbol="([^"]+)"/g)].map((match) => match[1])).toEqual(['A', 'B', 'C', 'D'])
    // 量比缺：每根条最多 5 段；甲涨停 2 板，连板那一段在。
    const first = members.slice(members.indexOf('data-symbol="A"'), members.indexOf('data-symbol="B"'))
    expect(first.match(/class="kc-cb-seg/g)).toHaveLength(5)
    expect(first).toContain('data-key="boards"')
    expect(first).not.toContain('data-key="volume"')
    expect(first).toContain('5/6 项')
    // 甲涨停 2 板：名字旁边有连板徽标；*ST 乙那一行有 ST 标。
    expect(first).toContain('data-slot="streak-badge"')
    const second = members.slice(members.indexOf('data-symbol="B"'), members.indexOf('data-symbol="C"'))
    expect(second).toContain('kc-bs-st')
    // 停牌那只没有分：龙头分与拆解都是「—」，不画条。
    const halted = members.slice(members.indexOf('data-symbol="D"'))
    expect(halted).not.toContain('kc-cb-seg')
  })

  it('选中的板块跟联动组走：联动组没有板块时不自己挑一个，写提示；联动组的板块不在这一页时写明', () => {
    expect(render()).toContain('data-testid="bs-members-empty"')
    expect(render()).not.toContain('data-testid="bs-members"')
    expect(render({ linked: '白酒' })).toContain('data-testid="bs-members" data-board="白酒"')
    expect(render({ linked: '军工' })).toContain('联动组的板块「军工」不在这一页取到的板块里')
  })

  it('两榜按正负分：全涨的日子领跌方向是空态，不拿上涨的板块去填', () => {
    const up = [boards[0]!, boards[2]!]
    const html = render({ data: { ...data, stats: up } })
    expect(html).toContain('今天取到的板块都没跌')
    const falling = html.slice(html.indexOf('data-testid="bs-falling"'), html.indexOf('data-testid="bs-matrix"'))
    expect(falling).not.toContain('data-board=')
  })

  it('三种状态：在取名单、出错写原因、没有板块', () => {
    expect(render({ status: 'loading' })).toContain('data-testid="bs-loading"')
    expect(render({ status: 'error', reason: '新浪资金流向取不到' })).toContain('新浪资金流向取不到')
    expect(render({ data: { candidates: [], entries: [], stats: [], streak: { status: 'loading' } } })).toContain(
      '资金流向表里没有板块',
    )
    const partial = render({
      data: {
        ...data,
        entries: [
          ...data.entries,
          { status: 'error', candidate: { code: 'x', name: '军工' }, reason: { message: '上游超时' } },
          { status: 'loading', candidate: { code: 'y', name: '芯片' } },
        ],
        candidates: [...data.candidates, { code: 'x', name: '军工' }, { code: 'y', name: '芯片' }],
      },
    })
    expect(partial).toContain('正在取板块成分 4 / 5')
    expect(partial).toContain('1 个板块没取到成分：军工（上游超时）')
  })

  it('矩阵按选的排序：跌幅从低到高', () => {
    const html = render({ sort: 'drop' })
    const matrix = html.slice(html.indexOf('data-testid="bs-matrix"'), html.indexOf('data-testid="bs-members"'))
    expect([...matrix.matchAll(/data-board="([^"]+)"/g)].map((match) => match[1])).toEqual(['白酒', '光伏', '机器人'])
  })
})
