// SPDX-License-Identifier: AGPL-3.0-only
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
