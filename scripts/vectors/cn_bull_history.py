# SPDX-License-Identifier: AGPL-3.0-only
"""近一年牛股（#2724）的金样例：按票里的口径独立算一遍，写 packages/market/src/cn-bull-history.vectors.json，TS 实现（cn-bull-history.ts）要逐项对上。
这份不引 TS 的任何代码：涨跌幅、ST、上市初期、涨停价取整都在这里照规则重写（规则表 packages/market/src/rules-cn.ts 与 rules.ts 的 limitPrices；
交叉核对 tick-stock-panel 的 backend/app/price_limits.py，MIT，提交 51f0929，2026-12-06 读）。
取整照 JS：Math.round(x) = floor(x + 0.5)；连乘照从早到晚的次序，浮点结果与 TS 逐位相同。
用法：python3 scripts/vectors/cn_bull_history.py（在仓库根目录跑）。"""
import json
import math
from datetime import date, timedelta

OUT = 'packages/market/src/cn-bull-history.vectors.json'

# 2026 年休市日（上证公告〔2025〕45号、〔2026〕22号；同 rules-cn.ts）：上市初期按交易日数要用。
HOLIDAYS = set()
for a, b in [('2026-01-01', '2026-01-03'), ('2026-02-15', '2026-02-23'), ('2026-04-04', '2026-04-06'),
             ('2026-05-01', '2026-05-05'), ('2026-06-19', '2026-06-21'), ('2026-09-25', '2026-09-27'),
             ('2026-10-01', '2026-10-07')]:
    d = date.fromisoformat(a)
    while d <= date.fromisoformat(b):
        HOLIDAYS.add(d.isoformat())
        d += timedelta(days=1)


def trading(d):
    return d.weekday() < 5 and d.isoformat() not in HOLIDAYS


def calendar(start, count):
    out, d = [], date.fromisoformat(start)
    while len(out) < count:
        if trading(d):
            out.append(d.isoformat())
        d += timedelta(days=1)
    return out


def jround(x, digits):
    return math.floor(x * 10 ** digits + 0.5) / 10 ** digits


def board(ref):
    code, venue = ref.split('.')
    if venue == 'XSHG' and code[:3] in ('600', '601', '603', '605'):
        return 'main'
    if venue == 'XSHG' and code[:3] in ('688', '689'):
        return 'star'
    if venue == 'XSHE' and 1 <= int(code) <= 4999:
        return 'main'
    if venue == 'XSHE' and 300000 <= int(code) <= 309799:
        return 'chinext'
    if venue == 'BJSE' and code.startswith('920'):
        return 'bse'
    return None


def is_st(name):
    text = name.strip().upper()
    return text.startswith('*ST') or text.startswith('ST')


def limit_percent(ref, name, day):
    b = board(ref)
    if b in ('chinext', 'star'):
        return 20
    if b == 'bse':
        return 30
    if is_st(name) and day < '2026-07-06':
        return 5
    return 10


def no_limit_days(ref):
    return 1 if board(ref) == 'bse' else 5


def trading_days_between(a, b):
    d, n = date.fromisoformat(a), 0
    while d <= date.fromisoformat(b):
        n += trading(d)
        d += timedelta(days=1)
    return n


def limit_up_price(prev, percent):
    ticks = math.floor(prev / 0.01 + 0.5)
    scaled = math.floor(percent * 10 + 0.5)
    up = max(ticks + 1, math.floor((ticks * (1000 + scaled) + 500) / 1000))
    return up / 100


