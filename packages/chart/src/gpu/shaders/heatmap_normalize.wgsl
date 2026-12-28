// SPDX-License-Identifier: AGPL-3.0-only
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
