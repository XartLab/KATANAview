// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { labelsIn, pickLabel } from './inspect-target'

describe('检查模式下认文案标记', () => {
  it('哈希标记去掉 #，显式 id 照原样，带占位符的后缀不影响', () => {
    expect(labelsIn('⟦#ab12cd⟧ {count} 和 ⟦study.rsi.title⟧').map((label) => label.id)).toEqual([
      'ab12cd',
      'study.rsi.title',
    ])
    expect(labelsIn('普通文字')).toEqual([])
  })

  it('按偏移取覆盖它的那一个；没有偏移时只有一个才认', () => {
    const text = '⟦#aaaaaa⟧ 与 ⟦#bbbbbb⟧'
    expect(pickLabel(text, 2)).toBe('aaaaaa')
    expect(pickLabel(text, 15)).toBe('bbbbbb')
    expect(pickLabel(text, 10)).toBe('aaaaaa') // 中间的空白取最近的
    expect(pickLabel(text, null)).toBeNull()
    expect(pickLabel('⟦#aaaaaa⟧', null)).toBe('aaaaaa')
    expect(pickLabel('没有', 0)).toBeNull()
  })
})
