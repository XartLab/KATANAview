// SPDX-License-Identifier: GPL-3.0-only
//! 引擎输出 → JSON（上游的输出类型没有 serde，这里手写映射）。颜色一律写成 `#rrggbbaa`，没有值写 null。
//! 给宿主交回的是「画什么」，不是引擎内部的结构：宿主（TypeScript）把它译成图表的图层。
use serde_json::{Value, json};

use crate::pine::compiler::program::{CompiledProgram, InputControl, InputValue, VisualOutput};
use crate::pine::outputs::{
    DISPLAY_PANE, LabelOutput, LabelStyle, LineStyle, MarkerKind, MarkerLocation, MarkerOutput, PlotOutput,
    PlotStyle, Size, TableCell, TableOutput, TextAlign, YLocation,
};
use crate::pine::runtime::session::Session;
use crate::pine::strategy::broker::{Order, OrderKind};
use crate::pine::syntax::token::Diagnostic;

/// 上游的报错与脚本注释里写着它自己的产品名；显示给用户前换成中性的说法（2026-11-19，#2151）。
pub fn neutral(text: &str) -> String {
    text.replace("a function DegenView runs", "a function this engine runs")
        .replace("DegenView", "KATANAview")
}

pub fn color(value: u32) -> String {
    format!("#{value:08x}")
}

fn color_or_null(value: Option<u32>) -> Value {
    value.map_or(Value::Null, |c| Value::String(color(c)))
}

pub fn diagnostic(item: &Diagnostic) -> Value {
    let mut value = serde_json::to_value(item).unwrap_or(Value::Null);
    if let Some(message) = value.get_mut("message") {
        *message = Value::String(neutral(item.message.as_str()));
    }
    value
}

fn number(value: f64) -> Value {
    if value.is_finite() { json!(value) } else { Value::Null }
}

fn input_value(value: &InputValue) -> Value {
    match value {
        InputValue::Int(v) => json!(v),
        InputValue::Float(v) => number(*v),
        InputValue::Bool(v) => json!(v),
        InputValue::String(v) | InputValue::Source(v) => json!(v),
        InputValue::Color(v) => json!(color(*v)),
    }
}

/// 脚本声明的输入参数。非标准控件（品种、周期、时段、多行文本）宿主不给改，照默认值，所以交回 control 让宿主跳过。
pub fn inputs(program: &CompiledProgram) -> Value {
    let list: Vec<Value> = program
        .input_schema
        .inputs
        .iter()
        .map(|input| {
            let kind = match input.default_value {
                InputValue::Int(_) => "int",
                InputValue::Float(_) => "float",
                InputValue::Bool(_) => "bool",
                InputValue::String(_) => "string",
                InputValue::Color(_) => "color",
                InputValue::Source(_) => "source",
            };
            let control = match input.control {
                InputControl::Standard => "standard",
                InputControl::Price => "price",
                InputControl::Symbol => "symbol",
                InputControl::Timeframe => "timeframe",
                InputControl::Session => "session",
                InputControl::TextArea => "text_area",
            };
            json!({
                "id": input.id,
                "kind": kind,
                "control": control,
                "default": input_value(&input.default_value),
                "title": input.title,
                "tooltip": input.tooltip,
                "group": input.group,
                "min": input.min_value,
                "max": input.max_value,
                "step": input.step,
                "options": input.options.as_ref().map(|o| o.iter().map(input_value).collect::<Vec<_>>()),
                "option_titles": input.option_titles,
            })
        })
        .collect();
    Value::Array(list)
}

/// 宿主给的参数值 → 引擎的输入表：按脚本声明的类型转，类型对不上的丢掉（用默认）。
pub fn input_overrides(
    program: &CompiledProgram,
    given: &Value,
) -> std::collections::HashMap<String, InputValue> {
    let mut map = std::collections::HashMap::new();
    let Some(object) = given.as_object() else { return map };
    for input in &program.input_schema.inputs {
        let Some(raw) = object.get(&input.id) else { continue };
        let value = match &input.default_value {
            InputValue::Int(_) => raw.as_f64().filter(|v| v.is_finite()).map(|v| InputValue::Int(v.round() as i64)),
            InputValue::Float(_) => raw.as_f64().filter(|v| v.is_finite()).map(InputValue::Float),
            InputValue::Bool(_) => raw.as_bool().map(InputValue::Bool),
            InputValue::String(_) => raw.as_str().map(|v| InputValue::String(v.to_owned())),
            InputValue::Source(_) => raw.as_str().map(|v| InputValue::Source(v.to_owned())),
            InputValue::Color(_) => raw.as_str().and_then(parse_color).map(InputValue::Color),
        };
        if let Some(value) = value {
            map.insert(input.id.clone(), value);
        }
    }
    map
}

