// SPDX-License-Identifier: GPL-3.0-only
//! degenview 的 Pine Script v6 引擎单独编出来（来历、上游提交号、本地改动见 README.md）。
//! `upstream/src/` 是上游源码原样，这里只按上游的模块路径把它们接成一个 crate，再加一层给宿主的导出。
#![allow(dead_code, unused_imports, clippy::all)]

#[path = "../upstream/src/alloc_count.rs"]
pub mod alloc_count;
#[path = "../upstream/src/format.rs"]
pub mod format;
pub mod clock;
mod debug;
pub mod model;
#[path = "../upstream/src/pine/mod.rs"]
pub mod pine;
pub mod editor;

pub mod output;
mod series;

// ---- 导出给宿主的接口：传脚本、K 线与输入参数，回 JSON：诊断，或画面输出（plot、水平线、标记、填充、背景色…）与输入参数表 ----
use std::collections::HashMap;
use std::sync::Arc;

use model::Kline;
use pine::compiler::program::{ScriptType, SymbolInfo};
use pine::compiler::{self, NoLibraries};
use pine::profile::{Completeness, ProfileRuntime, RegionTable};
use pine::runtime::session::Session;
use pine::syntax::token::Limits;

/// bars：每根 6 个 f64（开盘时间 ms、开、高、低、收、量）；interval_ms 是一根的时长；inputs_json 是 `{输入 id: 值}`，没给的用脚本里的默认。
/// series_json 是宿主取来的其他品种（series.rs）；脚本要了而没给的列在返回的 `requests` 里，这一遍它们按没有数据算。
/// profile 为真时用上游的性能分析器记每行的次数与耗时，结果多一个 profile。
/// inspect 是 `debug::Inspect` 的 JSON（空串是不调试）：停在那一行、走完步子后交回变量与监视值（{ok, stop}，走不到时 stop 是 null），不出画面。
pub fn run_json(source: &str, ticker: &str, bars: &[f64], interval_ms: f64, tick: f64, inputs_json: &str, series_json: &str, profile: bool, inspect: &str) -> String {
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
        let list: Vec<_> = program.diagnostics.iter().map(output::diagnostic).collect();
        return serde_json::json!({ "ok": false, "diagnostics": list }).to_string();
    }
    let declaration = serde_json::json!({
        "title": program.declaration.title,
        "short_title": program.declaration.short_title,
        "overlay": program.declaration.overlay,
        "precision": program.declaration.precision,
        "kind": match program.declaration.script_type {
            ScriptType::Indicator => "indicator",
            ScriptType::Strategy => "strategy",
            ScriptType::Library => "library",
        },
    });
    let inputs = output::inputs(&program);
    let given: serde_json::Value = serde_json::from_str(inputs_json).unwrap_or(serde_json::Value::Null);
    let overrides = output::input_overrides(&program, &given);
    let warnings: Vec<_> = program.diagnostics.iter().map(output::diagnostic).collect();
    let symbol = SymbolInfo {
        ticker: ticker.to_owned(),
        ticker_id: ticker.to_owned(),
        currency: "USD".to_owned(),
        kind: "crypto".to_owned(),
        ..SymbolInfo::default()
    };
    let (provider, requests) = series::provider(series_json, ticker);
    // 区域表要在 program 交给 Session 之前建。
    let table = profile.then(|| Arc::new(RegionTable::build(&program)));
    let parsed = (!inspect.is_empty())
        .then(|| serde_json::from_str::<debug::Inspect>(inspect).map_err(|error| error.to_string()))
        .transpose();
    let debugger = match parsed.and_then(|request| request.map(|request| debug::debugger(&program, &request)).transpose()) {
        Ok(debugger) => debugger,
        Err(error) => return serde_json::json!({ "ok": false, "error": error }).to_string(),
    };
    let mut session = Session::new(program, overrides, limits, Some(tick), symbol, Some(provider), None);
    // 一根的时长用宿主给的。不给的话引擎拿相邻两根的开盘之差当时长，停盘缺口（午休、隔夜、周末、长假）后的第一根
    // 会被当成一根几小时到几天的长柱：request.security 报「周期更细」、把没走完的高周期当成收盘，其他品种的还会提前读到。
    session.fixed_bar_seconds = (interval_ms > 0.0).then_some(interval_ms / 1000.0);
    let captured = debugger.map(|(runtime, captured)| {
        session.attach_debugger(runtime);
        captured
    });
    if let Some(table) = table {
        session.attach_profiler(ProfileRuntime::new(table));
    }
    let outcome = session.load_history(&klines, false, None);
    // 停到断点后调试器让脚本就此结束，load_history 按取消报错；抄到了变量就不算错。
    if let Some(captured) = &captured {
        let stop = captured.lock().ok().and_then(|mut slot| slot.take());
        if stop.is_some() || outcome.is_ok() {
            return serde_json::json!({ "ok": true, "stop": stop, "requests": requests.json() }).to_string();
        }
    }
    if let Err(error) = outcome {
        return match error {
            // 脚本运行时出错：带行列的诊断，宿主跟编译错误一样显示。
            pine::runtime::session::RunError::Script(diagnostic) => {
                // 缺的数据按空的算时脚本可能自己报错（runtime.error、越界）：要的品种照样交回，给了数据再跑。
                serde_json::json!({ "ok": false, "diagnostics": [output::diagnostic(&diagnostic)], "requests": requests.json() }).to_string()
            }
            pine::runtime::session::RunError::Rejection => {
                serde_json::json!({ "ok": false, "error": "The bars repeat or are out of order." }).to_string()
            }
        };
    }
    let result = session.output();
    let last_close = klines.last().map(|bar| bar.close).unwrap_or(0.0);
    let strategy = result.strategy.as_ref().map(|report| {
        output::strategy(report, last_close, &session.working.broker.orders)
    });
    let mut visual = output::visual(&session, &result);
    visual["ok"] = serde_json::json!(true);
    visual["requests"] = requests.json();
    visual["declaration"] = declaration;
    visual["inputs"] = inputs;
    visual["warnings"] = serde_json::json!(warnings);
    visual["strategy"] = strategy.unwrap_or(serde_json::Value::Null);
    if let Some(recorder) = session.detach_profiler() {
        visual["profile"] = output::profile(&recorder.finish(Completeness::Complete));
    }
    visual.to_string()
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
    inputs: *const u8,
    inputs_len: usize,
    series: *const u8,
    series_len: usize,
    profile: u32,
    inspect: *const u8,
    inspect_len: usize,
) -> *const u8 {
    let text = |pointer: *const u8, len: usize| {
        String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(pointer, len) }).into_owned()
    };
    let data = unsafe { std::slice::from_raw_parts(bars, values) };
    let json = run_json(&text(src, src_len), &text(ticker, ticker_len), data, interval_ms, tick, &text(inputs, inputs_len), &text(series, series_len), profile != 0, &text(inspect, inspect_len));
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

