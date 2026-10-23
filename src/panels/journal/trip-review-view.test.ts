// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { MAX_REVIEW_NOTE, type Tag, type TripReview } from '@katanaview/ledger'
import { activateLocale } from '../../i18n/i18n'
import { mistakeTags, noteHint, noteState, tagNameError, tagUsage, toggleTagId } from './trip-review-view'

beforeAll(() => activateLocale('zh-CN'))

const tag = (id: string, name: string, createdAt = 1): Tag => ({
  id,
  group: 'mistake',
  name,
  description: '',
  createdAt,
  rev: 1,
  deletedAt: null,
})
const review = (id: string, tagIds: string[]): TripReview => ({
  id,
  accountId: 'a',
  note: '',
  playbookId: null,
  tagIds,
  createdAt: 1,
  updatedAt: 1,
  rev: 1,
  deletedAt: null,
})

describe('笔记长度', () => {
  it('4000 字正好可以存，多一个字就超', () => {
    expect(noteState('字'.repeat(MAX_REVIEW_NOTE), '').over).toBe(0)
    expect(noteState('字'.repeat(MAX_REVIEW_NOTE + 1), '').over).toBe(1)
    expect(noteState('字'.repeat(MAX_REVIEW_NOTE + 37), '').over).toBe(37)
  })
  it('和已存的一样就不是未保存的改动', () => {
    expect(noteState('追高', '追高').dirty).toBe(false)
    expect(noteState('追高了', '追高').dirty).toBe(true)
    expect(noteState('', '').dirty).toBe(false)
  })
  it('超了的提示说超多少、不会保存；没超写字数', () => {
    expect(noteHint(noteState('x'.repeat(MAX_REVIEW_NOTE + 5), ''))).toContain('超出 5 字')
    expect(noteHint(noteState('abc', ''))).toContain('3 / 4000')
  })
})

describe('错误类型清单与勾选', () => {
  it('先建的在前，同时刻按名字', () => {
    expect(mistakeTags([tag('c', 'x', 3), tag('a', 'beta', 1), tag('b', 'alpha', 1)]).map((item) => item.id)).toEqual([
      'b',
      'a',
      'c',
    ])
  })
  it('勾选加在后面，取消去掉，不重复', () => {
    expect(toggleTagId(['a'], 'b', true)).toEqual(['a', 'b'])
    expect(toggleTagId(['a', 'b'], 'a', false)).toEqual(['b'])
    expect(toggleTagId(['a'], 'a', true)).toEqual(['a'])
  })
  it('数有多少份复盘在用', () => {
    const reviews = [review('1', ['a', 'b']), review('2', ['b']), review('3', [])]
    expect(tagUsage('a', reviews)).toBe(1)
    expect(tagUsage('b', reviews)).toBe(2)
    expect(tagUsage('z', reviews)).toBe(0)
  })
})

describe('错误类型的名字', () => {
  const tags = [tag('a', '追高'), tag('b', 'FOMO')]
  it('新建：空名、过长、重名（不分大小写、去首尾空格）都不行', () => {
    expect(tagNameError('   ', tags)).not.toBeNull()
    expect(tagNameError('长'.repeat(65), tags)).not.toBeNull()
    expect(tagNameError(' 追高 ', tags)).not.toBeNull()
    expect(tagNameError('fomo', tags)).not.toBeNull()
    expect(tagNameError('没止损', tags)).toBeNull()
  })
  it('改名：可以改成自己现在的名字，不能撞别人的', () => {
    expect(tagNameError('追高', tags, 'a')).toBeNull()
    expect(tagNameError('追高', tags, 'b')).not.toBeNull()
  })
})
