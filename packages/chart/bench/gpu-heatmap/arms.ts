import * as THREE from 'three/webgpu'
import { float, texture, uniform, uv, vec2 } from 'three/tsl'
import { BUY_COLOR, COLS, ROWS, SELL_COLOR, STAGE, VIEW_COLS, VIEW_ROWS, colormap, view, type PanelData, type Rect } from './workload'

// 四（五）种画法。每种都拿同样的面板数据与视图，搭好后每帧调 render，有新列时调 appended。

export type ArmRun = {
  /** 实际用上的后端，写进结果。 */
  backend: string
  appended(panel: number, slot: number, moved: readonly number[]): void
  render(time: number): void
  dispose(): void
}

export type Arm = {
  id: string
  label: string
  /** 搭不起来（这台机器不支持）时返回原因。 */
  setup(stage: HTMLElement, panels: readonly PanelData[], rects: readonly Rect[]): Promise<ArmRun | string>
}

const dpr = () => window.devicePixelRatio || 1

function placeCanvas(stage: HTMLElement, rect: Rect): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  Object.assign(canvas.style, { position: 'absolute', left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` })
  stage.append(canvas)
  return canvas
}

// ---------- Canvas2D：热力光栅缓存在离屏画布上，有新列只补那一列；每帧 drawImage，气泡每帧重画 ----------

function canvas2d(): Arm {
  return {
    id: 'canvas2d',
    label: 'Canvas2D（光栅缓存）',
    async setup(stage, panels, rects) {
      const lut = new Uint32Array(colormap().buffer)
      const views = panels.map((panel, index) => {
        const rect = rects[index]
        const canvas = placeCanvas(stage, rect)
        canvas.width = Math.round(rect.width * dpr())
        canvas.height = Math.round(rect.height * dpr())
        const ctx = canvas.getContext('2d', { alpha: false })!
        const cache = document.createElement('canvas')
        cache.width = COLS
        cache.height = ROWS
        const cacheCtx = cache.getContext('2d')!
        // 光栅第 y 行是价位 ROWS - 1 - y（最低价在下）。
        const full = cacheCtx.createImageData(COLS, ROWS)
        const pixels = new Uint32Array(full.data.buffer)
        for (let row = 0; row < ROWS; row += 1) {
          for (let col = 0; col < COLS; col += 1) pixels[(ROWS - 1 - row) * COLS + col] = lut[panel.heat[row * COLS + col]]
        }
        cacheCtx.putImageData(full, 0, 0)
        const column = cacheCtx.createImageData(1, ROWS)
        return { canvas, ctx, cache, cacheCtx, column, columnPixels: new Uint32Array(column.data.buffer), rect }
      })
      return {
        backend: 'Canvas2D',
        appended(index, slot) {
          const item = views[index]
          const heat = panels[index].heat
          for (let row = 0; row < ROWS; row += 1) item.columnPixels[ROWS - 1 - row] = lut[heat[row * COLS + slot]]
          item.cacheCtx.putImageData(item.column, slot, 0)
        },
        render(time) {
          views.forEach((item, index) => {
            const panel = panels[index]
            const { left, bottom } = view(panel, time)
            const { ctx, rect } = item
            const width = item.canvas.width
            const height = item.canvas.height
            ctx.imageSmoothingEnabled = false
            const sourceY = ROWS - bottom - VIEW_ROWS
            const start = ((left % COLS) + COLS) % COLS
            const first = Math.min(VIEW_COLS, COLS - start)
            ctx.drawImage(item.cache, start, sourceY, first, VIEW_ROWS, 0, 0, (first / VIEW_COLS) * width, height)
            if (first < VIEW_COLS) {
              ctx.drawImage(item.cache, 0, sourceY, VIEW_COLS - first, VIEW_ROWS, (first / VIEW_COLS) * width, 0, ((VIEW_COLS - first) / VIEW_COLS) * width, height)
            }
            const scaleX = width / VIEW_COLS
            const scaleY = height / VIEW_ROWS
            const ratio = width / rect.width
            for (const buy of [true, false]) {
              ctx.beginPath()
              for (const bubble of panel.bubbles) {
                if (bubble.buy !== buy) continue
                const x = (bubble.col + 0.5 - left) * scaleX
                const y = height - (bubble.row - bottom) * scaleY
                const r = bubble.radius * ratio
                if (x < -r || x > width + r || y < -r || y > height + r) continue
                ctx.moveTo(x + r, y)
                ctx.arc(x, y, r, 0, Math.PI * 2)
              }
              ctx.globalAlpha = 0.85
              ctx.fillStyle = buy ? BUY_COLOR : SELL_COLOR
              ctx.fill()
              ctx.globalAlpha = 1
            }
          })
        },
        dispose() {
          for (const item of views) item.canvas.remove()
        },
      }
    },
  }
}

// ---------- three.js：热力是一张 8 位纹理，着色器查颜色表；气泡是实例化的圆；平移只改相机 ----------

type Panel3 = {
  scene: THREE.Scene
  camera: THREE.OrthographicCamera
  heat: THREE.DataTexture
  plane: THREE.Mesh
  ring: { value: number }
  bubbles: THREE.InstancedMesh
  rect: Rect
}

const matrix = new THREE.Matrix4()
const position = new THREE.Vector3()
const scale = new THREE.Vector3()
const quaternion = new THREE.Quaternion()
const buyColor = new THREE.Color(BUY_COLOR)
const sellColor = new THREE.Color(SELL_COLOR)

function placeBubble(item: Panel3, panel: PanelData, index: number) {
  const bubble = panel.bubbles[index]
  // 气泡半径是屏幕像素，换成数据坐标：横竖两个方向每格的像素数不一样。
  position.set(bubble.col + 0.5, bubble.row, 1)
  scale.set(bubble.radius / (item.rect.width / VIEW_COLS), bubble.radius / (item.rect.height / VIEW_ROWS), 1)
  item.bubbles.setMatrixAt(index, matrix.compose(position, quaternion, scale))
  item.bubbles.setColorAt(index, bubble.buy ? buyColor : sellColor)
}

function buildPanel(panel: PanelData, rect: Rect, lut: THREE.DataTexture): Panel3 {
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(0, VIEW_COLS, VIEW_ROWS, 0, -10, 10)
  camera.position.z = 5

  const heat = new THREE.DataTexture(panel.heat, COLS, ROWS, THREE.RedFormat, THREE.UnsignedByteType)
  heat.magFilter = THREE.NearestFilter
  heat.minFilter = THREE.NearestFilter
  heat.wrapS = THREE.RepeatWrapping
  heat.generateMipmaps = false
  heat.needsUpdate = true
  const ring = uniform(0)
  const material = new THREE.MeshBasicNodeMaterial()
  // 平面盖住整个环（绝对列 head - COLS 到 head）；纹理按环形存，横向加上环的起点再取小数。
  const intensity = texture(heat, vec2(uv().x.add(ring).fract(), uv().y)).r
  material.colorNode = texture(lut, vec2(intensity.mul(float(255 / 256)).add(float(0.5 / 256)), float(0.5)))
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(COLS, ROWS), material)
  plane.position.y = ROWS / 2
  scene.add(plane)

  const bubbles = new THREE.InstancedMesh(
    new THREE.CircleGeometry(1, 20),
    new THREE.MeshBasicNodeMaterial({ transparent: true, opacity: 0.85, depthWrite: false }),
    panel.bubbles.length,
  )
  bubbles.frustumCulled = false
  scene.add(bubbles)
  const item: Panel3 = { scene, camera, heat, plane, ring, bubbles, rect }
  for (let i = 0; i < panel.bubbles.length; i += 1) placeBubble(item, panel, i)
  syncRing(item, panel)
  return item
}

function syncRing(item: Panel3, panel: PanelData) {
  item.ring.value = (panel.head % COLS) / COLS
  item.plane.position.x = panel.head - COLS / 2
}

function aimCamera(item: Panel3, panel: PanelData, time: number) {
  const { left, bottom } = view(panel, time)
  item.camera.left = left
  item.camera.right = left + VIEW_COLS
  item.camera.bottom = bottom
  item.camera.top = bottom + VIEW_ROWS
  item.camera.updateProjectionMatrix()
}

function makeLut(): THREE.DataTexture {
  const lut = new THREE.DataTexture(colormap(), 256, 1, THREE.RGBAFormat, THREE.UnsignedByteType)
  lut.colorSpace = THREE.SRGBColorSpace
  lut.magFilter = THREE.LinearFilter
  lut.minFilter = THREE.LinearFilter
  lut.generateMipmaps = false
  lut.needsUpdate = true
  return lut
}

async function webgpuAvailable(): Promise<string | null> {
  if (!('gpu' in navigator)) return '这个浏览器没有 WebGPU（navigator.gpu 不存在）'
  const adapter = await (navigator as Navigator & { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter()
  return adapter ? null : '拿不到 WebGPU 适配器'
}

const backendName = (renderer: THREE.WebGPURenderer) =>
  (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL2'

function threeRun(panels: readonly PanelData[], items: Panel3[], renderers: THREE.WebGPURenderer[], draw: (time: number) => void, canvases: HTMLCanvasElement[], lut: THREE.DataTexture): ArmRun {
  return {
    backend: backendName(renderers[0]),
    appended(index, _slot, moved) {
      const item = items[index]
      // WebGPURenderer 的 DataTexture 每次整张上传（只有老的 WebGLRenderer 支持局部更新）。
      item.heat.needsUpdate = true
      syncRing(item, panels[index])
      if (moved.length) {
        for (const bubble of moved) placeBubble(item, panels[index], bubble)
        item.bubbles.instanceMatrix.needsUpdate = true
        if (item.bubbles.instanceColor) item.bubbles.instanceColor.needsUpdate = true
      }
    },
    render: draw,
    dispose() {
      for (const item of items) {
        item.heat.dispose()
        item.plane.geometry.dispose()
        ;(item.plane.material as THREE.Material).dispose()
        item.bubbles.geometry.dispose()
        ;(item.bubbles.material as THREE.Material).dispose()
        item.bubbles.dispose()
      }
      lut.dispose()
      for (const renderer of renderers) renderer.dispose()
      for (const canvas of canvases) canvas.remove()
    },
  }
}

/** 每个面板一块画布、一个渲染器（KATANAview 实测过的那种结构，留作对照）。 */
function perPanel(forceWebGL: boolean): Arm {
  return {
    id: forceWebGL ? 'webgl-per-panel' : 'webgpu-per-panel',
    label: `three.js ${forceWebGL ? 'WebGL2' : 'WebGPU'}，每面板一个渲染器`,
    async setup(stage, panels, rects) {
      if (!forceWebGL) {
        const reason = await webgpuAvailable()
        if (reason) return reason
      }
      const lut = makeLut()
      const canvases = rects.map((rect) => placeCanvas(stage, rect))
      const renderers = await Promise.all(canvases.map(async (canvas, index) => {
        const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, forceWebGL })
        await renderer.init()
        renderer.setPixelRatio(dpr())
        renderer.setSize(rects[index].width, rects[index].height, false)
        return renderer
      }))
      const items = panels.map((panel, index) => buildPanel(panel, rects[index], lut))
      return threeRun(panels, items, renderers, (time) => {
        items.forEach((item, index) => {
          aimCamera(item, panels[index], time)
          renderers[index].render(item.scene, item.camera)
        })
      }, canvases, lut)
    },
  }
}

/** 一个渲染器（一个 GPU 设备），每个面板一块画布，用 CanvasTarget 轮流画。只有 WebGPU 后端支持。 */
function multiCanvas(): Arm {
  return {
    id: 'webgpu-multi-canvas',
    label: 'three.js WebGPU，一个渲染器、每面板一块画布',
    async setup(stage, panels, rects) {
      const reason = await webgpuAvailable()
      if (reason) return reason
      const lut = makeLut()
      const renderer = new THREE.WebGPURenderer({ antialias: false })
      await renderer.init()
      const canvases = rects.map((rect) => placeCanvas(stage, rect))
      const targets = canvases.map((canvas, index) => {
        const target = new THREE.CanvasTarget(canvas)
        target.setPixelRatio(dpr())
        target.setSize(rects[index].width, rects[index].height, false)
        return target
      })
      const items = panels.map((panel, index) => buildPanel(panel, rects[index], lut))
      const run = threeRun(panels, items, [renderer], (time) => {
        items.forEach((item, index) => {
          aimCamera(item, panels[index], time)
          renderer.setCanvasTarget(targets[index])
          renderer.render(item.scene, item.camera)
        })
      }, canvases, lut)
      const dispose = run.dispose
      return { ...run, dispose() { for (const target of targets) target.dispose(); dispose() } }
    },
  }
}

/** 整个工作区一块画布，每个面板用 viewport + scissor 各画一块（three.js webgl_multiple_elements 的做法）。 */
function sharedCanvas(forceWebGL: boolean): Arm {
  return {
    id: forceWebGL ? 'webgl-shared' : 'webgpu-shared',
    label: `three.js ${forceWebGL ? 'WebGL2' : 'WebGPU'}，整个工作区一块画布`,
    async setup(stage, panels, rects) {
      if (!forceWebGL) {
        const reason = await webgpuAvailable()
        if (reason) return reason
      }
      const lut = makeLut()
      const canvas = placeCanvas(stage, { x: 0, y: 0, ...STAGE })
      const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, forceWebGL })
      await renderer.init()
      renderer.setPixelRatio(dpr())
      renderer.setSize(STAGE.width, STAGE.height, false)
      renderer.autoClear = false
      const items = panels.map((panel, index) => buildPanel(panel, rects[index], lut))
      return threeRun(panels, items, [renderer], (time) => {
        renderer.setScissorTest(false)
        renderer.clear()
        renderer.setScissorTest(true)
        items.forEach((item, index) => {
          const rect = rects[index]
          // WebGPURenderer 的 viewport 与 scissor 原点在左上（老的 WebGLRenderer 在左下），两个后端一样。
          renderer.setViewport(rect.x, rect.y, rect.width, rect.height)
          renderer.setScissor(rect.x, rect.y, rect.width, rect.height)
          aimCamera(item, panels[index], time)
          renderer.render(item.scene, item.camera)
        })
      }, [canvas], lut)
    },
  }
}

export const ARMS: readonly Arm[] = [
  canvas2d(),
  perPanel(false),
  multiCanvas(),
  sharedCanvas(false),
  sharedCanvas(true),
]