/// 自带的 Pine 指标（上游 `model/pine/bundled/`，20 个）：JSON 数组，每项 id、name、family、summary、description、aliases、overlay、source。
pub fn bundled_json() -> String {
    let list: Vec<_> = model::pine::bundled::ALL
        .iter()
        .map(|item| {
            serde_json::json!({
                "id": item.id,
                "name": item.name,
                "family": format!("{:?}", item.family),
                "summary": item.summary,
                "description": item.description,
                "aliases": item.aliases,
                "overlay": item.overlay,
                "source": output::neutral(item.source),
            })
        })
        .collect();
    serde_json::Value::Array(list).to_string()
}

/// 返回指向「4 字节长度 + UTF-8 JSON」的指针，用 `pine_free_result` 释放。
#[unsafe(no_mangle)]
pub extern "C" fn pine_bundled() -> *const u8 {
    let json = bundled_json();
    let mut out = Vec::with_capacity(json.len() + 4);
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(json.as_bytes());
    let pointer = out.as_ptr();
    std::mem::forget(out);
    pointer
}

/// 光标处（`index`，字符序号）的名字的符号信息；`new_name_len` 为 0 表示不改名。返回指向「4 字节长度 + UTF-8 JSON」的指针，用 `pine_free_result` 释放。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pine_symbol(
    src: *const u8,
    src_len: usize,
    index: usize,
    new_name: *const u8,
    new_name_len: usize,
) -> *const u8 {
    let text = |pointer: *const u8, len: usize| {
        String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(pointer, len) }).into_owned()
    };
    let name = (new_name_len > 0).then(|| text(new_name, new_name_len));
    let json = output::symbol(&text(src, src_len), index, name.as_deref()).to_string();
    let mut out = Vec::with_capacity(json.len() + 4);
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(json.as_bytes());
    let pointer = out.as_ptr();
    std::mem::forget(out);
    pointer
}

