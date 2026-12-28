// SPDX-License-Identifier: AGPL-3.0-only
// 顶栏菜单的纯函数（#2784）：照金样例（top-menu.golden.json）逐条核对显示顺序、排序、徽标的写法。
import { describe, expect, it } from 'vite-plus/test'
import golden from './top-menu.golden.json'
import {
  badgeText,
  decodeTopMenu,
  reorderTopMenu,
  setTopMenuBadge,
  setTopMenuHidden,
  topMenuRows,
  visibleTopMenu,
} from './top-menu'

describe('金样例：目录 + 设置 → 显示顺序', () => {
  for (const sample of golden.resolve)
    it(sample.name, () => {
      const prefs = decodeTopMenu(sample.prefs)
      expect(topMenuRows(sample.pinned, prefs)).toEqual(sample.rows)
      expect(visibleTopMenu(sample.pinned, prefs).map((row) => row.kind)).toEqual(sample.visible)
    })
})

describe('金样例：排序', () => {
  for (const sample of golden.reorder)
    it(sample.name, () => {
      expect(reorderTopMenu(decodeTopMenu(sample.prefs), sample.next).order).toEqual(sample.order)
    })
})

describe('金样例：徽标的字', () => {
  for (const sample of golden.badge)
    it(`${String(sample.count)} → ${String(sample.text)}`, () => expect(badgeText(sample.count)).toBe(sample.text))
})

describe('改设置', () => {
  it('隐藏、再显示；徽标开、静音、关', () => {
    let prefs = decodeTopMenu(null)
    prefs = setTopMenuHidden(prefs, 'chart', true)
    expect(prefs.hidden).toEqual(['chart'])
    prefs = setTopMenuHidden(setTopMenuHidden(prefs, 'chart', true), 'chart', false)
    expect(prefs.hidden).toEqual([])
    prefs = setTopMenuBadge(prefs, 'inbox', 'on')
    prefs = setTopMenuBadge(prefs, 'inbox', 'muted')
    expect(prefs.badges).toEqual({ inbox: 'muted' })
    expect(setTopMenuBadge(prefs, 'inbox', 'off').badges).toEqual({})
  })

  it('排序后读回来顺序不变（存档往返）', () => {
    const pinned = ['chart', 'inbox', 'alerts']
    const prefs = reorderTopMenu(decodeTopMenu(null), ['alerts', 'inbox', 'chart'])
    const again = decodeTopMenu(JSON.parse(JSON.stringify(prefs)))
    expect(visibleTopMenu(pinned, again).map((row) => row.kind)).toEqual(['alerts', 'inbox', 'chart'])
  })
})
