// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { earlierLayer } from './script-layer'
import type { Layer } from './types'

const pine = (id: string, title: string): Layer => ({
  id,
  ref: 'pine',
  hidden: false,
  script: `//@version=6\nstrategy("${title}")`,
})

describe('哪一层是这份脚本的旧版', () => {
  const layers = [pine('a', '均线'), pine('b', '突破'), pine('c', '均线'), { id: 'd', ref: 'rsi', hidden: false }]
  const find = (title: string, id?: string) => earlierLayer(layers, 'pine', pine('', title).script!, id)?.id

  it('记着的那一层优先，改了标题也认得；没记着认同名里最后加的', () => {
    expect(find('改了名', 'a')).toBe('a')
    expect(find('均线')).toBe('c')
    expect(find('均线', '删掉了的')).toBe('c')
  })

  it('没有同名的、没写标题的、别的引擎的，都当新脚本', () => {
    expect(find('新的')).toBeUndefined()
    expect(earlierLayer(layers, 'pine', 'plot(close)')).toBeUndefined()
    expect(earlierLayer(layers, 'script', pine('', '均线').script!)).toBeUndefined()
    expect(find('均线', 'd')).toBe('c')
  })
})
