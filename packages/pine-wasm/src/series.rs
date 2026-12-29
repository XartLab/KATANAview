// SPDX-License-Identifier: GPL-3.0-only
//! `request.security` 读其他品种的数据。引擎不取数：脚本要哪个（品种, 周期）记下来交给宿主，宿主取了连数据再跑一遍。
//! 本品种的高周期由引擎从图上的 K 线自己合，不经这里。

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use crate::model::Kline;
use crate::pine::runtime::support::{SecurityDataProvider, SecurityKey};

#[derive(serde::Deserialize)]
struct Given {
    symbol: String,
    /// 一根的秒数，照 `requests` 里交出去的。
    interval: f64,
    /// 已收盘的 K 线，旧的在前；null 是宿主取不到（引擎按没有这个品种报错，脚本写了 ignore_invalid_symbol 的跳过）。
    bars: Option<Vec<[f64; 6]>>,
}

#[derive(Clone, Default)]
pub struct Requests(Arc<Mutex<Vec<(String, f64)>>>);

impl Requests {
    pub fn json(&self) -> serde_json::Value {
        let list = self.0.lock().map(|list| list.clone()).unwrap_or_default();
        list.into_iter()
            .map(|(symbol, interval)| serde_json::json!({ "symbol": symbol, "interval": interval }))
            .collect()
    }
}

struct HostSeries {
    given: HashMap<(String, u64), Option<Vec<Kline>>>,
    chart: String,
    requests: Requests,
}

impl SecurityDataProvider for HostSeries {
    fn candles(&self, key: &SecurityKey) -> Option<Vec<Kline>> {
        // 本品种的更细周期没有接：照没有数据源时一样报错。
        if key.symbol == self.chart {
            return None;
        }
        match self.given.get(&(key.symbol.clone(), key.interval.to_bits())) {
            Some(candles) => candles.clone(),
            None => {
                if let Ok(mut list) = self.requests.0.lock() {
                    let wanted = (key.symbol.clone(), key.interval);
                    if !list.contains(&wanted) {
                        list.push(wanted);
                    }
                }
                Some(Vec::new())
            }
        }
    }
}

pub fn provider(series_json: &str, chart: &str) -> (Box<dyn SecurityDataProvider>, Requests) {
    let list: Vec<Given> = serde_json::from_str(series_json).unwrap_or_default();
    let given = list
        .into_iter()
        .map(|item| {
            let step = (item.interval * 1000.0).round() as i64;
            let candles = item.bars.map(|bars| {
                bars.iter()
                    // 引擎按 close_time 判断收没收盘：交易时段类市场的日线不在 UTC 零点开，不能按日历格子算。
                    .map(|b| Kline {
                        open_time: b[0] as i64,
                        close_time: b[0] as i64 + step,
                        open: b[1],
                        high: b[2],
                        low: b[3],
                        close: b[4],
                        volume: b[5],
                    })
                    .collect()
            });
            ((item.symbol, item.interval.to_bits()), candles)
        })
        .collect();
    let requests = Requests::default();
    let host = HostSeries { given, chart: chart.to_owned(), requests: requests.clone() };
    (Box::new(host), requests)
}
