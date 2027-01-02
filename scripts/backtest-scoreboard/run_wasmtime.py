# SPDX-License-Identifier: AGPL-3.0-only
"""Execute the backtest alignment scoreboard against packages/pine-wasm/wasm/pine.wasm via wasmtime."""

import argparse
import datetime
import json
import subprocess
import math
import pathlib
import statistics
import struct
import sys
import time
import wasmtime

REPO = pathlib.Path(__file__).resolve().parents[2]
REPO_ROOT = REPO
WASM_PATH = REPO / 'packages/pine-wasm/wasm/pine.wasm'
SUITE_DIR = REPO / 'scripts/backtest-scoreboard'
DOC_PATH = REPO / 'docs/parity/backtest-scoreboard.md'
FAILURES_DIR = REPO / 'docs/parity/backtest-failures'
TRIALS_JSONL = REPO / 'docs/parity/backtest-trials.jsonl'
TRIALS_SUMMARY_MD = REPO / 'docs/parity/backtest-trials-summary.md'
CORPUS_JSON = REPO / 'docs/parity/backtest-real-corpus.json'

SUITE_ORDER = ('tradingview', 'mt5', 'vectorbt-pro')
STATUS_ORDER = ('绿', '红', '待核对', '未验', '不做')
FAILURE_CATEGORIES = ('规则理解错', '引擎没写', '界面没接', '资料没写清')
IGNORED_WARNING_CODES = {'PINE7001', 'PINE7003', 'PINE7005'}


class PineWasmRunner:
    def __init__(self, wasm_path: pathlib.Path) -> None:
        self.engine = wasmtime.Engine()
        self.module = wasmtime.Module.from_file(self.engine, str(wasm_path))
        self.store = wasmtime.Store(self.engine)
        linker = wasmtime.Linker(self.engine)
        t_start = time.perf_counter()

        def now_ms() -> float:
            return (time.perf_counter() - t_start) * 1000.0

        def epoch_ms() -> float:
            return time.time() * 1000.0

        linker.define_func('katana', 'now_ms', wasmtime.FuncType([], [wasmtime.ValType.f64()]), now_ms)
        linker.define_func('katana', 'epoch_ms', wasmtime.FuncType([], [wasmtime.ValType.f64()]), epoch_ms)
        self.instance = linker.instantiate(self.store, self.module)
        self.exports = self.instance.exports(self.store)
        if '_initialize' in self.exports:
            self.exports['_initialize'](self.store)
        self.memory = self.exports['memory']
        self.alloc = self.exports['pine_alloc']
        self.free = self.exports['pine_free']
        self.free_result = self.exports['pine_free_result']
        self.pine_run = self.exports['pine_run']

    def _put_bytes(self, data: bytes) -> int:
        ptr = self.alloc(self.store, len(data))
        if data:
            self.memory.write(self.store, data, ptr)
        return ptr

    def _take_json(self, result_ptr: int) -> dict:
        raw_len = self.memory.read(self.store, result_ptr, result_ptr + 4)
        length = struct.unpack('<I', raw_len)[0]
        raw = self.memory.read(self.store, result_ptr + 4, result_ptr + 4 + length)
        self.free_result(self.store, result_ptr)
        return json.loads(raw.decode('utf-8'))

    def run(
        self,
        source: str,
        bars: list,
        interval_ms: int = 86400000,
        ticker: str = 'TEST',
        tick: float = 0.01,
        inputs: dict | None = None,
        logs: bool = False,
    ) -> dict:
        src_b = source.encode('utf-8')
        tkr_b = ticker.encode('utf-8')
        inp_b = json.dumps(inputs or {}).encode('utf-8')
        ser_b = b'[]'
        ins_b = b''

        src_p = self._put_bytes(src_b)
        tkr_p = self._put_bytes(tkr_b)
        inp_p = self._put_bytes(inp_b)
        ser_p = self._put_bytes(ser_b)
        ins_p = self._put_bytes(ins_b)

        flat = [float(x) for bar in bars for x in bar]
        values = len(flat)
        bars_len = values * 8 + 8
        bars_p = self.alloc(self.store, bars_len)
        aligned = (bars_p + 7) & ~7
        if flat:
            buf = struct.pack(f'<{values}d', *flat)
            self.memory.write(self.store, buf, aligned)

        try:
            res_p = self.pine_run(
                self.store,
                src_p,
                len(src_b),
                tkr_p,
                len(tkr_b),
                aligned,
                values,
                float(interval_ms),
                float(tick),
                inp_p,
                len(inp_b),
                ser_p,
                len(ser_b),
                0,
                ins_p,
                len(ins_b),
                0,
                1 if logs else 0,
            )
            return self._take_json(res_p)
        finally:
            self.free(self.store, src_p, len(src_b))
            self.free(self.store, tkr_p, len(tkr_b))
            self.free(self.store, inp_p, len(inp_b))
            self.free(self.store, ser_p, len(ser_b))
            self.free(self.store, ins_p, len(ins_b))
            self.free(self.store, bars_p, bars_len)


def approx_eq(actual, expected, tol=1e-6) -> bool:
    if isinstance(expected, str):
        return actual == expected
    if isinstance(expected, bool):
        return actual is expected
    if actual is None or not isinstance(actual, (int, float)):
        return False
    return math.isfinite(actual) and abs(float(actual) - float(expected)) <= tol


def get_plot(result: dict, title: str):
    for p in result.get('plots', []):
        if p.get('title') == title:
            return p.get('values', [])
    return None


