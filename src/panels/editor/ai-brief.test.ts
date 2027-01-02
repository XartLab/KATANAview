// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vite-plus/test'
import { aiBrief, withoutFence } from './ai-brief'

test('带上报错、回测和整段代码；没有的段不写', () => {
  const full = aiBrief({
    code: 'plot(clsoe)\n',
    problems: [{ line: 1, message: '没有 clsoe' }],
    result: { symbol: 'BTCUSDT', net: '+12.00', trades: 3, drawdown: '-4.00' },
  })
  expect(full).toContain('- 第 1 行：没有 clsoe')
  expect(full).toContain('净盈亏 +12.00，3 笔，最大回撤 -4.00')
  expect(full.endsWith('```pine\nplot(clsoe)\n```')).toBe(true)
  const bare = aiBrief({ code: 'plot(close)', problems: [] })
  expect(bare).not.toContain('报错')
  expect(bare).not.toContain('回测')
})

test('贴回来的代码块去掉外壳，普通文字不动', () => {
  expect(withoutFence('```pine\na = 1\nplot(a)\n```\n')).toBe('a = 1\nplot(a)')
  expect(withoutFence('a = "```"')).toBe('a = "```"')
  expect(withoutFence('改好了：\n```\na\n```')).toBe('改好了：\n```\na\n```')
})
