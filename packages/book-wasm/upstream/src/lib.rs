// SPDX-License-Identifier: AGPL-3.0-only
//! Zero-dependency Rust L2 incremental orderbook and `128 x 256` `HeatTileGrid`
//! engine for KATANAview.

pub mod book;
pub mod heat_tiles;

#[cfg(target_arch = "wasm32")]
mod wasm;

#[cfg(test)]
mod tests {
    use crate::book::{DepthDiff, OrderBook};
    use crate::heat_tiles::{HEAT_TILE_COLUMNS, HEAT_UNWRITTEN, HeatTileGrid};

    #[test]
    fn reconciles_l2_diffs_and_writes_heat_tile_column() {
        let mut book = OrderBook::new(0.5).expect("valid tick");
        book.apply_diffs(&[
            DepthDiff { side: 1, price: 100.0, qty: 12.5 },
            DepthDiff { side: 1, price: 99.5, qty: 25.0 },
            DepthDiff { side: -1, price: 100.5, qty: 8.0 },
            DepthDiff { side: -1, price: 101.0, qty: 15.0 },
            DepthDiff { side: 1, price: 100.0, qty: 18.0 },
            DepthDiff { side: -1, price: 100.5, qty: 0.0 },
        ]);
        let top = book.top();
        assert_eq!(top.best_bid_tick, Some(200));
        assert_eq!(top.best_ask_tick, Some(202));
        assert_eq!(top.best_bid_qty, 18.0);
        assert_eq!(top.best_ask_qty, 15.0);
        assert_eq!(book.bid_count(), 2);
        assert_eq!(book.ask_count(), 1);

        let mut grid = HeatTileGrid::new(1000, 4).expect("valid grid");
        let dirty = grid.write_column(5000, &book);
        assert!(dirty >= 1);
        let tile = grid.tile(0, 0).expect("band 0 tile");
        assert_eq!(tile.data[200 * HEAT_TILE_COLUMNS + 5], 18.0);
        assert_eq!(tile.data[202 * HEAT_TILE_COLUMNS + 5], 15.0);
        assert_eq!(tile.data[201 * HEAT_TILE_COLUMNS + 5], 0.0);
        assert_eq!(tile.data[200 * HEAT_TILE_COLUMNS + 0], HEAT_UNWRITTEN);
    }
}
