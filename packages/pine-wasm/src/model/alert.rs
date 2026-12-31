// SPDX-License-Identifier: GPL-3.0-only
//! Pine `alertcondition()` 模板占位符展开（`{{ticker}}`、`{{exchange}}`、`{{interval}}`、
//! `{{open}}`/`{{high}}`/`{{low}}`/`{{close}}`/`{{volume}}`、`{{time}}`/`{{timenow}}`）。
pub mod message {
    use crate::pine::time::calendar;

    #[derive(Clone, Debug, Default)]
    pub struct AlertMessageContext {
        pub ticker: Option<String>,
        pub exchange: Option<String>,
        pub interval: Option<String>,
        pub open: Option<f64>,
        pub high: Option<f64>,
        pub low: Option<f64>,
        pub close: Option<f64>,
        pub volume: Option<f64>,
        pub time_ms: Option<i64>,
        pub now_ms: i64,
    }

    fn format_number(value: f64) -> Option<String> {
        value.is_finite().then(|| format!("{value}"))
    }

    fn format_iso_utc(ms: i64) -> String {
        let c = calendar::components(ms);
        format!(
            "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
            c.year, c.month, c.day, c.hour, c.minute, c.second
        )
    }

    fn placeholder(name: &str, context: &AlertMessageContext) -> Option<String> {
        match name {
            "ticker" => context.ticker.clone(),
            "exchange" => context.exchange.clone(),
            "interval" => context.interval.clone(),
            "open" => context.open.and_then(format_number),
            "high" => context.high.and_then(format_number),
            "low" => context.low.and_then(format_number),
            "close" => context.close.and_then(format_number),
            "volume" => context.volume.and_then(format_number),
            "time" => context.time_ms.map(format_iso_utc),
            "timenow" => Some(format_iso_utc(context.now_ms)),
            _ => None,
        }
    }

    pub fn render(template: &str, context: &AlertMessageContext) -> String {
        let mut out = String::with_capacity(template.len());
        let mut rest = template;
        while let Some(start) = rest.find("{{") {
            out.push_str(&rest[..start]);
            let after_open = &rest[start + 2..];
            if let Some(end) = after_open.find("}}") {
                let key = &after_open[..end];
                if let Some(value) = placeholder(key, context) {
                    out.push_str(&value);
                } else {
                    out.push_str(&rest[start..start + 2 + end + 2]);
                }
                rest = &after_open[end + 2..];
            } else {
                out.push_str(&rest[start..]);
                return out;
            }
        }
        out.push_str(rest);
        out
    }
}