def compute(case):
    cal = case['calendar']
    opts = case['options']
    n = opts['window']
    stored = [False] * len(cal)
    pos = {d: i for i, d in enumerate(cal)}
    stocks = {}
    for day in case['days']:
        i = pos[day['date']]
        stored[i] = True
        for ref, name, _o, _h, _l, close, prev in day['rows']:
            if board(ref) is None:
                continue
            s = stocks.setdefault(ref, {'close': [None] * len(cal), 'prev': [None] * len(cal), 'name': [None] * len(cal)})
            s['close'][i], s['prev'][i], s['name'][i] = close, prev, name
    end = max((i for i in range(len(cal)) if stored[i] and cal[i] <= opts['end']), default=-1)
    head = stored.index(True) if True in stored else -1
    if end < 0 or head < 0 or head > end:
        return {'archiveFrom': None, 'archiveDays': 0, 'endDate': None, 'rows': []}
    picks = []
    for ref in sorted(stocks):
        s = stocks[ref]
        if board(ref) == 'bse' and not opts.get('includeBse'):
            continue
        listed = (opts.get('listedOn') or {}).get(ref)
        if listed is None:
            first = next((i for i, c in enumerate(s['close']) if c is not None and c > 0), -1)
            listed = cal[first] if first > head else None
        blocked = set()
        if listed is not None:
            for i, d in enumerate(cal):
                if d >= listed and trading_days_between(listed, d) <= no_limit_days(ref):
                    blocked.add(i)

        def ok(i):
            c, p, nm = s['close'][i], s['prev'][i], s['name'][i]
            return stored[i] and c is not None and p is not None and c > 0 and p > 0 and not is_st(nm) and i not in blocked

        best = None
        for start in range(0, end - n + 2):
            if not all(ok(i) for i in range(start, start + n)):
                continue
            product = 1.0
            for i in range(start, start + n):
                product *= s['close'][i] / s['prev'][i]
            percent = (product - 1) * 100
            key = math.floor(percent * 1e4 + 0.5)
            if best is None or key > best[0]:
                best = (key, start, percent)
        if best:
            picks.append((best[0], best[1], ref, best[2], listed))
    picks.sort(key=lambda p: (-p[0], p[1], p[2]))
    if opts.get('limit') is not None:
        picks = picks[:opts['limit']]
    reasons = opts.get('reasons') or {'from': None, 'days': {}}
    rows = []
    for rank, (_key, start, ref, percent, _listed) in enumerate(picks, 1):
        s = stocks[ref]
        stop = start + n - 1
        cum, path, mask, dates, run, streak = 1.0, [], '', [], 0, 0
        for i in range(start, stop + 1):
            cum *= s['close'][i] / s['prev'][i]
            path.append(jround((cum - 1) * 100, 2))
            up = s['close'][i] >= limit_up_price(s['prev'][i], limit_percent(ref, s['name'][i], cal[i])) - 0.005
            mask += '1' if up else '0'
            if up:
                dates.append(cal[i])
            run = run + 1 if up else 0
            streak = max(streak, run)
        level, peak, peak_at, last, gap = 1.0, -math.inf, -1, start, None
        for i in range(start, end + 1):
            if not stored[i]:
                gap = i
                break
            if s['close'][i] is None:
                continue
            level *= s['close'][i] / s['prev'][i]
            if level > peak:
                peak, peak_at = level, i
            last = i
        name = next(s['name'][i] for i in range(end, last - 1, -1) if s['name'][i] is not None)
        # 涨停原因：出现最多的，一样多取先出现的。
        counts = {}
        for d in dates:
            r = (reasons['days'].get(d) or {}).get(ref)
            if r:
                counts[r] = counts.get(r, 0) + 1
        if not dates:
            reason, state = None, 'none'
        elif counts:
            most = max(counts.values())
            reason, state = next(r for r in counts if counts[r] == most), 'found'
        else:
            early = reasons['from'] is None or any(d < reasons['from'] for d in dates)
            reason, state = None, 'early' if early else 'missing'
        rows.append({
            'rank': rank, 'symbol': ref, 'name': name, 'board': board(ref), 'changePercent': jround(percent, 2),
            'startDate': cal[start], 'endDate': cal[stop], 'launchPrice': s['prev'][start], 'limitUpDays': len(dates),
            'maxStreak': streak, 'path': path, 'limitDays': mask,
            'peakDate': None if gap is not None else cal[peak_at],
            'peakPercent': None if gap is not None else jround((peak - 1) * 100, 2),
            'drawdownPercent': None if gap is not None else jround((level / peak - 1) * 100, 2),
            'lastClose': s['close'][last], 'lastDate': cal[last], 'gapDate': None if gap is None else cal[gap],
            'reason': reason, 'reasonState': state,
        })
    return {'archiveFrom': cal[head], 'archiveDays': sum(stored[: end + 1]), 'endDate': cal[end], 'rows': rows}


