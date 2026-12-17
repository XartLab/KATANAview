// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { EXPORT_COLUMNS, KEYWORD_LIMITS } from './news-model'

// #2189 第 4 节：界面自己的字（标签、按钮、空态、提示）里不出现「看涨、看跌、概率、预测、胜率」：新闻的方向是模型给的利好 / 利空 / 中性，
// 写成看涨看跌就读成价格判断了。标题和 gist 是第三方内容，原样显示，不在这里管。
const BANNED = /看涨|看跌|概率|预测|胜率|bullish|bearish|probabilit|forecast|prediction|win rate/i

describe('新闻面板的界面文案', () => {
  for (const locale of ['zh-CN', 'en']) {
    it(`${locale} 目录里没有价格判断的字眼`, () => {
      const text = readFileSync(new URL(`./locales/${locale}.po`, import.meta.url), 'utf8')
      expect(text.length).toBeGreaterThan(500)
      expect(text.match(BANNED)).toBeNull()
    })
  }
})

// 复制与导出给「全部列」：数据集（运行器的 FIELDS）以后加了列，这里漏了导出就红；只有翻页游标 nextCursor 不是新闻的一列。
describe('复制与导出的列', () => {
  it('列名与 news.feed 数据集的列一一对上（除 nextCursor 与 key 的位置）', () => {
    const source = readFileSync(
      new URL('../../../packages/service/example-packs/news/runner/map.mjs', import.meta.url),
      'utf8',
    )
    const block = source.slice(
      source.indexOf('export const FIELDS = ['),
      source.indexOf(']\n', source.indexOf('export const FIELDS = [')),
    )
    const fields = [...block.matchAll(/(?:time|text0|num|bool)\('(\w+)'/g)].map((match) => match[1])
    expect(fields.length).toBeGreaterThan(20)
    expect([...EXPORT_COLUMNS].sort()).toEqual(fields.filter((name) => name !== 'nextCursor').sort())
  })
})

// 关键词的上限以运行器为准（它拒掉超限的请求，整个面板就变成「新闻取不到」）：这里的数与运行器的常量对得上。
describe('关键词上限与运行器一致', () => {
  it('KEYWORD_LIMITS 等于 runner/client.mjs 的 ITEM_LENGTH_MAX、KEYWORDS_MAX、KEYWORD_LENGTH_MAX', () => {
    const source = readFileSync(
      new URL('../../../packages/service/example-packs/news/runner/client.mjs', import.meta.url),
      'utf8',
    )
    const read = (name: string) => Number(new RegExp(`export const ${name} = (\\d+)`).exec(source)?.[1])
    expect(KEYWORD_LIMITS).toEqual({
      total: read('ITEM_LENGTH_MAX'),
      words: read('KEYWORDS_MAX'),
      word: read('KEYWORD_LENGTH_MAX'),
    })
  })
})
