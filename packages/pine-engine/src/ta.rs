// SPDX-License-Identifier: AGPL-3.0-only
//! 有状态 `ta.*` 算子实现：逐位复刻 `packages/pine-wasm/upstream/crates/pine/src/builtins/ta/{mod,extra}.rs`
//! （上游 `9bd9a892be` TradingView 对齐语义），复用工作区缓冲区避免每次扫参重复分配。

use crate::ir::{Bar, TaOp, Value};

#[derive(Clone, Copy, Debug, PartialEq)]
struct Sample {
    at: usize,
    value: f64,
}

#[derive(Clone, Copy)]
enum Smoothing {
    Exponential,
    Wilder,
}

/// 逐位对齐上游 `ta::extra::Derived`：
/// - 缺失值返回 `None` 且不清空 `seed` 或 `last`（跳过 `na` 而不重启种子）；
/// - 首个有效值由前 `length` 个有效样本均值起算，后续按 `alpha * x + (1 - alpha) * prior` 递推。
#[derive(Clone, Debug, Default)]
struct Derived {
    seed: Vec<f64>,
    last: Option<f64>,
}

impl Derived {
    #[inline]
    fn clear(&mut self) {
        self.seed.clear();
        self.last = None;
    }

    #[inline]
    fn step(&mut self, value: Option<f64>, length: usize, smoothing: Smoothing) -> Option<f64> {
        let x = value?;
        if length == 0 {
            return None;
        }
        if let Some(prior) = self.last {
            let alpha = match smoothing {
                Smoothing::Exponential => 2.0 / (length as f64 + 1.0),
                Smoothing::Wilder => 1.0 / length as f64,
            };
            let next = alpha * x + (1.0 - alpha) * prior;
            self.last = Some(next);
            return Some(next);
        }
        self.seed.push(x);
        if self.seed.len() < length {
            return None;
        }
        let average = self.seed.iter().sum::<f64>() / length as f64;
        self.seed.clear();
        self.last = Some(average);
        Some(average)
    }

    #[inline]
    fn ema(&mut self, value: Option<f64>, length: usize) -> Option<f64> {
        self.step(value, length, Smoothing::Exponential)
    }

    #[inline]
    fn rma(&mut self, value: Option<f64>, length: usize) -> Option<f64> {
        self.step(value, length, Smoothing::Wilder)
    }
}

/// 逐位对齐上游 `ta::Supertrend`（记录上一根的 `upper`、`lower` 与 `line`）。
#[derive(Clone, Copy, Debug)]
struct SupertrendState {
    upper: f64,
    lower: f64,
    line: f64,
}

/// 单个 `ta.*` 调用点的持久状态（跨参数复用内存）。
#[derive(Clone, Debug, Default)]
pub struct TaState {
    inputs: Vec<Value>,
    placed: Vec<usize>,
    present0: Vec<Sample>,
    present1: Vec<Sample>,
    highs: Vec<f64>,
    lows: Vec<f64>,
    closes: Vec<f64>,
    last_result: Value,
    prev_cross: Option<(Value, Value)>,
    sar: Option<[f64; 4]>,
    derived: [Derived; 3],
    macd_lengths: Option<[i64; 3]>,
    supertrend: Option<SupertrendState>,
    /// `ta.atr` / `ta.cum` / `ta.max` / `ta.min` 上一根有效数值缓存。
    last_num: Option<f64>,
    /// `ta.barssince` / `ta.rising` / `ta.falling` 整型状态缓存。
    last_int: Option<i64>,
    /// `ta.macd` 运行期长度变更检查出错标志（fail-closed 回退）。
    pub runtime_error: bool,
}

impl TaState {
    pub fn reset(&mut self) {
        self.inputs.clear();
        self.placed.clear();
        self.present0.clear();
        self.present1.clear();
        self.highs.clear();
        self.lows.clear();
        self.closes.clear();
        self.last_result = Value::Na;
        self.prev_cross = None;
        self.sar = None;
        for d in &mut self.derived {
            d.clear();
        }
        self.macd_lengths = None;
        self.supertrend = None;
        self.last_num = None;
        self.last_int = None;
        self.runtime_error = false;
    }

