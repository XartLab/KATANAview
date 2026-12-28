// SPDX-License-Identifier: AGPL-3.0-only
// Bundler-safe WGSL shader source exports (kept byte-for-byte identical to *.wgsl).
// Verified by packages/chart/src/gpu/compute-engine.test.ts and scripts/check-gpu-shaders.mjs.

export const HEATMAP_NORMALIZE_WGSL = `// SPDX-License-Identifier: AGPL-3.0-only
// Heatmap tile normalization, noise-floor clamping, and finite-difference terrain normal compute shader.
// Matches packages/chart/src/model/heat-grid.ts (128x256 f32, HEAT_UNWRITTEN = -1.0)
// and packages/chart/src/gpu/heatmap-terrain.ts (height = t^2 * height_scale).
// Conforms to Chart ADR 0017 (exact one-sided boundary stencils, smooth small-span log, NaN rejection).

const LOG_LINEAR_CROSSOVER: f32 = 1e-3;

struct HeatmapParams {
  width: u32,
  height: u32,
  min_amount: f32,
  max_amount: f32,
  gamma: f32,
  use_log: u32,
  height_scale: f32,
  unwritten_sentinel: f32,
};

struct NormalizedCell {
  intensity: f32,
  height: f32,
  normal_x: f32,
  normal_z: f32,
};

@group(0) @binding(0) var<uniform> params: HeatmapParams;
@group(0) @binding(1) var<storage, read> raw_tile: array<f32>;
@group(0) @binding(2) var<storage, read_write> out_cells: array<NormalizedCell>;

fn normalize_amount(v: f32) -> f32 {
  // Negated comparison rejects both NaN and unwritten sentinels as -1.0.
  if (!(v > params.unwritten_sentinel + 0.5)) {
    return -1.0;
  }
  let span = params.max_amount - params.min_amount;
  if (!(v >= params.min_amount) || !(span > 1e-9)) {
    return 0.0;
  }
  let delta = max(v - params.min_amount, 0.0);
  var t: f32 = 0.0;
  if (params.use_log != 0u) {
    // Below LOG_LINEAR_CROSSOVER, f32 log(1 + span) suffers catastrophic mantissa loss while
    // first-order asymptotic log(1 + delta) / log(1 + span) = delta / span is exact within 0.013%.
    if (span < LOG_LINEAR_CROSSOVER) {
      t = clamp(delta / span, 0.0, 1.0);
    } else {
      let denom = log(1.0 + span);
      t = clamp(log(1.0 + delta) / denom, 0.0, 1.0);
    }
  } else {
    t = clamp(delta / span, 0.0, 1.0);
  }
  return pow(t, max(params.gamma, 1e-4));
}

// Returns vec2(height, valid_step) so border/hole stencils use exact 1-step one-sided differences
// instead of halving slopes with a 2-step central-difference factor.
fn sample_neighbor(in_bounds: bool, x: u32, y: u32, fallback_h: f32) -> vec2<f32> {
  if (!in_bounds) {
    return vec2<f32>(fallback_h, 0.0);
  }
  let t = normalize_amount(raw_tile[y * params.width + x]);
  if (t < 0.0) {
    return vec2<f32>(fallback_h, 0.0);
  }
  return vec2<f32>(t * t * params.height_scale, 1.0);
}

@compute @workgroup_size(16, 16, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.width || gid.y >= params.height) {
    return;
  }
  let idx = gid.y * params.width + gid.x;
  let t = normalize_amount(raw_tile[idx]);
  if (t < 0.0) {
    out_cells[idx] = NormalizedCell(-1.0, 0.0, 0.0, 0.0);
    return;
  }

  let h = t * t * params.height_scale;
  let has_l = gid.x > 0u;
  let has_r = gid.x + 1u < params.width;
  let has_d = gid.y > 0u;
  let has_u = gid.y + 1u < params.height;

  let x_l = select(0u, gid.x - 1u, has_l);
  let x_r = select(params.width - 1u, gid.x + 1u, has_r);
  let y_d = select(0u, gid.y - 1u, has_d);
  let y_u = select(params.height - 1u, gid.y + 1u, has_u);

  let s_l = sample_neighbor(has_l, x_l, gid.y, h);
  let s_r = sample_neighbor(has_r, x_r, gid.y, h);
  let s_d = sample_neighbor(has_d, gid.x, y_d, h);
  let s_u = sample_neighbor(has_u, gid.x, y_u, h);

  let dx_step = s_l.y + s_r.y;
  let dz_step = s_d.y + s_u.y;
  let dhdx = select(0.0, (s_r.x - s_l.x) / dx_step, dx_step > 0.0);
  let dhdz = select(0.0, (s_u.x - s_d.x) / dz_step, dz_step > 0.0);
  let n = normalize(vec3<f32>(-dhdx, 1.0, -dhdz));

  out_cells[idx] = NormalizedCell(t, h, n.x, n.z);
}
`

