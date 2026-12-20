// SPDX-License-Identifier: AGPL-3.0-only
//! 情绪曲线的一天：大面、大肉、压力高度、最新高度，由那天的全市场日线加昨日连板数算。复盘吧没有公开公式，口径见 docs/user/ashare-metrics.md「情绪曲线」。
//! 涨跌幅限制与涨跌停价由调用方按规则表给（服务端是 TS 的 rulesFor / limitPrices，模拟是模拟市场自己的）。

/// 大面、大肉的阈值是涨跌幅限制的几倍。依据：推导（「一个涨跌停幅度的回撤」），待定，测量票 #2705。
pub const DEFAULT_RATIO: f64 = 1.0;
/// 比阈值时的容差（百分点）：只吸收浮点除法的尾数；价到分时真有差最小也是 3e-4 个百分点。
const EPSILON: f64 = 1e-6;
/// 跟涨跌停价比的容差（元）：半分钱。
const HALF_TICK: f64 = 0.005;

#[derive(Clone, Debug, PartialEq)]
pub struct Bar {
    pub symbol: String,
    pub name: String,
    pub board: String,
    /// 那天的涨跌幅限制（%）；不设涨跌幅（新股头几天）或认不出是 None，不计入。
    pub limit_percent: Option<f64>,
    pub limit_up: f64,
    pub limit_down: f64,
    pub prev_close: Option<f64>,
    pub high: Option<f64>,
    pub low: Option<f64>,
    pub close: Option<f64>,
    /// 昨日连板数；不知道（前一天没存档）是 None。
    pub prev_streak: Option<u32>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Member {
    pub symbol: String,
    pub name: String,
    pub board: String,
    pub limit_percent: f64,
    pub change_percent: f64,
    pub drawdown_percent: f64,
    pub rebound_percent: f64,
    pub prev_streak: Option<u32>,
    pub big_loss: bool,
    pub big_gain: bool,
    pub limit_down_close: bool,
    pub limit_up_close: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Day {
    /// 收在涨停价的票里昨日连板 + 1 的最大值；有一只昨日连板不知道就是 None。
    pub latest_height: Option<u32>,
    pub big_loss: u32,
    pub big_gain: u32,
    /// 大面或收在跌停价的票里昨日连板的最大值；没有这样的票是 0，有一只不知道就是 None。
    pub pressure_height: Option<u32>,
    /// 计入的票（大面、大肉、收在跌停、收在涨停），按代码排。
    pub members: Vec<Member>,
}

fn positive(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite() && *v > 0.0)
}

fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

fn max_known(acc: Option<u32>, value: Option<u32>) -> Option<u32> {
    Some(acc?.max(value?))
}

pub fn day(rows: &[Bar], loss_ratio: f64, gain_ratio: f64) -> Day {
    let (mut big_loss, mut big_gain) = (0, 0);
    let (mut latest, mut pressure) = (Some(0), Some(0));
    let mut members = Vec::new();
    for row in rows {
        let Some(limit) = row.limit_percent else { continue };
        let (Some(prev), Some(high), Some(low), Some(close)) = (
            positive(row.prev_close),
            positive(row.high),
            positive(row.low),
            positive(row.close),
        ) else {
            continue;
        };
        let drawdown = (high - close) / prev * 100.0;
        let rebound = (close - low) / prev * 100.0;
        let is_loss = drawdown >= limit * loss_ratio - EPSILON;
        let is_gain = rebound >= limit * gain_ratio - EPSILON;
        let down_close = close <= row.limit_down + HALF_TICK;
        let up_close = close >= row.limit_up - HALF_TICK;
        big_loss += u32::from(is_loss);
        big_gain += u32::from(is_gain);
        if up_close {
            latest = max_known(latest, row.prev_streak.map(|s| s + 1));
        }
        if is_loss || down_close {
            pressure = max_known(pressure, row.prev_streak);
        }
        if is_loss || is_gain || down_close || up_close {
            members.push(Member {
                symbol: row.symbol.clone(),
                name: row.name.clone(),
                board: row.board.clone(),
                limit_percent: limit,
                change_percent: round2((close - prev) / prev * 100.0),
                drawdown_percent: round2(drawdown),
                rebound_percent: round2(rebound),
                prev_streak: row.prev_streak,
                big_loss: is_loss,
                big_gain: is_gain,
                limit_down_close: down_close,
                limit_up_close: up_close,
            });
        }
    }
    members.sort_by(|a, b| a.symbol.cmp(&b.symbol));
    Day {
        latest_height: latest,
        big_loss,
        big_gain,
        pressure_height: pressure,
        members,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bar(symbol: &str, limit: f64, prev: f64, high: f64, low: f64, close: f64, streak: Option<u32>) -> Bar {
        Bar {
            symbol: symbol.into(),
            name: symbol.into(),
            board: "main".into(),
            limit_percent: Some(limit),
            limit_up: round2(prev * (1.0 + limit / 100.0)),
            limit_down: round2(prev * (1.0 - limit / 100.0)),
            prev_close: Some(prev),
            high: Some(high),
            low: Some(low),
            close: Some(close),
            prev_streak: streak,
        }
    }

    #[test]
    fn counts_and_heights() {
        let d = day(
            &[
                bar("a", 10.0, 10.0, 11.0, 10.0, 10.0, Some(3)),
                bar("b", 10.0, 10.0, 11.0, 9.9, 11.0, Some(2)),
                bar("c", 20.0, 10.0, 10.5, 8.0, 10.1, Some(0)),
                bar("d", 10.0, 10.0, 10.2, 9.0, 9.0, Some(5)),
                bar("e", 10.0, 10.0, 10.1, 9.9, 10.0, Some(9)),
            ],
            DEFAULT_RATIO,
            DEFAULT_RATIO,
        );
        assert_eq!((d.big_loss, d.big_gain), (2, 2));
        assert_eq!(d.latest_height, Some(3));
        assert_eq!(d.pressure_height, Some(5));
        let symbols: Vec<&str> = d.members.iter().map(|m| m.symbol.as_str()).collect();
        assert_eq!(symbols, ["a", "b", "c", "d"]);
    }

    #[test]
    fn float_tail_at_threshold_still_counts() {
        let d = day(
            &[bar("a", 10.0, 3.3, 3.63, 3.3, 3.3, Some(0))],
            DEFAULT_RATIO,
            DEFAULT_RATIO,
        );
        assert_eq!(d.big_loss, 1);
    }

    #[test]
    fn unknown_streak_is_none_not_zero_and_skips_new_listings() {
        let mut fresh = bar("n", 10.0, 10.0, 20.0, 5.0, 5.0, Some(0));
        fresh.limit_percent = None;
        let d = day(
            &[bar("a", 10.0, 10.0, 11.0, 10.0, 10.0, None), fresh],
            DEFAULT_RATIO,
            DEFAULT_RATIO,
        );
        assert_eq!((d.big_loss, d.pressure_height), (1, None));
        let empty = day(&[], DEFAULT_RATIO, DEFAULT_RATIO);
        assert_eq!((empty.pressure_height, empty.latest_height), (Some(0), Some(0)));
    }
}
