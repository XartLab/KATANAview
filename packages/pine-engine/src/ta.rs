// SPDX-License-Identifier: AGPL-3.0-only
//! 有状态 `ta.*` 算子实现：逐位复刻 `packages/pine-wasm/upstream/src/pine/builtins/ta/{mod,extra}.rs`，
//! 复用工作区缓冲区避免每次扫参重复分配。

use crate::ir::{Bar, TaOp, Value};

#[derive(Clone, Copy, Debug, Default)]
struct SeededEma {
    seen: i64,
    value: f64,
}

impl SeededEma {
    #[inline]
    fn advance(&mut self, sample: Option<f64>, length: i64) -> Option<f64> {
        if length <= 0 {
            return None;
        }
        if let Some(x) = sample {
            if self.seen < length {
                self.value += x;
                self.seen += 1;
                if self.seen == length {
                    self.value /= length as f64;
                }
            } else {
                let n = length as f64;
                self.value = (2.0 * x + (n - 1.0) * self.value) / (n + 1.0);
            }
        }
        (self.seen == length).then_some(self.value)
    }
}

#[derive(Clone, Debug, Default)]
struct DerivedRma {
    values: Vec<f64>,
    last: Option<f64>,
}

impl DerivedRma {
    #[inline]
    fn clear(&mut self) {
        self.values.clear();
        self.last = None;
    }

    #[inline]
    fn rma(&mut self, value: f64, length: usize) -> Option<f64> {
        self.values.push(value);
        let result = match self.last {
            _ if length == 0 => None,
            Some(prior) => {
                let alpha = 1.0 / length as f64;
                Some(alpha * value + (1.0 - alpha) * prior)
            }
            None => {
                if self.values.len() < length {
                    None
                } else {
                    let start = self.values.len() - length;
                    Some(self.values[start..].iter().sum::<f64>() / length as f64)
                }
            }
        };
        if result.is_some() {
            self.last = result;
        }
        result
    }
}

#[derive(Clone, Copy, Debug, Default)]
struct SupertrendState {
    seen: usize,
    upper: f64,
    lower: f64,
    direction: i8,
    atr: f64,
    close: f64,
}

/// 单个 `ta.*` 调用点的持久状态（跨参数复用内存）。
#[derive(Clone, Debug, Default)]
pub struct TaState {
    inputs: Vec<Value>,
    highs: Vec<f64>,
    lows: Vec<f64>,
    closes: Vec<f64>,
    last_result: Value,
    prev_cross: Option<(Value, Value)>,
    sar: Option<[f64; 4]>,
    macd: [SeededEma; 3],
    macd_lengths: Option<[i64; 3]>,
    supertrend: SupertrendState,
    rsi_gain: DerivedRma,
    rsi_loss: DerivedRma,
    /// `ta.ema`/`ta.rma` 或 `ta.atr` 上一根结果缓存。
    last_num: Option<f64>,
    last_int: Option<i64>,
    /// `ta.macd` 运行期长度变更检查出错标志（fail-closed 回退）。
    pub runtime_error: bool,
}

impl TaState {
    pub fn reset(&mut self) {
        self.inputs.clear();
        self.highs.clear();
        self.lows.clear();
        self.closes.clear();
        self.last_result = Value::Na;
        self.prev_cross = None;
        self.sar = None;
        self.macd = [SeededEma::default(); 3];
        self.macd_lengths = None;
        self.supertrend = SupertrendState::default();
        self.rsi_gain.clear();
        self.rsi_loss.clear();
        self.last_num = None;
        self.last_int = None;
        self.runtime_error = false;
    }

