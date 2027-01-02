// SPDX-License-Identifier: GPL-3.0-only
//! degenview 的 Pine Script v6 引擎单独编出来（来历、上游提交号、本地改动见 README.md）。
//! `upstream/src/` 是上游源码原样，这里只按上游的模块路径把它们接成一个 crate，再加一层给宿主的导出。
#![allow(dead_code, unused_imports, clippy::all)]

pub use degenview_pine as pine;
pub use degenview_pine::clock;
#[path = "../upstream/src/format.rs"]
pub mod format;
pub mod i18n;
mod debug;
pub mod model;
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
/// logs 为真时记 `log.*()`，结果多 logs 与 logsDropped（output::logs）。
/// series_json 是宿主取来的其他品种（series.rs）；脚本要了而没给的列在返回的 `requests` 里，这一遍它们按没有数据算。
/// profile 为真时用上游的性能分析器记每行的次数与耗时，结果多一个 profile。
/// inspect 是 `debug::Inspect` 的 JSON（空串是不调试）：停在那一行、走完步子后交回变量与监视值（{ok, stop}，走不到时 stop 是 null），不出画面。
pub fn run_json(source: &str, ticker: &str, bars: &[f64], interval_ms: f64, tick: f64, inputs_json: &str, series_json: &str, profile: bool, inspect: &str, targets_from: Option<usize>, logs: bool) -> String {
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
    // 上游默认不记日志（没人看的那一遍不格式化、不留）。
    if logs && targets_from.is_none() {
        session.logs.enable();
    }
    let captured = debugger.map(|(runtime, captured)| {
        session.attach_debugger(runtime);
        captured
    });
    if let Some(table) = table {
        session.attach_profiler(ProfileRuntime::new(table, Box::new(pine::profile::MonotonicClock::new())));
    }
    if let Some(first) = targets_from {
        session.targets = Some((first, Vec::with_capacity(klines.len().saturating_sub(first))));
    }
    let outcome = session.load_history(&klines, None, None);
    // 停到断点后调试器让脚本就此结束，load_history 按取消报错；抄到了变量就不算错。
    if let Some(captured) = &captured {
        let stop = captured.lock().ok().and_then(|mut slot| slot.take());
        if stop.is_some() || outcome.is_ok() {
            return serde_json::json!({ "ok": true, "stop": stop, "requests": requests.json() }).to_string();
        }
    }
    if let Err(error) = outcome {
        // 出错那一遍在出错前写的日志上游留着（settle_failed_replay 不动它），照样交回。
        let written = session.logs.take();
        return match error {
            // 脚本运行时出错：带行列的诊断，宿主跟编译错误一样显示。
            pine::runtime::session::RunError::Script(diagnostic) => {
                // 缺的数据按空的算时脚本可能自己报错（runtime.error、越界）：要的品种照样交回，给了数据再跑。
                let mut failed = serde_json::json!({ "ok": false, "diagnostics": [output::diagnostic(&diagnostic)], "requests": requests.json() });
                output::logs(&mut failed, &written, &klines);
                failed.to_string()
            }
            pine::runtime::session::RunError::Rejection => {
                serde_json::json!({ "ok": false, "error": "The bars repeat or are out of order." }).to_string()
            }
        };
    }
    if let Some((_, targets)) = session.targets {
        #[derive(serde::Serialize)]
        struct Response<T> { ok: bool, targets: T, requests: serde_json::Value }
        return serde_json::to_string(&Response { ok: true, targets, requests: requests.json() }).unwrap();
    }
    let result = session.output();
    let last_close = klines.last().map(|bar| bar.close).unwrap_or(0.0);
    let strategy = result.strategy.as_ref().map(|report| {
        output::strategy(report, last_close, &session.working.broker)
    });
    let mut visual = output::visual(&session, &result);
    visual["ok"] = serde_json::json!(true);
    visual["requests"] = requests.json();
    visual["declaration"] = declaration;
    visual["inputs"] = inputs;
    visual["warnings"] = serde_json::json!(warnings);
    visual["strategy"] = strategy.unwrap_or(serde_json::Value::Null);
    output::logs(&mut visual, &session.logs.take(), &klines);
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
    targets_start: usize,
    logs: u32,
) -> *const u8 {
    let text = |pointer: *const u8, len: usize| {
        String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(pointer, len) }).into_owned()
    };
    let data = unsafe { std::slice::from_raw_parts(bars, values) };
    let json = run_json(&text(src, src_len), &text(ticker, ticker_len), data, interval_ms, tick, &text(inputs, inputs_len), &text(series, series_len), profile != 0, &text(inspect, inspect_len), targets_start.checked_sub(1), logs != 0);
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