def eval_check(result: dict, check: dict) -> tuple[bool, str]:
    kind = check['kind']
    strat = result.get('strategy') or {}
    trades = strat.get('trades') or []
    closed_n = int(strat.get('closed', 0))
    open_n = len(trades) - closed_n

    if kind == 'plot_last':
        vals = get_plot(result, check['title'])
        actual = vals[-1] if vals else None
        ok = approx_eq(actual, check['expected'], check.get('tol', 1e-6))
        return ok, f"plot({check['title']})[-1]={actual} (expected {check['expected']})"
    if kind == 'plot_at':
        vals = get_plot(result, check['title'])
        idx = check['bar']
        actual = vals[idx] if vals and idx < len(vals) else None
        ok = approx_eq(actual, check['expected'], check.get('tol', 1e-6))
        return ok, f"plot({check['title']})[{idx}]={actual} (expected {check['expected']})"
    if kind == 'plot_last_not_null':
        vals = get_plot(result, check['title'])
        actual = vals[-1] if vals else None
        ok = actual is not None
        return ok, f"plot({check['title']})[-1]={actual} (expected non-null)"
    if kind == 'closed_count':
        ok = closed_n == check['expected']
        return ok, f"closed={closed_n} (expected {check['expected']})"
    if kind == 'closed_count_min':
        ok = closed_n >= check['expected']
        return ok, f"closed={closed_n} (expected >= {check['expected']})"
    if kind == 'open_count':
        ok = open_n == check['expected']
        return ok, f"open={open_n} (expected {check['expected']})"
    if kind == 'trade_field':
        idx = check['index']
        field = check['field']
        actual = trades[idx].get(field) if idx < len(trades) else None
        ok = approx_eq(actual, check['expected'], check.get('tol', 1e-6))
        return ok, f"trades[{idx}].{field}={actual!r} (expected {check['expected']!r})"
    if kind == 'equity_last':
        eq = strat.get('equity') or []
        actual = eq[-1] if eq else None
        ok = approx_eq(actual, check['expected'], check.get('tol', 1e-6))
        return ok, f"equity[-1]={actual} (expected {check['expected']})"
    if kind == 'rejected_count':
        actual = len(strat.get('rejected') or [])
        ok = actual == check['expected']
        return ok, f"rejected={actual} (expected {check['expected']})"
    if kind == 'ruined':
        actual = strat.get('ruin') is not None
        ok = actual is check['expected']
        return ok, f"ruined={actual} (expected {check['expected']})"
    return False, f'unknown check kind: {kind}'


def make_synthetic_bars(count: int) -> list:
    t0 = 1704067200000
    hour = 3600000
    bars = []
    price = 100.0
    for i in range(count):
        drift = math.sin(i / 37.0) * 1.4 + math.cos(i / 113.0) * 0.8
        o = price
        c = max(10.0, o + drift)
        h = max(o, c) + 0.6 + abs(drift) * 0.3
        l = max(1.0, min(o, c) - 0.6 - abs(drift) * 0.3)
        bars.append([t0 + i * hour, round(o, 4), round(h, 4), round(l, 4), round(c, 4), 1000.0])
        price = c
    return bars


BENCH_PINE = """//@version=6
strategy("BenchSMA", initial_capital=100000, default_qty_type=strategy.percent_of_equity, default_qty_value=50, commission_type=strategy.commission.percent, commission_value=0.05)
fastLen = input.int(10, "fast")
slowLen = input.int(30, "slow")
f = ta.sma(close, fastLen)
s = ta.sma(close, slowLen)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.close("L")
"""


def run_speed_bench(runner: PineWasmRunner, case: dict, skip_bench: bool) -> dict:
    if skip_bench:
        return {
            'can_run': ('未验', '已传 --no-bench 跳过速度基准'),
            'accurate': ('未验', '已传 --no-bench 跳过'),
            'ui': (case['ui']['status'], case['ui']['note']),
            'fast': ('未验', '已传 --no-bench 跳过'),
        }
    bars = make_synthetic_bars(case['bars_count'])
    if case['bench_kind'] == 'single_10k':
        # Warmup + N runs
        warm = runner.run(BENCH_PINE, bars, interval_ms=3600000, inputs={'fast': 10, 'slow': 30})
        if not warm.get('ok'):
            return {
                'can_run': ('红', f"基准脚本执行失败: {warm.get('error')}"),
                'accurate': ('红', '未跑通'),
                'ui': (case['ui']['status'], case['ui']['note']),
                'fast': ('红', '执行失败'),
            }
        times = []
        closed_n = 0
        for _ in range(case['runs']):
            t0 = time.perf_counter()
            res = runner.run(BENCH_PINE, bars, interval_ms=3600000, inputs={'fast': 10, 'slow': 30})
            times.append((time.perf_counter() - t0) * 1000.0)
            closed_n = int((res.get('strategy') or {}).get('closed', 0))
        med = statistics.median(times)
        detail = f"wasmtime 沙箱实测中位数 {med:.1f} ms（{case['bars_count']} 根，{closed_n} 笔成交，需本机 Node/原生引擎复测）"
        return {
            'can_run': ('绿', f"10,000 根 K 线跑通，{closed_n} 笔已平成交"),
            'accurate': ('未验', '速度基准行，不作数值对齐断言'),
            'ui': (case['ui']['status'], case['ui']['note']),
            'fast': ('未验', detail),
            'measured_ms': round(med, 2),
        }
    if case['bench_kind'] == 'grid_20x10k':
        fast_list = case['grid_fast']
        slow_list = case['grid_slow']
        t0 = time.perf_counter()
        ok_n = 0
        total_n = 0
        for fl in fast_list:
            for sl in slow_list:
                total_n += 1
                res = runner.run(BENCH_PINE, bars, interval_ms=3600000, inputs={'fast': fl, 'slow': sl})
                if res.get('ok'):
                    ok_n += 1
        total_ms = (time.perf_counter() - t0) * 1000.0
        avg_ms = total_ms / max(1, total_n)
        detail = f"wasmtime 沙箱实测总耗时 {total_ms:.1f} ms（{ok_n}/{total_n} 组，均 {avg_ms:.1f} ms/组，需本机 Node/原生引擎复测）"
        return {
            'can_run': ('绿' if ok_n == total_n else '红', f'{ok_n}/{total_n} 组参数跑通'),
            'accurate': ('未验', '速度基准行，不作数值对齐断言'),
            'ui': (case['ui']['status'], case['ui']['note']),
            'fast': ('未验', detail),
            'measured_ms': round(total_ms, 2),
        }
    raise ValueError(case['bench_kind'])


def _json_prim(val):
    if isinstance(val, float) and math.isfinite(val) and val.is_integer():
        val = int(val)
    return json.dumps(val, ensure_ascii=False)


