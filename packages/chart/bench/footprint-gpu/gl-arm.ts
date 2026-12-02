// SPDX-License-Identifier: AGPL-3.0-only
import * as THREE from 'three'
import { CELL_STRIDE, GLYPH_STRIDE, type Atlas, type Built, type View } from './instances'

// A 臂：three.js（WebGL2 后端，跟 src/gpu 的热力图层同一个后端）。两次绘制：格子（实例化矩形）、数字（实例化四边形贴图集）。
// 基准里用经典的 WebGLRenderer + ShaderMaterial、画在主线程的可见画布上；产品里的 GPU 层用 WebGPURenderer(forceWebGL) + TSL 在 Worker 里画，
// 着色器要照 TSL 重写。每帧的 CPU 只有改 uniform 与两次 draw call，跟用哪个渲染器的包装关系不大，但数字不能直接当产品的数。

const CELL_VERT = /* glsl */ `
uniform vec2 uView; uniform float uDpr; uniform float uX0; uniform float uSpacing; uniform float uBarW;
uniform float uY0; uniform float uDy;
attribute float aBar; attribute float aTop; attribute float aBot; attribute vec4 aColor;
varying vec4 vColor;
float snap(float v) { return floor(v + 0.5); }
void main() {
  float left = snap((uX0 + aBar * uSpacing) * uDpr) - floor(uBarW * 0.5);
  float ya = snap((uY0 + aTop * uDy) * uDpr);
  float yb = snap((uY0 + aBot * uDy) * uDpr);
  float gap = abs(yb - ya) > 4.0 * uDpr ? snap(uDpr) : 0.0;
  float top = min(ya, yb);
  float h = max(1.0, abs(yb - ya) - gap);
  vec2 p = vec2(left + position.x * uBarW, top + position.y * h);
  gl_Position = vec4(p.x / uView.x * 2.0 - 1.0, 1.0 - p.y / uView.y * 2.0, 0.0, 1.0);
  vColor = aColor;
}`
const CELL_FRAG = /* glsl */ `
varying vec4 vColor;
void main() { gl_FragColor = vColor; }`

const GLYPH_VERT = /* glsl */ `
uniform vec2 uView; uniform float uDpr; uniform float uX0; uniform float uSpacing; uniform float uBarW;
uniform float uY0; uniform float uDy; uniform float uHalf; uniform float uSize; uniform float uGap;
uniform vec2 uCell; uniform float uPad; uniform float uRowY; uniform vec2 uAtlas;
attribute float aBar; attribute float aPrice; attribute float aOff; attribute float aGlyph; attribute float aSide; attribute vec4 aColor;
varying vec4 vColor; varying vec2 vUv;
float snap(float v) { return floor(v + 0.5); }
void main() {
  if (aGlyph < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float left = snap((uX0 + aBar * uSpacing) * uDpr) - floor(uBarW * 0.5);
  float ya = snap((uY0 + (aPrice + uHalf) * uDy) * uDpr);
  float yb = snap((uY0 + (aPrice - uHalf) * uDy) * uDpr);
  float gap = abs(yb - ya) > 4.0 * uDpr ? snap(uDpr) : 0.0;
  float cy = min(ya, yb) + max(1.0, abs(yb - ya) - gap) * 0.5;
  float ax = left + uBarW * 0.5 + aSide * uGap + aOff * uSize;
  vec2 origin = vec2(snap(ax) - uPad, snap(cy - uCell.y * 0.5));
  vec2 p = origin + position.xy * uCell;
  gl_Position = vec4(p.x / uView.x * 2.0 - 1.0, 1.0 - p.y / uView.y * 2.0, 0.0, 1.0);
  vUv = (vec2(aGlyph * uCell.x, uRowY) + position.xy * uCell) / uAtlas;
  vColor = aColor;
}`
const GLYPH_FRAG = /* glsl */ `
uniform sampler2D uTex;
varying vec4 vColor; varying vec2 vUv;
void main() { gl_FragColor = vec4(vColor.rgb, vColor.a * texture2D(uTex, vUv).a); }`

function quad() {
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3),
  )
  geometry.setIndex([0, 1, 2, 2, 1, 3])
  return geometry
}

