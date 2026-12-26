// SPDX-License-Identifier: AGPL-3.0-only
// 「涨停留存」画法：答案、每分钟几只、掉了的写哪一分钟；没有票时写原因。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { HoldStock } from '../auction-hold-model'
import { AuctionHoldView, type AuctionHoldProps } from './AuctionHoldView'

beforeAll(() => activateLocale('zh-CN'))

const stock = (name: string, boards: number | null, upTo: number, after: boolean | null = null): HoldStock => ({
  code: name,
  name,
  boards,
  cap: 1e10,
  points: Array.from({ length: 11 }, (_, minute) => (minute <= upTo ? { matched: 1e6, rest: 2e8 } : null)),
  after,
})
const stocks = [stock('甲', 3, 10), stock('乙', 0, 10), stock('丙', 1, 4)]
const text = (props: Partial<AuctionHoldProps> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <AuctionHoldView
        stocks={stocks}
        recorded={Array.from({ length: 11 }, (_, minute) => minute)}
        empty="没有存这一天"
        day="2026-12-25"
        show="all"
        {...props}
      />
    </I18nProvider>,
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

describe('涨停留存', () => {
  it('答案：最后一分钟几只、走了几只、没撮合的买单；掉了的写几点', () => {
    const say = text()
    expect(say).toContain('12-25 9:25 留在涨停价')
    expect(say).toContain('新增 0 只')
    expect(say).toContain('未撮合买单 4.00亿')
    expect(say).toContain('3 9:15 3 9:16')
    expect(say).toContain('2 9:20')
    expect(say).toContain('昨天 3 板以上 1 / 1 只 甲 2.0%')
    expect(say).toContain('昨天首板 0 / 1 只 丙 9:20 掉')
    expect(say).not.toContain('实心圆')
  })
  it('卖的多写「卖」，不写负号；四舍五入成 0 的不写负零', () => {
    const selling = (rest: number) => ({
      ...stock('甲', 3, 10),
      points: stocks[0]!.points.map(() => ({ matched: 1, rest })),
    })
    expect(text({ stocks: [selling(-3e7)] })).toContain('甲 卖 0.3%')
    expect(text({ stocks: [selling(-1e6)] })).toContain('甲 0.0%')
  })
  it('最后一分钟都掉光了：写 0 只，不停在前一分钟', () => {
    const say = text({ stocks: [stock('甲', 3, 8), stock('乙', 0, 9)] })
    expect(say).toContain('12-25 9:25 留在涨停价')
    expect(say).toContain('0 9:25')
  })
  it('ST 的昨天几板不知道：单独一组，写明为什么', () => {
    const say = text({ stocks: [stock('*ST景谷', null, 10), stock('甲', 0, 10, false)] })
    expect(say).toContain('昨天连板数未知 1 / 1 只 *ST景谷')
    expect(say).toContain('涨停池不含 ST')
    expect(text()).not.toContain('涨停池不含 ST')
  })
  it('只看一种；开盘后知道封住没有才写那一句；没有票写原因', () => {
    expect(text({ show: 'gone' })).not.toContain('甲')
    expect(text({ show: 'on' })).not.toContain('丙')
    expect(text({ stocks: [stock('甲', 3, 10, true)] })).toContain('实心圆：开盘后封住')
    expect(text({ stocks: [] })).toBe(' 没有存这一天 ')
  })
})
