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

export const FOOTPRINT_RENDER_WGSL = `// SPDX-License-Identifier: AGPL-3.0-only
// Route B native WebGPU vertex & fragment shader for footprint cells and glyphs.
// Consumes the exact 64-byte FootprintInstance storage buffer produced by footprint_cull.wgsl
// via DrawIndexedIndirect (index_count = 6 over a 4-vertex unit quad [0, 1, 2, 2, 1, 3]).
// Conforms to Chart ADR 0017 (zero for-loops, zero overrides, 16-byte aligned 80B uniform struct).

struct FootprintViewUniforms {
  view_w: f32,
  view_h: f32,
  dpr: f32,
  x0: f32,
  spacing: f32,
  bar_width: f32,
  y0: f32,
  dy: f32,
  scale: f32,
  line: f32,
  glyph_row: f32,
  glyph_size: f32,
  glyph_gap: f32,
  glyph_inset: f32,
  cell_w: f32,
  cell_h: f32,
  pad: f32,
  atlas_w: f32,
  atlas_h: f32,
  half_rows: f32,
};

struct FootprintInstance {
  c0: vec4<f32>,
  c1: vec4<f32>,
  c2: vec4<f32>,
  c3: vec4<f32>,
};

struct RowMetrics {
  left: f32,
  row_top: f32,
  row_height: f32,
};

struct CellVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) local: vec2<f32>,
  @location(1) extent: vec2<f32>,
  @location(2) @interpolate(flat) kind: f32,
  @location(3) color: vec4<f32>,
};

struct GlyphVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) color: vec4<f32>,
};

@group(0) @binding(0) var<uniform> view: FootprintViewUniforms;
@group(0) @binding(1) var<storage, read> visible_instances: array<FootprintInstance>;
@group(0) @binding(2) var atlas_tex: texture_2d<f32>;
@group(0) @binding(3) var atlas_sampler: sampler;

// Matches footprint-layer.ts snap = floor(v + 0.5) (round half toward +inf, matching Canvas2D Math.round).
fn snap_px(value: f32) -> f32 {
  return floor(value + 0.5);
}

fn quad_corner(vid: u32) -> vec2<f32> {
  return vec2<f32>(f32(vid & 1u), f32((vid >> 1u) & 1u));
}

fn compute_row(bar: f32, top: f32, bottom: f32, reference: f32) -> RowMetrics {
  let dpr = max(view.dpr, 1.0);
  let left = snap_px((view.x0 + bar * view.spacing) * dpr) - floor(view.bar_width * 0.5);
  let origin = snap_px((view.y0 + reference * view.dy) * dpr);
  let a = origin + snap_px((reference - top) * view.scale);
  let b = origin + snap_px((reference - bottom) * view.scale);
  let span = abs(b - a);
  let gap = select(0.0, snap_px(dpr), span > dpr * 4.0);
  return RowMetrics(left, min(a, b), max(1.0, span - gap));
}

fn to_clip(pixels: vec2<f32>) -> vec4<f32> {
  let vw = max(view.view_w, 1.0);
  let vh = max(view.view_h, 1.0);
  return vec4<f32>(
    (pixels.x / vw) * 2.0 - 1.0,
    1.0 - (pixels.y / vh) * 2.0,
    0.0,
    1.0,
  );
}

@vertex
fn vs_cell(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32,
) -> CellVertexOut {
  let inst = visible_instances[iid];
  let c0 = inst.c0;
  let c1 = inst.c1;
  let c2 = inst.c2;
  let c3 = inst.c3;

  let row = compute_row(c0.x, c0.y, c0.z, c3.x);
  let width = view.bar_width;
  let half_round = snap_px(width * 0.5);
  let half_floor = floor(width * 0.5);

  let start = select(select(half_floor, half_round, c1.x < 1.5), 0.0, c1.x < 0.5);
  var base: f32 = view.line * 2.0;
  if (c1.y < 0.5) {
    base = width;
  } else if (c1.y < 1.5) {
    base = half_round;
  } else if (c1.y < 2.5) {
    base = width - half_round;
  } else if (c1.y < 3.5) {
    base = half_floor;
  } else if (c1.y < 4.5) {
    base = width - half_floor;
  }

  let length = max(0.0, snap_px(base * c1.z));
  let x = select(row.left + start - length, row.left + start, c1.w > 0.0);
  let extent = vec2<f32>(length, row.row_height);
  let quad = quad_corner(vid);
  let local = quad * extent;

  var out: CellVertexOut;
  out.position = to_clip(vec2<f32>(x, row.row_top) + local);
  out.local = local;
  out.extent = extent;
  out.kind = c0.w;
  out.color = c2;
  return out;
}

@fragment
fn fs_cell(in: CellVertexOut) -> @location(0) vec4<f32> {
  let inside = in.local.x >= view.line
    && in.local.x < (in.extent.x - view.line)
    && in.local.y >= view.line
    && in.local.y < (in.extent.y - view.line);
  if (in.kind > 0.5 && inside) {
    discard;
  }
  return in.color;
}

@vertex
fn vs_glyph(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32,
) -> GlyphVertexOut {
  let inst = visible_instances[iid];
  let g0 = inst.c0;
  let g1 = inst.c1;
  let g2 = inst.c2;
  let g3 = inst.c3;

  let row = compute_row(g0.x, g0.y, g0.z, g3.x);
  let center_y = row.row_top + row.row_height * 0.5;
  let anchor = select(view.bar_width - view.glyph_inset, view.bar_width * 0.5, g1.x < 0.5);
  let text_x = row.left + anchor + g1.y * view.glyph_gap + g1.z * view.glyph_size;
  let cell_size = vec2<f32>(view.cell_w, view.cell_h);
  let origin = vec2<f32>(
    snap_px(text_x) - view.pad,
    snap_px(center_y - view.cell_h * 0.5),
  );
  let quad = quad_corner(vid);

  let atlas_row = view.glyph_row + g1.w * view.half_rows + quad.y;
  let atlas_dim = vec2<f32>(max(view.atlas_w, 1.0), max(view.atlas_h, 1.0));
  let uv = vec2<f32>((g0.w + quad.x) * view.cell_w, atlas_row * view.cell_h) / atlas_dim;

  var out: GlyphVertexOut;
  out.position = to_clip(origin + quad * cell_size);
  out.uv = uv;
  out.color = g2;
  return out;
}

@fragment
fn fs_glyph(in: GlyphVertexOut) -> @location(0) vec4<f32> {
  let cov = textureSample(atlas_tex, atlas_sampler, in.uv).a;
  return vec4<f32>(in.color.rgb, in.color.a * cov);
}
`
