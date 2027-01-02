// SPDX-License-Identifier: AGPL-3.0-only
import { Text } from '@codemirror/state'
import { expect, test } from 'vite-plus/test'
import { foldRange } from './code-view'

const doc = Text.of(['if a', '    b = 1', '', '    if c', '        d()', '', 'plot(b)'])
const folded = (line: number) => {
  const range = foldRange(doc, line)
  return range && doc.sliceString(range.from, range.to).split('\n').length - 1
}

test('折到块的最后一行，中间空行算在里面，末尾空行不算', () => {
  expect(folded(1)).toBe(4)
  expect(folded(4)).toBe(1)
  expect(folded(2)).toBe(null)
  expect(folded(3)).toBe(null)
  expect(folded(7)).toBe(null)
})
