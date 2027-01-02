// SPDX-License-Identifier: GPL-3.0-only
//! 上游 `crate::model` 里 Pine 引擎和附属工具用到的部分，转发到上游独立 crate（`degenview-market-core`、`degenview-bars`、`degenview-alert-core`）。
pub mod alert;
pub mod indicators;
pub mod pine;
#[path = "../../upstream/src/model/session_stats/mod.rs"]
pub mod session_stats;

pub use degenview_bars::ChartKind;
pub use degenview_market_core::{DataSource, Kline, Section, TimeUnit, Timeframe, TimeframeParseError};

#[cfg(test)]
pub fn rsi(candles: &[Kline], period: usize) -> Vec<Option<f64>> {
    let mut values = vec![None; candles.len()];
    if period == 0 || candles.len() <= period {
        return values;
    }
    let mut average_gain = 0.0;
    let mut average_loss = 0.0;
    for i in 1..=period {
        let change = candles[i].close - candles[i - 1].close;
        if change >= 0.0 {
            average_gain += change;
        } else {
            average_loss -= change;
        }
    }
    average_gain /= period as f64;
    average_loss /= period as f64;
    let rsi_from = |gain: f64, loss: f64| {
        if loss > 0.0 { 100.0 - 100.0 / (1.0 + gain / loss) } else { 100.0 }
    };
    values[period] = Some(rsi_from(average_gain, average_loss));
    if candles.len() <= period + 1 {
        return values;
    }
    let weight = (period - 1) as f64;
    for i in (period + 1)..candles.len() {
        let change = candles[i].close - candles[i - 1].close;
        average_gain = (average_gain * weight + change.max(0.0)) / period as f64;
        average_loss = (average_loss * weight + (-change).max(0.0)) / period as f64;
        values[i] = Some(rsi_from(average_gain, average_loss));
    }
    values
}
