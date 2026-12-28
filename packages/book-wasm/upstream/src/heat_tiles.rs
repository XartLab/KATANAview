// SPDX-License-Identifier: AGPL-3.0-only
//! Tiled `128 x 256` `Float32Array` heatmap liquidity grid matching
//! `packages/chart/src/model/heat-grid.ts` (`HEAT_TILE_COLUMNS = 128`, `HEAT_ROWS = 256`).

use std::collections::BTreeMap;

use crate::book::OrderBook;

/// Columns per time span tile.
pub const HEAT_TILE_COLUMNS: usize = 128;
/// Price ticks per vertical band tile.
pub const HEAT_ROWS: usize = 256;
/// Sentinel marking unwritten cells so shaders keep them transparent.
pub const HEAT_UNWRITTEN: f32 = -1.0;
/// Maximum price bands retained within one time span.
pub const MAX_BANDS: usize = 8;

/// One `256 x 128` contiguous `f32` liquidity tile ready for `GPUQueue.writeTexture`.
#[derive(Clone, Debug)]
pub struct HeatTile {
    pub span_index: i64,
    pub base_tick: i64,
    pub data: Vec<f32>,
    pub version: u32,
}

impl HeatTile {
    fn new(span_index: i64, base_tick: i64) -> Self {
        Self {
            span_index,
            base_tick,
            data: vec![HEAT_UNWRITTEN; HEAT_ROWS * HEAT_TILE_COLUMNS],
            version: 0,
        }
    }
}

struct Span {
    bands: BTreeMap<i64, HeatTile>,
}

/// Tiled rolling heatmap grid written directly from an `OrderBook` snapshot.
pub struct HeatTileGrid {
    column_ms: i64,
    max_spans: usize,
    spans: BTreeMap<i64, Span>,
    dirty_keys: Vec<(i64, i64)>,
}

impl HeatTileGrid {
    pub fn new(column_ms: i64, max_spans: usize) -> Option<Self> {
        if column_ms <= 0 || max_spans == 0 {
            return None;
        }
        Some(Self {
            column_ms,
            max_spans,
            spans: BTreeMap::new(),
            dirty_keys: Vec::new(),
        })
    }

    pub fn column_of(&self, time_ms: i64) -> i64 {
        time_ms.div_euclid(self.column_ms)
    }

    /// Writes the current orderbook around `center_tick +/- HEAT_ROWS/2` into the tile column.
    pub fn write_column(&mut self, time_ms: i64, book: &OrderBook) -> usize {
        self.dirty_keys.clear();
        let top = book.top();
        let center = match (top.best_bid_tick, top.best_ask_tick) {
            (Some(b), Some(a)) => (b + a) / 2,
            (Some(b), None) => b,
            (None, Some(a)) => a,
            (None, None) => return 0,
        };

        let col_abs = self.column_of(time_ms);
        let span_idx = col_abs.div_euclid(HEAT_TILE_COLUMNS as i64);
        let col_in_tile = col_abs.rem_euclid(HEAT_TILE_COLUMNS as i64) as usize;

        let span = self.spans.entry(span_idx).or_insert_with(|| Span {
            bands: BTreeMap::new(),
        });

        let half = (HEAT_ROWS / 2) as i64;
        let lo_tick = center - half;
        let hi_tick = center + half - 1;
        let lo_band = lo_tick.div_euclid(HEAT_ROWS as i64) * (HEAT_ROWS as i64);
        let hi_band = hi_tick.div_euclid(HEAT_ROWS as i64) * (HEAT_ROWS as i64);

        let mut band = lo_band;
        while band <= hi_band {
            if !span.bands.contains_key(&band) && span.bands.len() >= MAX_BANDS {
                band += HEAT_ROWS as i64;
                continue;
            }
            let tile = span
                .bands
                .entry(band)
                .or_insert_with(|| HeatTile::new(span_idx, band));
            let row_start = (lo_tick - band).max(0) as usize;
            let row_end = ((hi_tick - band).min((HEAT_ROWS - 1) as i64)) as usize;
            for row in row_start..=row_end {
                let tick = band + row as i64;
                tile.data[row * HEAT_TILE_COLUMNS + col_in_tile] = book.qty_at(tick) as f32;
            }
            tile.version = tile.version.saturating_add(1);
            self.dirty_keys.push((span_idx, band));
            band += HEAT_ROWS as i64;
        }

        // Evict oldest spans beyond `max_spans`
        while self.spans.len() > self.max_spans {
            if let Some(&oldest) = self.spans.keys().next() {
                self.spans.remove(&oldest);
            } else {
                break;
            }
        }

        self.dirty_keys.len()
    }

    pub fn dirty_keys(&self) -> &[(i64, i64)] {
        &self.dirty_keys
    }

    pub fn tile(&self, span_index: i64, base_tick: i64) -> Option<&HeatTile> {
        self.spans.get(&span_index).and_then(|s| s.bands.get(&base_tick))
    }
}
