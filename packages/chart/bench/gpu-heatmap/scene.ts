// SPDX-License-Identifier: AGPL-3.0-only
import * as THREE from 'three/webgpu'
import { float, texture, uniform, uv, vec2 } from 'three/tsl'
import {
  BUY_COLOR,
  COLS,
  ROWS,
  SELL_COLOR,
  VIEW_COLS,
  VIEW_ROWS,
  colormap,
  view,
  type PanelData,
  type Rect,
} from './workload'

// three.js 画法共用的场景：热力是一张 8 位纹理，着色器查颜色表；气泡是实例化的圆；平移只改相机。
// 不碰 DOM，主线程和 Worker 里都能用。

export type Panel3 = {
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

export function buildPanel(panel: PanelData, rect: Rect, lut: THREE.DataTexture): Panel3 {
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

/** 追加了一列：整张热力重传（WebGPURenderer 的 DataTexture 不支持局部更新），挪了的气泡重新摆。 */
export function appendedPanel(item: Panel3, panel: PanelData, moved: readonly number[]) {
  item.heat.needsUpdate = true
  syncRing(item, panel)
  if (!moved.length) return
  for (const bubble of moved) placeBubble(item, panel, bubble)
  item.bubbles.instanceMatrix.needsUpdate = true
  if (item.bubbles.instanceColor) item.bubbles.instanceColor.needsUpdate = true
}

export function aimCamera(item: Panel3, panel: PanelData, time: number) {
  const { left, bottom } = view(panel, time)
  item.camera.left = left
  item.camera.right = left + VIEW_COLS
  item.camera.bottom = bottom
  item.camera.top = bottom + VIEW_ROWS
  item.camera.updateProjectionMatrix()
}

export function makeLut(): THREE.DataTexture {
  const lut = new THREE.DataTexture(colormap(), 256, 1, THREE.RGBAFormat, THREE.UnsignedByteType)
  lut.colorSpace = THREE.SRGBColorSpace
  lut.magFilter = THREE.LinearFilter
  lut.minFilter = THREE.LinearFilter
  lut.generateMipmaps = false
  lut.needsUpdate = true
  return lut
}

export function disposePanel(item: Panel3) {
  item.heat.dispose()
  item.plane.geometry.dispose()
  ;(item.plane.material as THREE.Material).dispose()
  item.bubbles.geometry.dispose()
  ;(item.bubbles.material as THREE.Material).dispose()
  item.bubbles.dispose()
}

export const backendName = (renderer: THREE.WebGPURenderer) =>
  (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL2'

/** 一块画布上按 viewport + scissor 分块画所有面板（three.js webgl_multiple_elements 的做法）。 */
export function renderShared(
  renderer: THREE.WebGPURenderer,
  items: readonly Panel3[],
  panels: readonly PanelData[],
  time: number,
) {
  renderer.setScissorTest(false)
  renderer.clear()
  renderer.setScissorTest(true)
  items.forEach((item, index) => {
    const { rect } = item
    // WebGPURenderer 的 viewport 与 scissor 原点在左上（老的 WebGLRenderer 在左下），两个后端一样。
    renderer.setViewport(rect.x, rect.y, rect.width, rect.height)
    renderer.setScissor(rect.x, rect.y, rect.width, rect.height)
    aimCamera(item, panels[index], time)
    renderer.render(item.scene, item.camera)
  })
}