fn parse_color(text: &str) -> Option<u32> {
    let hex = text.strip_prefix('#')?;
    match hex.len() {
        6 => u32::from_str_radix(hex, 16).ok().map(|v| (v << 8) | 0xff),
        8 => u32::from_str_radix(hex, 16).ok(),
        _ => None,
    }
}

fn plot_style(style: PlotStyle) -> &'static str {
    match style {
        PlotStyle::Line => "line",
        PlotStyle::Stepline => "stepline",
        PlotStyle::Histogram => "histogram",
        PlotStyle::Columns => "columns",
        PlotStyle::Area => "area",
        PlotStyle::Circles => "circles",
        PlotStyle::Cross => "cross",
        PlotStyle::SteplineDiamond => "stepline_diamond",
    }
}

fn line_style(style: LineStyle) -> &'static str {
    match style {
        LineStyle::Solid => "solid",
        LineStyle::Dotted => "dotted",
        _ => "dashed",
    }
}

fn plot(plot: &PlotOutput, bars: usize) -> Value {
    let values: Vec<Value> = plot.values.iter().take(bars).map(|v| v.map_or(Value::Null, number)).collect();
    let colors: Vec<Value> = plot.colors.iter().take(bars).map(|c| color_or_null(*c)).collect();
    json!({
        "id": plot.id,
        "title": plot.title,
        "style": plot_style(plot.style),
        "color": color(plot.color),
        "line_width": plot.line_width,
        "values": values,
        "colors": colors,
        // 在主窗格上显示（display.none 的线不画，只作填充的边）。
        "shown": plot.display & DISPLAY_PANE != 0,
        "hist_base": plot.hist_base,
        "offset": plot.offset,
        "force_overlay": plot.force_overlay,
    })
}

fn marker(marker: &MarkerOutput) -> Value {
    let location = match marker.location {
        MarkerLocation::AboveBar => "abovebar",
        MarkerLocation::BelowBar => "belowbar",
        MarkerLocation::Top => "top",
        MarkerLocation::Bottom => "bottom",
        MarkerLocation::Absolute => "absolute",
    };
    let points: Vec<Value> = marker
        .values
        .iter()
        .enumerate()
        .filter(|(_, on)| **on)
        .map(|(bar, _)| {
            let text = marker
                .texts
                .get(bar)
                .cloned()
                .flatten()
                .or_else(|| (marker.kind == MarkerKind::Character).then(|| marker.character.clone()).flatten());
            json!({
                "bar": bar,
                "price": marker.prices.get(bar).copied().flatten().map_or(Value::Null, number),
                "color": color_or_null(marker.colors.get(bar).copied().flatten().or(Some(marker.color))),
                "text": text,
                "text_color": color_or_null(marker.text_colors.get(bar).copied().flatten()),
            })
        })
        .collect();
    json!({
        "id": marker.id,
        "title": marker.title,
        "shape": marker.style.pine_name(),
        "location": location,
        "character": marker.kind == MarkerKind::Character,
        "shown": marker.display & DISPLAY_PANE != 0,
        "force_overlay": marker.force_overlay,
        "points": points,
    })
}

fn size_value(size: Size) -> Value {
    match size {
        Size::Auto => json!("auto"),
        Size::Tiny => json!("tiny"),
        Size::Small => json!("small"),
        Size::Normal => json!("normal"),
        Size::Large => json!("large"),
        Size::Huge => json!("huge"),
        Size::Points(points) => json!(points),
    }
}

fn text_align(align: TextAlign) -> &'static str {
    match align {
        TextAlign::Left => "left",
        TextAlign::Center => "center",
        TextAlign::Right => "right",
        TextAlign::Top => "top",
        TextAlign::Bottom => "bottom",
    }
}

fn yloc(loc: YLocation) -> &'static str {
    match loc {
        YLocation::Price => "price",
        YLocation::AboveBar => "abovebar",
        YLocation::BelowBar => "belowbar",
    }
}

