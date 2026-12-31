// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { withEquitySizing } from '../../../analysis/pine/costs'
import { MAX_SCRIPT_CHARS } from '../../../analysis/script/definition'
import { applyEquitySizing } from './FillNotice'

describe('策略回测自动按本金比例下单', () => {
  it('超过 32k 字符的大型 Pine 策略不再因长度上限被拒', async () => {
    const source = `//@version=6
strategy("Swing (1h)", overlay=true, initial_capital=10000)
${'// 参数说明\n'.repeat(6000)}if bar_index == 1
    strategy.entry("L", strategy.long)`
    const next = withEquitySizing(source)!
    expect(next.length).toBeGreaterThan(MAX_SCRIPT_CHARS)

    const verify = vi.fn(async () => true)
    const isCurrent = vi.fn(() => true)
    const save = vi.fn(async () => ({ ok: true as const }))

    const result = await applyEquitySizing({ source, script: next, verify, isCurrent, save })
    expect(result).toEqual({ ok: true })
    expect(verify).toHaveBeenCalledWith(source, next)
    expect(save).toHaveBeenCalledWith(next, isCurrent)
  })

  it('校验失败、源码已改或保存失败时按原因返回且不误存', async () => {
    const save = vi.fn(async () => ({ ok: true as const }))
    expect(
      await applyEquitySizing({
        source: undefined,
        script: 'strategy("A")',
        verify: async () => true,
        isCurrent: () => true,
        save,
      }),
    ).toEqual({ ok: false, kind: 'verify' })
    expect(
      await applyEquitySizing({
        source: 'strategy("A")',
        script: 'strategy("B")',
        verify: async () => false,
        isCurrent: () => true,
        save,
      }),
    ).toEqual({ ok: false, kind: 'verify' })
    expect(
      await applyEquitySizing({
        source: 'strategy("A")',
        script: 'strategy("B")',
        verify: async () => true,
        isCurrent: () => false,
        save,
      }),
    ).toEqual({ ok: false, kind: 'stale' })
    expect(save).not.toHaveBeenCalled()

    expect(
      await applyEquitySizing({
        source: 'strategy("A")',
        script: 'strategy("B")',
        verify: async () => true,
        isCurrent: () => true,
        save: async () => ({ ok: false, message: '保存失败' }),
      }),
    ).toEqual({ ok: false, kind: 'save', message: '保存失败' })
  })
})
