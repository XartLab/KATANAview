// SPDX-License-Identifier: AGPL-3.0-only
// 「板块强弱图」画法：答案、日期与点中的板块对得上；天数不够、没有成分、还在读时写清楚。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { QuadBoard } from '../board-quadrant-model'
import { BoardQuadrantView, type BoardQuadrantProps } from './BoardQuadrantView'

beforeAll(() => activateLocale('zh-CN'))

const DAYS = 16
const board = (name: string, of: (day: number) => number): QuadBoard => ({
  name,
  signals: [],
  days: Array.from({ length: DAYS }, (_, day) => of(day)),
  ranks: [],
})
// 甲一直强、越来越强；乙一直弱、越来越弱；丙前面弱、后面在回来，丁正好反过来。
const boards = [
  board('甲', (day) => 0.001 * day),
  board('乙', (day) => -0.001 * day),
  board('丙', (day) => (day < 12 ? -0.02 : 0.02)),
  board('丁', (day) => (day < 12 ? 0.02 : -0.02)),
]
const dates = Array.from({ length: DAYS }, (_, day) => `2026-12-${String(day + 1).padStart(2, '0')}`)
const text = (props: Partial<BoardQuadrantProps> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <BoardQuadrantView
        boards={boards}
        dates={dates}
        empty="还不够画的天数"
        kind="concept"
        look={10}
        hidden={2}
        labels={false}
        picked=""
        members={[]}
        total={props.members?.length ?? 0}
        {...props}
      />
    </I18nProvider>,
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

describe('板块强弱图', () => {
  it('答案：最新一天，领涨与转强各几个、最突出的是谁', () => {
    const say = text()
    expect(say).toContain('12-16 领涨 1 个 最强 甲 转强 1 个 最快 丙')
    expect(say).toContain('只看题材，藏了 2 个')
  })
  it('天数不够：写原因，不画空图', () => {
    expect(text({ dates: dates.slice(0, 8) })).toBe(' 还不够画的天数 ')
    expect(text({ boards: [] })).toBe(' 还不够画的天数 ')
  })
  it('点中的板块：在读、没有成分、有票', () => {
    expect(text()).toContain('点一个板块，看它走过的路和里面的票')
    expect(text({ picked: '甲', members: undefined })).toContain('甲 正在读取')
    expect(text({ picked: '甲' })).toContain('没有取到成分')
    expect(text({ picked: '甲', members: [{ symbol: '1', name: '某股', change: 0.1, boards: 2 }] })).toContain(
      '甲 1 只 某股 +10.0% 2 板',
    )
  })
})
