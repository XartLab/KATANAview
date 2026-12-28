// SPDX-License-Identifier: AGPL-3.0-only
// 「轮到谁」画法：答案、行与棒子对得上；没有数据、没有涨停、取不到时写清楚，不画空图。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { RelayLane } from '../board-relay-model'
import { BoardRelayView, type BoardRelayProps } from './BoardRelayView'

beforeAll(() => activateLocale('zh-CN'))

const lane = (name: string, leads: [number, number][], change: (m: number) => number): RelayLane => ({
  code: `c-${name}`,
  name,
  leads,
  flow: 1.2e9,
  trail: Array.from({ length: 31 }, (_, m) => ({ m, change: change(m), gain: m === 0 ? null : 1 })),
})
const lanes = [
  lane('没领过', [], () => 0.5),
  lane('甲', [[1, 10]], (m) => (m <= 5 ? m : 5 - (m - 5) * 0.1)),
  lane('乙', [[11, 30]], (m) => (m <= 15 ? 1 : 1 + (m - 15) * 0.1)),
]
const render = (props: Partial<BoardRelayProps> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <BoardRelayView
        lanes={lanes}
        empty="没有快照"
        boardType="industry"
        near={30}
        asOf={Date.parse('2026-12-24T10:00:00+08:00')}
        hold={5}
        picked=""
        marks={[]}
        {...props}
      />
    </I18nProvider>,
  )
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('轮到谁', () => {
  it('此刻谁在领、领了多久，跟进去的结果，行按接棒先后', () => {
    const html = render()
    const text = textOf(html)
    expect(text).toContain('乙 领了 20 分')
    expect(text).toContain('传了 2 棒 一棒一般 10 分')
    expect(text).toContain('接棒时跟，下一棒来就走 1 回 0 回涨 −1.00%')
    expect(text).toContain('接棒时跟，拿到现在 2 回 1 回涨 −0.50%')
    expect([...html.matchAll(/data-key="c-([^"]+)"/g)].map((match) => match[1])).toEqual(['甲', '乙', '没领过'])
    // 只有一次交接，一根竖线。
    expect([...html.matchAll(/<path d="M11 \d+V\d+"/g)]).toHaveLength(1)
    expect(html).not.toContain('NaN')
  })

  it('同一个板块接了几次棒，名字旁写出来，行数跟上面的回数对得上', () => {
    const again = lane(
      '丙',
      [
        [1, 8],
        [17, 24],
      ],
      (m) => m,
    )
    const html = render({ lanes: [again, lane('丁', [[9, 16]], (m) => m)] })
    expect(textOf(html)).toContain('拿到现在 3 回 3 回涨')
    expect(
      [...html.matchAll(/kc-rl-turns[^>]*>([^/]*)<\//g)].map((match) => match[1]!.replace('<!-- -->', '')),
    ).toEqual(['×2'])
  })

  it('门槛比谁领得都久：没人领、没有棒子，行还在', () => {
    const text = textOf(render({ hold: 25 }))
    expect(text).toContain('现在没人领')
    expect(text).toContain('传了 0 棒')
    expect(text).toContain('还没有')
    expect(text).toContain('没领过')
  })

  it('点中的板块写今天的涨停；没有、在读、取不到各有各的话', () => {
    const mark = { symbol: '600001.XSHG', name: '子丑', m: 12, clock: '09:42', streak: 2 }
    expect(textOf(render({ picked: '乙', marks: [mark] }))).toContain('乙 涨停 1 只 09:42 子丑 2板')
    expect(render({ picked: '乙', marks: [mark] })).toContain('kc-rl-dot')
    expect(textOf(render({ picked: '乙' }))).toContain('乙：今天没有涨停')
    expect(textOf(render({ picked: '乙', marks: undefined }))).toContain('乙：正在读取')
    expect(textOf(render({ picked: '乙', marksReason: '新浪不通' }))).toContain('新浪不通')
  })

  it('没有快照：写原因，不画空图', () => {
    const html = render({ lanes: [] })
    expect(html).toContain('没有快照')
    expect(html).not.toContain('data-testid="board-relay"')
  })
})
