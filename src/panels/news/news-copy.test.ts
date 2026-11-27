// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'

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
