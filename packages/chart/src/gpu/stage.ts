// SPDX-License-Identifier: AGPL-3.0-only
import * as THREE from 'three/webgpu'

// 画图 Worker 里唯一的 GPU 上下文（决策记录 0006）：一个 three.js 渲染器画在一块不显示的画布上，每一层（一个热力面板）
// 画完马上把这块拷进面板自己的画布（three.js 手册 Multiple Canvases, Multiple Scenes 的另一种做法：离屏渲染再 drawImage）。
// 层的画面跟面板的文字层在同一块画布里，拖分隔条、最大化、缩放窗口时跟着面板一起变，不会跟面板错开一帧（铺在工作区底下
// 的共用画布会，手册里也提到「画得慢时会落在页面后面」，2026-10-07 在 测试机上看得到）。代价是每层每画一次多一次 GPU 拷贝。
// 默认 WebGL2 后端：这份负载上它的 CPU 开销不到 WebGPU 后端的一半（见 docs/architecture/gpu-spike.md）。
// 画布只长不缩，跟画过的最大一层一样大；改尺寸会清空画布，每层画之前本来就清，不碍事。

/** 一层：只管按自己的相机画自己的场景（相机用 CSS 像素，视口已按这一层的大小设好）。 */
export type StageLayer = { render(renderer: THREE.WebGPURenderer): void }

/** 拷到哪：主线程或 Worker 里的 2D 上下文。 */
export type StageTarget = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** Backend selection mode for GpuStage. */
export type StageBackend = 'auto' | 'webgpu' | 'webgl2'

/** Optional configuration for GpuStage enabling WebGPU backend selection and zero-copy presentation. */
export interface StageOptions {
  /** Backend preference; defaults to 'webgl2' to preserve existing benchmarked behavior unless opted in. */
  readonly backend?: StageBackend
  /**
   * Optional dedicated canvas for zero-copy GPU presentation.
   * When supplied, drawDirect() renders directly into this surface without per-frame drawImage copies.
   */
  readonly directSurface?: HTMLCanvasElement | OffscreenCanvas
}

/** Local WebGPU availability check (kept inline so stage.ts stays acyclic and does not pull compute-engine into main-thread footprint chunks). */
function hasWebGpuAdapterApi(): boolean {
  if (typeof navigator !== 'object' || navigator === null || !('gpu' in navigator)) return false
  const gpu: unknown = Reflect.get(navigator, 'gpu')
  return typeof gpu === 'object' && gpu !== null && typeof Reflect.get(gpu, 'requestAdapter') === 'function'
}

function resolveForceWebGL(backend: StageBackend): boolean {
  if (backend === 'webgl2') return true
  if (backend === 'webgpu') return false
  return !hasWebGpuAdapterApi()
}

export class GpuStage {
  private readonly canvas: HTMLCanvasElement | OffscreenCanvas
  private readonly directPresentation: boolean
  private readonly renderer: THREE.WebGPURenderer
  private readonly lostListeners = new Set<() => void>()
  private readonly onWebGlContextLost = (): void => {
    this.notifyContextLost()
  }
  private sharedDevice: unknown = null
  private ready = false
  private contextLost = false
  private disposed = false
  /** 后端名（WebGL2 / WebGPU），开发调试用。 */
  backend = ''

  /** onReady：渲染器初始化好了（之前的 draw 都返回 false），宿主借此重画一遍。 */
  constructor(onReady: () => void, onError: (error: unknown) => void, encoded = false, options: StageOptions = {}) {
    this.directPresentation = options.directSurface !== undefined
    this.canvas = options.directSurface ?? new OffscreenCanvas(1, 1)
    this.canvas.addEventListener('webglcontextlost', this.onWebGlContextLost)
    const forceWebGL = resolveForceWebGL(options.backend ?? 'webgl2')
    this.renderer = new THREE.WebGPURenderer({
      canvas: this.canvas as HTMLCanvasElement,
      antialias: false,
      alpha: true,
      forceWebGL,
    })
    this.renderer.autoClear = false
    // encoded：着色器输出就是画布上的字节（sRGB 编码值），不让渲染器再转一道。否则半透明叠色在线性空间里混，跟 Canvas2D 在编码值上混的结果不一样（实测差 20 级）。
    if (encoded) this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    // 尺寸、视口一律按设备像素给；层的相机用 CSS 像素，视口把它铺满，两者的比就是像素比。
    this.renderer.setPixelRatio(1)
    this.renderer.init().then(() => {
      if (this.disposed) return
      this.ready = true
      const backend: unknown = this.renderer.backend
      const isWebGpu =
        typeof backend === 'object' &&
        backend !== null &&
        Boolean((backend as { readonly isWebGPUBackend?: boolean }).isWebGPUBackend)
      this.backend = isWebGpu ? 'WebGPU' : 'WebGL2'
      if (typeof backend === 'object' && backend !== null && 'device' in backend) {
        const device = (backend as { readonly device?: unknown }).device ?? null
        this.sharedDevice = device
        if (typeof device === 'object' && device !== null && 'lost' in device) {
          const lost = (device as { readonly lost?: Promise<unknown> }).lost
          if (lost && typeof lost.then === 'function') {
            void lost.then(() => {
              this.notifyContextLost()
            })
          }
        }
      }
      onReady()
    }, onError)
  }

