// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import type { DatasetProvider } from '../../../connections/sources/sources'
import { createPageGate } from './page-gate'

const setup = () => {
  const query = vi.fn<DatasetProvider['query']>().mockResolvedValue({ rows: [] } as never)
  const gate = createPageGate()
  return { query, gate, provider: gate.pass({ query }) }
}
const signal = () => new AbortController().signal
const settle = () => new Promise((resolve) => setTimeout(resolve))

describe('切走的页取数停在门外', () => {
  it('亮着照取；切走后一次都不发，切回来才发', async () => {
    const { query, gate, provider } = setup()
    await provider.query('cn.limitUp', {}, signal())
    expect(query).toHaveBeenCalledTimes(1)
    gate.open(false)
    const waiting = provider.query('cn.limitUp', { date: '2026-12-31' }, signal())
    await settle()
    expect(query).toHaveBeenCalledTimes(1)
    gate.open(true)
    await waiting
    expect(query).toHaveBeenLastCalledWith('cn.limitUp', { date: '2026-12-31' }, expect.any(AbortSignal))
  })

  it('等着的时候格子没了：不再发', async () => {
    const { query, gate, provider } = setup()
    gate.open(false)
    const gone = new AbortController()
    const waiting = provider.query('cn.limitUp', {}, gone.signal)
    gone.abort()
    await expect(waiting).rejects.toThrow()
    gate.open(true)
    await settle()
    expect(query).not.toHaveBeenCalled()
  })

  it('切回来叫一声；没切走过不叫', () => {
    const { gate } = setup()
    const listener = vi.fn()
    const stop = gate.onShow(listener)
    gate.open(true)
    expect(listener).not.toHaveBeenCalled()
    gate.open(false)
    gate.open(true)
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    gate.open(false)
    gate.open(true)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