def oxfmt_json(val, indent: int = 0, prefix_len: int = 0) -> str:
    sp = ' ' * indent
    sp2 = ' ' * (indent + 2)
    if val is None or isinstance(val, (bool, int, float, str)):
        return _json_prim(val)
    if isinstance(val, list):
        if not val:
            return '[]'
        if all(x is None or isinstance(x, (bool, int, float, str)) for x in val):
            one = '[' + ', '.join(_json_prim(x) for x in val) + ']'
            if indent + prefix_len + len(one) <= 120:
                return one
        items = [sp2 + oxfmt_json(x, indent + 2) for x in val]
        return '[\n' + ',\n'.join(items) + '\n' + sp + ']'
    if isinstance(val, dict):
        if not val:
            return '{}'
        items = []
        for k, v in val.items():
            k_str = json.dumps(str(k), ensure_ascii=False) + ': '
            items.append(sp2 + k_str + oxfmt_json(v, indent + 2, len(k_str)))
        return '{\n' + ',\n'.join(items) + '\n' + sp + '}'
    raise TypeError(type(val))


def iso_utc(ms: int | None) -> str | None:
    if ms is None:
        return None
    dt = datetime.datetime.fromtimestamp(ms / 1000.0, tz=datetime.timezone.utc)
    return dt.strftime('%Y-%m-%dT%H:%M:%SZ')


def classify_failure(case: dict, res: dict) -> str:
    explicit = case.get('failure_category')
    if explicit in FAILURE_CATEGORIES:
        return explicit
    run_s = res['can_run'][0]
    acc_s = res['accurate'][0]
    ui_s = res['ui'][0]
    if run_s == '红' or acc_s == '红':
        return '引擎没写'
    if acc_s == '待核对':
        return '资料没写清'
    if ui_s == '红':
        return '界面没接'
    return '-'


def is_red_row(res: dict) -> bool:
    return any(res[k][0] == '红' for k in ('can_run', 'accurate', 'ui', 'fast'))


def normalize_trade(t: dict, idx: int) -> dict:
    return {
        'index': idx,
        'id': t.get('id'),
        'direction': 'long' if t.get('long') else 'short',
        'entry_id': t.get('entry_id'),
        'exit_id': t.get('exit_id'),
        'entry_bar': t.get('entry_bar'),
        'entry_time': t.get('entry_time'),
        'entry_price': t.get('entry_price'),
        'exit_bar': t.get('exit_bar'),
        'exit_time': t.get('exit_time'),
        'exit_price': t.get('exit_price'),
        'quantity': t.get('quantity'),
        'profit': t.get('profit'),
        'commission': t.get('commission'),
        'max_runup': t.get('max_runup'),
        'max_drawdown': t.get('max_drawdown'),
    }


def extract_diagnostics(raw: dict | None) -> list[dict]:
    if not raw:
        return []
    out = []
    for d in raw.get('diagnostics') or []:
        out.append({'code': d.get('code'), 'severity': d.get('severity', 'error'), 'message': d.get('message')})
    if not raw.get('ok') and raw.get('error') and not out:
        out.append({'code': 'ERROR', 'severity': 'error', 'message': str(raw.get('error'))})
    for w in raw.get('warnings') or []:
        out.append({'code': w.get('code'), 'severity': w.get('severity', 'warning'), 'message': w.get('message')})
    return out


def compute_first_divergence(case: dict, res: dict, raw: dict | None, check_details: list[dict]) -> dict:
    bars = case.get('bars') or []

    def bar_time(idx: int | None) -> int | None:
        if idx is None or idx < 0 or idx >= len(bars):
            return None
        return bars[idx][0]

    def make_div(idx: int | None, field: str, expected, actual, summary: str) -> dict:
        bt = bar_time(idx)
        return {
            'bar_index': idx,
            'bar_time': bt,
            'bar_iso': iso_utc(bt),
            'field': field,
            'expected': expected,
            'actual': actual,
            'summary': summary,
        }

    if case['kind'] != 'pine_case':
        if res['can_run'][0] == '红':
            return make_div(None, 'feature', '支持该官方功能', res['can_run'][1], f"功能缺失：{res['can_run'][1]}")
        if res['accurate'][0] == '红':
            return make_div(None, 'accuracy', '口径与官方文档一致', res['accurate'][1], f"口径不符：{res['accurate'][1]}")
        if res['ui'][0] == '红':
            return make_div(None, 'ui', '界面可点击配置并查看', res['ui'][1], f"界面未接：{res['ui'][1]}")
        return make_div(None, 'none', None, None, '无差异')

    failed_checks = [c for c in check_details if not c['ok']]
    diags = extract_diagnostics(raw)
    our_trades = [normalize_trade(t, i) for i, t in enumerate(((raw or {}).get('strategy') or {}).get('trades') or [])]
    exp_trades = case.get('expected_trades')
    div_hint = case.get('divergence_bar')

    if raw and not raw.get('ok'):
        msg = diags[0]['message'] if diags else str(raw.get('error'))
        code = diags[0]['code'] if diags else 'ERROR'
        idx = div_hint if isinstance(div_hint, int) else (0 if bars else None)
        return make_div(idx, 'runtime', '脚本无报错执行', f'{code}: {msg}', f'第 {idx} 根 K 线：执行报错 {code}: {msg}')

    if failed_checks:
        first = failed_checks[0]
        if isinstance(div_hint, int):
            idx = div_hint
        elif first['kind'] == 'plot_at':
            idx = first.get('bar')
        elif first['kind'] == 'trade_field':
            t_idx = first.get('index', 0)
            fld = first.get('field')
            if fld in ('entry_bar', 'exit_bar') and isinstance(first['expected'], (int, float)):
                act_v = first['actual']
                idx = int(min(act_v, first['expected'])) if isinstance(act_v, (int, float)) else int(first['expected'])
            elif t_idx < len(our_trades):
                idx = our_trades[t_idx].get('exit_bar')
                if idx is None:
                    idx = our_trades[t_idx].get('entry_bar')
            else:
                idx = len(bars) - 1 if bars else None
        else:
            idx = len(bars) - 1 if bars else None
        return make_div(
            idx,
            first['label'],
            first['expected'],
            first['actual'],
            f"第 {idx} 根 K 线（{iso_utc(bar_time(idx)) or '-'}）：{first['detail']}",
        )

    if exp_trades is not None:
        max_len = max(len(our_trades), len(exp_trades))
        for i in range(max_len):
            ot = our_trades[i] if i < len(our_trades) else None
            et = exp_trades[i] if i < len(exp_trades) else None
            if ot is None or et is None:
                ref = et or ot
                idx = ref.get('entry_bar') if isinstance(ref, dict) else (div_hint if isinstance(div_hint, int) else 0)
                return make_div(
                    idx,
                    f'trades[{i}]',
                    et,
                    ot,
                    f'第 {idx} 根 K 线：成交笔数不一致（实测 {len(our_trades)} 笔，应有 {len(exp_trades)} 笔）',
                )

    if res['can_run'][0] == '红':
        idx = div_hint if isinstance(div_hint, int) else (0 if bars else None)
        return make_div(
            idx,
            'ignored_parameter',
            '参数按官方文档生效且无忽略告警',
            res['can_run'][1],
            f"第 {idx} 根 K 线（{iso_utc(bar_time(idx)) or '-'}）：{res['can_run'][1]}",
        )

    if res['ui'][0] == '红':
        return make_div(None, 'ui', '界面可配置/展示该功能', res['ui'][1], f"引擎已通过，界面未接：{res['ui'][1]}")

    return make_div(None, 'none', None, None, '全部手算断言通过')


