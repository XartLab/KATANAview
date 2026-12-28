// SPDX-License-Identifier: AGPL-3.0-only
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