fn label_style(style: LabelStyle) -> &'static str {
    match style {
        LabelStyle::None => "label.style_none",
        LabelStyle::LabelDown => "label.style_label_down",
        LabelStyle::LabelUp => "label.style_label_up",
        LabelStyle::LabelLeft => "label.style_label_left",
        LabelStyle::LabelRight => "label.style_label_right",
        LabelStyle::LabelCenter => "label.style_label_center",
        LabelStyle::LabelLowerLeft => "label.style_label_lower_left",
        LabelStyle::LabelLowerRight => "label.style_label_lower_right",
        LabelStyle::LabelUpperLeft => "label.style_label_upper_left",
        LabelStyle::LabelUpperRight => "label.style_label_upper_right",
        LabelStyle::Circle => "label.style_circle",
        LabelStyle::Square => "label.style_square",
        LabelStyle::Diamond => "label.style_diamond",
        LabelStyle::Cross => "label.style_cross",
        LabelStyle::Xcross => "label.style_xcross",
        LabelStyle::Flag => "label.style_flag",
        LabelStyle::TriangleUp => "label.style_triangleup",
        LabelStyle::TriangleDown => "label.style_triangledown",
        LabelStyle::ArrowUp => "label.style_arrowup",
        LabelStyle::ArrowDown => "label.style_arrowdown",
        LabelStyle::TextOutline => "label.style_text_outline",
    }
}

fn label(item: &LabelOutput) -> Value {
    json!({
        "id": item.id,
        "x": item.x,
        "y": number(item.y),
        "text": item.text,
        "color": color_or_null(item.color),
        "text_color": color(item.text_color),
        "style": label_style(item.style),
        "size": size_value(item.size),
        "tooltip": item.tooltip,
        "text_align": text_align(item.text_align),
        "yloc": yloc(item.yloc),
        "time_anchored": item.time_anchored,
        "force_overlay": item.force_overlay,
    })
}

fn table_cell(cell: &TableCell) -> Value {
    json!({
        "column": cell.column,
        "row": cell.row,
        "text": cell.text,
        "text_color": color(cell.text_color),
        "background_color": color_or_null(cell.background_color),
        "text_size": size_value(cell.text_size),
        "column_span": cell.column_span,
        "row_span": cell.row_span,
        "text_horizontal_align": text_align(cell.text_horizontal_align),
        "text_vertical_align": text_align(cell.text_vertical_align),
        "width": number(cell.width),
        "height": number(cell.height),
        "tooltip": cell.tooltip,
    })
}

fn table(item: &TableOutput) -> Value {
    json!({
        "id": item.id,
        "position": item.position.pine_name(),
        "columns": item.columns,
        "rows": item.rows,
        "background_color": color_or_null(item.background_color),
        "border_color": color_or_null(item.border_color),
        "border_width": item.border_width,
        "frame_color": color_or_null(item.frame_color),
        "frame_width": item.frame_width,
        "cells": item.cells.iter().map(table_cell).collect::<Vec<_>>(),
        "force_overlay": item.force_overlay,
    })
}