export function createGlRenderer(
  host: HTMLElement,
  width: number,
  height: number,
  dpr: number,
  built: Built,
  atlas: Atlas,
  background: string,
) {
  const canvas = document.createElement('canvas')
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  host.append(canvas)
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(1)
  renderer.setSize(Math.round(width * dpr), Math.round(height * dpr), false)
  renderer.setClearColor(background, 1)
  const gl = renderer.getContext() as WebGL2RenderingContext
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  const probe = new Uint8Array(4)

  const camera = new THREE.Camera()
  const scene = new THREE.Scene()
  const shared = {
    uView: { value: new THREE.Vector2() },
    uDpr: { value: dpr },
    uX0: { value: 0 },
    uSpacing: { value: 0 },
    uBarW: { value: 0 },
    uY0: { value: 0 },
    uDy: { value: 0 },
  }
  const material = (vertexShader: string, fragmentShader: string, extra: Record<string, THREE.IUniform>) =>
    new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: { ...shared, ...extra },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      // 屏幕 y 向下，翻过来的四边形绕向相反，别被背面剔除吃掉。
      side: THREE.DoubleSide,
    })

  const cellGeometry = quad()
  const cellBuffer = new THREE.InstancedInterleavedBuffer(built.cells, CELL_STRIDE)
  cellBuffer.setUsage(THREE.DynamicDrawUsage)
  cellGeometry.setAttribute('aBar', new THREE.InterleavedBufferAttribute(cellBuffer, 1, 0))
  cellGeometry.setAttribute('aTop', new THREE.InterleavedBufferAttribute(cellBuffer, 1, 1))
  cellGeometry.setAttribute('aBot', new THREE.InterleavedBufferAttribute(cellBuffer, 1, 2))
  cellGeometry.setAttribute('aColor', new THREE.InterleavedBufferAttribute(cellBuffer, 4, 3))
  cellGeometry.instanceCount = built.cellCount

  const glyphGeometry = quad()
  const glyphBuffer = new THREE.InstancedInterleavedBuffer(built.glyphs, GLYPH_STRIDE)
  glyphBuffer.setUsage(THREE.DynamicDrawUsage)
  glyphGeometry.setAttribute('aBar', new THREE.InterleavedBufferAttribute(glyphBuffer, 1, 0))
  glyphGeometry.setAttribute('aPrice', new THREE.InterleavedBufferAttribute(glyphBuffer, 1, 1))
  glyphGeometry.setAttribute('aOff', new THREE.InterleavedBufferAttribute(glyphBuffer, 1, 2))
  glyphGeometry.setAttribute('aGlyph', new THREE.InterleavedBufferAttribute(glyphBuffer, 1, 3))
  glyphGeometry.setAttribute('aSide', new THREE.InterleavedBufferAttribute(glyphBuffer, 1, 4))
  glyphGeometry.setAttribute('aColor', new THREE.InterleavedBufferAttribute(glyphBuffer, 4, 5))
  glyphGeometry.instanceCount = built.glyphCount

  const texture = new THREE.CanvasTexture(atlas.canvas)
  texture.minFilter = THREE.NearestFilter
  texture.magFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.flipY = false
  texture.premultiplyAlpha = false
  const glyphUniforms = {
    uHalf: { value: 0 },
    uSize: { value: 0 },
    uGap: { value: 0 },
    uCell: { value: new THREE.Vector2(atlas.cellW, atlas.cellH) },
    uPad: { value: atlas.pad },
    uRowY: { value: 0 },
    uAtlas: { value: new THREE.Vector2(atlas.canvas.width, atlas.canvas.height) },
    uTex: { value: texture },
  }
  const cells = new THREE.Mesh(cellGeometry, material(CELL_VERT, CELL_FRAG, {}))
  const glyphs = new THREE.Mesh(glyphGeometry, material(GLYPH_VERT, GLYPH_FRAG, glyphUniforms))
  for (const mesh of [cells, glyphs]) {
    mesh.frustumCulled = false
    scene.add(mesh)
  }

  return {
    renderer: debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : 'WebGL2',
    canvas,
    /** 只改 uniform 就画一帧：平移、缩放走这条。 */
    draw(view: View) {
      shared.uView.value.set(view.width, view.height)
      shared.uX0.value = view.x0
      shared.uSpacing.value = view.spacing
      shared.uBarW.value = view.barWidth
      shared.uY0.value = view.y0
      shared.uDy.value = view.dy
      glyphUniforms.uHalf.value = view.half
      glyphUniforms.uSize.value = view.sizeDev
      glyphUniforms.uGap.value = view.gapDev
      glyphUniforms.uRowY.value = view.level * atlas.cellH
      renderer.render(scene, camera)
    },
    /** 实时：最后一根的实例数据变了，只把这一段传上去。 */
    upload(
      cellFrom: number,
      cellCount: number,
      glyphFrom: number,
      glyphCount: number,
      usedCells: number,
      usedGlyphs: number,
    ) {
      cellBuffer.clearUpdateRanges()
      cellBuffer.addUpdateRange(cellFrom * CELL_STRIDE, cellCount * CELL_STRIDE)
      cellBuffer.needsUpdate = true
      glyphBuffer.clearUpdateRanges()
      glyphBuffer.addUpdateRange(glyphFrom * GLYPH_STRIDE, glyphCount * GLYPH_STRIDE)
      glyphBuffer.needsUpdate = true
      cellGeometry.instanceCount = usedCells
      glyphGeometry.instanceCount = usedGlyphs
    },
    /** 等 GPU 把这一帧的命令执行完：Chrome 里 gl.finish 只是 flush、不等，读回一个像素才真的等到。 */
    done: async () => {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe)
    },
    dispose() {
      renderer.dispose()
      cellGeometry.dispose()
      glyphGeometry.dispose()
      texture.dispose()
      canvas.remove()
    },
  }
}
