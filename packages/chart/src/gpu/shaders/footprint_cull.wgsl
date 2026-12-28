// SPDX-License-Identifier: AGPL-3.0-only
// Persistent-VRAM footprint instance frustum culling & DrawIndexedIndirect compaction shader.
// Operates directly on 16-float (4 x vec4<f32>) instances emitted by packages/orderflow-wasm
// and consumed by packages/chart/src/gpu/footprint-layer.ts.
// Conforms to Chart ADR 0017 (wait-free bounded indirect count, 2D dispatch, NaN-safe predicates).

const WORKGROUP_SIZE: u32 = 64u;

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
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(num_workgroups) nwg: vec3<u32>,
) {
  let idx = gid.y * (nwg.x * WORKGROUP_SIZE) + gid.x;
  if (idx >= params.instance_count || params.max_visible == 0u) {
    return;
  }

  let inst = src_instances[idx];
  let bar_idx = inst.c0.x;
  let hi_rel = inst.c0.y;
  let lo_rel = inst.c0.z;
  let ratio = inst.c1.z;
  let alpha = inst.c2.w;

  // Reject NaN explicitly before min/max because WGSL min/max follow IEEE minNum/maxNum.
  if (!(hi_rel == hi_rel && lo_rel == lo_rel)) {
    return;
  }
  let cell_lo = min(hi_rel, lo_rel);
  let cell_hi = max(hi_rel, lo_rel);

  // Negated inclusion predicates reject NaN automatically.
  if (!(bar_idx >= params.min_bar && bar_idx <= params.max_bar)) {
    return;
  }
  if (!(cell_hi >= params.min_price_rel && cell_lo <= params.max_price_rel)) {
    return;
  }
  if (!(alpha > params.min_alpha && ratio >= params.min_ratio)) {
    return;
  }

  // Wait-free bounded compaction: guarantees unique slots < max_visible and final instance_count <= max_visible.
  if (atomicLoad(&indirect.instance_count) >= params.max_visible) {
    return;
  }
  let out_idx = atomicAdd(&indirect.instance_count, 1u);
  if (out_idx < params.max_visible) {
    dst_instances[out_idx] = inst;
  } else {
    atomicMin(&indirect.instance_count, params.max_visible);
  }
}