/// 自带的 Pine 指标（上游 `model/pine/bundled/`，22 个）：JSON 数组，每项 id、name、family、summary、description、aliases、overlay、source。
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
mod store {
    pub mod scripts {
        pub mod registry {
            use crate::pine::compiler::LibraryResolver;

            pub struct LibraryRegistry;

            impl LibraryResolver for LibraryRegistry {
                fn source_for_library(&self, _path: &str) -> Option<String> {
                    None
                }
            }
        }
    }
}

#[cfg(test)]
mod pine_studio {
    pub mod library {
        pub mod registry {
            use crate::pine::compiler::LibraryResolver;

            pub struct LibraryRegistry;

            impl LibraryResolver for LibraryRegistry {
                fn source_for_library(&self, _path: &str) -> Option<String> {
                    None
                }
            }
        }
    }
}

#[cfg(test)]
mod host {
    pub mod pine {
        use std::collections::HashMap;

        use crate::model::Kline;
        use crate::pine::compiler::program::{InputValue, SymbolInfo, VisualOutput};
        use crate::pine::compiler::{self, NoLibraries};
        use crate::pine::runtime::session::{RunError, Session};
        use crate::pine::syntax::token::{Diagnostic, DiagnosticCategory, Limits, SourceRange};

        pub fn run_script_checked(
            source: &str,
            bars: &[Kline],
            symbol: &SymbolInfo,
            inputs: &HashMap<String, InputValue>,
        ) -> (VisualOutput, Option<Diagnostic>) {
            let limits = Limits::default();
            let program = compiler::compile(source, limits, &NoLibraries);
            if !program.is_valid() {
                let first = program.diagnostics.into_iter().next();
                return (VisualOutput::default(), first);
            }
            let mut session = Session::new(
                program,
                inputs.clone(),
                limits,
                None,
                symbol.clone(),
                None,
                None,
            );
            let failure = match session.load_history(bars, None, None) {
                Ok(_) => None,
                Err(RunError::Script(diag)) => Some(diag),
                Err(RunError::Rejection) => Some(Diagnostic::error(
                    "PINE_HOST_REJECTION",
                    DiagnosticCategory::Runtime,
                    "The bars repeat or are out of order.",
                    SourceRange::default(),
                )),
            };
            (session.output(), failure)
        }
    }
}

#[cfg(test)]
mod ui {
    pub mod pine {
        pub mod report {
            use crate::model::ChartKind;

            pub fn synthetic_fill_notice(chart: ChartKind) -> Option<String> {
                let label = match chart {
                    ChartKind::Standard => return None,
                    ChartKind::HeikinAshi => "Heikin Ashi",
                    ChartKind::Renko => "Renko",
                    ChartKind::Kagi => "Kagi",
                    ChartKind::LineBreak => "Line Break",
                    ChartKind::PointAndFigure => "Point & Figure",
                    ChartKind::Range => "Range",
                };
                Some(format!(
                    "Strategy fills on {label} charts are simulated at constructed prices."
                ))
            }
        }
    }
}

#[cfg(test)]
mod regression_tests {
    use super::*;
    use crate::model::alert::message::{AlertMessageContext, render};

    #[test]
    fn alert_message_renders_tradingview_placeholders_and_keeps_unknowns() {
        let ctx = AlertMessageContext {
            ticker: Some("BTCUSDT".into()),
            exchange: Some("BINANCE".into()),
            interval: Some("60".into()),
            open: Some(100.0),
            high: Some(105.5),
            low: Some(99.25),
            close: Some(104.5),
            volume: Some(1234.0),
            time_ms: Some(1_704_067_200_000), // 2024-01-01T00:00:00Z
            now_ms: 1_704_070_800_000,        // 2024-01-01T01:00:00Z
        };
        let rendered = render(
            "{{exchange}}:{{ticker}} {{interval}} O={{open}} H={{high}} L={{low}} C={{close}} V={{volume}} T={{time}} N={{timenow}} {{unknown}}",
            &ctx,
        );
        assert_eq!(
            rendered,
            "BINANCE:BTCUSDT 60 O=100 H=105.5 L=99.25 C=104.5 V=1234 T=2024-01-01T00:00:00Z N=2024-01-01T01:00:00Z {{unknown}}"
        );
    }

