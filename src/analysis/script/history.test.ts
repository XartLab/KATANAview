// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vite-plus/test'
import { addVersion, AUTO_GAP, MAX_VERSIONS, type ScriptVersion } from './history'

const version = (code: string, at: number, reason: ScriptVersion['reason'] = 'save'): ScriptVersion => ({
  script: 's',
  at,
  code,
  reason,
})

test('代码没变不多留一版，自己按的保存会认领自动留的那版', () => {
  const auto = [version('a', 0, 'auto')]
  expect(addVersion(auto, version('a', 5))).toEqual([version('a', 0, 'save')])
  expect(addVersion([version('a', 0)], version('a', 5, 'auto'))).toEqual([version('a', 0)])
})

test('自动留的隔够时间才加，空稿不留', () => {
  const list = [version('a', 0)]
  expect(addVersion(list, version('b', AUTO_GAP - 1, 'auto'))).toHaveLength(1)
  expect(addVersion(list, version('b', AUTO_GAP, 'auto'))).toHaveLength(2)
  expect(addVersion(list, version('b', 1))).toHaveLength(2)
  expect(addVersion(list, version(' \n', 1))).toHaveLength(1)
})

test('满了先丢最早一份自动留的，刚加的那份一定在', () => {
  const list = Array.from({ length: MAX_VERSIONS }, (_, i) => version(`v${i}`, i, i === 3 ? 'auto' : 'save'))
  const next = addVersion(list, version('new', 999))
  expect(next).toHaveLength(MAX_VERSIONS)
  expect(next.some((item) => item.code === 'v3')).toBe(false)
  expect(next.at(-1)?.code).toBe('new')
  const again = addVersion(next, version('auto', 999 + AUTO_GAP, 'auto'))
  expect(again[0].code).toBe('v1')
  expect(again.at(-1)?.code).toBe('auto')
})
