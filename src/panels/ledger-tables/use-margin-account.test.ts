// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vite-plus/test'
import { useMarginAccount } from './use-margin-account'
import type { PanelHost } from '../kit/host'

// 测试环境没有 DOM；保留同一组件的 ref，在账户变化时先清理旧 effect 再运行新 effect。
const state = vi.hoisted(() => ({ ref: undefined as unknown, effects: [] as Array<() => void | (() => void)> }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: () => [null, () => {}],
  useRef: (initial: unknown) => (state.ref ??= { current: initial }),
  useEffect: (effect: () => void) => state.effects.push(effect),
}))

it('读取 A 还未返回时切到 B，不能丢掉 B 的请求', async () => {
  const account = vi.fn(async (_id: string) => ({ ok: true, account: null }))
  const execution = { margin: { account } } as unknown as PanelHost['execution']
  function render(id: string) {
    useMarginAccount(execution, id, id)
    const cleanups = state.effects.splice(0).map((effect) => effect())
    return () => cleanups.forEach((cleanup) => cleanup?.())
  }
  const first = render('A')
  first()
  const second = render('B')
  await Promise.resolve()
  await Promise.resolve()
  expect(account.mock.calls.map(([id]) => id)).toEqual(['A', 'B'])
  second()
})