# ---- 造数：每只票给逐日的走法，按交易所口径排出 [代码, 简称, 开, 高, 低, 收, 昨收] ----
# 走法里每天一项：数是日涨幅（0.03 = +3%），'U' 是收在涨停价，None 是这天停牌（没有行情），('X', 比例, 涨幅) 是除权日（昨收 = 前收 × 比例）。

def series(ref, start_price, moves, names, cal):
    rows, prev = {}, start_price
    for i, move in enumerate(moves):
        if move is None:
            continue
        name = names(i) if callable(names) else names
        ref_prev = prev
        if isinstance(move, tuple):
            ref_prev = round(prev * move[1], 2)
            move = move[2]
        if move == 'U':
            close = limit_up_price(ref_prev, limit_percent(ref, name, cal[i]))
        else:
            close = round(ref_prev * (1 + move), 2)
        rows[i] = [ref, name, ref_prev, max(close, ref_prev), min(close, ref_prev), close, ref_prev]
        prev = close
    return rows


def days_of(cal, stocks, missing=()):
    out = []
    for i, d in enumerate(cal):
        if i in missing:
            continue
        out.append({'date': d, 'rows': [s[i] for s in stocks if i in s]})
    return out


def flat(count, step=0.0):
    return [step] * count


CAL = calendar('2026-03-02', 22)  # 2026-03-02 到 2026-03-31，三月没有休市日
cases = []

# 1. 除权日、跨板块涨停（主板 10%、创业板 20%）、并列（两只走法一样：起点相同按代码；另一只一样大但起点晚排后面）
a = series('600001.XSHG', 10.0, flat(4, 0.01) + ['U', 'U', 'U'] + flat(15, -0.02), '模拟甲', CAL)
b = series('600002.XSHG', 20.0, flat(9, 0.0) + [('X', 0.5, 0.05), 0.05, 0.05] + flat(10, -0.01), '模拟除权', CAL)
c = series('300001.XSHE', 9.87, flat(2, 0.0) + ['U', 'U', 0.03] + flat(17, 0.0), '模拟创业', CAL)
t1 = series('000003.XSHE', 5.0, flat(10, 0.0) + [0.04, 0.04, 0.04] + flat(9, 0.0), '并列乙', CAL)
t2 = series('600005.XSHG', 5.0, flat(10, 0.0) + [0.04, 0.04, 0.04] + flat(9, 0.0), '并列甲', CAL)
t3 = series('000004.XSHE', 5.0, flat(15, 0.0) + [0.04, 0.04, 0.04] + flat(4, 0.0), '并列晚', CAL)
cases.append({'name': '除权日不算大跌、主板与创业板涨停、并列按起点再按代码',
              'calendar': CAL, 'days': days_of(CAL, [a, b, c, t1, t2, t3]),
              'options': {'end': CAL[-1], 'window': 3}})

# 2. 缺一天：存档第 8 天整天没有（跨它的窗口不算，见顶接不上写 gapDate）；另一只第 12 天停牌（跨它的窗口不算；见顶从窗口一路连乘，跳过停牌日照样接上，见顶落在复牌后）
g1 = series('600011.XSHG', 10.0, flat(5, 0.0) + [0.06, 0.06, 0.06] + flat(14, 0.01), '缺档前', CAL)
g2 = series('600012.XSHG', 10.0, flat(9, 0.0) + [0.09, 0.09, 0.09, None, 0.05, 0.05] + flat(7, -0.01), '停牌股', CAL)
g3 = series('600013.XSHG', 10.0, flat(6, 0.0) + [0.07, 0.07, 0.07, 0.07] + flat(12, 0.0), '跨缺档', CAL)
cases.append({'name': '缺一天：整天没存档与个股停牌都不跳过、不插值',
              'calendar': CAL, 'days': days_of(CAL, [g1, g2, g3], missing={8}),
              'options': {'end': CAL[-1], 'window': 3}})

