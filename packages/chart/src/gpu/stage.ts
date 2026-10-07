import * as THREE from 'three/webgpu'

// 整个工作区共用的 GPU 舞台（决策记录 0006）：一个 three.js 渲染器、一块画布盖住整个工作区，每一层（一个热力面板）
// 用 viewport + scissor 各画一块（three.js webgl_multiple_elements 的做法）。默认 WebGL2 后端：这份负载上它的 CPU 开销
// 不到 WebGPU 后端的一半（见 docs/architecture/gpu-spike.md）。
// 画布不保留上一帧（preserveDrawingBuffer 关着），所以一画就把看得见的层全画一遍；12 层 CPU p95 也只要约 1ms。
// 层的位置由宿主按布局给（CSS 像素，原点在舞台左上），没给位置或看不见的层不画。

/** 舞台里的一块，CSS 像素，原点在左上。 */
export type StageRect = { x: number; y: number; width: number; height: number }

export type StageSize = { width: number; height: number; ratio: number }

/** 舞台里的一层：视口与裁剪已按它的位置设好，它只管画自己的场景。 */
export type StageLayer = { render(renderer: THREE.WebGPURenderer): void }

type Entry = { rect: StageRect | null; visible: boolean }

export class GpuStage {
  private readonly renderer: THREE.WebGPURenderer
  private readonly layers = new Map<StageLayer, Entry>()
  private ready = false
  private dirty = true
  private disposed = false
  /** 要改成的尺寸：在画之前那一刻才改（改画布尺寸会清空它，跟重画放在同一帧里，不出空白帧）。 */
  private sized: StageSize | null = null
  /** 后端名（WebGL2 / WebGPU），开发调试用。 */
  backend = ''

  /** onReady：渲染器初始化好了（之前的画都不出图），宿主借此重画一遍。 */
  constructor(canvas: OffscreenCanvas | HTMLCanvasElement, size: StageSize, onReady: () => void, onError: (error: unknown) => void) {
    this.renderer = new THREE.WebGPURenderer({ canvas: canvas as HTMLCanvasElement, antialias: false, alpha: true, forceWebGL: true })
    this.renderer.autoClear = false
    this.applySize(size)
    this.renderer.init().then(() => {
      if (this.disposed) return
      this.ready = true
      this.backend = (this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL2'
      this.dirty = true
      onReady()
    }, onError)
  }

  resize(size: StageSize): void {
    this.sized = size
    this.dirty = true
  }

  add(layer: StageLayer): void {
    this.layers.set(layer, { rect: null, visible: true })
    this.dirty = true
  }

  remove(layer: StageLayer): void {
    if (this.layers.delete(layer)) this.dirty = true
  }

  /** 层的位置；null 表示先不画（还没量到）。 */
  place(layer: StageLayer, rect: StageRect | null): void {
    const entry = this.layers.get(layer)
    if (!entry) return
    entry.rect = rect
    this.dirty = true
  }

  setVisible(layer: StageLayer, visible: boolean): void {
    const entry = this.layers.get(layer)
    if (!entry || entry.visible === visible) return
    entry.visible = visible
    this.dirty = true
  }

  /** 有层的画面变了：这一帧末尾重画舞台。 */
  invalidate(): void {
    this.dirty = true
  }

  /** 每帧末尾调一次（所有层都更新完之后）：脏了才画；还没初始化好就先记着。 */
  frame(): boolean {
    if (!this.ready || !this.dirty) return false
    this.dirty = false
    if (this.sized) {
      this.applySize(this.sized)
      this.sized = null
    }
    const renderer = this.renderer
    renderer.setScissorTest(false)
    renderer.setClearColor(0x000000, 0)
    renderer.clear()
    renderer.setScissorTest(true)
    for (const [layer, { rect, visible }] of this.layers) {
      if (!visible || !rect || rect.width <= 0 || rect.height <= 0) continue
      // WebGPURenderer 的 viewport 与 scissor 原点在左上（老的 WebGLRenderer 在左下），两个后端一样。
      renderer.setViewport(rect.x, rect.y, rect.width, rect.height)
      renderer.setScissor(rect.x, rect.y, rect.width, rect.height)
      layer.render(renderer)
    }
    return true
  }

  private applySize(size: StageSize): void {
    this.renderer.setPixelRatio(size.ratio)
    this.renderer.setSize(Math.max(1, size.width), Math.max(1, size.height), false)
  }

  dispose(): void {
    this.disposed = true
    this.layers.clear()
    this.renderer.dispose()
  }
}
