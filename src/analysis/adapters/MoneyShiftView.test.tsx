// SPDX-License-Identifier: AGPL-3.0-only
// 「资金轮动」画法：标题里的答案跟框的那一段对得上；没有数据、取不到、票还在读时写清楚，不画空图。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { FlowBoard } from '../money-shift-model'
import { MoneyShiftView, type MoneyShiftProps } from './MoneyShiftView'

beforeAll(() => activateLocale('zh-CN'))

const board = (name: string, perMinute: number, change = 0): FlowBoard => ({
  code: `c-${name}`,
  name,
  trail: Array.from({ length: 61 }, (_, m) => ({ m, net: m * perMinute * 1e8, change: (change * m) / 60 })),
})
const boards = [board('证券', 0.5, 1), board('白酒', 0.2, -1), board('半导体', -0.4), board('融资融券', 9)]
const render = (props: Partial<MoneyShiftProps> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <MoneyShiftView
        boards={boards.slice(0, 3)}
        empty="没有快照"
        boardType="industry"
        asOf={Date.parse('2026-12-24T10:30:00+08:00')}
        minutes={30}
        labels={false}
        picked=""
        stocks={undefined}
        {...props}
      />
    </I18nProvider>,
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

describe('资金轮动', () => {
  it('答案：这一段流出最多、流进最多、合计、进了钱没涨的', () => {
    const text = render()
    expect(text).toContain('10:00–10:30')
    expect(text).toMatch(/流出最多 半导体 1 ?2 ?\. ?0 ?0 ?亿/)
    expect(text).toMatch(/流入最多 证券 1 ?5 ?\. ?0 ?0 ?亿/)
    expect(text).toContain('3 个行业合计流入 9.00亿')
    expect(text).toContain('资金流入但没涨 1 个')
  })
  it('概念：不是题材的默认藏着、不合计；要看时一起算', () => {
    const hidden = render({ boardType: 'concept', boards })
    expect(hidden).toContain('只看题材，已隐藏 1 个')
    expect(hidden).toContain('流入最多 证券')
    expect(hidden).not.toContain('合计流')
    expect(render({ boardType: 'concept', boards, labels: true })).toContain('流入最多 融资融券')
  })
  it('没有数据写原因；缺的分钟写出来', () => {
    expect(render({ boards: [] })).toContain('没有快照')
    expect(render({ incomplete: '10:30 之前缺 3 分钟的快照' })).toContain('10:30 之前缺 3 分钟的快照')
  })
  it('点中的板块：正在读、取不到、没有上榜的、有票', () => {
    expect(render({ picked: '证券' })).toContain('证券：正在读取')
    expect(render({ picked: '证券', stocksReason: '新浪连不上' })).toContain('新浪连不上')
    expect(render({ picked: '证券', stocks: [] })).toContain('没有上榜个股')
    const text = render({
      picked: '证券',
      stocks: [{ symbol: '600030.XSHG', name: '中信证券', change: 0.0366, main: 3.2e8, sealed: true }],
    })
    expect(text).toContain('证券 +15.00亿')
    expect(text).toMatch(/中信证券 \+3\.66% 今天主力 \+3\.20亿 涨停/)
  })
})
