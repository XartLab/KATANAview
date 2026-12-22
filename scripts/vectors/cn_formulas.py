# SPDX-License-Identifier: AGPL-3.0-only
"""A 股选股公式库（#2733）的金样例：按票里的口径独立算一遍，写 packages/market/src/cn-formulas.vectors.json，TS 实现（cn-formulas.ts）要逐项对上。
这份不引 TS 的任何代码。有 tick-stock-panel 同名策略种子的公式（MIT，backend/app/strategy/seeds/*.py，2026-12-06 读 51f0929、2026-12-22 对 2fcd397 复核口径没变），
条件照它的表达式原样写（如 macd_golden 的 golden & vol_ratio_5d >= vol_ratio_min）；指标照它的 backend/app/indicators/pipeline.py 的口径
（简单均线、adjust=False 的 EMA、Wilder RSI、9-3-3 KDJ、量比的分母是前 5 日均量、样本标准差的 BOLL），用纯 Python 逐根算。
没有同名种子的公式照 #2733 的实现决定与 cn-formulas.ts 注释里的口径重写。
浮点：求和从早到晚逐个加、递推写成 (1 − α)·前值 + α·新值，跟 TS 同一个次序，结果逐位相同；读数取 4 位小数照 JS 的 Math.round（floor(x + 0.5)）。
用法：python3 scripts/vectors/cn_formulas.py && pnpm exec vp fmt packages/market/src/cn-formulas.vectors.json（在仓库根目录跑；后一步让文件过格式检查）。"""
import json
import math
from datetime import date, timedelta

OUT = 'packages/market/src/cn-formulas.vectors.json'
HALF_TICK = 0.005
EPS = 1e-12
NAN = float('nan')


# ---- 日历与造数（确定性的线性同余，不用 random，换机器结果一样）----

def calendar(start, count):
    out, d = [], date.fromisoformat(start)
    while len(out) < count:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += timedelta(days=1)
    return out


class Lcg:
    def __init__(self, seed):
        self.state = seed & 0xFFFFFFFF

    def next(self):
        self.state = (self.state * 1664525 + 1013904223) & 0xFFFFFFFF
        return self.state / 4294967296


def r2(x):
    return math.floor(x * 100 + 0.5) / 100


def limits(prev, pct):
    return r2(prev * (1 + pct)), r2(prev * (1 - pct))


def make_bars(seed, days, start='2025-09-01', price=10.0, pct=0.1, limit_rate=0.06, new_days=0, ex_day=None,
              crash_from=None, script=None):
    """造一只票的日 K：随机游走，按 limit_rate 的概率封涨停，偶尔放量；new_days 是上市头几天不设涨跌幅；ex_day 那天 10 送 5（昨收按除权参考价）；
    crash_from 之后连跌（造超卖）；script 是第几天 → 'U'（封涨停）或当天涨幅（小数），给难得碰上的形态（断板反包、超卖回升）造场景。价格取到分，涨跌停照昨收 × (1 ± pct) 四舍五入到分。"""
    rng = Lcg(seed)
    dates = calendar(start, days)
    bars = []
    close = price
    base_vol = 1_000_000 + seed * 1000
    for at, day in enumerate(dates):
        prev = close
        if ex_day is not None and at == ex_day:
            prev = r2(close / 1.5)
        if at < new_days:
            up, down = None, None
            move = 0.3 if at == 0 else 0.05
            new_close = r2(prev * (1 + move))
        else:
            up, down = limits(prev, pct)
            roll = rng.next()
            if crash_from is not None and crash_from <= at < crash_from + 12:
                drift = -0.035
            else:
                drift = (rng.next() - 0.48) * 0.06
            forced = (script or {}).get(at)
            if forced == 'U' or (forced is None and roll < limit_rate):
                new_close = up
            elif forced is not None:
                new_close = min(up, max(down, r2(prev * (1 + forced))))
            else:
                new_close = min(up, max(down, r2(prev * (1 + drift))))
        open_ = min(up if up else 1e9, max(down if down else 0.01, r2(prev * (1 + (rng.next() - 0.5) * 0.02))))
        high = max(open_, new_close, r2(max(open_, new_close) * (1 + rng.next() * 0.015)))
        low = min(open_, new_close, r2(min(open_, new_close) * (1 - rng.next() * 0.015)))
        if up is not None:
            high = min(high, up)
            low = max(low, down)
        surge = 2.5 if rng.next() < 0.12 else 1.0
        if up is not None and new_close >= up:
            surge = 3.0
        volume = float(math.floor(base_vol * (0.6 + rng.next()) * surge))
        bars.append({'date': day, 'open': open_, 'high': high, 'low': low, 'close': new_close, 'prevClose': prev,
                     'volume': volume, 'limitUp': up, 'limitDown': down})
        close = new_close
    return bars