    #[inline]
    fn keep0(&mut self, at: usize, value: Option<f64>) -> &[Sample] {
        if let Some(value) = value {
            self.present0.push(Sample { at, value });
        }
        &self.present0
    }

    #[inline]
    fn keep1(&mut self, at: usize, value: Option<f64>) -> &[Sample] {
        if let Some(value) = value {
            self.present1.push(Sample { at, value });
        }
        &self.present1
    }

    #[inline]
    fn evaluation_on(&self, bar: usize) -> Option<usize> {
        let count = self.placed.partition_point(|&placed| placed <= bar);
        count.checked_sub(1)
    }

    #[inline]
    fn on_bar(&self, bar: usize) -> Option<Value> {
        Some(self.inputs[self.evaluation_on(bar)?])
    }

    #[inline]
    pub fn eval(
        &mut self,
        op: TaOp,
        args: [Value; 4],
        bar: &Bar,
        bar_index: usize,
        prev_close: Option<f64>,
    ) -> [Value; 3] {
        match op {
            TaOp::TrCall => {
                let handle_na = args[0].as_bool().unwrap_or(false);
                let v = opt_float(true_range_checked(bar, prev_close, handle_na));
                [v, Value::Na, Value::Na]
            }
            TaOp::Sma => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let series = self.keep0(bar_index, args[0].raw_number());
                let r = sma(series, len);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Ema => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let r = opt_float(self.derived[0].ema(args[0].raw_number(), len));
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Rma => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let r = opt_float(self.derived[0].rma(args[0].raw_number(), len));
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Wma => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let series = self.keep0(bar_index, args[0].raw_number());
                let r = opt_float(wma(series, bar_index, len));
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Stdev | TaOp::Variance => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let biased = args[2].as_bool().unwrap_or(true);
                let series = self.keep0(bar_index, args[0].raw_number());
                let r = opt_float(last_present(series, len).and_then(|window| {
                    let pop = variance_samples(window);
                    let figure = if biased {
                        pop
                    } else if window.len() < 2 {
                        return None;
                    } else {
                        pop * window.len() as f64 / (window.len() - 1) as f64
                    };
                    Some(if op == TaOp::Stdev { figure.sqrt() } else { figure })
                }));
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Highest => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let series = self.keep0(bar_index, args[0].raw_number());
                let r = opt_float(extremum(series, len, bar_index, true).map(|s| s.value));
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Lowest => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let series = self.keep0(bar_index, args[0].raw_number());
                let r = opt_float(extremum(series, len, bar_index, false).map(|s| s.value));
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Change => {
                self.inputs.push(args[0]);
                self.placed.push(bar_index);
                let count = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let offset = if count > 0 { count } else { 1 };
                let earlier = bar_index.checked_sub(offset).and_then(|b| self.on_bar(b));
                let r = if let Value::Bool(now) = args[0] {
                    Value::Bool(matches!(earlier, Some(Value::Bool(then)) if then != now))
                } else {
                    match (args[0].raw_number(), earlier.and_then(|v| v.raw_number())) {
                        (Some(cur), Some(prev)) => Value::Float(cur - prev),
                        _ => Value::Na,
                    }
                };
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Mom | TaOp::Roc => {
                self.inputs.push(args[0]);
                self.placed.push(bar_index);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let r = if len == 0 {
                    Value::Na
                } else {
                    let earlier = bar_index
                        .checked_sub(len)
                        .and_then(|b| self.on_bar(b))
                        .and_then(|v| v.raw_number());
                    match (args[0].raw_number(), earlier) {
                        (Some(cur), Some(prev)) => {
                            if op == TaOp::Mom {
                                Value::Float(cur - prev)
                            } else if prev == 0.0 {
                                Value::Na
                            } else {
                                Value::Float(100.0 * (cur - prev) / prev)
                            }
                        }
                        _ => Value::Na,
                    }
                };
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Rsi => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let r = self.eval_rsi(len);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Macd => {
                let fast = args[1].int_value().unwrap_or(0);
                let slow = args[2].int_value().unwrap_or(0);
                let sig = args[3].int_value().unwrap_or(0);
                let lengths = [fast, slow, sig];
                let init = self.macd_lengths.get_or_insert(lengths);
                if *init != lengths {
                    self.runtime_error = true;
                    return [Value::Na, Value::Na, Value::Na];
                }
                let sample = args[0].raw_number();
                let to_len = |n: i64| usize::try_from(n).unwrap_or(0);
                let f = self.derived[0].ema(sample, to_len(fast));
                let s = self.derived[1].ema(sample, to_len(slow));
                let line = f.zip(s).map(|(a, b)| a - b);
                let signal = self.derived[2].ema(line, to_len(sig));
                let hist = line.zip(signal).map(|(l, sg)| l - sg);
                [opt_float(line), opt_float(signal), opt_float(hist)]
            }
            TaOp::Cross | TaOp::Crossover | TaOp::Crossunder => {
                let crossed = eval_cross(op, args[0], args[1], self.prev_cross);
                if let Some((a, b)) = args[0].raw_number().zip(args[1].raw_number())
                    && (op != TaOp::Cross || a != b)
                {
                    self.prev_cross = Some((args[0], args[1]));
                }
                [Value::Bool(crossed), Value::Na, Value::Na]
            }
            TaOp::Sar => {
                let start = args[0].raw_number().unwrap_or(0.02);
                let inc = args[1].raw_number().unwrap_or(0.02);
                let max = args[2].raw_number().unwrap_or(0.2);
                let r = self.eval_sar(bar, bar_index, start, inc, max);
                [r, Value::Na, Value::Na]
            }
            TaOp::Supertrend => {
                let factor = args[0].raw_number().unwrap_or(3.0);
                let period = args[1].raw_number().unwrap_or(10.0);
                let (line, dir) = self.eval_supertrend(bar, prev_close, factor, period);
                [line, dir, Value::Na]
            }
            TaOp::Atr => {
                let len = args[0].int_value().unwrap_or(14);
                let r = self.eval_atr(bar, prev_close, len);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Bb => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let mult = args[2].raw_number().unwrap_or(2.0);
                let series = self.keep0(bar_index, args[0].raw_number());
                let basis = sma(series, len).raw_number();
                let dev = last_present(series, len).map(|w| variance_samples(w).sqrt());
                let bands = basis.zip(dev).map(|(b, d)| (b + mult * d, b - mult * d));
                [
                    opt_float(basis),
                    opt_float(bands.map(|(u, _)| u)),
                    opt_float(bands.map(|(_, l)| l)),
                ]
            }
            TaOp::PivotHigh | TaOp::PivotLow => {
                let high = op == TaOp::PivotHigh;
                self.inputs.push(args[0]);
                let left = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let right = usize::try_from(args[2].int_value().unwrap_or(0)).unwrap_or(0);
                let series = self.keep0(bar_index, args[0].raw_number());
                let r = opt_float(eval_pivot(series, bar_index, left, right, high));
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Stoch => {
                let len = usize::try_from(args[3].int_value().unwrap_or(0)).unwrap_or(0);
                let r = self.eval_stoch(args[0], args[1], args[2], len, bar_index);
                [r, Value::Na, Value::Na]
            }
            TaOp::Rising | TaOp::Falling => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let rising = op == TaOp::Rising;
                let mut run = self.last_int.unwrap_or(0);
                if let [.., before, now] = self.inputs.as_slice()
                    && let (Some(before), Some(now)) = (before.raw_number(), now.raw_number())
                {
                    let step = if rising { now > before } else { now < before };
                    run = if step { run + 1 } else { 0 };
                }
                self.last_int = Some(run);
                let holds = len > 0 && usize::try_from(run).is_ok_and(|r| r >= len);
                let r = Value::Bool(holds);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Cum => {
                let previous = self.last_num;
                let total = args[0].raw_number().map(|v| previous.unwrap_or(0.0) + v);
                self.last_num = total.or(previous);
                let r = opt_float(total);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Fixnan => {
                let r = if args[0].raw_number().is_some() {
                    args[0]
                } else {
                    self.last_result
                };
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::BarsSince => {
                let r = if args[0].as_bool() == Some(true) {
                    self.last_int = Some(0);
                    Value::Int(0)
                } else if let Some(prior) = self.last_int {
                    self.last_int = Some(prior + 1);
                    Value::Int(prior + 1)
                } else {
                    Value::Na
                };
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Linreg => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let offset = args[2].int_value().unwrap_or(0);
                let r = eval_linreg(&self.inputs, len, offset);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::MathSum => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let series = self.keep0(bar_index, args[0].raw_number());
                let r = opt_float(
                    last_present(series, len).map(|w| w.iter().map(|s| s.value).sum::<f64>()),
                );
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Max | TaOp::Min => {
                self.inputs.push(args[0]);
                let pick = if op == TaOp::Max { f64::max } else { f64::min };
                let r = match args[0].raw_number() {
                    None => opt_float(self.last_num),
                    Some(v) => {
                        let next = self.last_num.map_or(v, |p| pick(p, v));
                        self.last_num = Some(next);
                        Value::Float(next)
                    }
                };
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Range => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let series = self.keep0(bar_index, args[0].raw_number());
                let r = opt_float(last_present(series, len).map(|w| {
                    let hi = w.iter().map(|s| s.value).fold(f64::NEG_INFINITY, f64::max);
                    let lo = w.iter().map(|s| s.value).fold(f64::INFINITY, f64::min);
                    if w.is_empty() { 0.0 } else { hi - lo }
                }));
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
        }
    }

    fn eval_rsi(&mut self, length: usize) -> Value {
        let change = match self.inputs.as_slice() {
            [.., before, now] => now
                .raw_number()
                .zip(before.raw_number())
                .map(|(now, before)| now - before),
            _ => None,
        };
        let gain = self.derived[0].rma(change.map(|c| c.max(0.0)), length);
        let loss = self.derived[1].rma(change.map(|c| (-c).max(0.0)), length);
        match (gain, loss) {
            (Some(_), Some(0.0)) => Value::Float(100.0),
            (Some(g), Some(l)) => Value::Float(100.0 - 100.0 / (1.0 + g / l)),
            _ => Value::Na,
        }
    }

    fn eval_sar(&mut self, bar: &Bar, at: usize, start: f64, inc: f64, max: f64) -> Value {
        let held = |bars_back: usize| {
            let idx = self.evaluation_on(at.checked_sub(bars_back)?)?;
            Some((self.highs[idx], self.lows[idx], self.closes[idx]))
        };
        let (previous, older) = (held(1), held(2));
        let seed = previous.filter(|_| at == 1).map(|(high, low, close)| {
            let below = bar.close > close;
            [
                if below { low } else { high },
                if below { bar.high } else { bar.low },
                start,
                if below { 1.0 } else { 0.0 },
            ]
        });
        let value = match (seed.or(self.sar), previous) {
            (Some(mut sar), Some((last_high, last_low, _))) => {
                advance_sar(
                    &mut sar,
                    bar,
                    start,
                    inc,
                    max,
                    last_high,
                    last_low,
                    older.map(|(h, _, _)| h),
                    older.map(|(_, l, _)| l),
                    at,
                );
                self.sar = Some(sar);
                sar[0]
            }
            _ => f64::NAN,
        };
        self.highs.push(bar.high);
        self.lows.push(bar.low);
        self.closes.push(bar.close);
        self.placed.push(at);
        if value.is_finite() {
            Value::Float(value)
        } else {
            Value::Na
        }
    }

    fn eval_supertrend(
        &mut self,
        bar: &Bar,
        previous_close: Option<f64>,
        factor: f64,
        period: f64,
    ) -> (Value, Value) {
        let atr_was_missing = self.last_num.is_none();
        let atr = self
            .eval_atr(bar, previous_close, period.max(1.0) as i64)
            .raw_number();

        let (previous_upper, previous_lower, previous_line) =
            self.supertrend.map_or((0.0, 0.0, f64::NAN), |prev| {
                (nz(prev.upper), nz(prev.lower), prev.line)
            });
        let source = (bar.high + bar.low) / 2.0;
        let raw_upper = atr.map_or(f64::NAN, |a| source + factor * a);
        let raw_lower = atr.map_or(f64::NAN, |a| source - factor * a);
        let closed_below = previous_close.is_some_and(|c| c < previous_lower);
        let closed_above = previous_close.is_some_and(|c| c > previous_upper);
        let lower = if raw_lower > previous_lower || closed_below {
            raw_lower
        } else {
            previous_lower
        };
        let upper = if raw_upper < previous_upper || closed_above {
            raw_upper
        } else {
            previous_upper
        };

        let direction: i64 = if atr_was_missing {
            1
        } else if previous_line == previous_upper {
            if bar.close > upper { -1 } else { 1 }
        } else if bar.close < lower {
            1
        } else {
            -1
        };
        let line = if direction == -1 { lower } else { upper };
        self.supertrend = Some(SupertrendState { upper, lower, line });
        (
            if line.is_nan() {
                Value::Na
            } else {
                Value::Float(line)
            },
            Value::Int(direction),
        )
    }

    fn eval_atr(&mut self, bar: &Bar, previous_close: Option<f64>, length: i64) -> Value {
        let range = true_range(bar, previous_close);
        self.inputs.push(Value::Float(range));
        let count = self.inputs.len();
        let len = usize::try_from(length).unwrap_or(0);
        let value = if len == 0 || count < len {
            None
        } else if count == len {
            Some(
                self.inputs
                    .iter()
                    .filter_map(|v| v.raw_number())
                    .sum::<f64>()
                    / len as f64,
            )
        } else {
            self.last_num
                .map(|p| (p * (len as f64 - 1.0) + range) / len as f64)
        };
        self.last_num = value;
        opt_float(value)
    }

    fn eval_stoch(
        &mut self,
        source: Value,
        high: Value,
        low: Value,
        length: usize,
        at: usize,
    ) -> Value {
        let previous = self.last_result;
        let highest = extremum(self.keep0(at, high.raw_number()), length, at, true);
        let lowest = extremum(self.keep1(at, low.raw_number()), length, at, false);
        let value = match (source.raw_number(), highest, lowest) {
            (Some(src), Some(h), Some(l)) => {
                let (above, range) = (src - l.value, h.value - l.value);
                if range != 0.0 {
                    opt_float(Some(100.0 * above / range))
                } else if above == 0.0 {
                    previous
                } else {
                    Value::Na
                }
            }
            _ => previous,
        };
        self.last_result = value;
        value
    }
}

#[inline]
fn nz(value: f64) -> f64 {
    if value.is_nan() { 0.0 } else { value }
}

#[inline]
fn true_range_checked(bar: &Bar, previous_close: Option<f64>, handle_na: bool) -> Option<f64> {
    match previous_close {
        Some(_) => Some(true_range(bar, previous_close)),
        None => handle_na.then_some(bar.high - bar.low),
    }
}

#[inline]
pub fn true_range(bar: &Bar, previous_close: Option<f64>) -> f64 {
    (bar.high - bar.low)
        .max(previous_close.map_or(0.0, |c| (bar.high - c).abs()))
        .max(previous_close.map_or(0.0, |c| (bar.low - c).abs()))
}

#[inline]
fn opt_float(v: Option<f64>) -> Value {
    match v {
        Some(x) if x.is_finite() => Value::Float(x),
        _ => Value::Na,
    }
}

#[inline]
fn last_present(series: &[Sample], count: usize) -> Option<&[Sample]> {
    (count > 0 && count <= series.len()).then(|| &series[series.len() - count..])
}

#[allow(clippy::too_many_arguments)]
fn advance_sar(
    state: &mut [f64; 4],
    bar: &Bar,
    start: f64,
    inc: f64,
    max: f64,
    last_high: f64,
    last_low: f64,
    older_high: Option<f64>,
    older_low: Option<f64>,
    index: usize,
) {
    let (mut sar, mut extreme, mut acceleration) = (state[0], state[1], state[2]);
    let mut below = state[3] == 1.0;
    let mut first_trend_bar = index == 1;
    sar += acceleration * (extreme - sar);
    if below && sar > bar.low {
        first_trend_bar = true;
        below = false;
        sar = bar.high.max(extreme);
        extreme = bar.low;
        acceleration = start;
    } else if !below && sar < bar.high {
        first_trend_bar = true;
        below = true;
        sar = bar.low.min(extreme);
        extreme = bar.high;
        acceleration = start;
    }
    if !first_trend_bar {
        if below && bar.high > extreme {
            extreme = bar.high;
            acceleration = (acceleration + inc).min(max);
        } else if !below && bar.low < extreme {
            extreme = bar.low;
            acceleration = (acceleration + inc).min(max);
        }
    }
    if below {
        sar = sar.min(last_low);
        if index > 1
            && let Some(older) = older_low
        {
            sar = sar.min(older);
        }
    } else {
        sar = sar.max(last_high);
        if index > 1
            && let Some(older) = older_high
        {
            sar = sar.max(older);
        }
    }
    *state = [sar, extreme, acceleration, if below { 1.0 } else { 0.0 }];
}

fn sma(series: &[Sample], length: usize) -> Value {
    opt_float(
        last_present(series, length)
            .map(|w| w.iter().map(|s| s.value).sum::<f64>() / length as f64),
    )
}

fn extremum(series: &[Sample], length: usize, at: usize, highest: bool) -> Option<Sample> {
    if length == 0 || length > at + 1 {
        return None;
    }
    series[series.len().saturating_sub(length)..]
        .iter()
        .rev()
        .copied()
        .reduce(|best, sample| {
            let beats = if highest {
                sample.value > best.value
            } else {
                sample.value < best.value
            };
            if beats { sample } else { best }
        })
}

fn variance_samples(window: &[Sample]) -> f64 {
    let mean = window.iter().map(|s| s.value).sum::<f64>() / window.len() as f64;
    window
        .iter()
        .map(|s| {
            let d = s.value - mean;
            d * d
        })
        .sum::<f64>()
        / window.len() as f64
}

fn wma(series: &[Sample], now: usize, length: usize) -> Option<f64> {
    if length == 0 || length > series.len() || series.last()?.at != now {
        return None;
    }
    let start = now + 1 - length;
    let mut next = series.partition_point(|s| s.at < start);
    let mut held = next.checked_sub(1).map(|b| series[b].value);
    let mut weighted = 0.0;
    for (offset, at) in (start..=now).enumerate() {
        if let Some(sample) = series.get(next).filter(|s| s.at == at) {
            held = Some(sample.value);
            next += 1;
        }
        weighted += (offset + 1) as f64 * held?;
    }
    Some(weighted / (length * (length + 1) / 2) as f64)
}

fn eval_cross(op: TaOp, a_val: Value, b_val: Value, prior: Option<(Value, Value)>) -> bool {
    let Some((pa_val, pb_val)) = prior else {
        return false;
    };
    let (Some(a), Some(b), Some(pa), Some(pb)) = (
        a_val.raw_number(),
        b_val.raw_number(),
        pa_val.raw_number(),
        pb_val.raw_number(),
    ) else {
        return false;
    };
    let over = a > b && pa <= pb;
    let under = a < b && pa >= pb;
    match op {
        TaOp::Crossover => over,
        TaOp::Crossunder => under,
        _ => over || under,
    }
}

fn eval_pivot(series: &[Sample], at: usize, left: usize, right: usize, high: bool) -> Option<f64> {
    let length = left.checked_add(right)?.checked_add(1)?;
    if at < length - 1 {
        return None;
    }
    let window = &series[series.len().saturating_sub(length)..];
    let center = window
        .binary_search_by_key(&(at - right), |sample| sample.at)
        .ok()?;
    let value = window[center].value;
    let beyond = |other: f64| if high { other > value } else { other < value };
    let found = window.iter().enumerate().all(|(index, other)| {
        index == center || !beyond(other.value) && (index < center || other.value != value)
    });
    found.then_some(value)
}

fn eval_linreg(inputs: &[Value], length: usize, offset: i64) -> Value {
    if length == 0 || length > inputs.len() {
        return Value::Na;
    }
    let slice = &inputs[inputs.len() - length..];
    let count = length as f64;
    let mean_x = (count - 1.0) / 2.0;
    let mut sum_y = 0.0;
    for v in slice {
        let Some(n) = v.raw_number() else {
            return Value::Na;
        };
        sum_y += n;
    }
    let mean_y = sum_y / count;
    let (mut cov, mut spread) = (0.0, 0.0);
    for (idx, v) in slice.iter().enumerate() {
        let y = v.raw_number().unwrap();
        let dx = idx as f64 - mean_x;
        cov += dx * (y - mean_y);
        spread += dx * dx;
    }
    let slope = if spread == 0.0 { 0.0 } else { cov / spread };
    let intercept = mean_y - slope * mean_x;
    Value::Float(intercept + slope * (count - 1.0 - offset as f64))
}
