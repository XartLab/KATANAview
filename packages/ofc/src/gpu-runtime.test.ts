import { describe, expect, it } from 'vitest'
import type { Gpu } from 'vgpu'
import { GpuDeviceManager, getSharedGpuDeviceManager, inspectGpuCapabilities, NO_GPU_CAPABILITIES } from './gpu-runtime'

function fakeGpu(features: readonly string[], maxStorageBufferBindingSize = 0): Gpu {
  return {
    device: {
      features: new Set(features),
      limits: { maxStorageBufferBindingSize },
    },
  } as unknown as Gpu
}

describe('GPU capability inspection', () => {
  it('reports an explicit unavailable state without a device', () => {
    expect(inspectGpuCapabilities(null)).toEqual(NO_GPU_CAPABILITIES)
  })

  it('reports optional WebGPU features independently', () => {
    expect(inspectGpuCapabilities(fakeGpu(['timestamp-query'], 134_217_728))).toEqual({
      webgpu: true,
      timestampQuery: true,
      shaderF16: false,
      float16Filterable: false,
      maxStorageBufferBindingSize: 134_217_728,
    })
  })

  it('returns no lease when the browser has no WebGPU entry point', async () => {
    await expect(new GpuDeviceManager().acquire()).resolves.toBeNull()
  })
  it('does not require enhancement features for a usable device', () => {
    expect(inspectGpuCapabilities(fakeGpu([], 65_536))).toEqual({
      webgpu: true,
      timestampQuery: false,
      shaderF16: false,
      float16Filterable: false,
      maxStorageBufferBindingSize: 65_536,
    })
  })
  it('returns the process-wide manager used by independent renderers', () => {
    expect(getSharedGpuDeviceManager()).toBe(getSharedGpuDeviceManager())
  })
})