# ---- 指标（同 TSP pipeline.py 的口径）----

def ssum(values, a, b):
    t = 0.0
    for at in range(a, b + 1):
        t += values[at]
    return t


def smax(values, a, b):
    best = -math.inf
    for at in range(a, b + 1):
        if values[at] > best:
            best = values[at]
    return best


def smin(values, a, b):
    best = math.inf
    for at in range(a, b + 1):
        if values[at] < best:
            best = values[at]
    return best


def sma(values, i, n):
    return NAN if i - n + 1 < 0 else ssum(values, i - n + 1, i) / n


def sstd(values, i, n):
    if i - n + 1 < 0:
        return NAN
    mean = ssum(values, i - n + 1, i) / n
    t = 0.0
    for at in range(i - n + 1, i + 1):
        t += (values[at] - mean) * (values[at] - mean)
    return math.sqrt(t / (n - 1))


def ewm(values, alpha):
    out = []
    for at, v in enumerate(values):
        out.append(v if at == 0 else (1 - alpha) * out[at - 1] + alpha * v)
    return out


def vol_ratio(s, i):
    # TSP pipeline.py：volume / volume.shift(1).rolling_mean(5)
    if i < 5:
        return NAN
    base = ssum(s['volume'], i - 5, i - 1) / 5
    return s['volume'][i] / base if base > 0 else NAN


def valid(bar):
    return (all(isinstance(bar[k], (int, float)) and math.isfinite(bar[k]) and bar[k] > 0
                for k in ('open', 'high', 'low', 'close', 'prevClose'))
            and math.isfinite(bar['volume']) and bar['volume'] >= 0 and bar['limitUp'] is not None)


def series_of(used):
    # used 是一段全都能算的日线（第一根的系数是 1）。
    s = {k: [] for k in ('open', 'high', 'low', 'close', 'volume', 'raw', 'up', 'factor', 'change')}
    for at, bar in enumerate(used):
        factor = 1 if at == 0 else s['factor'][at - 1] * (used[at - 1]['close'] / bar['prevClose'])
        s['factor'].append(factor)
        s['open'].append(bar['open'] * factor)
        s['high'].append(bar['high'] * factor)
        s['low'].append(bar['low'] * factor)
        s['close'].append(bar['close'] * factor)
        s['volume'].append(bar['volume'] / factor)
        s['raw'].append(bar['close'])
        s['up'].append(bar['limitUp'])
        s['change'].append((bar['close'] / bar['prevClose'] - 1) * 100)
    s['n'] = len(used)
    return s


def indicators(s):
    n = s['n']
    c = s['close']
    ema12 = ewm(c, 2 / 13)
    ema26 = ewm(c, 2 / 27)
    dif = [ema12[at] - ema26[at] for at in range(n)]
    dea = ewm(dif, 2 / 10)
    gain, loss = [0.0] * n, [0.0] * n
    for at in range(1, n):
        delta = c[at] - c[at - 1]
        gain[at] = delta if delta > 0 else 0
        loss[at] = -delta if delta < 0 else 0
    ag, al = ewm(gain, 1 / 14), ewm(loss, 1 / 14)
    rsi = [100 - 100 / (1 + ag[at] / (EPS if al[at] == 0 else al[at])) for at in range(n)]
    k, d = [NAN] * n, [NAN] * n
    for at in range(8, n):
        lo = smin(s['low'], at - 8, at)
        rng = smax(s['high'], at - 8, at) - lo
        before = k[at - 1] if at > 0 else NAN
        if not rng > 0:
            k[at] = before
            d[at] = d[at - 1] if at > 0 else NAN
            continue
        rsv = 100 * (c[at] - lo) / rng
        k[at] = rsv if math.isnan(before) else (1 - 1 / 3) * before + (1 / 3) * rsv
        d[at] = k[at] if math.isnan(d[at - 1]) else (1 - 1 / 3) * d[at - 1] + (1 / 3) * k[at]
    obv = [0.0] * n
    for at in range(1, n):
        v = s['volume'][at]
        obv[at] = obv[at - 1] + (v if c[at] > c[at - 1] else -v if c[at] < c[at - 1] else 0)
    return {'dif': dif, 'dea': dea, 'rsi': rsi, 'k': k, 'd': d, 'obv': obv}


