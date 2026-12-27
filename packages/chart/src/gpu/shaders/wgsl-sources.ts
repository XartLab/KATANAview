// SPDX-License-Identifier: AGPL-3.0-only
// Bundler-independent WGSL shader source exports kept byte-for-byte identical to shaders/*.wgsl.

export const HEATMAP_NORMALIZE_WGSL = `// SPDX-License-Identifier: AGPL-3.0-only
// Heatmap tile normalization, noise-floor clamping, and finite-difference terrain normal compute shader.
// Matches packages/chart/src/model/heat-grid.ts (128x256 f32, HEAT_UNWRITTEN = -1.0)
// and packages/chart/src/gpu/heatmap-terrain.ts (height = t^2 * height_scale).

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
  if (v <= params.unwritten_sentinel + 0.5) {
    return -1.0;
  }
  let span = params.max_amount - params.min_amount;
  if (v < params.min_amount || span <= 1e-9) {
    return 0.0;
  }
  var t: f32 = 0.0;
  if (params.use_log != 0u) {
    let denom = log(1.0 + max(span, 1e-6));
    t = clamp(log(1.0 + (v - params.min_amount)) / denom, 0.0, 1.0);
  } else {
    t = clamp((v - params.min_amount) / span, 0.0, 1.0);
  }
  return pow(t, max(params.gamma, 1e-4));
}

fn height_at(x: u32, y: u32, fallback_h: f32) -> f32 {
  let t = normalize_amount(raw_tile[y * params.width + x]);
  if (t < 0.0) {
    return fallback_h;
  }
  return t * t * params.height_scale;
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
  let x_l = select(0u, gid.x - 1u, gid.x > 0u);
  let x_r = select(params.width - 1u, gid.x + 1u, gid.x + 1u < params.width);
  let y_d = select(0u, gid.y - 1u, gid.y > 0u);
  let y_u = select(params.height - 1u, gid.y + 1u, gid.y + 1u < params.height);

  let h_l = height_at(x_l, gid.y, h);
  let h_r = height_at(x_r, gid.y, h);
  let h_d = height_at(gid.x, y_d, h);
  let h_u = height_at(gid.x, y_u, h);

  let dhdx = (h_r - h_l) * 0.5;
  let dhdz = (h_u - h_d) * 0.5;
  let n = normalize(vec3<f32>(-dhdx, 1.0, -dhdz));

  out_cells[idx] = NormalizedCell(t, h, n.x, n.z);
}
`

export const CLUSTER_SCAN_WGSL = `// SPDX-License-Identifier: AGPL-3.0-only
// Parallel Cluster Search predicate filter & atomic stream compaction compute shader.
// Evaluates volume, delta, imbalance ratio, trade count, and bar-zone predicates per footprint cell.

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
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= params.cell_count) {
    return;
  }

  let c = cells[idx];
  if (params.min_volume > 0.0 && c.total_vol < params.min_volume) {
    return;
  }
  if (params.max_volume > 0.0 && c.total_vol > params.max_volume) {
    return;
  }
  if (params.min_abs_delta > 0.0 && abs(c.delta) < params.min_abs_delta) {
    return;
  }
  if (params.delta_sign > 0 && c.delta <= 0.0) {
    return;
  }
  if (params.delta_sign < 0 && c.delta >= 0.0) {
    return;
  }
  if (params.min_trades > 0u && c.trades < params.min_trades) {
    return;
  }
  if (params.required_zone_mask != 0u && (c.zone_mask & params.required_zone_mask) == 0u) {
    return;
  }

  if (params.min_imbalance_pct > 0.0) {
    let hi = max(c.buy_vol, c.sell_vol);
    let lo = min(c.buy_vol, c.sell_vol);
    var ratio_pct: f32 = 0.0;
    if (hi > 1e-9) {
      if (lo > 1e-9) {
        ratio_pct = (hi / lo) * 100.0;
      } else {
        ratio_pct = 1e9;
      }
    }
    if (ratio_pct < params.min_imbalance_pct) {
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
`