    #[inline]
    pub fn eval(
        &mut self,
        op: TaOp,
        args: [Value; 4],
        bar: &Bar,
        prev_close: Option<f64>,
    ) -> [Value; 3] {
        match op {
            TaOp::TrCall => {
                let handle_na = args[0].as_bool();
                let v = match (prev_close, handle_na) {
                    (Some(pc), _) => Value::Float(true_range(bar, Some(pc))),
                    (None, Some(true)) => Value::Float(true_range(bar, None)),
                    (None, _) => Value::Na,
                };
                [v, Value::Na, Value::Na]
            }
            TaOp::Sma => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let r = sma(&self.inputs, len);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Ema | TaOp::Rma => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let r = if len == 0 {
                    Value::Na
                } else if let Some(prior) = self.last_result.raw_number() {
                    if let Some(x) = args[0].raw_number() {
                        let alpha = if op == TaOp::Ema {
                            2.0 / (len as f64 + 1.0)
                        } else {
                            1.0 / len as f64
                        };
                        Value::Float(alpha * x + (1.0 - alpha) * prior)
                    } else {
                        Value::Na
                    }
                } else {
                    sma(&self.inputs, len)
                };
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Wma => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let r = wma(&self.inputs, len);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Stdev => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let biased = args[2].as_bool().unwrap_or(true);
                let r = opt_float(variance(&self.inputs, len, biased).map(f64::sqrt));
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Variance => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let biased = args[2].as_bool().unwrap_or(true);
                let r = opt_float(variance(&self.inputs, len, biased));
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Highest => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let r = extremum(&self.inputs, len, f64::max);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Lowest => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let r = extremum(&self.inputs, len, f64::min);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Change => {
                self.inputs.push(args[0]);
                let count = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let offset = if count > 0 { count } else { 1 };
                let r = change(&self.inputs, offset);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Mom | TaOp::Roc => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let r = momentum(&self.inputs, len, op == TaOp::Roc);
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
                let f = self.macd[0].advance(sample, fast);
                let s = self.macd[1].advance(sample, slow);
                let line = f.zip(s).map(|(a, b)| a - b);
                let signal = self.macd[2].advance(sample.and(line), sig);
                let hist = line.zip(signal).map(|(l, sg)| l - sg);
                [opt_float(line), opt_float(signal), opt_float(hist)]
            }
            TaOp::Cross | TaOp::Crossover | TaOp::Crossunder => {
                let crossed = eval_cross(op, args[0], args[1], self.prev_cross);
                self.prev_cross = Some((args[0], args[1]));
                [Value::Bool(crossed), Value::Na, Value::Na]
            }
            TaOp::Sar => {
                let start = args[0].raw_number().unwrap_or(0.02);
                let inc = args[1].raw_number().unwrap_or(0.02);
                let max = args[2].raw_number().unwrap_or(0.2);
                let r = self.eval_sar(bar, start, inc, max);
                [r, Value::Na, Value::Na]
            }
            TaOp::Supertrend => {
                let factor = args[0].raw_number().unwrap_or(3.0);
                let period = args[1].raw_number().unwrap_or(10.0);
                let (line, dir) = self.eval_supertrend(bar, factor, period);
                [line, dir, Value::Na]
            }
            TaOp::Atr => {
                let len = args[0].int_value().unwrap_or(14);
                let r = self.eval_atr(bar, len);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Bb => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let mult = args[2].raw_number().unwrap_or(2.0);
                let basis = sma(&self.inputs, len).raw_number();
                let dev = variance(&self.inputs, len, true).map(f64::sqrt);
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
                let r = eval_pivot(&self.inputs, left, right, high);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Stoch => {
                let len = usize::try_from(args[3].int_value().unwrap_or(0)).unwrap_or(0);
                let r = self.eval_stoch(args[0], args[1], args[2], len);
                [r, Value::Na, Value::Na]
            }
            TaOp::Rising | TaOp::Falling => {
                self.inputs.push(args[0]);
                let len = usize::try_from(args[1].int_value().unwrap_or(0)).unwrap_or(0);
                let r = eval_trend(&self.inputs, len, op == TaOp::Rising);
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
            TaOp::Cum => {
                self.inputs.push(args[0]);
                let prev = self.last_num.unwrap_or(0.0);
                let next = prev + args[0].raw_number().unwrap_or(0.0);
                self.last_num = Some(next);
                let r = Value::Float(next);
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
                let r = opt_float(window_sum(&self.inputs, len));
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
                let r = opt_float(window_range(&self.inputs, len));
                self.last_result = r;
                [r, Value::Na, Value::Na]
            }
        }
    }

    fn eval_rsi(&mut self, length: usize) -> Value {
        let Some(now) = self.inputs.last().and_then(|v| v.raw_number()) else {
            return self.last_result;
        };
        let earlier = &self.inputs[..self.inputs.len() - 1];
        let Some(before) = earlier.iter().rev().find_map(|v| v.raw_number()) else {
            return Value::Na;
        };
        let chg = now - before;
        let gain = self.rsi_gain.rma(chg.max(0.0), length);
        let loss = self.rsi_loss.rma((-chg).max(0.0), length);
        match (gain, loss) {
            (Some(_), Some(0.0)) => Value::Float(100.0),
            (Some(g), Some(l)) => Value::Float(100.0 - 100.0 / (1.0 + g / l)),
            _ => Value::Na,
        }
    }

    fn eval_sar(&mut self, bar: &Bar, start: f64, inc: f64, max: f64) -> Value {
        let index = self.highs.len();
        let last_high = self.highs.last().copied();
        let last_low = self.lows.last().copied();
        let last_close = self.closes.last().copied();
        let older_high = index.checked_sub(2).map(|i| self.highs[i]);
        let older_low = index.checked_sub(2).map(|i| self.lows[i]);

        let value = if index == 1 {
            let (Some(lh), Some(ll), Some(lc)) = (last_high, last_low, last_close) else {
                self.highs.push(bar.high);
                self.lows.push(bar.low);
                self.closes.push(bar.close);
                return Value::Na;
            };
            let below = bar.close > lc;
            let mut sar = [
                if below { ll } else { lh },
                if below { bar.high } else { bar.low },
                start,
                if below { 1.0 } else { 0.0 },
            ];
            advance_sar(&mut sar, bar, start, inc, max, lh, ll, older_high, older_low, index);
            self.sar = Some(sar);
            sar[0]
        } else if let Some(mut sar) = self.sar {
            advance_sar(
                &mut sar,
                bar,
                start,
                inc,
                max,
                last_high.unwrap_or(f64::NAN),
                last_low.unwrap_or(f64::NAN),
                older_high,
                older_low,
                index,
            );
            self.sar = Some(sar);
            sar[0]
        } else {
            f64::NAN
        };
        self.highs.push(bar.high);
        self.lows.push(bar.low);
        self.closes.push(bar.close);
        if value.is_finite() {
            Value::Float(value)
        } else {
            Value::Na
        }
    }

    fn eval_supertrend(&mut self, bar: &Bar, factor: f64, period: f64) -> (Value, Value) {
        let st = &mut self.supertrend;
        let tr = true_range(bar, (st.seen > 0).then_some(st.close));
        let length = period.max(1.0) as usize;
        let previous_close = st.close;
        st.close = bar.close;
        st.seen += 1;
        if st.seen <= length {
            st.atr += tr;
            if st.seen < length {
                return (Value::Na, Value::Float(1.0));
            }
            st.atr /= length as f64;
        } else {
            st.atr = (st.atr * (length as f64 - 1.0) + tr) / length as f64;
        }
        let mid = (bar.high + bar.low) / 2.0;
        let upper = mid + factor * st.atr;
        let lower = mid - factor * st.atr;
        if st.seen == length || upper < st.upper || previous_close > st.upper {
            st.upper = upper;
        }
        if st.seen == length || lower > st.lower || previous_close < st.lower {
            st.lower = lower;
        }
        st.direction = match st.direction {
            1 if bar.close > st.upper => -1,
            -1 if bar.close >= st.lower => -1,
            _ => 1,
        };
        let line = if st.direction == -1 {
            st.lower
        } else {
            st.upper
        };
        (Value::Float(line), Value::Float(f64::from(st.direction)))
    }

    fn eval_atr(&mut self, bar: &Bar, length: i64) -> Value {
        let range = true_range(bar, self.closes.last().copied());
        self.highs.push(bar.high);
        self.lows.push(bar.low);
        self.closes.push(bar.close);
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
            self.last_num.map(|p| (p * (len as f64 - 1.0) + range) / len as f64)
        };
        self.last_num = value;
        opt_float(value)
    }

    fn eval_stoch(&mut self, source: Value, high: Value, low: Value, length: usize) -> Value {
        let (Some(src), Some(h), Some(l)) = (source.raw_number(), high.raw_number(), low.raw_number()) else {
            self.highs.push(f64::NAN);
            self.lows.push(f64::NAN);
            return Value::Na;
        };
        self.highs.push(h);
        self.lows.push(l);
        if length == 0 || length > self.highs.len() {
            return Value::Na;
        }
        let hs = &self.highs[self.highs.len() - length..];
        let ls = &self.lows[self.lows.len() - length..];
        if hs.iter().chain(ls).any(|v| v.is_nan()) {
            return Value::Na;
        }
        let highest = hs.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        let lowest = ls.iter().copied().fold(f64::INFINITY, f64::min);
        if highest.is_finite() && lowest.is_finite() && highest != lowest {
            let val = 100.0 * (src - lowest) / (highest - lowest);
            if val.is_finite() {
                return Value::Float(val);
            }
        }
        Value::Na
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
    v.map_or(Value::Na, Value::Float)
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

/// 取最近 `count` 个非 `na` 值按从旧到新求和（与上游 `last_valid` + `sum` 加法顺序逐位一致）。
fn sma(inputs: &[Value], length: usize) -> Value {
    if length == 0 || length > inputs.len() {
        return Value::Na;
    }
    // 先倒序定位第 length 个有效值的位置，再正序求和，零堆分配且浮点舍入顺序与上游完全相同。
    let mut found = 0usize;
    let mut start = inputs.len();
    for i in (0..inputs.len()).rev() {
        if inputs[i].raw_number().is_some() {
            found += 1;
            if found == length {
                start = i;
                break;
            }
        }
    }
    if found != length {
        return Value::Na;
    }
    let mut sum = 0.0;
    for v in &inputs[start..] {
        if let Some(n) = v.raw_number() {
            sum += n;
        }
    }
    Value::Float(sum / length as f64)
}

fn extremum(inputs: &[Value], length: usize, pick: fn(f64, f64) -> f64) -> Value {
    if length == 0 || length > inputs.len() {
        return Value::Na;
    }
    let mut found = 0usize;
    let mut start = inputs.len();
    for i in (0..inputs.len()).rev() {
        if inputs[i].raw_number().is_some() {
            found += 1;
            if found == length {
                start = i;
                break;
            }
        }
    }
    if found != length {
        return Value::Na;
    }
    let mut acc: Option<f64> = None;
    for v in &inputs[start..] {
        if let Some(n) = v.raw_number() {
            acc = Some(match acc {
                Some(cur) => pick(cur, n),
                None => n,
            });
        }
    }
    opt_float(acc)
}

fn variance(inputs: &[Value], length: usize, biased: bool) -> Option<f64> {
    if length == 0 || length > inputs.len() || (!biased && length <= 1) {
        return None;
    }
    let slice = &inputs[inputs.len() - length..];
    let mut sum = 0.0;
    for v in slice {
        sum += v.raw_number()?;
    }
    let mean = sum / length as f64;
    let mut sq = 0.0;
    for v in slice {
        let d = v.raw_number()? - mean;
        sq += d * d;
    }
    let div = if biased {
        length as f64
    } else {
        (length - 1) as f64
    };
    Some(sq / div)
}

fn wma(inputs: &[Value], length: usize) -> Value {
    if length == 0 || length > inputs.len() {
        return Value::Na;
    }
    let slice = &inputs[inputs.len() - length..];
    let mut weighted = 0.0;
    for (idx, v) in slice.iter().enumerate() {
        let Some(n) = v.raw_number() else {
            return Value::Na;
        };
        weighted += (idx + 1) as f64 * n;
    }
    Value::Float(weighted / (length * (length + 1) / 2) as f64)
}

fn change(inputs: &[Value], offset: usize) -> Value {
    if inputs.len() <= offset {
        return Value::Na;
    }
    let (Some(cur), Some(prev)) = (
        inputs.last().and_then(|v| v.raw_number()),
        inputs[inputs.len() - 1 - offset].raw_number(),
    ) else {
        return Value::Na;
    };
    Value::Float(cur - prev)
}

fn momentum(inputs: &[Value], length: usize, is_rate: bool) -> Value {
    if length == 0 || inputs.len() <= length {
        return Value::Na;
    }
    let (Some(cur), Some(prev)) = (
        inputs.last().and_then(|v| v.raw_number()),
        inputs[inputs.len() - 1 - length].raw_number(),
    ) else {
        return Value::Na;
    };
    if !is_rate {
        return Value::Float(cur - prev);
    }
    if prev == 0.0 {
        Value::Na
    } else {
        Value::Float(100.0 * (cur - prev) / prev)
    }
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

fn eval_pivot(values: &[Value], left: usize, right: usize, high: bool) -> Value {
    let res = (|| {
        let newest = values.len().checked_sub(1)?;
        let center_idx = newest.checked_sub(right)?;
        let start = center_idx.checked_sub(left)?;
        let center = values[center_idx].raw_number()?;
        let beats = |other: f64, strict: bool| match (high, strict) {
            (true, true) => other >= center,
            (true, false) => other > center,
            (false, true) => other <= center,
            (false, false) => other < center,
        };
        for v in &values[start..center_idx] {
            if beats(v.raw_number()?, false) {
                return None;
            }
        }
        for v in &values[center_idx + 1..=newest] {
            if beats(v.raw_number()?, true) {
                return None;
            }
        }
        Some(center)
    })();
    opt_float(res)
}

fn eval_trend(inputs: &[Value], length: usize, rising: bool) -> Value {
    if length == 0 || inputs.len() < length + 1 {
        return Value::Bool(false);
    }
    let slice = &inputs[inputs.len() - (length + 1)..];
    let Some(cur) = slice[length].raw_number() else {
        return Value::Bool(false);
    };
    for v in &slice[..length] {
        let Some(prev) = v.raw_number() else {
            return Value::Bool(false);
        };
        if rising {
            if !(cur > prev) {
                return Value::Bool(false);
            }
        } else if !(cur < prev) {
            return Value::Bool(false);
        }
    }
    Value::Bool(true)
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

fn window_sum(inputs: &[Value], length: usize) -> Option<f64> {
    if length == 0 || length > inputs.len() {
        return None;
    }
    let mut sum = 0.0;
    for v in &inputs[inputs.len() - length..] {
        sum += v.raw_number()?;
    }
    Some(sum)
}

fn window_range(inputs: &[Value], length: usize) -> Option<f64> {
    if length == 0 || length > inputs.len() {
        return None;
    }
    let mut hi = f64::NEG_INFINITY;
    let mut lo = f64::INFINITY;
    for v in &inputs[inputs.len() - length..] {
        let n = v.raw_number()?;
        hi = hi.max(n);
        lo = lo.min(n);
    }
    Some(hi - lo)
}