# 3. ST 当日改名：第 9 到 15 天是 *ST（含这些天的窗口不算），第 16 天摘帽改名；另一只一直是 ST（整只不进榜）；回放到第 12 天时名字是那天的
names_st = lambda i: '*ST乙' if 9 <= i <= 15 else ('乙股份' if i > 15 else '乙')
s1 = series('600021.XSHG', 4.0, flat(3, 0.0) + [0.03, 0.03, 0.03] + flat(3, 0.0) + ['U', 'U', 'U', 'U'] + flat(3, 0.0) + [0.02, 0.02, 0.02] + flat(3, 0.0), names_st, CAL)
s2 = series('600022.XSHG', 3.0, ['U'] * 22, 'ST丙', CAL)
for end in (CAL[-1], CAL[12]):
    cases.append({'name': f'ST 按那一天的简称认（终点 {end}）',
                  'calendar': CAL, 'days': days_of(CAL, [s1, s2]),
                  'options': {'end': end, 'window': 3}})

# 4. 北交所：默认不算；开了按 30% 认涨停
bj = series('920001.BJSE', 12.0, flat(5, 0.0) + ['U', 'U'] + flat(15, 0.0), '模拟北证', CAL)
m4 = series('600031.XSHG', 12.0, flat(5, 0.0) + [0.05, 0.05] + flat(15, 0.0), '模拟主板', CAL)
for include in (False, True):
    cases.append({'name': f'北交所{"开" if include else "默认排除"}',
                  'calendar': CAL, 'days': days_of(CAL, [bj, m4]),
                  'options': {'end': CAL[-1], 'window': 2, 'includeBse': include}})

# 5. 新股：第 4 天才在存档里出现（上市头 5 个交易日不设涨跌幅，含它们的窗口不算）；另一只给了上市日（早于存档头），存档头 3 天还在不设涨跌幅的期内
n1 = series('301001.XSHE', 30.0, [None] * 4 + [1.5, 0.4, 0.3, 0.2, 0.1] + ['U', 'U', 0.05] + flat(10, -0.03), '模拟新股', CAL)
n2 = series('603001.XSHG', 20.0, [0.8, 0.5, 0.3] + flat(5, 0.0) + [0.05, 0.05, 0.05] + flat(11, 0.0), '模拟次新', CAL)
cases.append({'name': '新股上市前 5 个交易日：存档里认的与品种主表给的',
              'calendar': CAL, 'days': days_of(CAL, [n1, n2]),
              'options': {'end': CAL[-1], 'window': 3, 'listedOn': {'603001.XSHG': '2026-02-26'}}})

# 6. 窗口恰在存档头尾；回放日不是存了档的日子（落到它之前的那天）
h1 = series('600041.XSHG', 8.0, ['U', 'U', 'U'] + flat(19, -0.01), '头上涨', CAL)
h2 = series('600042.XSHG', 8.0, flat(19, 0.0) + [0.09, 0.09, 0.09], '尾上涨', CAL)
cases.append({'name': '最大窗口恰在存档头与尾', 'calendar': CAL, 'days': days_of(CAL, [h1, h2]),
              'options': {'end': CAL[-1], 'window': 3}})
cases.append({'name': '回放：终点那天没存档时落到前一个存了档的日子，见顶与回撤也截在那天',
              'calendar': CAL, 'days': days_of(CAL, [h1, h2], missing={20}),
              'options': {'end': CAL[20], 'window': 3}})