    #[test]
    fn ta_macd_respects_custom_lengths_and_matches_ema_formula() {
        let mut bars = Vec::with_capacity(200 * 6);
        for i in 0..200 {
            let t = i as f64;
            let close = 100.0 + (t * 0.17).sin() * 8.0 + t * 0.08;
            bars.extend_from_slice(&[
                (1_700_000_000_000i64 + i * 60_000) as f64,
                close - 0.3,
                close + 1.0,
                close - 1.0,
                close,
                500.0,
            ]);
        }
        let script = r#"//@version=6
indicator("MACD lengths")
[m_def, _, _] = ta.macd(close, 12, 26, 9)
[m_custom, s_custom, h_custom] = ta.macd(close, 5, 35, 5)
ref_m = ta.ema(close, 5) - ta.ema(close, 35)
ref_s = ta.ema(ref_m, 5)
plot(m_def)
plot(m_custom)
plot(ref_m)
plot(s_custom)
plot(ref_s)
plot(h_custom)
"#;
        let raw = run_json(script, "BINANCE:BTCUSDT", &bars, 60_000.0, 0.01, "{}", "{}", false, "", None, true);
        let v: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(v["ok"], true, "{raw}");
        let plots = v["plots"].as_array().unwrap();
        let last = |idx: usize| plots[idx]["values"].as_array().unwrap().last().and_then(|x| x.as_f64()).unwrap();
        let (m_def, m_custom, ref_m, s_custom, ref_s, h_custom) = (last(0), last(1), last(2), last(3), last(4), last(5));
        assert!((m_custom - ref_m).abs() < 1e-9, "line mismatch: {m_custom} vs {ref_m}");
        assert!((s_custom - ref_s).abs() < 1e-9, "signal mismatch: {s_custom} vs {ref_s}");
        assert!((h_custom - (m_custom - s_custom)).abs() < 1e-9, "hist mismatch");
        assert!((m_def - m_custom).abs() > 1e-3, "custom lengths ignored: {m_def} vs {m_custom}");
    }

    fn sample_bars(count: usize) -> Vec<f64> {
        let mut bars = Vec::with_capacity(count * 6);
        for i in 0..count {
            let base = 100.0 + i as f64;
            bars.extend_from_slice(&[
                (1_700_000_000_000i64 + i as i64 * 60_000) as f64,
                base,
                base + 2.0,
                base - 1.0,
                base + 1.0,
                100.0,
            ]);
        }
        bars
    }

    #[test]
    fn issue_3731_repro_emits_force_overlay_plots_table_and_label() {
        let bars = sample_bars(40);
        let script = r#"//@version=6
indicator("Drawing parity")
plot(ta.rsi(close, 14))
plot(ta.ema(close, 20), force_overlay=true)
var t = table.new(position.top_right, 1, 1, force_overlay=true)
if barstate.islast
    table.cell(t, 0, 0, "Last", bgcolor=color.blue)
    label.new(bar_index, high, "High", force_overlay=true)
"#;
        let raw = run_json(script, "SIM1USDT", &bars, 60_000.0, 0.01, "{}", "{}", false, "", None, true);
        let v: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(v["ok"], true, "{raw}");
        assert_eq!(v["overlay"], false);
        let plots = v["plots"].as_array().unwrap();
        assert_eq!(plots.len(), 2);
        assert_eq!(plots[0]["force_overlay"], false);
        assert_eq!(plots[1]["force_overlay"], true);
        let tables = v["tables"].as_array().unwrap();
        assert_eq!(tables.len(), 1);
        assert_eq!(tables[0]["position"], "top_right");
        assert_eq!(tables[0]["force_overlay"], true);
        assert_eq!(tables[0]["cells"][0]["text"], "Last");
        assert_eq!(tables[0]["cells"][0]["bgcolor"], "#2196f3ff");
        let labels = v["labels"].as_array().unwrap();
        assert_eq!(labels.len(), 1);
        assert_eq!(labels[0]["x"], 39);
        assert_eq!(labels[0]["text"], "High");
        assert_eq!(labels[0]["force_overlay"], true);
        assert_eq!(v["unrendered"]["tables"], 0);
        assert_eq!(v["unrendered"]["polylines"], 0);
        assert_eq!(v["unrendered"]["linefills"], 0);
    }

