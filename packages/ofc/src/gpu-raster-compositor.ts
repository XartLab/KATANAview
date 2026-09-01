'use client'

import { frame, surface, type Frame, type FramePass, type Gpu, type Surface, type TimerSpan } from 'vgpu'
import { getSharedGpuDeviceManager, GpuDeviceManager, type GpuCapabilities, type GpuLease } from './gpu-runtime'

export type GpuRasterCompositorOptions = {
  readonly label: string
  readonly dpr?: number | readonly [number, number]
  readonly clearColor?: readonly [number, number, number, number]
}

/**
 * Shared frame boundary for GPU raster layers.
 *
 * Layers own their pipelines and buffers, while this compositor owns the device-backed
 * surface, resize policy, and one frame submission boundary. The manager lets future
 * layers lease the same device instead of creating independent browser GPU devices.
 */
export class GpuRasterCompositor {
  private readonly deviceManager: GpuDeviceManager
  private lease: GpuLease | null = null
  private target: Surface | null = null
  private canvas: HTMLCanvasElement | null = null

  constructor(deviceManager = getSharedGpuDeviceManager()) {
    this.deviceManager = deviceManager
  }

  async attach(canvas: HTMLCanvasElement, options: GpuRasterCompositorOptions): Promise<boolean> {
    if (this.target) return true
    try {
      this.lease = await this.deviceManager.acquire()
      if (!this.lease) return false
      this.canvas = canvas
      this.target = surface(this.lease.gpu, canvas, {
        autoResize: true,
        dpr: options.dpr ?? [1, 2],
        clearColor: options.clearColor,
        label: options.label,
      })
      return true
    } catch (error) {
      if (process.env.NODE_ENV !== 'production') {
        console.error(`[GpuRasterCompositor] ${options.label} attach failed`, error)
      }
      this.detach()
      return false
    }
  }

  get device(): Gpu | null {
    return this.lease?.gpu ?? null
  }

  get capabilities(): GpuCapabilities {
    return this.lease?.capabilities ?? this.deviceManager.currentCapabilities
  }

  get renderTarget(): Surface | null {
    return this.target
  }

  resize(width: number, height: number, dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1): void {
    if (!this.target) return
    const physicalWidth = Math.max(1, Math.round(width * dpr))
    const physicalHeight = Math.max(1, Math.round(height * dpr))
    if (this.target.size[0] !== physicalWidth || this.target.size[1] !== physicalHeight) {
      this.target.resize([physicalWidth, physicalHeight])
    }
  }

  submit(draw: (pass: FramePass) => void, timer?: TimerSpan | null): void {
    const gpu = this.device
    if (!gpu || !this.target) return
    frame(gpu, (currentFrame) => {
      currentFrame.pass({ target: this.target!, timer: timer ?? undefined }, draw)
    })
  }

  submitFrame(draw: (currentFrame: Frame) => void): void {
    const gpu = this.device
    if (!gpu || !this.target) return
    frame(gpu, draw)
  }

  detach(): void {
    this.target?.dispose()
    this.target = null
    this.lease?.release()
    this.lease = null
    this.canvas = null
  }
}