def eval_pine_case(runner: PineWasmRunner, case: dict) -> dict:
    res = runner.run(
        case['source'],
        case['bars'],
        interval_ms=case.get('interval_ms', 86400000),
        ticker=case.get('ticker', 'TEST'),
        tick=case.get('tick', 0.01),
    )
    ok = bool(res.get('ok'))
    warnings = res.get('warnings') or []
    diags = res.get('diagnostics') or []
    ignored_warns = [w for w in warnings if w.get('code') in IGNORED_WARNING_CODES]

    check_details = []
    checks = case.get('checks', [])
    expect_err_mode = any(c['kind'] in ('expect_error', 'expect_error_or_zero_trades') for c in checks)
    if expect_err_mode:
        strat = res.get('strategy') or {}
        closed_n = len(strat.get('trades') or [])
        open_n = len(strat.get('open_trades') or [])
        err_msg = '; '.join(f"{d.get('code')}: {d.get('message')}" for d in diags) or str(res.get('error') or '')
        chk0 = checks[0]
        if chk0['kind'] == 'expect_error':
            passed_gate = not ok
            detail = f'按预期报错拒绝无效参数（{err_msg}）' if passed_gate else f'引擎未报错且照常执行（closed={closed_n}, open={open_n}）'
        else:
            passed_gate = (not ok) or (closed_n == 0 and open_n == 0)
            if not ok:
                detail = f'按预期报错拒绝已移除参数（{err_msg}）'
            elif closed_n == 0 and open_n == 0:
                detail = '未开仓（closed=0, open=0）'
            else:
                detail = f'参数被静默忽略并照常开仓（closed={closed_n}, open={open_n}，预期 0 或报错）'
        check_details.append({
            'kind': chk0['kind'],
            'label': chk0['kind'],
            'expected': '报错或 0 笔成交' if chk0['kind'] == 'expect_error_or_zero_trades' else '报错拒绝未知参数',
            'actual': f'ok={ok}, closed={closed_n}, open={open_n}',
            'ok': passed_gate,
            'detail': detail,
            'bar': None,
            'index': None,
            'field': None,
        })
        if passed_gate:
            out = {
                'can_run': ('绿', detail),
                'accurate': ('绿', '全部 1 项门禁断言通过'),
                'ui': (case['ui']['status'], case['ui']['note']),
                'fast': (case['fast']['status'], case['fast']['note']),
            }
        else:
            out = {
                'can_run': ('红', f'引擎静默忽略参数（无告警）：{detail}'),
                'accurate': ('红', f'手算断言不符: {detail}'),
                'ui': (case['ui']['status'], case['ui']['note']),
                'fast': (case['fast']['status'], case['fast']['note']),
            }
        out['failure_category'] = classify_failure(case, out)
        out['_raw'] = res
        out['_checks'] = check_details
        out['first_divergence'] = compute_first_divergence(case, out, res, check_details)
        return out

    if not ok:
        err_msg = '; '.join(f"{d.get('code')}: {d.get('message')}" for d in diags) or str(res.get('error'))
        out = {
            'can_run': ('红', f'执行报错: {err_msg}'),
            'accurate': ('红', '脚本未跑通'),
            'ui': (case['ui']['status'], case['ui']['note']),
            'fast': (case['fast']['status'], case['fast']['note']),
        }
        out['failure_category'] = classify_failure(case, out)
        out['_raw'] = res
        out['_checks'] = check_details
        out['first_divergence'] = compute_first_divergence(case, out, res, check_details)
        return out

    silent_reason = case.get('silent_ignore_known')
    if ignored_warns:
        codes = ', '.join(sorted({w.get('code', '') for w in ignored_warns}))
        msg = ignored_warns[0].get('message', '')
        can_run = ('红', f'引擎忽略参数（{codes}: {msg}）')
    elif silent_reason:
        can_run = ('红', f'引擎静默忽略参数（无告警）：{silent_reason}')
    else:
        can_run = ('绿', '无报错、无忽略告警')

    failures = []
    passed = []
    for chk in case.get('checks', []):
        c_ok, c_msg = eval_check(res, chk)
        label = chk.get('title') or chk.get('field') or chk['kind']
        actual = c_msg.split('=', 1)[1].split(' (expected', 1)[0] if '=' in c_msg else None
        check_details.append({
            'kind': chk['kind'],
            'label': f"{chk['kind']}({label})",
            'expected': chk.get('expected'),
            'actual': actual,
            'ok': c_ok,
            'detail': c_msg,
            'bar': chk.get('bar'),
            'index': chk.get('index'),
            'field': chk.get('field'),
        })
        if c_ok:
            passed.append(c_msg)
        else:
            failures.append(c_msg)

    acc_mode = case.get('accurate_mode', 'strict')
    if acc_mode == 'pending_verify':
        accurate = ('待核对', case.get('pending_reason', '官方文档未写清，待用 TradingView 实测导出核对'))
    elif acc_mode == 'unverified':
        accurate = ('未验', case.get('pending_reason', '需真实界面或实时行情验证'))
    elif can_run[0] == '红':
        if failures:
            accurate = ('红', '手算断言不符: ' + '; '.join(failures))
        else:
            accurate = ('红', '功能被引擎忽略，无法产生官方规则对应行为')
    elif failures:
        accurate = ('红', '手算断言不符: ' + '; '.join(failures))
    else:
        accurate = ('绿', f'全部 {len(passed)} 项手算断言通过')

    out = {
        'can_run': can_run,
        'accurate': accurate,
        'ui': (case['ui']['status'], case['ui']['note']),
        'fast': (case['fast']['status'], case['fast']['note']),
    }
    out['failure_category'] = classify_failure(case, out)
    out['_raw'] = res
    out['_checks'] = check_details
    out['first_divergence'] = compute_first_divergence(case, out, res, check_details)
    return out


