// SPDX-License-Identifier: GPL-3.0-only
//! 上游的 `model::alert::message` 连着它整套告警模型（告警条目、行情快照、投递记录），这里先放一个替身：
//! `alert()` 的消息原样交回，`{{ticker}}` 这类占位符不展开。接告警时由宿主展开，或把上游的模板函数搬进来。
pub mod message {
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

    pub fn render(template: &str, _context: &AlertMessageContext) -> String {
        template.to_owned()
    }
}