/// 画面上的输出（不含策略）：plot、水平线、标记、填充、背景色、柱色、蜡烛、标签、表格，其余只给个数。
pub fn visual(session: &Session, output: &VisualOutput) -> Value {
    let bars = output.bar_count;
    // plot 的 offset 不在这里套：往后挪出最后一根的那一段（一目均衡表的云）要画到未来，交回原值与 offset，由宿主挪。
    let mut raw: Vec<&PlotOutput> = session.working.plots.values().collect();
    raw.sort_by_key(|p| p.id);
    let plots: Vec<Value> = raw.into_iter().map(|p| plot(p, bars)).collect();
    let hlines: Vec<Value> = output
        .hlines
        .iter()
        .map(|h| json!({ "id": h.id, "value": number(h.value), "color": color(h.color), "title": h.title, "style": line_style(h.style) }))
        .collect();
    let fills: Vec<Value> = output
        .fills
        .iter()
        .map(|f| {
            let colors: Vec<Value> = f.colors.iter().take(bars).map(|c| color_or_null(*c)).collect();
            let gradient = f.gradients.iter().any(Option::is_some);
            json!({ "id": f.id, "plot_a": f.plot_a, "plot_b": f.plot_b, "title": f.title, "colors": colors, "gradient": gradient })
        })
        .collect();
    let colors = |list: &[crate::pine::outputs::ColorOutput]| -> Vec<Value> {
        list.iter()
            .map(|c| json!({ "title": c.title, "colors": c.colors.iter().take(bars).map(|v| color_or_null(*v)).collect::<Vec<_>>() }))
            .collect()
    };
    let candles: Vec<Value> = output
        .candles
        .iter()
        .map(|c| {
            let bars_json: Vec<Value> = c
                .bars
                .iter()
                .take(bars)
                .map(|b| match b {
                    Some(b) => json!([b.open, b.high, b.low, b.close, color_or_null(b.color)]),
                    None => Value::Null,
                })
                .collect();
            json!({
                "id": c.id,
                "title": c.title,
                "bar_style": c.bar_style,
                "shown": c.display & DISPLAY_PANE != 0,
                "force_overlay": c.force_overlay,
                "bars": bars_json,
            })
        })
        .collect();
    let labels: Vec<Value> = output
        .labels
        .iter()
        .filter(|item| item.is_complete())
        .map(label)
        .collect();
    let tables: Vec<Value> = output
        .tables
        .iter()
        .filter(|item| item.columns > 0 && item.rows > 0)
        .map(table)
        .collect();
    json!({
        "overlay": output.overlay,
        "bars": bars,
        "plots": plots,
        "hlines": hlines,
        "markers": output.markers.iter().map(marker).collect::<Vec<_>>(),
        "fills": fills,
        "backgrounds": colors(&output.backgrounds),
        "bar_colors": colors(&output.bar_colors),
        "candles": candles,
        "labels": labels,
        "tables": tables,
        // 还没接到图上的输出：线、框、箭头、折线、线填充（labels 与 tables 已输出，记为 0）。
        "unrendered": {
            "lines": output.lines.len(),
            "labels": 0,
            "boxes": output.boxes.len(),
            "tables": 0,
            "arrows": output.arrows.len(),
            "polylines": output.polylines.len(),
            "linefills": output.linefills.len(),
        },
    })
}

fn pending_order(order: &Order) -> Value {
    let kind = match order.kind {
        OrderKind::Entry => "entry",
        OrderKind::Order => "order",
        OrderKind::Exit => "exit",
        OrderKind::Close => "close",
        OrderKind::CloseAll => "close_all",
    };
    let mut out = json!({ "id": order.id, "kind": kind });
    if order.kind.is_entry_like() {
        out["long"] = Value::Bool(order.is_long);
    }
    if !order.comment.is_empty() {
        out["comment"] = Value::from(order.comment.as_str());
    }
    if let Some(from) = &order.from_entry {
        out["from"] = Value::from(from.as_str());
    }
    for (key, value) in [
        ("quantity", order.quantity),
        ("limit", order.limit),
        ("stop", order.stop),
        ("profit", order.profit_ticks),
        ("loss", order.loss_ticks),
        ("percent", order.quantity_percent),
    ] {
        if let Some(number) = value.and_then(serde_json::Number::from_f64) {
            out[key] = Value::Number(number);
        }
    }
    out
}