# 7. 涨停原因：早于存档、出现最多、一样多取先出现的、存档里没有这只票；前几只（limit）
r1 = series('600051.XSHG', 10.0, flat(4, 0.0) + ['U', 'U', 0.01] + flat(15, 0.0), '早原因', CAL)
r2 = series('600052.XSHG', 10.0, flat(11, 0.0) + ['U', 'U', 'U', 0.0] + flat(7, 0.0), '多原因', CAL)
r3 = series('600053.XSHG', 10.0, flat(14, 0.0) + ['U', 'U', 0.0] + flat(5, 0.0), '平原因', CAL)
r4 = series('600054.XSHG', 10.0, flat(17, 0.0) + ['U', 0.0, 0.0] + flat(2, 0.0), '无原因', CAL)
r5 = series('600055.XSHG', 10.0, flat(17, 0.0) + [0.01, 0.01, 0.01] + flat(2, 0.0), '没涨停', CAL)
reasons = {'from': CAL[10], 'days': {
    CAL[11]: {'600052.XSHG': '算力+液冷'}, CAL[12]: {'600052.XSHG': '机器人'}, CAL[13]: {'600052.XSHG': '算力+液冷'},
    CAL[14]: {'600053.XSHG': '固态电池'}, CAL[15]: {'600053.XSHG': '锂电'}, CAL[17]: {'600099.XSHG': '别的票'},
}}
cases.append({'name': '上涨原因：早于存档、出现最多、并列取先出现的、存档里没有、没涨停',
              'calendar': CAL, 'days': days_of(CAL, [r1, r2, r3, r4, r5]),
              'options': {'end': CAL[-1], 'window': 3, 'reasons': reasons}})
cases.append({'name': '前几只：只给涨幅最大的 2 只', 'calendar': CAL, 'days': days_of(CAL, [r1, r2, r3, r4, r5]),
              'options': {'end': CAL[-1], 'window': 3, 'limit': 2, 'reasons': reasons}})

# 8. 10 日窗口（真实的最短一档）
w = series('605001.XSHG', 6.0, flat(3, 0.0) + ['U'] * 4 + [0.02, -0.03, 0.04, 0.05, 'U', 0.01] + flat(8, -0.02), '十日牛', CAL)
cases.append({'name': '10 日窗口', 'calendar': CAL, 'days': days_of(CAL, [w, a]), 'options': {'end': CAL[-1], 'window': 10}})

# 9. 并列看到 0.0001%：两只票三天的日涨幅一样、次序不同，浮点连乘差最后一位；按 4 位小数算并列，起点一样按代码，不让浮点误差定名次
def tie_pair():
    pairs = [(c, p) for p in (10.0, 12.0, 13.0, 17.0, 19.0, 23.0) for c in (10.3, 11.1, 12.7, 13.9, 15.1, 17.3, 19.9, 21.7)]
    for x in pairs:
        for y in pairs:
            for z in pairs:
                one = (x[0] / x[1]) * (y[0] / y[1]) * (z[0] / z[1])
                two = (z[0] / z[1]) * (x[0] / x[1]) * (y[0] / y[1])
                if one < two:
                    return (x, y, z), (z, x, y)
    raise SystemExit('没找到浮点差一位的组合')


low, high = tie_pair()
def crafted(ref, name, moves):
    rows = {}
    for i in range(len(CAL)):
        close, prev = moves[i - 5] if 5 <= i < 8 else (10.0, 10.0)
        rows[i] = [ref, name, prev, max(close, prev), min(close, prev), close, prev]
    return rows
cases.append({'name': '并列看到 0.0001%：浮点连乘差最后一位也算并列，按代码排', 'calendar': CAL,
              'days': days_of(CAL, [crafted('600061.XSHG', '浮点低', low), crafted('600062.XSHG', '浮点高', high)]),
              'options': {'end': CAL[-1], 'window': 3}})

for case in cases:
    case['expected'] = compute(case)
with open(OUT, 'w', encoding='utf-8') as f:
    json.dump(cases, f, ensure_ascii=False, indent=1)
    f.write('\n')
print(f'{len(cases)} cases -> {OUT}')