/// 时段统计（见 `output::session_stats`）；bars 同 `pine_run`（每根 6 个 f64，8 字节对齐）。返回指向「4 字节长度 + UTF-8 JSON」的指针，用 `pine_free_result` 释放。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pine_session_stats(
    bars: *const f64,
    values: usize,
    bar_ms: f64,
    us_stock: u32,
    outcome: *const u8,
    outcome_len: usize,
    filter: *const u8,
    filter_len: usize,
) -> *const u8 {
    let text = |pointer: *const u8, len: usize| {
        String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(pointer, len) }).into_owned()
    };
    let data = unsafe { std::slice::from_raw_parts(bars, values) };
    let json = output::session_stats(data, bar_ms as i64, us_stock != 0, &text(outcome, outcome_len), &text(filter, filter_len)).to_string();
    let mut out = Vec::with_capacity(json.len() + 4);
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(json.as_bytes());
    let pointer = out.as_ptr();
    std::mem::forget(out);
    pointer
}

#[cfg(test)]
mod tests {
    use super::run_json;
    use serde_json::Value;

    fn sample_bars(count: usize) -> Vec<f64> {
        let mut out = Vec::with_capacity(count * 6);
        let mut close = 100.0_f64;
        for i in 0..count {
            let open = close;
            let delta = ((i as f64 * 0.7).sin() * 2.5) + 0.4;
            close = (open + delta).max(10.0);
            let high = open.max(close) + 1.5;
            let low = open.min(close) - 1.2;
            let time = 1_700_000_000_000.0 + (i as f64) * 60_000.0;
            out.extend_from_slice(&[time, open, high, low, close, 100.0 + i as f64]);
        }
        out
    }

    fn expected_rsi(closes: &[f64], length: usize) -> Vec<Option<f64>> {
        let mut out = vec![None; closes.len()];
        let mut gain = 0.0;
        let mut loss = 0.0;
        for i in 1..closes.len() {
            let change = closes[i] - closes[i - 1];
            let up = change.max(0.0);
            let down = (-change).max(0.0);
            if i <= length {
                gain += up / length as f64;
                loss += down / length as f64;
            } else {
                gain = (gain * (length as f64 - 1.0) + up) / length as f64;
                loss = (loss * (length as f64 - 1.0) + down) / length as f64;
            }
            if i >= length {
                out[i] = Some(if loss == 0.0 { 100.0 } else { 100.0 - 100.0 / (1.0 + gain / loss) });
            }
        }
        out
    }

    fn expected_ema(closes: &[f64], length: usize) -> Vec<Option<f64>> {
        let mut out = vec![None; closes.len()];
        if closes.len() < length {
            return out;
        }
        let alpha = 2.0 / (length as f64 + 1.0);
        let mut ema: f64 = closes[..length].iter().sum::<f64>() / length as f64;
        out[length - 1] = Some(ema);
        for i in length..closes.len() {
            ema = alpha * closes[i] + (1.0 - alpha) * ema;
            out[i] = Some(ema);
        }
        out
    }

    #[test]
    fn issue_3731_repro_serializes_force_overlay_plots_labels_and_tables() {
        let source = r#"//@version=6
indicator("Drawing parity")
plot(ta.rsi(close, 14))
plot(ta.ema(close, 20), force_overlay=true)
var t = table.new(position.top_right, 1, 1, force_overlay=true)
if barstate.islast
    table.cell(t, 0, 0, "Last", bgcolor=color.blue)
    label.new(bar_index, high, "High", force_overlay=true)
"#;
        let bars = sample_bars(40);
        let closes: Vec<f64> = bars.chunks_exact(6).map(|b| b[4]).collect();
        let last_high = bars.chunks_exact(6).last().unwrap()[2];

        let raw = run_json(source, "TESTUSDT", &bars, 60_000.0, 0.01, "{}", "[]", false, "");
        let json: Value = serde_json::from_str(&raw).expect("valid JSON");
        assert_eq!(json["ok"], true);
        assert_eq!(json["overlay"], false);

        let plots = json["plots"].as_array().expect("plots array");
        assert_eq!(plots.len(), 2);
        assert_eq!(plots[0]["force_overlay"], false);
        assert_eq!(plots[1]["force_overlay"], true);

        let want_rsi = expected_rsi(&closes, 14);
        let got_rsi = plots[0]["values"].as_array().unwrap();
        for (i, want) in want_rsi.iter().enumerate() {
            match want {
                Some(expected) => {
                    let actual = got_rsi[i].as_f64().expect("finite rsi");
                    assert!((actual - expected).abs() < 1e-9, "rsi mismatch at bar {i}: {actual} vs {expected}");
                }
                None => assert!(got_rsi[i].is_null(), "expected null rsi at bar {i}"),
            }
        }

        let want_ema = expected_ema(&closes, 20);
        let got_ema = plots[1]["values"].as_array().unwrap();
        for (i, want) in want_ema.iter().enumerate() {
            match want {
                Some(expected) => {
                    let actual = got_ema[i].as_f64().expect("finite ema");
                    assert!((actual - expected).abs() < 1e-9, "ema mismatch at bar {i}: {actual} vs {expected}");
                }
                None => assert!(got_ema[i].is_null(), "expected null ema at bar {i}"),
            }
        }

        let labels = json["labels"].as_array().expect("labels array");
        assert_eq!(labels.len(), 1);
        assert_eq!(labels[0]["x"], 39);
        assert!((labels[0]["y"].as_f64().unwrap() - last_high).abs() < 1e-9);
        assert_eq!(labels[0]["text"], "High");
        assert_eq!(labels[0]["force_overlay"], true);
        assert_eq!(labels[0]["yloc"], "price");
        assert_eq!(labels[0]["style"], "label.style_label_down");

        let tables = json["tables"].as_array().expect("tables array");
        assert_eq!(tables.len(), 1);
        assert_eq!(tables[0]["position"], "position.top_right");
        assert_eq!(tables[0]["columns"], 1);
        assert_eq!(tables[0]["rows"], 1);
        assert_eq!(tables[0]["force_overlay"], true);
        let cells = tables[0]["cells"].as_array().expect("cells array");
        assert_eq!(cells.len(), 1);
        assert_eq!(cells[0]["column"], 0);
        assert_eq!(cells[0]["row"], 0);
        assert_eq!(cells[0]["text"], "Last");
        assert_eq!(cells[0]["background_color"], "#2196f3ff");

        assert_eq!(json["unrendered"]["labels"], 0);
        assert_eq!(json["unrendered"]["tables"], 0);
    }

