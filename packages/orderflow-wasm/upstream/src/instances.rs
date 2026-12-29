// SPDX-License-Identifier: AGPL-3.0-only
//! Direct 16-float (`4 x vec4<f32>`) GPU footprint instance packer matching
//! `packages/chart/src/gpu/footprint-layer.ts` (`INSTANCE_FLOATS = 16`).

use crate::{OrderflowBar, detect_imbalances};

/// Exact float stride per GPU instance (`c0`, `c1`, `c2`, `c3`).
pub const INSTANCE_FLOATS: usize = 16;

/// Color palette (sRGB 0..1) used when packing footprint cell instances.
#[derive(Clone, Copy, Debug)]
pub struct FootprintPalette {
    pub buy_fill: [f32; 4],
    pub sell_fill: [f32; 4],
    pub poc_outline: [f32; 4],
    pub buy_imbalance: [f32; 4],
    pub sell_imbalance: [f32; 4],
}

impl Default for FootprintPalette {
    fn default() -> Self {
        Self {
            buy_fill: [0.16, 0.72, 0.44, 0.45],
            sell_fill: [0.88, 0.28, 0.32, 0.45],
            poc_outline: [0.98, 0.78, 0.22, 0.95],
            buy_imbalance: [0.36, 0.83, 0.42, 0.85],
            sell_imbalance: [0.85, 0.16, 0.16, 0.85],
        }
    }
}

/// Configuration for packing a visible range of bars into a flat `Float32Array` buffer.
#[derive(Clone, Copy, Debug)]
pub struct PackConfig {
    pub tick_size: f64,
    pub group_ticks: i64,
    pub base_price: f64,
    pub imbalance_ratio: f64,
    pub min_imbalance_vol: f64,
    pub palette: FootprintPalette,
}

#[allow(clippy::too_many_arguments)]
fn push_instance(
    out: &mut Vec<f32>,
    bar_idx: f32,
    top_rel: f32,
    bot_rel: f32,
    kind: f32,
    origin: f32,
    basis: f32,
    ratio: f32,
    dir: f32,
    color: [f32; 4],
    ref_rel: f32,
) {
    out.extend_from_slice(&[
        bar_idx, top_rel, bot_rel, kind,
        origin, basis, ratio, dir,
        color[0], color[1], color[2], color[3],
        ref_rel, 0.0, 0.0, 0.0,
    ]);
}

/// Packs footprint histogram bars, POC boxes, and diagonal imbalance markers for
/// `bars[from..to]` directly into `out` (cleared first) using `INSTANCE_FLOATS = 16`.
pub fn pack_footprint_instances(
    bars: &[OrderflowBar],
    from: usize,
    to: usize,
    cfg: &PackConfig,
    out: &mut Vec<f32>,
) -> usize {
    out.clear();
    if bars.is_empty() || cfg.tick_size <= 0.0 || !cfg.tick_size.is_finite() {
        return 0;
    }
    let start = from.min(bars.len());
    let end = to.min(bars.len());
    if start >= end {
        return 0;
    }
    let step = (cfg.group_ticks.max(1) as f64) * cfg.tick_size;

    for (local_idx, bar) in bars[start..end].iter().enumerate() {
        if bar.cells.is_empty() {
            continue;
        }
        let bar_f = local_idx as f32;
        let max_side = bar
            .cells
            .iter()
            .fold(0.0_f64, |acc, c| acc.max(c.buy_vol).max(c.sell_vol));
        if max_side <= 0.0 {
            continue;
        }
        let ref_rel = ((bar.high_tick as f64) * cfg.tick_size - cfg.base_price) as f32;
        let imbalances = detect_imbalances(&bar.cells, cfg.imbalance_ratio, cfg.min_imbalance_vol, false);

        for cell in &bar.cells {
            let bot_px = (cell.tick_idx as f64) * cfg.tick_size;
            let top_px = bot_px + step;
            let top_rel = (top_px - cfg.base_price) as f32;
            let bot_rel = (bot_px - cfg.base_price) as f32;

            if cell.sell_vol > 0.0 {
                let ratio = (cell.sell_vol / max_side).clamp(0.0, 1.0) as f32;
                // Left half histogram extending leftward from center (origin=1, basis=1, dir=-1)
                push_instance(
                    out, bar_f, top_rel, bot_rel, 0.0,
                    1.0, 1.0, ratio, -1.0,
                    cfg.palette.sell_fill, ref_rel,
                );
            }
            if cell.buy_vol > 0.0 {
                let ratio = (cell.buy_vol / max_side).clamp(0.0, 1.0) as f32;
                // Right half histogram extending rightward from center (origin=1, basis=2, dir=+1)
                push_instance(
                    out, bar_f, top_rel, bot_rel, 0.0,
                    1.0, 2.0, ratio, 1.0,
                    cfg.palette.buy_fill, ref_rel,
                );
            }
            if let Some((_, side)) = imbalances.iter().find(|(t, _)| *t == cell.tick_idx) {
                let color = if *side > 0 {
                    cfg.palette.buy_imbalance
                } else {
                    cfg.palette.sell_imbalance
                };
                push_instance(
                    out, bar_f, top_rel, bot_rel, 0.0,
                    0.0, 5.0, 1.0, 1.0,
                    color, ref_rel,
                );
            }
            if bar.poc_tick == Some(cell.tick_idx) {
                // Full-width POC outline box (kind=1.0)
                push_instance(
                    out, bar_f, top_rel, bot_rel, 1.0,
                    0.0, 0.0, 1.0, 1.0,
                    cfg.palette.poc_outline, ref_rel,
                );
            }
        }
    }
    out.len()
}