def is_up(s, j):
    return j >= 0 and s['raw'][j] >= s['up'][j] - HALF_TICK


def last_up(s, i, back):
    for at in range(i - 1, max(0, i - back) - 1, -1):
        if is_up(s, at):
            return at
    return -1


# ---- 18 条公式 ----
# 每条：(编号, 默认阈值, warmup, 条件编号, 算法)。算法返回 [(条件, 左, 比较, 右, 种类, 阈值名, 界面上的右)]。

def C(cid, left, op, right, kind='value', param=None, shown=None):
    return (cid, left, op, right, kind, param, shown)


def lim(cid, s, j, op):
    return C(cid, s['raw'][j], op, s['up'][j] - HALF_TICK, shown=s['up'][j])


def f_ma20_slope(s, x, i, p):
    ma = sma(s['close'], i, 20)
    slope = (ma / sma(s['close'], i - 5, 20) - 1) * 100
    band = (s['close'][i] / ma - 1) * 100
    return [C('slope', slope, '>=', p['slopeMin'], param='slopeMin'),
            C('slopeCap', slope, '<=', p['slopeMax'], param='slopeMax'),
            C('above', s['close'][i], '>=', ma, 'price'),
            C('band', band, '<=', p['bandMax'], param='bandMax')]


def f_macd_golden(s, x, i, p):
    # TSP macd_golden.py: golden = (dif > dea) & (previous_dif <= previous_dea); entry &= vol_ratio_5d >= vol_ratio_min
    # DIF、DEA 是价格的差，界面按当天的价位口径写（同价格类读数）。
    return [C('cross', x['dif'][i], '>', x['dea'][i], 'price'),
            C('crossPrev', x['dif'][i - 1], '<=', x['dea'][i - 1], 'price'),
            C('volume', vol_ratio(s, i), '>=', p['volumeRatioMin'], param='volumeRatioMin')]


def f_kdj(s, x, i, p):
    return [C('cross', x['k'][i], '>', x['d'][i]),
            C('crossPrev', x['k'][i - 1], '<=', x['d'][i - 1]),
            C('low', x['d'][i], '<=', p['dMax'], param='dMax')]


def f_boll(s, x, i, p):
    def width(j):
        return 4 * sstd(s['close'], j, 20) / sma(s['close'], j, 20) * 100
    now = width(i)
    return [C('width', now, '<=', p['widthMax'], param='widthMax'),
            C('shrink', now / width(i - 10), '<=', p['shrinkMax'], param='shrinkMax'),
            C('mid', s['close'][i], '>=', sma(s['close'], i, 20), 'price')]


def f_rsi_rebound(s, x, i, p):
    # TSP oversold_reversal.py: rsi_14 < rsi_max; change_pct > min_change / 100; close > ma5
    return [C('rsi', x['rsi'][i], '<', p['rsiMax'], param='rsiMax'),
            C('change', s['change'][i], '>', p['changeMin'], param='changeMin'),
            C('ma5', s['close'][i], '>', sma(s['close'], i, 5), 'price')]


def f_obv(s, x, i, p):
    return [C('obv', x['obv'][i], '>=', smax(x['obv'], i - 59, i - 1), 'volume'),
            C('up', s['change'][i], '>', 0)]


def f_breakout(s, x, i, p):
    # TSP breakout_new_high_60d.py: close > shift(high_60d, 1); change_pct >= min_change_pct / 100; vol_ratio_5d >= vol_ratio_min
    return [C('high', s['close'][i], '>', smax(s['close'], i - 60, i - 1), 'price'),
            C('change', s['change'][i], '>=', p['changeMin'], param='changeMin'),
            C('volume', vol_ratio(s, i), '>=', p['volumeRatioMin'], param='volumeRatioMin')]