    #[test]
    fn serializes_pane_local_labels_tables_spans_and_skips_incomplete_labels() {
        let source = r#"//@version=6
indicator("Pane drawings")
plot(ta.rsi(close, 14))
var tbl = table.new(position.bottom_left, 2, 2, bgcolor=color.black, border_color=color.gray, border_width=1, frame_color=color.white, frame_width=2)
if barstate.islast
    table.cell(tbl, 0, 0, "Header", text_color=color.white, bgcolor=color.blue, text_halign=text.align_left, text_size=size.small, tooltip="Tip")
    table.merge_cells(tbl, 0, 0, 1, 0)
    table.cell(tbl, 0, 1, "A")
    table.cell(tbl, 1, 1, "B")
    label.new(bar_index, 50.0, "Mid", style=label.style_label_up, color=color.green, textcolor=color.white, size=size.large, textalign=text.align_right, tooltip="Pane tip")
    label.new(time, high, "Timed", xloc=xloc.bar_time, yloc=yloc.abovebar, force_overlay=true)
    label.new(bar_index, na, "Hidden")
"#;
        let bars = sample_bars(25);
        let raw = run_json(source, "TESTUSDT", &bars, 60_000.0, 0.01, "{}", "[]", false, "");
        let json: Value = serde_json::from_str(&raw).expect("valid JSON");
        assert_eq!(json["ok"], true);

        let labels = json["labels"].as_array().expect("labels array");
        assert_eq!(labels.len(), 2, "incomplete na-price label must be omitted");
        assert_eq!(labels[0]["force_overlay"], false);
        assert_eq!(labels[0]["style"], "label.style_label_up");
        assert_eq!(labels[0]["size"], "large");
        assert_eq!(labels[0]["text_align"], "right");
        assert_eq!(labels[0]["tooltip"], "Pane tip");
        assert_eq!(labels[1]["x"], 24);
        assert_eq!(labels[1]["yloc"], "abovebar");
        assert_eq!(labels[1]["time_anchored"], true);
        assert_eq!(labels[1]["force_overlay"], true);

        let tables = json["tables"].as_array().expect("tables array");
        assert_eq!(tables.len(), 1);
        assert_eq!(tables[0]["position"], "position.bottom_left");
        assert_eq!(tables[0]["force_overlay"], false);
        assert_eq!(tables[0]["border_width"], 1);
        assert_eq!(tables[0]["frame_width"], 2);
        let cells = tables[0]["cells"].as_array().unwrap();
        let header = cells.iter().find(|c| c["column"] == 0 && c["row"] == 0).unwrap();
        assert_eq!(header["column_span"], 2);
        assert_eq!(header["row_span"], 1);
        assert_eq!(header["text_horizontal_align"], "left");
        assert_eq!(header["text_size"], "small");
        assert_eq!(header["tooltip"], "Tip");
    }
}
