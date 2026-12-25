// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vite-plus/test'
import { marginReader } from './use-margin-account'

it('A 的请求在途时立即切到 B，只交付 B 的结果', async () => {
  const query = vi.fn(async (_id: string) => ({ ok: true as const, account: null }))
  const old = vi.fn()
  const next = vi.fn()
  const first = marginReader(query, 'A', old)
  const pending = first.refresh()
  first.dispose()
  const second = marginReader(query, 'B', next)
  await Promise.all([pending, second.refresh()])
  expect(query.mock.calls.map(([id]) => id)).toEqual(['A', 'B'])
  expect(old).not.toHaveBeenCalled()
  expect(next).toHaveBeenCalledOnce()
})

it('同账户在途时多次刷新合并为一次后续请求', async () => {
  const query = vi.fn(async () => ({ ok: true as const, account: null }))
  const reader = marginReader(query, 'A', vi.fn())
  const pending = [reader.refresh(), reader.refresh(), reader.refresh()]
  expect(query).toHaveBeenCalledOnce()
  await Promise.all(pending)
  expect(query).toHaveBeenCalledTimes(2)
})