def evaluate_case(runner: PineWasmRunner, case: dict, skip_bench: bool) -> dict:
    kind = case['kind']
    if kind == 'pine_case':
        return eval_pine_case(runner, case)
    if kind == 'report_feature':
        res = {
            'can_run': (case['can_run']['status'], case['can_run']['note']),
            'accurate': (case['accurate']['status'], case['accurate']['note']),
            'ui': (case['ui']['status'], case['ui']['note']),
            'fast': (case['fast']['status'], case['fast']['note']),
        }
        res['failure_category'] = classify_failure(case, res)
        res['_raw'] = None
        res['_checks'] = []
        res['first_divergence'] = compute_first_divergence(case, res, None, [])
        return res
    if kind == 'speed_benchmark':
        res = run_speed_bench(runner, case, skip_bench)
        res['failure_category'] = classify_failure(case, res)
        res['_raw'] = None
        res['_checks'] = []
        res['first_divergence'] = compute_first_divergence(case, res, None, [])
        return res
    raise ValueError(f'unknown case kind: {kind}')


def evaluate_suite(runner: PineWasmRunner, suite: dict, skip_bench: bool) -> list[dict]:
    return [{'case': case, 'result': evaluate_case(runner, case, skip_bench)} for case in suite['cases']]


def build_failure_snapshot(suite: dict, case: dict, res: dict) -> dict:
    raw = res.get('_raw')
    strat = (raw or {}).get('strategy') or {}
    bars = [
        {'index': i, 't': b[0], 'o': b[1], 'h': b[2], 'l': b[3], 'c': b[4], 'v': b[5]}
        for i, b in enumerate(case.get('bars') or [])
    ]
    our_trades = [normalize_trade(t, i) for i, t in enumerate(strat.get('trades') or [])]
    plots = {p.get('title') or f'plot_{i}': p.get('values') for i, p in enumerate((raw or {}).get('plots') or [])}
    return {
        'schema_version': 1,
        'case_id': case['id'],
        'platform': suite.get('platform', ''),
        'section': case['section'],
        'feature': case['feature'],
        'doc_url': case['doc_url'],
        'kind': case['kind'],
        'failure_category': res['failure_category'],
        'status': {
            'run': res['can_run'][0],
            'acc': res['accurate'][0],
            'ui': res['ui'][0],
            'fast': res['fast'][0],
        },
        'notes': {
            'run': res['can_run'][1],
            'acc': res['accurate'][1],
            'ui': res['ui'][1],
            'fast': res['fast'][1],
        },
        'rerun_command': f"node scripts/backtest-scoreboard.mjs --case={case['id']}",
        'rerun_python': f"python3 scripts/backtest-scoreboard/run_wasmtime.py --case={case['id']}",
        'hand_calc': case.get('hand_calc', ''),
        'source': case.get('source'),
        'interval_ms': case.get('interval_ms'),
        'tick': case.get('tick'),
        'bars': bars,
        'our_trades': our_trades,
        'expected_trades': case.get('expected_trades'),
        'our_diagnostics': extract_diagnostics(raw),
        'our_equity': strat.get('equity') or [],
        'our_plots': plots,
        'checks': [
            {k: c[k] for k in ('kind', 'label', 'expected', 'actual', 'ok', 'detail')}
            for c in res.get('_checks') or []
        ],
        'first_divergence': res['first_divergence'],
    }


def write_failure_snapshots(suite_results: list[tuple[dict, list[dict]]]) -> int:
    FAILURES_DIR.mkdir(parents=True, exist_ok=True)
    active_ids = set()
    index_entries = []
    for suite, rows in suite_results:
        for item in rows:
            c = item['case']
            r = item['result']
            if not is_red_row(r):
                continue
            snap = build_failure_snapshot(suite, c, r)
            out_file = FAILURES_DIR / f"{c['id']}.json"
            out_file.write_text(oxfmt_json(snap) + '\n', encoding='utf-8')
            active_ids.add(c['id'])
            index_entries.append({
                'case_id': c['id'],
                'platform': suite.get('platform', ''),
                'section': c['section'],
                'feature': c['feature'],
                'failure_category': r['failure_category'],
                'status': snap['status'],
                'first_divergence': snap['first_divergence'],
                'snapshot_file': f"docs/parity/backtest-failures/{c['id']}.json",
                'rerun_command': snap['rerun_command'],
            })
    # Remove stale failure files from cases that turned non-red in full runs
    for old in FAILURES_DIR.glob('*.json'):
        if old.name == 'index.json':
            continue
        if old.stem not in active_ids:
            old.unlink()
    index_obj = {
        'schema_version': 1,
        'red_count': len(index_entries),
        'by_category': {
            cat: sum(1 for e in index_entries if e['failure_category'] == cat)
            for cat in FAILURE_CATEGORIES
        },
        'failures': index_entries,
    }
    (FAILURES_DIR / 'index.json').write_text(oxfmt_json(index_obj) + '\n', encoding='utf-8')
    return len(index_entries)


