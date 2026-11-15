// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vite-plus/test'
import { signCommand } from './token.ts'

// 与 bridges/qmt/tests/test_bridge.py 的 VectorTests 同一组向量（桥的 Python 实现签出来的）
const SECRET = '0123456789abcdef-secret'

test('下单令牌与桥的实现逐字节一致', () => {
  expect(
    signCommand(
      SECRET,
      { op: 'order', code: '600000.SH', side: 'buy', qty: 100, price: '10.5', remark: 'kc1' },
      1_000_000,
      { nonce: 'aabbcc' },
    ),
  ).toBe('v1.aabbcc.1000000.1030000.a1a106130d31482bbf4d2e303d9aaeafc99e99fbdf47e1677fe94159775a2947')
})

test('撤单令牌与桥的实现逐字节一致', () => {
  expect(signCommand(SECRET, { op: 'cancel', order_id: '1001' }, 1_000_000, { nonce: 'aabbcc' })).toBe(
    'v1.aabbcc.1000000.1030000.6ca59d6fccac3b3e41016b35a86d1359c4a1d7c88af9508dd0447311dfa35e0a',
  )
})

test('改任何一个字段签出来都不同', () => {
  const base = { op: 'order', code: '600000.SH', side: 'buy', qty: 100, price: '10.5', remark: 'kc1' } as const
  const at = signCommand(SECRET, base, 5, { nonce: 'n' })
  expect(signCommand(SECRET, { ...base, qty: 200 }, 5, { nonce: 'n' })).not.toBe(at)
  expect(signCommand(SECRET, base, 5, { nonce: 'm' })).not.toBe(at)
})
