// SPDX-License-Identifier: AGPL-3.0-only
// 「快要封板的票」画法：两句答案、每行写什么；没有票时写原因。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { NEAR_PICK, nearStocks } from '../near-limit-model'
import { NearLimitView, type NearLimitProps } from './NearLimitView'

beforeAll(() => activateLocale('zh-CN'))

const row = (name: string, prevStreak: number, trail: (number | null)[][]) => ({
  symbol: `${name}.SZ`,
  name,
  limitPercent: 0.1,
  prevStreak,
  trail: JSON.stringify(trail),
})
const rows = [
  row('甲', 0, [[0, 1, 100]]),
  row('乙', 1, [
    [0, 2, 100],
    [100, 0, 200],
    [110, 0.5, 300],
  ]),
  row('丙', 0, [
    [0, 2, 100],
    [235, 0, 200],
  ]),
]
const text = (props: Partial<NearLimitProps> = {}) => {
  const end = props.end ?? 240
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <NearLimitView
        stocks={nearStocks(rows, end)}
        empty="今天没有"
        day="2026-12-25"
        end={end}
        pick={NEAR_PICK}
        {...props}
      />
    </I18nProvider>,
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
}

describe('快要封板的票', () => {
  it('答案：门槛以内几只、炸过又冲的几只、到过这么近的后来怎样；刚封上的写几点', () => {
    const say = text()
    expect(say).toContain('15:00 离涨停 1.5% 以内 2 只 其中炸过板的 1 只')
    expect(say).toContain('到过这么近的 3 只 碰到板 2 封到收盘 1')
    expect(say).toContain('乙 2 板 炸过 0.50%')
    expect(say).toContain('刚封上 丙 14:55')
  })
  it('还没收盘写「现在封着」；一只都没到过就直说', () => {
    expect(text({ end: 236 })).toContain('现在封着 1')
    expect(text({ pick: { ...NEAR_PICK, tier: 3 } })).toContain('今天还没有票到过这么近')
  })
  it('午休时写 11:30，不写还没到的 13:00；有票没取到要说', () => {
    expect(text({ end: 120 })).toContain('12-25 11:30')
    expect(text({ end: 120 })).not.toContain(' 13:00 离涨停')
    expect(text({ incomplete: '有 3 只的分时没取到' })).toContain('有票没取到，数会偏少：有 3 只的分时没取到')
  })
  it('没有票写原因', () => {
    expect(text({ stocks: [] })).toBe(' 今天没有 ')
  })
})
