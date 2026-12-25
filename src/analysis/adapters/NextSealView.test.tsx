// SPDX-License-Identifier: AGPL-3.0-only
// 「明天谁容易接上」画法：框里几只、过去一年几成对得上；没有票、盘中、回头看都写清楚。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { pastOf, PICK, type NextStock } from '../next-seal-model'
import { NextSealView, type NextSealProps } from './NextSealView'

beforeAll(() => activateLocale('zh-CN'))

const stock = (name: string, over: Partial<NextStock> = {}): NextStock => ({
  code: name,
  name,
  tier: 1,
  minute: 580,
  ratio: 0.02,
  wide: false,
  topics: [],
  chance: 0.31,
  again: null,
  ...over,
})
const stocks = [stock('甲', { tier: 2, topics: ['液冷'] }), stock('乙', { minute: 860 }), stock('丙', { wide: true })]
const text = (props: Partial<NextSealProps> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <NextSealView
        stocks={stocks}
        empty="这一天没有封住的票"
        day="2026-12-24"
        before="2026-12-23"
        known={false}
        open={false}
        pick={PICK}
        {...props}
      />
    </I18nProvider>,
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

describe('明天谁容易接上', () => {
  it('答案：框是什么、几只、过去一年多少次；名单只有框里的', () => {
    const say = text()
    expect(say).toContain('12-24 10:00 前封上、封单占流通 1% 以上')
    expect(say).toContain(`过去一年这样的 ${pastOf(PICK).box.count} 次，第二天又封住`)
    expect(say).toContain('没接上的，第二天收盘平均')
    expect(say).toContain('开 +3.0% · 收 +1.9%')
    expect(say).toContain('开 +1.6% · 收 +1.4%')
    expect(say).toContain('甲 液冷 2 9:40 2.0% 31%')
    expect(say).not.toContain('乙')
    expect(say).not.toContain('丙')
    expect(say).not.toContain('盘中的封单还会变')
  })
  it('框里没有票：说往哪拖；一只都没有：写原因', () => {
    expect(text({ pick: { ...PICK, tier: 3 } })).toContain('框里没有票，把角往右下拖')
    expect(text({ stocks: [] })).toBe(' 这一天没有封住的票 ')
  })
  it('盘中提醒封单会变；回头看写接上几只', () => {
    expect(text({ open: true })).toContain('盘中的封单还会变')
    const known = [stock('甲', { again: true }), stock('乙', { again: false })]
    expect(text({ known: true, stocks: known })).toContain('这回接上 1 / 2')
    const live = text({ known: true, open: true, stocks: known })
    expect(live).toContain('到现在接上 1 / 2')
    expect(live).toContain('今天还没收盘，不是定论')
    expect(text({ before: null })).not.toContain('估得准不准')
  })
})