export const CLUSTER_SCAN_WGSL = `// SPDX-License-Identifier: AGPL-3.0-only
// Parallel Cluster Search predicate filter & atomic stream compaction compute shader.
// Evaluates volume, delta, imbalance ratio, trade count, and bar-zone predicates per footprint cell.
// Conforms to Chart ADR 0017 (2D dispatch indexing, NaN-safe negated inclusion predicates).

const WORKGROUP_SIZE: u32 = 64u;

struct FootprintCell {
  bar_index: u32,
  price_tick: i32,
  buy_vol: f32,
  sell_vol: f32,
  total_vol: f32,
  delta: f32,
  trades: u32,
  zone_mask: u32,
};

struct ClusterScanParams {
  cell_count: u32,
  max_matches: u32,
  min_volume: f32,
  max_volume: f32,
  min_abs_delta: f32,
  delta_sign: i32,
  min_imbalance_pct: f32,
  min_trades: u32,
  required_zone_mask: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
};

struct ScanCounter {
  match_count: atomic<u32>,
  overflow_count: atomic<u32>,
};

@group(0) @binding(0) var<uniform> params: ClusterScanParams;
@group(0) @binding(1) var<storage, read> cells: array<FootprintCell>;
@group(0) @binding(2) var<storage, read_write> match_indices: array<u32>;
@group(0) @binding(3) var<storage, read_write> counter: ScanCounter;

@compute @workgroup_size(64, 1, 1)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(num_workgroups) nwg: vec3<u32>,
) {
  let idx = gid.y * (nwg.x * WORKGROUP_SIZE) + gid.x;
  if (idx >= params.cell_count) {
    return;
  }

  let c = cells[idx];
  // Reject NaN on core floating-point fields before predicate evaluation.
  if (!(c.total_vol == c.total_vol && c.delta == c.delta && c.buy_vol == c.buy_vol && c.sell_vol == c.sell_vol)) {
    return;
  }
  if (params.min_volume > 0.0 && !(c.total_vol >= params.min_volume)) {
    return;
  }
  if (params.max_volume > 0.0 && !(c.total_vol <= params.max_volume)) {
    return;
  }
  if (params.min_abs_delta > 0.0 && !(abs(c.delta) >= params.min_abs_delta)) {
    return;
  }
  if (params.delta_sign > 0 && !(c.delta > 0.0)) {
    return;
  }
  if (params.delta_sign < 0 && !(c.delta < 0.0)) {
    return;
  }
  if (params.min_trades > 0u && c.trades < params.min_trades) {
    return;
  }
  if (params.required_zone_mask != 0u && (c.zone_mask & params.required_zone_mask) == 0u) {
    return;
  }

  if (params.min_imbalance_pct > 0.0) {
    let buy = max(c.buy_vol, 0.0);
    let sell = max(c.sell_vol, 0.0);
    let hi = max(buy, sell);
    let lo = min(buy, sell);
    var ratio_pct: f32 = 0.0;
    if (hi > 1e-9) {
      if (lo > 1e-9) {
        ratio_pct = (hi / lo) * 100.0;
      } else {
        ratio_pct = 1e9;
      }
    }
    if (!(ratio_pct >= params.min_imbalance_pct)) {
      return;
    }
  }

  let slot = atomicAdd(&counter.match_count, 1u);
  if (slot < params.max_matches) {
    match_indices[slot] = idx;
  } else {
    atomicAdd(&counter.overflow_count, 1u);
  }
}
`

export const FOOTPRINT_CULL_WGSL = `// SPDX-License-Identifier: AGPL-3.0-only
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
`