/// 策略的回测结果：已平的交易、没平的交易（按最后一根收盘估盈亏）、期末挂单、每根的权益、脚本声明里的设置。
/// 成交（fills）不在这里给，宿主按交易的进出场拆。`last_close` 是最后一根的收盘价（没平的交易用它估盈亏）。
pub fn strategy(report: &crate::pine::strategy::StrategyReport, last_close: f64, orders: &[Order]) -> Value {
    let closed = report.trades.iter().map(|trade| {
        let mut out = json!({
            "id": trade.id,
            "entry_id": trade.entry_id,
            "entry_sequence": trade.entry_sequence,
            "entry_point": trade.entry_point,
            "exit_point": trade.exit_point,
            "exit_id": trade.exit_id,
            "long": trade.is_long,
            "quantity": number(trade.quantity),
            "entry_bar": trade.entry_bar,
            "entry_time": trade.entry_time,
            "entry_price": number(trade.entry_price),
            "exit_bar": trade.exit_bar,
            "exit_time": trade.exit_time,
            "exit_price": number(trade.exit_price),
            "commission": number(trade.commission),
            "profit": number(trade.profit),
            "max_runup": number(trade.max_runup),
            "max_drawdown": number(trade.max_drawdown),
        });
        if !trade.entry_comment.is_empty() {
            out["entry_comment"] = Value::from(trade.entry_comment.as_str());
        }
        if !trade.exit_comment.is_empty() {
            out["exit_comment"] = Value::from(trade.exit_comment.as_str());
        }
        out
    });
    let first_open = report.trades.len();
    let open = report.open_trades.iter().enumerate().map(|(index, trade)| {
        let direction = if trade.is_long { 1.0 } else { -1.0 };
        let (runup, drawdown) = trade.excursions();
        let mut out = json!({
            "id": first_open + index,
            "entry_id": trade.entry_id,
            "entry_sequence": trade.entry_sequence,
            "entry_point": trade.entry_point,
            "exit_point": Value::Null,
            "exit_id": Value::Null,
            "long": trade.is_long,
            "quantity": number(trade.quantity),
            "entry_bar": trade.entry_bar,
            "entry_time": trade.entry_time,
            "entry_price": number(trade.entry_price),
            "exit_bar": Value::Null,
            "exit_time": Value::Null,
            "exit_price": Value::Null,
            "commission": number(trade.entry_commission),
            "profit": number(direction * (last_close - trade.entry_price) * trade.quantity - trade.entry_commission),
            "max_runup": number(runup),
            "max_drawdown": number(drawdown),
        });
        if !trade.entry_comment.is_empty() {
            out["entry_comment"] = Value::from(trade.entry_comment.as_str());
        }
        out
    });
    let mut out = json!({
        "initial_capital": number(report.settings.initial_capital),
        "trades": closed.chain(open).collect::<Vec<_>>(),
        "closed": report.trades.len(),
        "equity": report.equity.iter().map(|value| number(*value)).collect::<Vec<_>>(),
        "open_profit": number(report.open_profit),
        "margin": {
            "long": number(report.settings.margin_long),
            "short": number(report.settings.margin_short),
            "declared": report.settings.margin_declared,
        },
        "ruin": report.ruin.as_ref().map_or(Value::Null, |ruin| json!({
            "bar": ruin.bar,
            "time": ruin.time,
            "short": number(ruin.short),
        })),
        "rejected": report.rejected.iter().map(|entry| json!({
            "bar": entry.bar,
            "time": entry.time,
            "id": entry.id,
            "long": entry.is_long,
            "quantity": number(entry.quantity),
            "price": number(entry.price),
            "needed": number(entry.needed),
            "available": number(entry.available),
        })).collect::<Vec<_>>(),
    });
    if !orders.is_empty() {
        out["pending"] = Value::Array(orders.iter().map(pending_order).collect());
    }
    out
}

/// 光标处的名字：它是什么、定义在哪、所有出现的位置，给了新名字时再带上改名的结果（改名由上游的符号表验过：改完再分析一遍，
/// 每个名字意思不变才给，撞名的拒绝）。所有位置都是「字符」序号（Unicode 码点），不是字节也不是 UTF-16 单元；宿主自己换。
pub fn symbol(source: &str, index: usize, new_name: Option<&str>) -> Value {
    let table = crate::editor::symbols::analyze(source);
    let range = |r: &std::ops::Range<usize>| json!([r.start, r.end]);
    let Some(id) = table.symbol_at(index) else {
        return json!({ "found": false });
    };
    let symbol = table.symbol(id);
    let rename = new_name.map(|name| match table.rename(source, id, name) {
        Ok(edits) => json!({ "ok": true, "edits": edits.iter().map(|(r, text)| json!([r.start, r.end, text])).collect::<Vec<_>>() }),
        Err(crate::editor::symbols::RenameError::Conflict) => json!({ "ok": false, "reason": "conflict" }),
        Err(crate::editor::symbols::RenameError::Invalid(why)) => json!({ "ok": false, "reason": "invalid", "message": why }),
    });
    json!({
        "found": true,
        "name": symbol.name,
        "kind": symbol.kind.label(),
        "range": table.name_at(index).map(|(_, r)| range(&r)),
        "declaration": range(&symbol.declaration),
        "definition": table.definition_of(index).map(|r| range(&r)),
        "occurrences": table.occurrences(id).iter().map(range).collect::<Vec<_>>(),
        "rename": rename,
    })
}

