// SPDX-License-Identifier: AGPL-3.0-only
// Persistent-VRAM footprint instance frustum culling & DrawIndexedIndirect compaction shader.
// Operates directly on 16-float (4 x vec4<f32>) instances emitted by packages/orderflow-wasm
// and consumed by packages/chart/src/gpu/footprint-layer.ts.

struct FootprintInstance {
  c0: vec4<f32>,
  c1: vec4<f32>,
  c2: vec4<f32>,
  c3: vec4<f32>,
};

struct CullParams {
  instance_count: u32,
  max_visible: u32,
  min_bar: f32,
  max_bar: f32,
  min_price_rel: f32,
  max_price_rel: f32,
  min_alpha: f32,
  min_ratio: f32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
  _pad3: u32,
};

struct DrawIndirectArgs {
  index_count: u32,
  instance_count: atomic<u32>,
  first_index: u32,
  base_vertex: i32,
  first_instance: u32,
};

@group(0) @binding(0) var<uniform> params: CullParams;
@group(0) @binding(1) var<storage, read> src_instances: array<FootprintInstance>;
@group(0) @binding(2) var<storage, read_write> dst_instances: array<FootprintInstance>;
@group(0) @binding(3) var<storage, read_write> indirect: DrawIndirectArgs;

@compute @workgroup_size(64, 1, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= params.instance_count) {
    return;
  }

  let inst = src_instances[idx];
  let bar_idx = inst.c0.x;
  let hi_rel = inst.c0.y;
  let lo_rel = inst.c0.z;
  let ratio = inst.c1.z;
  let alpha = inst.c2.w;

  if (bar_idx < params.min_bar || bar_idx > params.max_bar) {
    return;
  }
  if (hi_rel < params.min_price_rel || lo_rel > params.max_price_rel) {
    return;
  }
  if (alpha <= params.min_alpha || ratio < params.min_ratio) {
    return;
  }

  let out_idx = atomicAdd(&indirect.instance_count, 1u);
  if (out_idx < params.max_visible) {
    dst_instances[out_idx] = inst;
  }
}
