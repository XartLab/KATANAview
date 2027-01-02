# SPDX-License-Identifier: AGPL-3.0-only
"""Execute the backtest alignment scoreboard against packages/pine-wasm/wasm/pine.wasm via wasmtime."""

import argparse
import json
import math
import pathlib
import statistics
import struct
import sys
import time
import wasmtime

REPO = pathlib.Path(__file__).resolve().parents[2]
WASM_PATH = REPO / 'packages/pine-wasm/wasm/pine.wasm'
SUITE_DIR = REPO / 'scripts/backtest-scoreboard'
DOC_PATH = REPO / 'docs/parity/backtest-scoreboard.md'

SUITE_ORDER = ('tradingview', 'mt5', 'vectorbt-pro')
STATUS_ORDER = ('绿', '红', '待核对', '未验', '不做')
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

    if not ok:
        err_msg = '; '.join(f"{d.get('code')}: {d.get('message')}" for d in diags) or str(res.get('error'))
        return {
            'can_run': ('红', f'执行报错: {err_msg}'),
            'accurate': ('红', '脚本未跑通'),
            'ui': (case['ui']['status'], case['ui']['note']),
            'fast': (case['fast']['status'], case['fast']['note']),
        }

    silent_reason = case.get('silent_ignore_known')
    if ignored_warns:
        codes = ', '.join(sorted({w.get('code', '') for w in ignored_warns}))
        msg = ignored_warns[0].get('message', '')
        can_run = ('红', f'引擎忽略参数（{codes}: {msg}）')
    elif silent_reason:
        can_run = ('红', f'引擎静默忽略参数（无告警）：{silent_reason}')
    else:
        can_run = ('绿', '无报错、无忽略告警')

    # Run hand-calculated checks
    failures = []
    passed = []
    for chk in case.get('checks', []):
        c_ok, c_msg = eval_check(res, chk)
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

    return {
        'can_run': can_run,
        'accurate': accurate,
        'ui': (case['ui']['status'], case['ui']['note']),
        'fast': (case['fast']['status'], case['fast']['note']),
    }


def evaluate_suite(runner: PineWasmRunner, suite: dict, skip_bench: bool) -> list[dict]:
    rows = []
    for case in suite['cases']:
        kind = case['kind']
        if kind == 'pine_case':
            res = eval_pine_case(runner, case)
        elif kind == 'report_feature':
            res = {
                'can_run': (case['can_run']['status'], case['can_run']['note']),
                'accurate': (case['accurate']['status'], case['accurate']['note']),
                'ui': (case['ui']['status'], case['ui']['note']),
                'fast': (case['fast']['status'], case['fast']['note']),
            }
        elif kind == 'speed_benchmark':
            res = run_speed_bench(runner, case, skip_bench)
        else:
            raise ValueError(f'unknown case kind: {kind}')
        rows.append({'case': case, 'result': res})
    return rows


def count_statuses(rows: list[dict], key: str) -> dict[str, int]:
    counts = {s: 0 for s in STATUS_ORDER}
    for r in rows:
        st = r['result'][key][0]
        counts[st] = counts.get(st, 0) + 1
    return counts


def fmt_counts(counts: dict[str, int]) -> str:
    return ' / '.join(f'{k} {counts[k]}' for k in STATUS_ORDER if counts.get(k, 0) > 0)


def render_markdown(suite_results: list[tuple[dict, list[dict]]], runner_label: str) -> str:
    lines = [
        '# 回测对齐记分牌',
        '',
        '本记分牌按 [Issue #3986](https://github.com/XartLab/KATANAview/issues/3986) 建立，只负责出题与客观记分，不改动任何回测引擎代码。',
        '',
        '- **运行命令**：`pnpm scoreboard:backtest`（等价于 `node scripts/backtest-scoreboard.mjs`；无 Node 环境可运行 `python3 scripts/backtest-scoreboard/run_wasmtime.py`）',
        f'- **本次实测运行器**：`{runner_label}`（直接加载 `packages/pine-wasm/wasm/pine.wasm`）',
        '- **记分原则**：四栏（**能跑 / 算得对 / 点得到 / 够快**）分开记，**不合成总分**；引擎忽略（含静默忽略与告警忽略）的参数算 `红`；官方文档未写清且未实导对账的标 `待核对`，不标 `绿`；需真实浏览器或本机原生硬件复测的标 `未验`。',
        '',
    ]

    for suite, rows in suite_results:
        c_run = count_statuses(rows, 'can_run')
        c_acc = count_statuses(rows, 'accurate')
        c_ui = count_statuses(rows, 'ui')
        c_fast = count_statuses(rows, 'fast')
        lines.extend([
            f'## {suite["title"]}（共 {len(rows)} 项）',
            '',
            '| 维度 | 统计（分开记，不合成总分） |',
            '| --- | --- |',
            f'| 能跑 | {fmt_counts(c_run)} |',
            f'| 算得对 | {fmt_counts(c_acc)} |',
            f'| 点得到 | {fmt_counts(c_ui)} |',
            f'| 够快 | {fmt_counts(c_fast)} |',
            '',
        ])

        cur_sec = None
        for item in rows:
            c = item['case']
            r = item['result']
            if c['section'] != cur_sec:
                cur_sec = c['section']
                lines.append(f'### {cur_sec}')
                lines.append('')
                lines.append('| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 实测说明 |')
                lines.append('| --- | --- | --- | --- | --- | --- | --- | --- |')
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
            lines.append(
                f"| `{c['id']}` | {feat} | [官方链接]({c['doc_url']}) | {r['can_run'][0]} | {r['accurate'][0]} | {r['ui'][0]} | {r['fast'][0]} | {note_text} |"
            )
        lines.append('')
    return '\n'.join(lines)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--suite', default='all')
    parser.add_argument('--no-bench', action='store_true')
    parser.add_argument('--write', action='store_true')
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()

    names = [n for n in SUITE_ORDER if (SUITE_DIR / f'{n}.json').exists()] if args.suite == 'all' else [args.suite]
    runner = PineWasmRunner(WASM_PATH)
    suite_results = []
    for name in names:
        suite = json.loads((SUITE_DIR / f'{name}.json').read_text(encoding='utf-8'))
        suite_results.append((suite, evaluate_suite(runner, suite, skip_bench=args.no_bench)))

    if args.json:
        print(json.dumps([{'suite': s, 'rows': r} for s, r in suite_results], ensure_ascii=False, indent=2))
        return 0

    md = render_markdown(suite_results, 'python3 scripts/backtest-scoreboard/run_wasmtime.py (wasmtime)')
    if args.write:
        DOC_PATH.write_text(md, encoding='utf-8')
        total = sum(len(r) for _, r in suite_results)
        print(f'Wrote {DOC_PATH} ({total} rows across {len(suite_results)} suite(s))')
    else:
        print(md)
    return 0


if __name__ == '__main__':
    sys.exit(main())
