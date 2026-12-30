// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { exitField, exitOptions } from './panel-exits'
import { takesStopKey } from './use-stop-key'

const key = (over: object = {}) => ({
  code: 'KeyV',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  target: null,
  ...over,
})

it('指针在面板里按 V 才归止损下单，打字和快捷键照旧', () => {
  expect(takesStopKey(key(), true)).toBe(true)
  expect(takesStopKey(key(), false)).toBe(false)
  expect(takesStopKey(key({ ctrlKey: true }), true)).toBe(false)
  expect(takesStopKey(key({ code: 'KeyB' }), true)).toBe(false)
  expect(takesStopKey(key({ target: { tagName: 'INPUT' } as unknown as EventTarget }), true)).toBe(false)
})

it('随单止盈止损的下拉没有空值，默认是不带', () => {
  const ids = exitOptions().map(([id]) => id)
  expect(ids.every(Boolean)).toBe(true)
  expect(ids).toContain(exitField('flow').default)
})
