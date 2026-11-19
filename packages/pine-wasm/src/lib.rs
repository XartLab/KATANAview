// SPDX-License-Identifier: GPL-3.0-only
//! degenview 的 Pine Script v6 引擎单独编出来（来历、上游提交号、本地改动见 README.md）。
//! `upstream/src/` 是上游源码原样，这里只按上游的模块路径把它们接成一个 crate，再加一层给宿主的导出。
#![allow(dead_code, unused_imports, clippy::all)]

#[path = "../upstream/src/alloc_count.rs"]
pub mod alloc_count;
#[path = "../upstream/src/format.rs"]
pub mod format;
pub mod model;
#[path = "../upstream/src/pine/mod.rs"]
pub mod pine;

// ---- 导出给宿主的接口（第一版）：传脚本和 K 线，回 JSON：诊断，或每条 plot 的标题与值、策略的成交数与期末权益 ----
use std::collections::HashMap;

use model::Kline;
use pine::compiler::program::SymbolInfo;
use pine::compiler::{self, NoLibraries};
use pine::runtime::session::Session;
use pine::syntax::token::Limits;

/// bars：每根 6 个 f64（开盘时间 ms、开、高、低、收、量）；interval_ms 是一根的时长。
pub fn run_json(source: &str, ticker: &str, bars: &[f64], interval_ms: f64, tick: f64) -> String {
    let klines: Vec<Kline> = bars
        .chunks_exact(6)
        .map(|b| Kline {
            open_time: b[0] as i64,
            close_time: (b[0] + interval_ms) as i64,
            open: b[1],
            high: b[2],
            low: b[3],
            close: b[4],
            volume: b[5],
        })
        .collect();
    let limits = Limits::default();
    let program = compiler::compile(source, limits, &NoLibraries);
    if !program.is_valid() {
        let list: Vec<String> = program.diagnostics.iter().map(|d| d.message.clone()).collect();
        return serde_json::json!({ "ok": false, "diagnostics": list }).to_string();
    }
    let symbol = SymbolInfo {
        ticker: ticker.to_owned(),
        ticker_id: ticker.to_owned(),
        currency: "USD".to_owned(),
        kind: "crypto".to_owned(),
        ..SymbolInfo::default()
    };
    let mut session = Session::new(program, HashMap::new(), limits, Some(tick), symbol, None, None);
    if let Err(error) = session.load_history(&klines, false, None) {
        return serde_json::json!({ "ok": false, "error": format!("{error:?}") }).to_string();
    }
    let output = session.output();
    let plots: Vec<_> = output
        .plots
        .iter()
        .map(|p| serde_json::json!({ "title": p.title, "values": p.values }))
        .collect();
    let strategy = output.strategy.as_ref().map(|report| {
        serde_json::json!({ "trades": report.trades.len(), "open": report.open_trades.len(), "equity_last": report.equity.last() })
    });
    serde_json::json!({ "ok": true, "bars": output.bar_count, "overlay": output.overlay, "plots": plots, "strategy": strategy }).to_string()
}

#[unsafe(no_mangle)]
pub extern "C" fn pine_alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len.max(1));
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// 返回指向「4 字节长度 + UTF-8 JSON」的指针。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pine_run(
    src: *const u8,
    src_len: usize,
    ticker: *const u8,
    ticker_len: usize,
    bars: *const f64,
    values: usize,
    interval_ms: f64,
    tick: f64,
) -> *const u8 {
    let text = |pointer: *const u8, len: usize| {
        String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(pointer, len) }).into_owned()
    };
    let data = unsafe { std::slice::from_raw_parts(bars, values) };
    let json = run_json(&text(src, src_len), &text(ticker, ticker_len), data, interval_ms, tick);
    let mut out = Vec::with_capacity(json.len() + 4);
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(json.as_bytes());
    let pointer = out.as_ptr();
    std::mem::forget(out);
    pointer
}

/// 释放 `pine_alloc` 给的缓冲（len 是当时要的长度）。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pine_free(pointer: *mut u8, len: usize) {
    drop(unsafe { Vec::from_raw_parts(pointer, 0, len.max(1)) });
}

/// 释放 `pine_run` 返回的结果。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pine_free_result(pointer: *mut u8) {
    let len = u32::from_le_bytes(unsafe { *(pointer as *const [u8; 4]) }) as usize + 4;
    drop(unsafe { Vec::from_raw_parts(pointer, len, len) });
}
