// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

// 探测函数有模块级缓存：每个用例重新载入模块、换一份假的 navigator。
const probeWith = async (navigatorStub: unknown) => {
  vi.resetModules()
  vi.stubGlobal('navigator', navigatorStub)
  const { webGpuAvailable } = await import('./webgpu')
  return webGpuAvailable()
}

describe('webGpuAvailable：回落的门', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('navigator.gpu 不在：不可用', async () => {
    expect(await probeWith({})).toBe(false)
  })

  it('requestAdapter() 拿到 null：不可用', async () => {
    expect(await probeWith({ gpu: { requestAdapter: async () => null } })).toBe(false)
  })

  it('requestAdapter() 抛错：不可用，不报错', async () => {
    const gpu = {
      requestAdapter: async () => {
        throw new Error('adapter lost')
      },
    }
    expect(await probeWith({ gpu })).toBe(false)
  })

  it('拿到适配器：可用；探测只做一次', async () => {
    const requestAdapter = vi.fn(async () => ({}))
    vi.resetModules()
    vi.stubGlobal('navigator', { gpu: { requestAdapter } })
    const { webGpuAvailable } = await import('./webgpu')
    expect(await webGpuAvailable()).toBe(true)
    expect(await webGpuAvailable()).toBe(true)
    expect(requestAdapter).toHaveBeenCalledTimes(1)
  })
})