def f_turtle(s, x, i, p):
    return [C('high', s['close'][i], '>', smax(s['high'], i - 20, i - 1), 'price')]


def f_volume_surge(s, x, i, p):
    # TSP volume_price_surge.py: (close > ma20) & (shift(close,1) <= shift(ma20,1)); vol_ratio_5d >= vol_ratio_min; close > open
    return [C('cross', s['close'][i], '>', sma(s['close'], i, 20), 'price'),
            C('crossPrev', s['close'][i - 1], '<=', sma(s['close'], i - 1, 20), 'price'),
            C('volume', vol_ratio(s, i), '>=', p['volumeRatioMin'], param='volumeRatioMin'),
            C('bullish', s['close'][i], '>', s['open'][i], 'price')]


def f_limit_pullback(s, x, i, p):
    at = last_up(s, i, p['lookback'])
    days = NAN if at < 0 else i - at
    return [C('recent', days, '<=', p['lookback'], param='lookback'),
            C('gap', days, '>=', p['gapMin'], param='gapMin'),
            C('hold', NAN if at < 0 else smin(s['close'], at + 1, i), '>=', NAN if at < 0 else s['open'][at], 'price'),
            C('bullish', s['close'][i], '>', s['open'][i], 'price')]


def f_shrink_pullback(s, x, i, p):
    # TSP pullback_to_support.py: close > ma20*(1-prox) & close < ma20*(1+prox); vol_ratio_5d < vol_ratio_max; close > ma60; momentum_20d > 0
    ma20 = sma(s['close'], i, 20)
    return [C('nearLow', s['close'][i], '>', ma20 * (1 - p['nearPct'] / 100), 'price', 'nearPct'),
            C('nearHigh', s['close'][i], '<', ma20 * (1 + p['nearPct'] / 100), 'price', 'nearPct'),
            C('volume', vol_ratio(s, i), '<', p['volumeRatioMax'], param='volumeRatioMax'),
            C('ma60', s['close'][i], '>', sma(s['close'], i, 60), 'price'),
            C('momentum', (s['close'][i] / s['close'][i - 20] - 1) * 100, '>', 0)]


def f_first_negative(s, x, i, p):
    return [lim('limit', s, i - 2, '>='),
            C('negative', s['close'][i - 1], '<', s['open'][i - 1], 'price'),
            C('engulf', s['close'][i], '>', s['open'][i - 1], 'price'),
            C('bullish', s['close'][i], '>', s['open'][i], 'price')]


def f_low_first(s, x, i, p):
    return [lim('limit', s, i, '>='),
            lim('first', s, i - 1, '<'),
            C('low', (s['close'][i - 1] / smin(s['close'], i - 60, i - 1) - 1) * 100, '<=', p['lowMax'], param='lowMax')]


def f_broken(s, x, i, p):
    # TSP broken_board_recovery.py: limit_up_locked; vol_ratio_5d >= vol_ratio_min; change_pct > change_pct_min；再加断板天数与断板前连板数
    at = last_up(s, i, p['brokenMax'] + 1)
    streak = 0
    j = at
    while j >= 0 and is_up(s, j):
        streak += 1
        j -= 1
    broken = NAN if at < 0 else i - at - 1
    return [lim('limit', s, i, '>='),
            C('volume', vol_ratio(s, i), '>=', p['volumeRatioMin'], param='volumeRatioMin'),
            C('change', s['change'][i], '>', p['changeMin'], param='changeMin'),
            C('broken', broken, '>=', 1),
            C('brokenCap', broken, '<=', p['brokenMax'], param='brokenMax'),
            C('streak', NAN if at < 0 else streak, '>=', p['streakMin'], param='streakMin')]


def f_oversold(s, x, i, p):
    # TSP oversold_bounce.py: rsi_14 < rsi_max; close > open; vol_ratio_5d >= vol_ratio_min
    return [C('rsi', x['rsi'][i], '<', p['rsiMax'], param='rsiMax'),
            C('bullish', s['close'][i], '>', s['open'][i], 'price'),
            C('volume', vol_ratio(s, i), '>=', p['volumeRatioMin'], param='volumeRatioMin')]