  private notifyContextLost(): void {
    if (this.disposed || this.contextLost) return
    this.contextLost = true
    for (const listener of this.lostListeners) listener()
  }

  /** Returns true when GpuStage was created with a dedicated zero-copy directSurface canvas. */
  isDirectPresentation(): boolean {
    return this.directPresentation
  }

  /** Returns the underlying rendering surface canvas. */
  getSurfaceCanvas(): HTMLCanvasElement | OffscreenCanvas {
    return this.canvas
  }

  /** Returns the initialized WebGPU GPUDevice when available, or null when using WebGL2 / not ready. */
  getSharedDevice(): unknown {
    return this.sharedDevice
  }

  /**
   * Renders directly into the bound GPU surface without performing a Canvas2D drawImage copy.
   * Intended for WebGPU GPUCanvasContext / dedicated overlay surfaces.
   */
  drawDirect(layer: StageLayer, width: number, height: number, ratio: number): boolean {
    if (!this.ready) return false
    const w = Math.round(width * ratio)
    const h = Math.round(height * ratio)
    if (w <= 0 || h <= 0) return true
    if (w !== this.canvas.width || h !== this.canvas.height) {
      this.renderer.setSize(w, h, false)
    }
    const renderer = this.renderer
    renderer.setViewport(0, 0, w, h)
    renderer.setScissor(0, 0, w, h)
    renderer.setScissorTest(true)
    renderer.setClearColor(0x000000, 0)
    renderer.clear()
    layer.render(renderer)
    return true
  }

  /**
   * 画一层，拷进 target 的 origin（设备像素，缺省左上角）处，大小 width × height（CSS 像素，像素比 ratio）。还没初始化好返回 false。
   * 拷贝在同一个任务里紧跟着画：画布的内容这时还在，下一层再画也不影响已经拷走的。
   */
  draw(
    layer: StageLayer,
    target: StageTarget,
    width: number,
    height: number,
    ratio: number,
    origin: { x: number; y: number } = { x: 0, y: 0 },
  ): boolean {
    if (!this.ready) return false
    const w = Math.round(width * ratio)
    const h = Math.round(height * ratio)
    if (w <= 0 || h <= 0) return true
    if (w > this.canvas.width || h > this.canvas.height)
      this.renderer.setSize(Math.max(w, this.canvas.width), Math.max(h, this.canvas.height), false)
    const renderer = this.renderer
    // WebGPURenderer 的视口与裁剪原点在左上（老的 WebGLRenderer 在左下），两个后端一样；拷的时候也从左上取。
    renderer.setViewport(0, 0, w, h)
    renderer.setScissor(0, 0, w, h)
    renderer.setScissorTest(true)
    renderer.setClearColor(0x000000, 0)
    renderer.clear()
    layer.render(renderer)
    target.save()
    target.setTransform(1, 0, 0, 1, 0, 0)
    target.drawImage(this.canvas, 0, 0, w, h, origin.x, origin.y, w, h)
    target.restore()
    return true
  }

  /** 渲染器的 GPU 上下文丢了（显卡重置、被系统回收）：之后画的都是空的，宿主该换回别的画法。 */
  onContextLost(listener: () => void): () => void {
    if (this.disposed) return () => {}
    if (this.contextLost) {
      listener()
      return () => {}
    }
    this.lostListeners.add(listener)
    return () => {
      this.lostListeners.delete(listener)
    }
  }

  dispose(): void {
    this.disposed = true
    this.canvas.removeEventListener('webglcontextlost', this.onWebGlContextLost)
    this.lostListeners.clear()
    this.sharedDevice = null
    // three 的 WebGPU 渲染器 dispose 是异步的；拆掉时不等它。
    void this.renderer.dispose()
  }
}
