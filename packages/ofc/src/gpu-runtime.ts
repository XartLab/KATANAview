import { init, type Gpu } from 'vgpu'

export type GpuCapabilities = {
  readonly webgpu: boolean
  readonly timestampQuery: boolean
  readonly shaderF16: boolean
  readonly float16Filterable: boolean
  readonly maxStorageBufferBindingSize: number | null
}

export const NO_GPU_CAPABILITIES: GpuCapabilities = {
  webgpu: false,
  timestampQuery: false,
  shaderF16: false,
  float16Filterable: false,
  maxStorageBufferBindingSize: null,
}

export function inspectGpuCapabilities(gpu: Gpu | null): GpuCapabilities {
  if (!gpu) return NO_GPU_CAPABILITIES
  const features = gpu.device.features
  return {
    webgpu: true,
    timestampQuery: features.has('timestamp-query'),
    shaderF16: features.has('shader-f16'),
    float16Filterable: features.has('float16-filterable'),
    maxStorageBufferBindingSize: gpu.device.limits.maxStorageBufferBindingSize || null,
  }
}

export type GpuLease = {
  readonly gpu: Gpu
  readonly capabilities: GpuCapabilities
  release(): void
}
 
/**
 * Process-wide manager used by panels that render into separate canvases.
 * All leases still share one browser WebGPU device; the last release disposes it.
 */
let sharedGpuDeviceManager: GpuDeviceManager | null = null

export function getSharedGpuDeviceManager(): GpuDeviceManager {
  sharedGpuDeviceManager ??= new GpuDeviceManager()
  return sharedGpuDeviceManager
}

/**
 * Owns one browser WebGPU device and leases it to all custom renderers in an engine.
 * Optional features are inspected after init; none are required for baseline rendering.
 */
export class GpuDeviceManager {
  private gpu: Gpu | null = null
  private capabilities = NO_GPU_CAPABILITIES
  private initializing: Promise<void> | null = null
  private leases = 0
  private failed = false

  async acquire(): Promise<GpuLease | null> {
    if (!this.gpu && !this.failed) {
      this.initializing ??= this.initialize()
      await this.initializing
    }
    if (!this.gpu) return null

    this.leases += 1
    let released = false
    return {
      gpu: this.gpu,
      capabilities: this.capabilities,
      release: () => {
        if (released) return
        released = true
        this.leases -= 1
        if (this.leases === 0) this.dispose()
      },
    }
  }

  get current(): Gpu | null {
    return this.gpu
  }

  get currentCapabilities(): GpuCapabilities {
    return this.capabilities
  }

  dispose(): void {
    if (!this.gpu) return
    this.gpu.dispose()
    this.gpu = null
    this.capabilities = NO_GPU_CAPABILITIES
    this.leases = 0
  }

  private async initialize(): Promise<void> {
    try {
      if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
        this.failed = true
        return
      }
      this.gpu = await init()
      this.capabilities = inspectGpuCapabilities(this.gpu)
    } catch {
      this.failed = true
      this.gpu = null
      this.capabilities = NO_GPU_CAPABILITIES
    } finally {
      this.initializing = null
    }
  }
}