def render_trials_summary() -> str:
    entries = []
    if TRIALS_JSONL.exists():
        for line in TRIALS_JSONL.read_text(encoding='utf-8').splitlines():
            s = line.strip()
            if s:
                entries.append(json.loads(s))
    lines = [
        '# 回测对齐试验流水账汇总',
        '',
        '本表由 `docs/parity/backtest-trials.jsonl`（只追加、不改旧行）自动生成，统一遵循 [开发循环](../contributing/dev-loop.md) 与 [试验记录](../trials/README.md)。',
        '',
        '- **原始流水账**：[backtest-trials.jsonl](./backtest-trials.jsonl)',
        '- **追加命令**：`node scripts/backtest-scoreboard.mjs --log-trial --case=<编号> --change="..." --before="..." --after="..." --category=<规则理解错|引擎没写|界面没接|资料没写清> --outcome=<留|弃> --conclusion="..."`',
        f'- **累计试验条数**：{len(entries)} 条（其中留 {sum(1 for e in entries if e.get("outcome") == "留")} / 弃 {sum(1 for e in entries if e.get("outcome") == "弃")}）',
        '',
        '| 时间 | 提交 | 格子编号 | 改了什么 | 改前 | 改后 | 失败类别 | 结果 | 结论与避坑 |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ]
    for e in entries:
        cols = [
            e.get('time', ''),
            f"`{e.get('commit', '')}`",
            f"`{e.get('case_id', '')}`",
            str(e.get('change', '')).replace('|', r'\|'),
            str(e.get('before', '')).replace('|', r'\|'),
            str(e.get('after', '')).replace('|', r'\|'),
            e.get('failure_category', '-'),
            e.get('outcome', ''),
            str(e.get('conclusion', '')).replace('|', r'\|'),
        ]
        lines.append('| ' + ' | '.join(cols) + ' |')
    lines.append('')
    return '\n'.join(lines)


def count_statuses(rows: list[dict], key: str) -> dict[str, int]:
    counts = {s: 0 for s in STATUS_ORDER}
    for r in rows:
        st = r['result'][key][0]
        counts[st] = counts.get(st, 0) + 1
    return counts


def count_categories(rows: list[dict]) -> dict[str, int]:
    counts = {c: 0 for c in FAILURE_CATEGORIES}
    for r in rows:
        cat = r['result']['failure_category']
        if cat in counts:
            counts[cat] += 1
    return counts


def fmt_counts(counts: dict[str, int]) -> str:
    return ' / '.join(f'{k} {counts[k]}' for k in STATUS_ORDER if counts.get(k, 0) > 0)


def fmt_categories(counts: dict[str, int]) -> str:
    parts = [f'{k} {counts[k]}' for k in FAILURE_CATEGORIES if counts.get(k, 0) > 0]
    return ' / '.join(parts) if parts else '无'


def load_real_corpus() -> dict | None:
    if not CORPUS_JSON.exists():
        return None
    return json.loads(CORPUS_JSON.read_text(encoding='utf-8'))


def render_real_corpus_section(corpus: dict | None) -> list[str]:
    if not corpus:
        return []
    bv = corpus['by_version']
    tot = corpus['total_scripts']
    repos = corpus['unique_repos']
    lines = [
        f'## 置顶指标：真实 Pine v6 策略能跑几成（GitHub 公开 v6 策略 {tot} 份，来自 {repos} 个仓库）',
        '',
        '按 [Issue #3995](https://github.com/XartLab/KATANAview/issues/3995) 与产品方向（当前仅测 Pine v6，不统计 v4/v5）独立抽样（每仓库最多 3 份，仓库内仅存网址与文件版本号见 `scripts/backtest-scoreboard/real-pine-corpus.json`，不提交任何脚本正文）。',
        f"- **一条命令重跑**：`node scripts/backtest-scoreboard.mjs --corpus --write`（无 Node 环境用 `python3 scripts/backtest-scoreboard/run_wasmtime.py --corpus --write`）",
        '- **实测明细（不含脚本正文）**：[backtest-real-corpus.json](./backtest-real-corpus.json)',
        '- **口径说明**：`能跑` 与 `算得对` 分开记；凡触发引擎报错、告警忽略参数（`PINE7001`/`PINE7003`/`PINE7005`）或静默忽略参数（0 告警，如 `when=` / `fill_orders_on_standard_ohlc=` / 未知命名参数），一律算 `红`。',
        '',
        '| 版本 | 份数 | 原样无报错跑通 | 严格能跑（无参数忽略） | 能跑 | 算得对 | 点得到 | 够快 | 实测说明 |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ]
    labels = [('v6', '**真实 Pine v6 策略**')]
    for key, label in labels:
        s = bv[key]
        run_col = f"绿 {s['strict_run_ok']} / 红 {s['total'] - s['strict_run_ok']}（{s['strict_run_ok_pct']}%）"
        acc_col = f"红 {s['accurate_red']} / 未验 {s['accurate_unverified']}"
        note_parts = []
        if s['error_red']:
            note_parts.append(f"报错 {s['error_red']}")
        if s['silent_ignore_red']:
            note_parts.append(f"静默忽略参数 {s['silent_ignore_red']}（算红）")
        if s['warn_ignore_red']:
            note_parts.append(f"告警忽略参数 {s['warn_ignore_red']}（算红）")
        if not note_parts:
            note_parts.append('全部无报错且无参数忽略')
        note = '；'.join(note_parts)
        lines.append(
            f"| {label} | {s['total']} | {s['raw_ok']}/{s['total']}（{s['raw_ok_pct']}%） | "
            f"{s['strict_run_ok']}/{s['total']}（{s['strict_run_ok_pct']}%） | {run_col} | {acc_col} | 未验 | 未验 | {note} |"
        )
    lines.extend([
        '',
        '### 真实策略失败与参数忽略原因归类排序（按出现份数降序）',
        '',
        '| 排名 | 失败 / 标红原因 | 份数 | 占比 | 代表样本（仓库/路径@提交） |',
        '| --- | --- | --- | --- | --- |',
    ])
    for i, fr in enumerate(corpus.get('failure_reasons') or [], 1):
        ex_str = '；'.join(f"`{e}`" for e in (fr.get('examples') or [])[:2]).replace('|', r'\|')
        reason = fr['reason'].replace('|', r'\|')
        lines.append(f"| {i} | {reason} | {fr['count']} | {fr['pct']}% | {ex_str} |")
    lines.append('')
    return lines


def render_markdown(suite_results: list[tuple[dict, list[dict]]], runner_label: str, corpus: dict | None = None) -> str:
    if corpus is None:
        corpus = load_real_corpus()
    lines = [
        '# 回测对齐记分牌',
        '',
        '本记分牌按 [Issue #3986](https://github.com/XartLab/KATANAview/issues/3986)、[Issue #3995](https://github.com/XartLab/KATANAview/issues/3995) 与 [开发循环](../contributing/dev-loop.md) 建立，只负责出题、记分、存失败现场与试验流水账，不改动任何回测引擎代码。',
        '',
        '- **全量运行**：`node scripts/backtest-scoreboard.mjs`（无 Node 环境用 `python3 scripts/backtest-scoreboard/run_wasmtime.py`）',
        '- **重跑真实策略集**：`node scripts/backtest-scoreboard.mjs --corpus --write`（按清单拉取 GitHub 公开 Pine 策略至系统临时缓存重跑，不提交脚本正文）',
        '- **单格重跑**：`node scripts/backtest-scoreboard.mjs --case=<编号>`（只跑这一格，直接打印第一处不同在哪根 K 线）',
        '- **失败现场目录**：[backtest-failures/index.json](./backtest-failures/index.json)（每个红格自动存一份脚本、K 线、我方成交、应有成交与第一处分歧）',
        '- **试验流水账**：[backtest-trials-summary.md](./backtest-trials-summary.md)（只追加原始记录见 [backtest-trials.jsonl](./backtest-trials.jsonl)，统一开发循环记录见 [docs/trials](../trials/README.md)）',
        f'- **本次实测运行器**：`{runner_label}`（直接加载 `packages/pine-wasm/wasm/pine.wasm`）',
        '- **记分原则**：四栏（**能跑 / 算得对 / 点得到 / 够快**）分开记，**不合成总分**；引擎忽略（含静默忽略与告警忽略）的参数算 `红`；官方文档未写清且未实导对账的标 `待核对`，不标 `绿`；需真实浏览器或本机原生硬件复测的标 `未验`。红格统一归入四类：`规则理解错` / `引擎没写` / `界面没接` / `资料没写清`。TradingView 规则题按真实 Pine v6 公开脚本中的使用频率从高到低排序，不照手册目录排（当前方向不兼容 v4/v5 老脚本）。',
        '',
    ]

    lines.extend(render_real_corpus_section(corpus))

    lines.extend([
        '## 新线程接手顺序（不靠聊天记录）',
        '',
        '1. 先看置顶「真实策略能跑几成」与失败原因排行，再翻 [试验记录](../trials/README.md) 和 [流水账汇总](./backtest-trials-summary.md) 避开已证伪路线。',
        '2. 从 [失败现场索引](./backtest-failures/index.json) 或下方按真实脚本使用率排好序的记分牌里挑靠前的红格（引擎线程挑 `引擎没写`，界面线程挑 `界面没接`）。',
        '3. 跑 `node scripts/backtest-scoreboard.mjs --case=<编号>` 看第一处不同在哪根 K 线，再对照失败现场 JSON 动手修。',
        '4. 修完重跑该格、全量记分牌与 `--corpus` 确认无回退，再用 `--log-trial` 往流水账追加一行（走不通的也记）。',
        '',
    ])

    case_usage = (corpus or {}).get('case_usage') or {}
    corpus_total = (corpus or {}).get('total_scripts') or 0

    for suite, rows in suite_results:
        c_run = count_statuses(rows, 'can_run')
        c_acc = count_statuses(rows, 'accurate')
        c_ui = count_statuses(rows, 'ui')
        c_fast = count_statuses(rows, 'fast')
        c_cat = count_categories(rows)
        red_total = sum(1 for r in rows if is_red_row(r['result']))
        lines.extend([
            f'## {suite["title"]}（共 {len(rows)} 项，含红格 {red_total} 项）',
            '',
            '| 维度 | 统计（分开记，不合成总分） |',
            '| --- | --- |',
            f'| 能跑 | {fmt_counts(c_run)} |',
            f'| 算得对 | {fmt_counts(c_acc)} |',
            f'| 点得到 | {fmt_counts(c_ui)} |',
            f'| 够快 | {fmt_counts(c_fast)} |',
            f'| 红格与待核对归类 | {fmt_categories(c_cat)} |',
            '',
        ])

        def render_row(item, show_usage: bool = False, rank: int | None = None) -> str:
            c = item['case']
            r = item['result']
            notes = []
            if r['can_run'][0] != '绿':
                notes.append(f"能跑：{r['can_run'][1]}")
            if r['accurate'][0] != '绿':
                notes.append(f"算得对：{r['accurate'][1]}")
            if r['ui'][0] == '红':
                notes.append(f"点得到：{r['ui'][1]}")
            if c['kind'] == 'speed_benchmark':
                notes.append(f"够快：{r['fast'][1]}")
            if not notes:
                notes.append(r['accurate'][1])
            note_text = '；'.join(notes).replace('|', r'\|')
            feat = c['feature'].replace('|', r'\|')
            snap_link = f"[现场](./backtest-failures/{c['id']}.json)" if is_red_row(r) else '—'
            if show_usage:
                u = case_usage.get(c['id'])
                usage_str = f"{u['pct']}% ({u['count']}/{corpus_total})" if u is not None else '—'
                return (
                    f"| {rank} | {usage_str} | `{c['id']}` | {feat} | [官方链接]({c['doc_url']}) | "
                    f"{r['can_run'][0]} | {r['accurate'][0]} | {r['ui'][0]} | {r['fast'][0]} | "
                    f"{r['failure_category']} | {snap_link} | {note_text} |"
                )
            return (
                f"| `{c['id']}` | {feat} | [官方链接]({c['doc_url']}) | {r['can_run'][0]} | {r['accurate'][0]} | "
                f"{r['ui'][0]} | {r['fast'][0]} | {r['failure_category']} | {snap_link} | {note_text} |"
            )

        if suite.get('platform') == 'tradingview' and case_usage:
            pine_rows = [it for it in rows if it['case']['kind'] == 'pine_case']
            report_rows = [it for it in rows if it['case']['kind'] == 'report_feature']
            bench_rows = [it for it in rows if it['case']['kind'] == 'speed_benchmark']
            pine_rows.sort(
                key=lambda it: (
                    -(case_usage.get(it['case']['id'], {}).get('count', 0)),
                    0 if is_red_row(it['result']) else 1,
                    it['case']['id'],
                )
            )
            lines.append(f'### 按真实脚本使用频率排序的 Pine 规则题（共 {len(pine_rows)} 项，不照手册目录排）')
            lines.append('')
            lines.append('| 序 | 真实脚本使用率 | 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |')
            lines.append('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
            for idx_r, item in enumerate(pine_rows, 1):
                lines.append(render_row(item, show_usage=True, rank=idx_r))
            lines.append('')
            if report_rows:
                lines.append(f'### 策略测试器报表与交互项（共 {len(report_rows)} 项）')
                lines.append('')
                lines.append('| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |')
                lines.append('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
                for item in report_rows:
                    lines.append(render_row(item, show_usage=False))
                lines.append('')
            if bench_rows:
                lines.append(f'### 速度基准（共 {len(bench_rows)} 项）')
                lines.append('')
                lines.append('| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |')
                lines.append('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
                for item in bench_rows:
                    lines.append(render_row(item, show_usage=False))
                lines.append('')
        else:
            cur_sec = None
            for item in rows:
                c = item['case']
                if c['section'] != cur_sec:
                    cur_sec = c['section']
                    lines.append(f'### {cur_sec}')
                    lines.append('')
                    lines.append('| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |')
                    lines.append('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
                lines.append(render_row(item, show_usage=False))
            lines.append('')
    return '\n'.join(lines)


def format_single_case_report(suite: dict, case: dict, res: dict, snap: dict) -> str:
    div = snap['first_divergence']
    lines = [
        f"=== 单格重跑：{case['id']}（{suite.get('platform', '')}） ===",
        f"功能：{case['feature']}",
        f"官方文档：{case['doc_url']}",
        f"四栏结果：能跑={res['can_run'][0]} | 算得对={res['accurate'][0]} | 点得到={res['ui'][0]} | 够快={res['fast'][0]}",
        f"红格分类：{res['failure_category']}",
        f"第一处不同：bar={div['bar_index']} ({div['bar_iso'] or '-'}) | {div['summary']}",
        f"能跑说明：{res['can_run'][1]}",
        f"算得对说明：{res['accurate'][1]}",
        f"点得到说明：{res['ui'][1]}",
        f"我方成交（{len(snap['our_trades'])} 笔）：{json.dumps(snap['our_trades'], ensure_ascii=False)}",
        f"应有成交：{json.dumps(snap['expected_trades'], ensure_ascii=False) if snap['expected_trades'] is not None else '见下方手算断言'}",
    ]
    if snap['our_diagnostics']:
        lines.append(f"引擎告警/报错：{json.dumps(snap['our_diagnostics'], ensure_ascii=False)}")
    if snap['checks']:
        lines.append('手算断言明细：')
        for chk in snap['checks']:
            mark = 'PASS' if chk['ok'] else 'FAIL'
            lines.append(f"  [{mark}] {chk['detail']}")
    if is_red_row(res):
        lines.append(f"失败现场文件：docs/parity/backtest-failures/{case['id']}.json")
    return '\n'.join(lines)


def strip_internal(rows: list[dict]) -> list[dict]:
    out = []
    for item in rows:
        r = {k: v for k, v in item['result'].items() if not k.startswith('_')}
        out.append({'case': item['case'], 'result': r})
    return out


def append_trial(args) -> int:
    if args.category not in FAILURE_CATEGORIES:
        raise SystemExit(f'--category 必须是 {FAILURE_CATEGORIES} 之一')
    commit = subprocess.check_output(['git', 'rev-parse', '--short', 'HEAD'], cwd=REPO_ROOT, text=True).strip()
    now = datetime.datetime.now(tz=datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    entry = {
        'time': now,
        'commit': commit,
        'case_id': args.case or 'unknown',
        'change': args.change,
        'before': args.before,
        'after': args.after,
        'failure_category': args.category,
        'outcome': args.outcome,
        'conclusion': args.conclusion,
    }
    TRIALS_JSONL.parent.mkdir(parents=True, exist_ok=True)
    with TRIALS_JSONL.open('a', encoding='utf-8') as f:
        f.write(json.dumps(entry, ensure_ascii=False) + '\n')
    TRIALS_SUMMARY_MD.write_text(render_trials_summary(), encoding='utf-8')
    print(f'Appended trial for {entry["case_id"]} to {TRIALS_JSONL} and refreshed {TRIALS_SUMMARY_MD}')
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--suite', default='all')
    parser.add_argument('--case', default=None)
    parser.add_argument('--no-bench', action='store_true')
    parser.add_argument('--corpus', action='store_true')
    parser.add_argument('--write', action='store_true')
    parser.add_argument('--json', action='store_true')
    parser.add_argument('--log-trial', action='store_true')
    parser.add_argument('--change', default='')
    parser.add_argument('--before', default='')
    parser.add_argument('--after', default='')
    parser.add_argument('--category', default='引擎没写')
    parser.add_argument('--outcome', default='留')
    parser.add_argument('--conclusion', default='')
    args = parser.parse_args()

    if args.log_trial:
        return append_trial(args)

    names = [n for n in SUITE_ORDER if (SUITE_DIR / f'{n}.json').exists()] if args.suite == 'all' else [args.suite]
    runner = PineWasmRunner(WASM_PATH)

    if args.case:
        for name in names:
            suite = json.loads((SUITE_DIR / f'{name}.json').read_text(encoding='utf-8'))
            for case in suite['cases']:
                if case['id'] == args.case:
                    res = evaluate_case(runner, case, skip_bench=args.no_bench)
                    snap = build_failure_snapshot(suite, case, res)
                    if args.write:
                        FAILURES_DIR.mkdir(parents=True, exist_ok=True)
                        fp = FAILURES_DIR / f"{case['id']}.json"
                        if is_red_row(res):
                            fp.write_text(oxfmt_json(snap) + '\n', encoding='utf-8')
                        elif fp.exists():
                            fp.unlink()
                    if args.json:
                        print(json.dumps(snap, ensure_ascii=False, indent=2))
                    else:
                        print(format_single_case_report(suite, case, res, snap))
                    return 0
        print(f'未找到编号为 {args.case} 的用例', file=sys.stderr)
        return 1

    corpus = None
    if args.corpus:
        import run_real_corpus
        corpus = run_real_corpus.run_corpus(runner=runner, write_out=args.write)
        if not args.write and not args.json and args.suite == 'corpus':
            print(json.dumps(corpus['by_version'], ensure_ascii=False, indent=2))
            return 0

    suite_results = []
    for name in names:
        suite = json.loads((SUITE_DIR / f'{name}.json').read_text(encoding='utf-8'))
        suite_results.append((suite, evaluate_suite(runner, suite, skip_bench=args.no_bench)))

    if args.json:
        print(json.dumps([{'suite': s, 'rows': strip_internal(r)} for s, r in suite_results], ensure_ascii=False, indent=2))
        return 0

    md = render_markdown(suite_results, 'python3 scripts/backtest-scoreboard/run_wasmtime.py (wasmtime)', corpus=corpus)
    if args.write:
        DOC_PATH.write_text(md, encoding='utf-8')
        red_n = write_failure_snapshots(suite_results)
        TRIALS_SUMMARY_MD.write_text(render_trials_summary(), encoding='utf-8')
        total = sum(len(r) for _, r in suite_results)
        print(f'Wrote {DOC_PATH} ({total} rows, {red_n} red snapshots) and {TRIALS_SUMMARY_MD}')
    else:
        print(md)
    return 0


if __name__ == '__main__':
    sys.exit(main())
