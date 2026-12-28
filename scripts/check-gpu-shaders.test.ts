// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
// @ts-expect-error 纯 .mjs 脚本，没有类型声明
import {
  SHADERS,
  checkComputeEngineSource,
  checkFootprintLayerSource,
  checkGpuShaders,
  checkGpuStageSource,
  checkTslSource,
  checkWgslSource,
  computeWgslStructBytes,
  run,
} from './check-gpu-shaders.mjs'

describe('WebGPU/WGSL 与混合管线静态门禁（Chart ADR 0017 / 0018）', () => {
  it('当前仓库全部 WGSL 着色器与 GPU 卫生检查通过', () => {
    expect(run()).toEqual([])
    expect(checkGpuShaders).toBe(run)
  })

  it('着色器清单包含第 4 个原生足迹着色器 footprint_render.wgsl（80 字节 Uniform）', () => {
    const entry = SHADERS.find((s: { file: string }) => s.file === 'footprint_render.wgsl')
    expect(entry).toEqual({
      file: 'footprint_render.wgsl',
      exportName: 'FOOTPRINT_RENDER_WGSL',
      uniformStruct: 'FootprintViewUniforms',
      uniformBytesConst: 'FOOTPRINT_VIEW_UNIFORMS_BYTES',
      expectedUniformBytes: 80,
      uniformConstFile: 'packages/chart/src/gpu/footprint-native.ts',
    })
  })

  it('拦截 WGSL for 循环与管线 override 声明', () => {
    const badFor = `
      @compute @workgroup_size(64, 1, 1)
      fn main() {
        for (var i: u32 = 0u; i < 8u; i = i + 1u) {}
      }
    `
    expect(checkWgslSource(badFor).map((p: { rule: string }) => p.rule)).toEqual(['wgsl-no-for-loop'])

    const badOverride = `
      override MAX_ITERS: u32 = 64u;
      @compute @workgroup_size(64, 1, 1)
      fn main() {}
    `
    expect(checkWgslSource(badOverride).map((p: { rule: string }) => p.rule)).toEqual(['wgsl-no-pipeline-override'])
  })

  it('要求 while 循环绑定显式 const 硬上限', () => {
    const unbounded = `
      @compute @workgroup_size(64, 1, 1)
      fn main() {
        var i: u32 = 0u;
        while (i < 16u) { i = i + 1u; }
      }
    `
    expect(checkWgslSource(unbounded).map((p: { rule: string }) => p.rule)).toEqual(['wgsl-bounded-while'])

    const bounded = `
      const MAX_STEPS: u32 = 16u;
      @compute @workgroup_size(64, 1, 1)
      fn main() {
        var i: u32 = 0u;
        while (i < MAX_STEPS) { i = i + 1u; }
      }
    `
    expect(checkWgslSource(bounded)).toEqual([])
  })

  it('核对 var<uniform> 结构体 16 字节对齐与宿主常量一致（含 80B FootprintViewUniforms）', () => {
    const misaligned = `
      struct BadParams { a: u32, b: f32, c: f32, };
      @group(0) @binding(0) var<uniform> params: BadParams;
    `
    expect(computeWgslStructBytes(misaligned, 'BadParams')).toBe(12)
    expect(checkWgslSource(misaligned).map((p: { rule: string }) => p.rule)).toEqual(['wgsl-uniform-16b-alignment'])

    const aligned = `
      struct GoodParams { a: u32, b: f32, c: f32, _pad: u32, };
      @group(0) @binding(0) var<uniform> params: GoodParams;
    `
    expect(computeWgslStructBytes(aligned, 'GoodParams')).toBe(16)
    expect(checkWgslSource(aligned, { expectedUniformBytes: 16 })).toEqual([])
    expect(checkWgslSource(aligned, { expectedUniformBytes: 32 }).map((p: { rule: string }) => p.rule)).toEqual([
      'wgsl-uniform-16b-alignment',
    ])

    const footprintView = `
      struct FootprintViewUniforms {
        view_w: f32, view_h: f32, dpr: f32, x0: f32,
        spacing: f32, bar_width: f32, y0: f32, dy: f32,
        scale: f32, line: f32, glyph_row: f32, glyph_size: f32,
        glyph_gap: f32, glyph_inset: f32, cell_w: f32, cell_h: f32,
        pad: f32, atlas_w: f32, atlas_h: f32, half_rows: f32,
      };
      @group(0) @binding(0) var<uniform> view: FootprintViewUniforms;
    `
    expect(computeWgslStructBytes(footprintView, 'FootprintViewUniforms')).toBe(80)
    expect(checkWgslSource(footprintView, { expectedUniformBytes: 80 })).toEqual([])
  })

  it('拦截未封顶的 DrawIndirectArgs instance_count 原子递增', () => {
    const uncapped = `
      struct DrawIndirectArgs { index_count: u32, instance_count: atomic<u32>, };
      fn main() {
        let out_idx = atomicAdd(&indirect.instance_count, 1u);
      }
    `
    expect(checkWgslSource(uncapped).map((p: { rule: string }) => p.rule)).toEqual(['wgsl-indirect-atomic-cap'])

    const capped = `
      struct DrawIndirectArgs { index_count: u32, instance_count: atomic<u32>, };
      fn main() {
        let out_idx = atomicAdd(&indirect.instance_count, 1u);
        if (out_idx >= params.max_visible) { atomicMin(&indirect.instance_count, params.max_visible); }
      }
    `
    expect(checkWgslSource(capped)).toEqual([])
  })

  it('拦截 dispatchFootprintCullIndirect 同步销毁提交态 Uniform 缓冲', () => {
    const badSyncDestroy = `
  dispatchFootprintCullIndirect(dispatch: IndirectCullDispatch): boolean {
    try {
      device.queue.submit([encoder.finish()])
      return true
    } finally {
      uniformBuf.destroy()
    }
  }
`
    expect(checkComputeEngineSource(badSyncDestroy).map((p: { rule: string }) => p.rule)).toEqual([
      'gpu-no-unawaited-uniform-destroy',
    ])
  })

  it('G8：拦截未守卫的 TSL upper.sub(lower) 除法，放行 safeSpan 守卫写法', () => {
    const badThis = `const t = clamp(value.sub(this.lower).div(this.upper.sub(this.lower)), 0, 1)`
    expect(checkTslSource(badThis).map((p: { rule: string }) => p.rule)).toEqual(['tsl-no-unguarded-span-div'])

    const badInputs = `const t = value.sub(inputs.lower).div(inputs.upper.sub(inputs.lower))`
    expect(checkTslSource(badInputs).map((p: { rule: string }) => p.rule)).toEqual(['tsl-no-unguarded-span-div'])

    const goodGuarded = `
      // 旧写法 .div(this.upper.sub(this.lower)) 已禁用
      const span = this.upper.sub(this.lower)
      const safeSpan = max(span, float(1e-9))
      const t = clamp(value.sub(this.lower).div(safeSpan), 0, 1)
    `
    expect(checkTslSource(goodGuarded)).toEqual([])
  })

  it('G9：拦截未设下界的 pow(base, vec3(1 / 2.2))，放行 max(...) 守卫写法', () => {
    const badPow = `const lighter = pow(pow(base, vec3(1 / 2.2)).add(SEAM_LIGHTEN), vec3(2.2))`
    expect(checkTslSource(badPow).map((p: { rule: string }) => p.rule)).toEqual(['tsl-no-unguarded-pow-zero'])

    const goodSafeBase = `
      const safeBase = max(base, vec3(1e-6))
      const lighter = min(pow(pow(safeBase, vec3(1 / 2.2)).add(SEAM_LIGHTEN), vec3(2.2)), vec3(1))
    `
    expect(checkTslSource(goodSafeBase)).toEqual([])

    const goodInlineMax = `
      const lighter = min(
        pow(pow(max(base, vec3(1e-6)), vec3(1 / 2.2)).add(SEAM_LIGHTEN), vec3(2.2)),
        vec3(1),
      )
    `
    expect(checkTslSource(goodInlineMax)).toEqual([])
  })

  it('G11：要求 GpuStage 在 init().then 挂接 device.lost 并在 dispose 清理 webglcontextlost', () => {
    const badSyncOnly = `
      class GpuStage {
        constructor() {
          this.renderer.init().then(() => { this.ready = true })
        }
        onContextLost(fn: () => void) {
          this.canvas.addEventListener('webglcontextlost', fn)
          void this.renderer.backend.device.lost.then(fn)
        }
        dispose(): void {
          void this.renderer.dispose()
        }
      }
    `
    expect(checkGpuStageSource(badSyncOnly).map((p: { rule: string }) => p.rule)).toEqual([
      'gpu-stage-deferred-device-lost',
    ])

    const missingDisposeCleanup = `
      class GpuStage {
        constructor() {
          this.renderer.init().then(() => {
            void this.renderer.backend.device.lost.then(() => this.notifyLost())
          })
        }
        dispose(): void {
          void this.renderer.dispose()
        }
      }
    `
    expect(checkGpuStageSource(missingDisposeCleanup).map((p: { rule: string }) => p.rule)).toEqual([
      'gpu-stage-deferred-device-lost',
    ])

    const goodInline = `
      class GpuStage {
        constructor() {
          this.renderer.init().then(() => {
            void this.renderer.backend.device.lost.then(() => this.notifyLost())
          })
        }
        dispose(): void {
          this.canvas.removeEventListener('webglcontextlost', this.handleWebglLost)
          void this.renderer.dispose()
        }
      }
    `
    expect(checkGpuStageSource(goodInline)).toEqual([])

    const goodHelper = `
      class GpuStage {
        constructor() {
          this.renderer.init().then(() => {
            this.attachDeviceLost()
          })
        }
        private attachDeviceLost(): void {
          void this.renderer.backend.device.lost.then(() => this.notifyLost())
        }
        dispose(): void {
          this.canvas.removeEventListener('webglcontextlost', this.handleWebglLost)
          void this.renderer.dispose()
        }
      }
    `
    expect(checkGpuStageSource(goodHelper)).toEqual([])
  })

  it('G12：要求 FootprintLayer Instances.reserve 扩容置位 needsFullUpload 并在 commit 检查', () => {
    const missingInReserve = `
      class Instances {
        private needsFullUpload = true
        reserve(count: number): Float32Array {
          this.buffer = this.attach()
          return this.array
        }
        commit(count: number, from: number) {
          if (this.needsFullUpload) this.needsFullUpload = false
        }
      }
    `
    expect(checkFootprintLayerSource(missingInReserve).map((p: { rule: string }) => p.rule)).toEqual([
      'footprint-reserve-full-upload',
    ])

    const missingInCommit = `
      class Instances {
        private needsFullUpload = true
        reserve(count: number): Float32Array {
          this.buffer = this.attach()
          this.needsFullUpload = true
          return this.array
        }
        commit(count: number, from: number) {
          this.buffer.addUpdateRange(from * 16, Math.max(0, count - from) * 16)
        }
      }
    `
    expect(checkFootprintLayerSource(missingInCommit).map((p: { rule: string }) => p.rule)).toEqual([
      'footprint-reserve-full-upload',
    ])

    const goodInstances = `
      class Instances {
        private needsFullUpload = true
        reserve(count: number): Float32Array {
          if (count * 16 > this.array.length) {
            this.buffer = this.attach()
            this.needsFullUpload = true
          }
          return this.array
        }
        commit(count: number, from: number) {
          if (this.needsFullUpload) {
            this.buffer.addUpdateRange(0, count * 16)
            this.needsFullUpload = false
          }
        }
      }
    `
    expect(checkFootprintLayerSource(goodInstances)).toEqual([])
  })
})