def f_gene(s, x, i, p):
    # TSP active_limit_gene.py: limit_up_count_60d >= min_limit_count; change_pct < max_change_pct / 100; vol_ratio_5d <= vol_ratio_max
    count = sum(1 for j in range(i - 59, i + 1) if is_up(s, j))
    return [C('count', count, '>=', p['countMin'], param='countMin'),
            C('change', s['change'][i], '<', p['changeMax'], param='changeMax'),
            C('volume', vol_ratio(s, i), '<=', p['volumeRatioMax'], param='volumeRatioMax')]


def f_box(s, x, i, p):
    top = smax(s['high'], i - 10, i - 1)
    bottom = smin(s['low'], i - 10, i - 1)
    return [C('range', (top - bottom) / s['close'][i] * 100, '<=', p['rangeMax'], param='rangeMax'),
            C('near', s['close'][i], '>=', top * (1 - p['nearPct'] / 100), 'price', 'nearPct'),
            C('inside', s['close'][i], '<=', top, 'price')]


def f_range_bottom(s, x, i, p):
    top = smax(s['high'], i - 20, i - 1)
    bottom = smin(s['low'], i - 20, i - 1)
    return [C('range', (top - bottom) / s['close'][i] * 100, '<=', p['rangeMax'], param='rangeMax'),
            C('near', s['close'][i], '<=', bottom * (1 + p['nearPct'] / 100), 'price', 'nearPct'),
            C('hold', s['close'][i], '>=', bottom, 'price')]


# 阈值：名 → (默认, 能调的下限, 上限)，同 cn-formulas.ts 的 param(…)；越界的夹回范围。
FORMULAS = [
    ('ma20-slope', {'slopeMin': (1, 0, 10), 'slopeMax': (6, 1, 20), 'bandMax': (5, 1, 20)}, 25, f_ma20_slope),
    ('macd-golden', {'volumeRatioMin': (1.5, 0.5, 5)}, 60, f_macd_golden),
    ('kdj-golden', {'dMax': (30, 10, 50)}, 30, f_kdj),
    ('boll-squeeze', {'widthMax': (10, 3, 30), 'shrinkMax': (0.8, 0.3, 1)}, 30, f_boll),
    ('rsi-rebound', {'rsiMax': (30, 10, 50), 'changeMin': (1, 0, 5)}, 60, f_rsi_rebound),
    ('obv-high', {}, 60, f_obv),
    ('breakout-60d', {'changeMin': (2, 0, 10), 'volumeRatioMin': (1.3, 0.5, 5)}, 70, f_breakout),
    ('turtle-20', {}, 21, f_turtle),
    ('volume-surge', {'volumeRatioMin': (2, 0.5, 10)}, 60, f_volume_surge),
    ('limit-pullback', {'lookback': (10, 3, 30), 'gapMin': (3, 2, 10)}, 15, f_limit_pullback),
    ('shrink-pullback', {'nearPct': (2, 0.5, 5), 'volumeRatioMax': (0.8, 0.2, 1.5)}, 60, f_shrink_pullback),
    ('first-negative', {}, 3, f_first_negative),
    ('low-first-board', {'lowMax': (20, 5, 60)}, 61, f_low_first),
    ('broken-recovery', {'volumeRatioMin': (1.5, 0.5, 5), 'changeMin': (3, 1, 10), 'brokenMax': (2, 1, 5),
                         'streakMin': (2, 1, 5)}, 60, f_broken),
    ('oversold-bounce', {'rsiMax': (30, 10, 50), 'volumeRatioMin': (1.2, 0.5, 5)}, 60, f_oversold),
    ('limit-gene', {'countMin': (3, 1, 10), 'changeMax': (7, 3, 15), 'volumeRatioMax': (1.2, 0.5, 3)}, 70, f_gene),
    ('box-ready', {'rangeMax': (8, 3, 20), 'nearPct': (2, 0.5, 5)}, 20, f_box),
    ('range-bottom', {'rangeMax': (15, 5, 40), 'nearPct': (2, 0.5, 5)}, 30, f_range_bottom),
]
CONDITIONS = {
    'ma20-slope': ['slope', 'slopeCap', 'above', 'band'],
    'macd-golden': ['cross', 'crossPrev', 'volume'],
    'kdj-golden': ['cross', 'crossPrev', 'low'],
    'boll-squeeze': ['width', 'shrink', 'mid'],
    'rsi-rebound': ['rsi', 'change', 'ma5'],
    'obv-high': ['obv', 'up'],
    'breakout-60d': ['high', 'change', 'volume'],
    'turtle-20': ['high'],
    'volume-surge': ['cross', 'crossPrev', 'volume', 'bullish'],
    'limit-pullback': ['recent', 'gap', 'hold', 'bullish'],
    'shrink-pullback': ['nearLow', 'nearHigh', 'volume', 'ma60', 'momentum'],
    'first-negative': ['limit', 'negative', 'engulf', 'bullish'],
    'low-first-board': ['limit', 'first', 'low'],
    'broken-recovery': ['limit', 'volume', 'change', 'broken', 'brokenCap', 'streak'],
    'oversold-bounce': ['rsi', 'bullish', 'volume'],
    'limit-gene': ['count', 'change', 'volume'],
    'box-ready': ['range', 'near', 'inside'],
    'range-bottom': ['range', 'near', 'hold'],
}


