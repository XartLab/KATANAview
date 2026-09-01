'use client'

import { frame, init, surface, type Draw, type FramePass, type Gpu, type Surface, type TimerSpan } from 'vgpu'

export type GpuRasterCompositorOptions = {
  readonly label: string
  readonly dpr?: number | readonly [number, number]
  readonly clearColor?: readonly [number, number, number, number]
  readonly requiredFeatures?: readonly string[]
}

/**
 * Shared frame boundary for GPU raster layers.
 *
 * Layers own their pipelines and buffers, while this compositor owns the
 * device-backed surface, resize policy, and one frame submission boundary.
 */
export class GpuRasterCompositor {
  private gpu: Gpu | null = null
  private target: Surface | null = null
  private canvas: HTMLCanvasElement | null = null

  async attach(canvas: HTMLCanvasElement, options: GpuRasterCompositorOptions): Promise<boolean> {
    if (this.target) return true
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false
    try {
      try {
        this.gpu = await init({ requiredFeatures: options.requiredFeatures })
      } catch {
        this.gpu = await init()
      }
      this.canvas = canvas
      this.target = surface(this.gpu, canvas, {
        autoResize: true,
        dpr: options.dpr ?? [1, 2],
        clearColor: options.clearColor,
        label: options.label,
      })
      return true
    } catch {
      this.detach()
      return false
    }
  }

  get device(): Gpu | null {
    return this.gpu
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
    if (!this.gpu || !this.target) return
    frame(this.gpu, (currentFrame) => {
      currentFrame.pass({ target: this.target!, timer: timer ?? undefined }, draw)
    })
  }

  detach(): void {
    this.target?.dispose()
    this.target = null
    this.gpu?.dispose()
    this.gpu = null
    this.canvas = null
  }
}
