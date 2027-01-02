// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vite-plus/test'
import { decodeEditorView } from './editor-view'
import { afterClose, openTabs } from './open-tabs'

test('开着的脚本：删掉的不在，重复的只算一个，正在看的一定在', () => {
  expect(openTabs('a,b,a,gone', ['a', 'b', 'c'], 'c')).toEqual(['a', 'b', 'c'])
  expect(openTabs('', ['a'], undefined)).toEqual([])
  expect(openTabs(3, ['a'], 'a')).toEqual(['a'])
})

test('关掉正在看的换到右边，最后一个换到左边，关别的不换', () => {
  expect(afterClose(['a', 'b', 'c'], 'b', 'b')).toEqual({ tabs: ['a', 'c'], selected: 'c' })
  expect(afterClose(['a', 'b', 'c'], 'c', 'c')).toEqual({ tabs: ['a', 'b'], selected: 'b' })
  expect(afterClose(['a', 'b'], 'a', 'b')).toEqual({ tabs: ['b'], selected: 'b' })
  expect(afterClose(['a'], 'a', 'a')).toEqual({ tabs: [], selected: undefined })
})

test('读不懂的显示设置用默认，字号有上下限', () => {
  expect(decodeEditorView(null).suggest).toBe(true)
  expect(decodeEditorView('{"wrap":1,"zoom":99,"recent":["a",2]}')).toEqual({
    wrap: false,
    ruler: false,
    suggest: true,
    zoom: 10,
    recent: ['a'],
  })
})