def tidy(v):
    if v is None or not math.isfinite(v):
        return None
    return math.floor(v * 1e4 + 0.5) / 1e4


def compare(a, op, b):
    return a > b if op == '>' else a >= b if op == '>=' else a < b if op == '<' else a <= b


def params_of(fid, table, settings):
    given = (settings or {}).get(fid) or {}
    out = {}
    for key, (default, lo, hi) in table.items():
        value = given.get(key)
        ok = isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
        out[key] = min(hi, max(lo, value)) if ok else default
    return out


def evaluate(fid, defaults, warmup, fn, s, x, i, settings):
    if i + 1 < warmup:
        return {'id': fid, 'hit': None,
                'conditions': [{'id': c, 'left': None, 'op': '>=', 'right': None, 'pass': None} for c in CONDITIONS[fid]]}
    p = params_of(fid, defaults, settings)
    factor = s['factor'][i]

    def scale(v, kind):
        return v / factor if kind == 'price' else v * factor if kind == 'volume' else v

    conditions = []
    for cid, left, op, right, kind, param, shown in fn(s, x, i, p):
        ok = math.isfinite(left) and math.isfinite(right) and compare(left, op, right)
        item = {'id': cid, 'left': tidy(scale(left, kind)), 'op': op,
                'right': tidy(scale(shown if shown is not None else right, kind)), 'pass': ok}
        if param:
            item['param'] = param
        conditions.append(item)
    return {'id': fid, 'hit': all(c['pass'] for c in conditions), 'conditions': conditions}


def scan(bars, end=None, settings=None, dates=None):
    # 每个要看的日子用它所在的段：它以前（含它）最后一根不能算的日线之后、到它为止（#2738：批量与单独回放逐位相同）。
    kept = bars if end is None else [b for b in bars if b['date'] <= end]
    if not kept:
        return []
    starts, start = [], 0
    for at, bar in enumerate(kept):
        if not valid(bar):
            start = at + 1
        starts.append(start)
    index = {b['date']: at for at, b in enumerate(kept)}
    wanted = dates if dates is not None else [kept[-1]['date']]
    out = []
    for d in wanted:
        at = index.get(d)
        if at is None or not valid(kept[at]):
            continue
        s = series_of(kept[starts[at]:at + 1])
        x = indicators(s)
        i = at - starts[at]
        out.append({'date': d, 'results': [evaluate(fid, dft, w, fn, s, x, i, settings) for fid, dft, w, fn in FORMULAS]})
    return out


