// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
// @ts-expect-error 纯 .mjs 脚本，没有类型声明
import { checkComputeEngineSource, checkWgslSource, computeWgslStructBytes, run } from './check-gpu-shaders.mjs'

describe('WebGPU/WGSL 静态门禁（Chart ADR 0017）', () => {
  it('当前仓库全部 WGSL 着色器与 compute-engine 通过检查', () => {
    expect(run()).toEqual([])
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

  it('核对 var<uniform> 结构体 16 字节对齐与宿主常量一致', () => {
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
})