/// 时段统计的回答：一个问题（Outcome）在 `bars`（每根 6 个 f64，同 run）覆盖的那些天里发生的频率。
/// `filter_json`：`{ weekdays?: ["Mon",…], gap?: "any|up|down", gap_min_pct?, gap_max_pct?, prior_day?: "any|up|down" }`，没给的不限制。
/// `us_stock`：美股常规时段算一天，否则按 UTC 日历日。不认识的问题与星期名是 error，不静默当成别的。
pub fn session_stats(bars: &[f64], bar_ms: i64, us_stock: bool, outcome: &str, filter_json: &str) -> Value {
    use crate::model::session_stats::{Filter, MarketHours, Outcome, Side, WeekdaySet, compute};
    let Some(outcome) = Outcome::ALL.into_iter().find(|candidate| candidate.slug() == outcome) else {
        return json!({ "ok": false, "reason": "unknown_outcome" });
    };
    let given: Value = serde_json::from_str(filter_json).unwrap_or(Value::Null);
    let side = |key: &str| match given.get(key).and_then(Value::as_str) {
        Some("up") => Some(Side::Up),
        Some("down") => Some(Side::Down),
        Some("any") | None => Some(Side::Any),
        Some(_) => None,
    };
    let (Some(gap), Some(prior_day)) = (side("gap"), side("prior_day")) else {
        return json!({ "ok": false, "reason": "bad_filter" });
    };
    let weekdays = match given.get("weekdays").and_then(Value::as_array) {
        None => WeekdaySet::ALL,
        Some(list) => {
            let names: Vec<&str> = list.iter().filter_map(Value::as_str).collect();
            match WeekdaySet::from_names(&names) {
                Some(set) if names.len() == list.len() => set,
                _ => return json!({ "ok": false, "reason": "bad_filter" }),
            }
        }
    };
    let filter = Filter {
        weekdays,
        gap,
        gap_min_pct: given.get("gap_min_pct").and_then(Value::as_f64),
        gap_max_pct: given.get("gap_max_pct").and_then(Value::as_f64),
        prior_day,
    };
    let klines: Vec<crate::model::Kline> = bars
        .chunks_exact(6)
        .map(|b| crate::model::Kline {
            open_time: b[0] as i64,
            close_time: (b[0] + bar_ms as f64) as i64,
            open: b[1],
            high: b[2],
            low: b[3],
            close: b[4],
            volume: b[5],
        })
        .collect();
    let hours = if us_stock { MarketHours::UsStock } else { MarketHours::Continuous };
    let stats = match compute(&klines, bar_ms, hours, outcome, &filter) {
        Ok(stats) => stats,
        Err(why) => {
            use crate::model::session_stats::Unavailable;
            let reason = match why {
                Unavailable::NoBars => "no_bars",
                Unavailable::TooCoarse => "too_coarse",
                Unavailable::NeedsIntraday => "needs_intraday",
            };
            return json!({ "ok": false, "reason": reason });
        }
    };
    let estimate = |e: &crate::model::session_stats::Estimate| {
        json!({ "hits": e.hits, "n": e.n, "proportion": e.proportion().map(number), "interval": e.interval().map(|(low, high)| json!([number(low), number(high)])) })
    };
    json!({
        "ok": true,
        "outcome": outcome.slug(),
        "intraday": stats.intraday,
        "sessions": stats.sessions,
        "span": stats.span.map(|(from, to)| json!([[from.0, from.1, from.2], [to.0, to.1, to.2]])),
        "estimate": estimate(&stats.estimate),
        "stability": stats.stability.as_ref().map(|s| json!({ "older": estimate(&s.older), "newer": estimate(&s.newer), "agree": s.agree })),
        "per_year": stats.per_year.iter().map(|row| json!({ "year": row.year, "estimate": estimate(&row.estimate) })).collect::<Vec<_>>(),
        "timing": stats.timing.as_ref().map(|t| json!({ "n": t.n, "median": t.median, "p25": t.p25, "p75": t.p75, "p90": t.p90 })),
        "notes": stats.notes.iter().map(|note| match note {
            crate::model::session_stats::Note::BoundaryOpen => "boundary_open",
            crate::model::session_stats::Note::NoGaps => "no_gaps",
        }).collect::<Vec<_>>(),
    })
}

/// 性能分析：逐行的执行次数与占总耗时的比例（含嵌套的块）。
pub fn profile(report: &crate::pine::profile::ProfileReport) -> serde_json::Value {
    let lines: Vec<_> = report
        .lines()
        .iter()
        .map(|line| serde_json::json!({ "line": line.line, "executions": line.executions, "share": report.share(line.time_ns) }))
        .collect();
    serde_json::json!({ "bars": report.summary.bars, "total_ms": report.summary.total_ns as f64 / 1e6, "lines": lines })
}