def main():
    vectors = []

    def add(name, bars, options):
        # 日线写成一行一根的数组 [日期, 开, 高, 低, 收, 昨收, 量, 涨停价, 跌停价]，文件小一些（测试里还原成对象）。
        rows = [[b['date'], b['open'], b['high'], b['low'], b['close'], b['prevClose'], b['volume'], b['limitUp'], b['limitDown']]
                for b in bars]
        vectors.append({'name': name, 'bars': rows, 'options': options,
                        'expected': scan(bars, options.get('end'), options.get('settings'), options.get('dates'))})

    def last(bars, count):
        return [b['date'] for b in bars[-count:]]

    # 随机游走：每只取最后 4 个交易日，再给每条公式挑一天它命中的（从这几只的近 60 日里找第一个），命中与不命中都有，文件又不太大。
    walks = [make_bars(seed * 7919, 130, limit_rate=0.04 + seed * 0.01) for seed in range(1, 7)]
    picked = [set(b['date'] for b in bars[-4:]) for bars in walks]
    for fid, *_ in FORMULAS:
        found = False
        for at, bars in enumerate(walks):
            for day in scan(bars, dates=[b['date'] for b in bars[-60:]]):
                if any(r['id'] == fid and r['hit'] for r in day['results']):
                    picked[at].add(day['date'])
                    found = True
                    break
            if found:
                break
    for at, bars in enumerate(walks):
        add(f'随机游走 {at + 1}（主板 10%）', bars, {'dates': sorted(picked[at])})
    # 20cm 的创业板、5% 的 ST。
    bars = make_bars(4242, 120, price=33.3, pct=0.2, limit_rate=0.05)
    add('创业板 20%', bars, {'dates': last(bars, 4)})
    bars = make_bars(5151, 120, price=2.15, pct=0.05, limit_rate=0.08)
    add('ST 5%（低价）', bars, {'dates': last(bars, 4)})
    # 超卖：连跌 12 天后一根大阳（RSI 超卖回升、超跌反弹）。
    bars = make_bars(777, 116, crash_from=100, limit_rate=0.0, script={112: 0.065, 113: 0.02, 114: 0.04, 115: 0.03})
    add('连跌后反弹', bars, {'dates': last(bars, 6)})
    # 断板反包：两连板、断一天、再封板放量。
    bars = make_bars(2468, 110, limit_rate=0.0, script={104: 'U', 105: 'U', 106: -0.03, 107: 'U', 108: -0.02, 109: 0.01})
    add('两连板断一天再封板', bars, {'dates': last(bars, 6)})
    # 新股：头 5 天不设涨跌幅，从第 6 天起算；第 60 天前后不够根数的公式是 null。
    bars = make_bars(8080, 75, new_days=5, limit_rate=0.06)
    add('新股上市头 5 天不算', bars, {'dates': [bars[at]['date'] for at in (58, 60, 64, 66, 70)]})
    # 除权：第 100 天 10 送 5，昨收是除权参考价；量比与均线不被当成暴跌放量。
    bars = make_bars(9090, 108, ex_day=100, limit_rate=0.05)
    add('10 送 5 除权', bars, {'dates': [b['date'] for b in bars[99:103]]})
    # 回放（PIT）：end 截在中间，结果跟把日线截到那天再算一样；end 之后的日子不出。
    bars = make_bars(3131, 130, limit_rate=0.07)
    add('回放：截在第 110 天', bars, {'end': bars[109]['date'], 'dates': [b['date'] for b in bars[107:112]]})
    # 本机改过的阈值（含越界夹回、不认识的阈值名不管）。
    bars = make_bars(6262, 120, limit_rate=0.06)
    add('改过的阈值', bars, {'settings': {'macd-golden': {'volumeRatioMin': 0.5}, 'box-ready': {'rangeMax': 20, 'nearPct': 5},
                                         'limit-gene': {'countMin': 2}, 'range-bottom': {'rangeMax': 99}, 'turtle-20': {'x': 1}},
                          'dates': last(bars, 5)})
    # 中间夹一根坏数据（第 100 天开盘是 0）：它之前的日子照常算，它本身没有结果，它之后从第 101 天重新起算（#2738）。
    bars = make_bars(4646, 120, limit_rate=0.06)
    bars[100] = dict(bars[100], open=0.0)
    add('中间一根坏数据', bars, {'dates': [bars[at]['date'] for at in (97, 99, 100, 101, 119)]})
    # 日线不够：只有 10 根，大多数公式判不了。
    bars = make_bars(1212, 10)
    add('只有 10 根日线', bars, {})

    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(vectors, f, ensure_ascii=False, separators=(',', ':'))
        f.write('\n')

    hits = {fid: [0, 0, 0] for fid, *_ in FORMULAS}
    for v in vectors:
        for day in v['expected']:
            for r in day['results']:
                hits[r['id']][0 if r['hit'] is True else 1 if r['hit'] is False else 2] += 1
    for fid, (t, f, n) in hits.items():
        print(f'{fid:18s} hit {t:4d}  miss {f:5d}  null {n:4d}')


if __name__ == '__main__':
    main()
