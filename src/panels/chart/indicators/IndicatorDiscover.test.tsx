// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import type { DataHave } from '../data-needs'
import { Discover } from './IndicatorDialog'

beforeAll(() => activateLocale('zh-CN'))

// 常用组合卡片（#1653）：要的数据当前数据源给不了，就写明缺什么、禁用「全部添加」、给「去连接」。
function render(have: DataHave | null) {
  return renderMarkup(
    <I18nProvider i18n={i18n}>
      <Discover
        market="general"
        category="all"
        recents={[]}
        favorites={[]}
        onAdd={() => {}}
        onAddPreset={() => {}}
        onChart={new Map()}
        have={have}
        onConnect={() => {}}
      />
    </I18nProvider>,
  )
}

const cards = (html: string) => html.split('<article').slice(1)
// class 里有 disabled: 前缀，只认属性
const DISABLED = /\sdisabled(=|\s|>)/
const addButton = (card: string) => /<button[^>]*>(?:(?!<\/button>).)*全部添加/s.exec(card)?.[0] ?? ''

describe('常用组合：数据源缺数据的卡片', () => {
  it('只有 K 线的数据源：要逐笔 / 盘口的组合禁用「全部添加」，写缺什么，给「去连接」', () => {
    const html = render({ tape: false, book: false, 'open-interest': false })
    const needy = cards(html).filter((card) => card.includes('当前数据源没有'))
    expect(needy.length).toBeGreaterThan(0)
    for (const card of needy) {
      expect(addButton(card)).toMatch(DISABLED)
      expect(card).toContain('去连接')
    }
    expect(html).toContain('要逐笔，当前数据源没有')
  })

  it('没有数据源：写还没有连接数据源', () => {
    expect(render(null)).toContain('还没有连接数据源')
  })

  it('数据都有：没有卡片被禁用，也没有「去连接」', () => {
    const html = render({ tape: true, book: true, 'open-interest': true })
    expect(html).not.toContain('当前数据源没有')
    expect(html).not.toContain('去连接')
    expect(addButton(cards(html)[0])).not.toMatch(DISABLED)
  })

  it('只需 K 线的组合在只有 K 线的数据源上照常能添加', () => {
    const html = render({ tape: false, book: false, 'open-interest': false })
    const plain = cards(html).filter((card) => card.includes('只需 K 线'))
    for (const card of plain) expect(addButton(card)).not.toMatch(DISABLED)
  })
})