    #[test]
    fn table_update_merge_and_delete_leave_no_stale_output() {
        let bars = sample_bars(10);
        let updated = r#"//@version=6
indicator("Table update", overlay=true)
var t = table.new(position.bottom_left, 2, 2, bgcolor=color.black, border_color=color.gray, border_width=1)
if bar_index == 0
    table.cell(t, 0, 0, "Old")
if barstate.islast
    table.cell(t, 0, 0, "New", bgcolor=color.green, tooltip="Tip")
    table.merge_cells(t, 0, 0, 1, 0)
"#;
        let v: serde_json::Value =
            serde_json::from_str(&run_json(updated, "SIM1USDT", &bars, 60_000.0, 0.01, "{}", "{}", false, "", None, true)).unwrap();
        assert_eq!(v["ok"], true);
        let tables = v["tables"].as_array().unwrap();
        assert_eq!(tables.len(), 1);
        assert_eq!(tables[0]["position"], "bottom_left");
        assert_eq!(tables[0]["cells"][0]["text"], "New");
        assert_eq!(tables[0]["cells"][0]["colspan"], 2);
        assert_eq!(tables[0]["cells"][0]["tooltip"], "Tip");

        let deleted = r#"//@version=6
indicator("Table delete", overlay=true)
var t = table.new(position.top_right, 1, 1)
if bar_index == 0
    table.cell(t, 0, 0, "Temp")
if barstate.islast
    table.delete(t)
"#;
        let vd: serde_json::Value =
            serde_json::from_str(&run_json(deleted, "SIM1USDT", &bars, 60_000.0, 0.01, "{}", "{}", false, "", None, true)).unwrap();
        assert_eq!(vd["ok"], true);
        assert_eq!(vd["tables"].as_array().unwrap().len(), 0);
        assert_eq!(vd["unrendered"]["tables"], 0);
    }

    #[test]
    fn polyline_create_and_delete_roundtrip() {
        let bars = sample_bars(10);
        let created = r#"//@version=6
indicator("Polyline", overlay=false)
if barstate.islast
    pts = array.from(chart.point.from_index(2, 102.0), chart.point.from_index(5, 108.0), chart.point.from_index(8, 104.0))
    polyline.new(pts, curved=true, closed=true, line_color=color.red, fill_color=color.new(color.blue, 80), line_width=2, force_overlay=true)
"#;
        let v: serde_json::Value =
            serde_json::from_str(&run_json(created, "SIM1USDT", &bars, 60_000.0, 0.01, "{}", "{}", false, "", None, true)).unwrap();
        assert_eq!(v["ok"], true, "{v}");
        let polys = v["polylines"].as_array().unwrap();
        assert_eq!(polys.len(), 1);
        assert_eq!(polys[0]["curved"], true);
        assert_eq!(polys[0]["closed"], true);
        assert_eq!(polys[0]["width"], 2);
        assert_eq!(polys[0]["force_overlay"], true);
        assert_eq!(polys[0]["points"].as_array().unwrap().len(), 3);
        assert_eq!(polys[0]["points"][0]["x"], 2);
        assert_eq!(polys[0]["points"][1]["y"], 108.0);
        assert_eq!(v["unrendered"]["polylines"], 0);

        let deleted = r#"//@version=6
indicator("Polyline delete", overlay=true)
if barstate.islast
    pts = array.from(chart.point.from_index(1, 100.0), chart.point.from_index(4, 105.0))
    p = polyline.new(pts, line_color=color.red)
    polyline.delete(p)
"#;
        let vd: serde_json::Value =
            serde_json::from_str(&run_json(deleted, "SIM1USDT", &bars, 60_000.0, 0.01, "{}", "{}", false, "", None, true)).unwrap();
        assert_eq!(vd["ok"], true, "{vd}");
        assert_eq!(vd["polylines"].as_array().unwrap().len(), 0);
        assert_eq!(vd["unrendered"]["polylines"], 0);
    }

