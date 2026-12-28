// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vite-plus/test'
import { windowsCommandLine } from './pnpm-exec.ts'

test('cmd 元字符留在引号里，结尾反斜杠不吃掉引号', () => {
  expect(windowsCommandLine(['add', 'demo@^1.0.0 & calc', 'C:\\a b\\'])).toBe(
    'pnpm "add" "demo@^1.0.0 & calc" "C:\\a b\\\\"',
  )
})

test.each(['a"b', '%PATH%', 'a!b', 'a\nb'])('引号挡不住的字符直接拒绝：%j', (arg) => {
  expect(() => windowsCommandLine(['add', arg])).toThrow('不能传给 pnpm')
})