    #[test]
    fn linefill_create_update_delete_and_force_overlay() {
        let bars = sample_bars(10);
        let script = r#"//@version=6
indicator("Linefill", overlay=false)
if barstate.islast
    l1 = line.new(2, 102.0, 8, 110.0, extend=extend.right, force_overlay=true)
    l2 = line.new(2, 98.0, 8, 104.0, extend=extend.right, force_overlay=true)
    lf = linefill.new(l1, l2, color.new(color.green, 80))
    linefill.set_color(lf, color.new(color.blue, 70))
"#;
        let v: serde_json::Value =
            serde_json::from_str(&run_json(script, "SIM1USDT", &bars, 60_000.0, 0.01, "{}", "{}", false, "", None, true)).unwrap();
        assert_eq!(v["ok"], true, "{v}");
        let fills = v["linefills"].as_array().unwrap();
        assert_eq!(fills.len(), 1);
        assert_eq!(fills[0]["force_overlay"], true);
        assert_eq!(fills[0]["line1"]["x1"], 2);
        assert_eq!(fills[0]["line1"]["extend"], "right");
        assert_eq!(fills[0]["line2"]["y2"], 104.0);
        assert_eq!(fills[0]["color"], "#2196f34d");
        assert_eq!(v["unrendered"]["linefills"], 0);

        let deleted = r#"//@version=6
indicator("Linefill delete", overlay=true)
if barstate.islast
    l1 = line.new(1, 100.0, 5, 105.0)
    l2 = line.new(1, 95.0, 5, 100.0)
    lf = linefill.new(l1, l2, color.new(color.red, 80))
    linefill.delete(lf)
"#;
        let vd: serde_json::Value =
            serde_json::from_str(&run_json(deleted, "SIM1USDT", &bars, 60_000.0, 0.01, "{}", "{}", false, "", None, true)).unwrap();
        assert_eq!(vd["ok"], true, "{vd}");
        assert_eq!(vd["linefills"].as_array().unwrap().len(), 0);
        assert_eq!(vd["unrendered"]["linefills"], 0);
    }

    #[test]
    fn margin_rejection_recorded_at_placement() {
        let flat: Vec<f64> = (0..5)
            .flat_map(|i| [1.7e12 + (i as f64) * 3_600_000.0, 100.0, 100.0, 100.0, 100.0, 100.0])
            .collect();
        let src1 = concat!(
            "//@version=6\n",
            "strategy(\"t\", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=500)\n",
            "if bar_index == 1\n",
            "    strategy.entry(\"L\", strategy.long)\n",
        );
        let v1: serde_json::Value = serde_json::from_str(&run_json(
            src1, "T", &flat, 3_600_000.0, 0.01, "{}", "{}", false, "", None, true,
        )).unwrap();
        assert_eq!(v1["ok"], true, "{v1}");
        assert_eq!(v1["strategy"]["trades"].as_array().unwrap().len(), 0);
        let rej1 = v1["strategy"]["rejected"].as_array().unwrap();
        assert_eq!(rej1.len(), 1, "rej1={rej1:?}");
        assert_eq!(rej1[0]["bar"], 1);
        assert_eq!(rej1[0]["id"], "L");
        assert_eq!(rej1[0]["long"], true);
        assert!((rej1[0]["needed"].as_f64().unwrap() - 5000.0).abs() < 1e-6);
        assert!((rej1[0]["available"].as_f64().unwrap() - 1000.0).abs() < 1e-6);

        let src2 = concat!(
            "//@version=6\n",
            "strategy(\"t\", initial_capital=1000, pyramiding=3, default_qty_type=strategy.percent_of_equity, default_qty_value=100)\n",
            "strategy.entry(\"A\" + str.tostring(bar_index), strategy.long)\n",
        );
        let v2: serde_json::Value = serde_json::from_str(&run_json(
            src2, "T", &flat, 3_600_000.0, 0.01, "{}", "{}", false, "", None, true,
        )).unwrap();
        assert_eq!(v2["ok"], true, "{v2}");
        let trades2 = v2["strategy"]["trades"].as_array().unwrap();
        assert_eq!(trades2.len(), 1);
        let entry_bar = trades2[0]["entry_bar"].as_u64().unwrap();
        let rej2 = v2["strategy"]["rejected"].as_array().unwrap();
        assert!(!rej2.is_empty(), "expected pyramiding rejections");
        assert!(rej2.iter().all(|r| r["bar"].as_u64().unwrap() >= entry_bar));
    }

}
