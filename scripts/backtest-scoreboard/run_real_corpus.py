# SPDX-License-Identifier: AGPL-3.0-only
"""Run the 200+ real public GitHub Pine strategy corpus against packages/pine-wasm/wasm/pine.wasm.

Only pinned URLs and commit/blob SHAs live in scripts/backtest-scoreboard/real-pine-corpus.json.
Script source text is cached strictly in the OS temp directory and never committed to git.
"""

import argparse
import concurrent.futures
import json
import math
import os
import pathlib
import re
import sys
import tempfile
import time
import urllib.request
from collections import Counter

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
REPO = SCRIPT_DIR.parents[1]
MANIFEST_PATH = SCRIPT_DIR / 'real-pine-corpus.json'
OUT_PATH = REPO / 'docs/parity/backtest-real-corpus.json'
CACHE_DIR = pathlib.Path(tempfile.gettempdir()) / 'katanaview-pine-corpus'

sys.path.insert(0, str(SCRIPT_DIR))
import run_wasmtime as rw  # noqa: E402

ACCEPTED_KWARGS = {
    'strategy.entry': {'id', 'direction', 'qty', 'limit', 'stop', 'oca_name', 'oca_type', 'comment', 'alert_message'},
    'strategy.order': {'id', 'direction', 'qty', 'limit', 'stop', 'oca_name', 'oca_type', 'comment', 'alert_message'},
    'strategy.exit': {
        'id', 'from_entry', 'qty', 'qty_percent', 'profit', 'limit', 'loss', 'stop',
        'trail_price', 'trail_points', 'trail_offset', 'oca_name', 'comment',
        'comment_profit', 'comment_loss', 'comment_trailing', 'alert_message',
        'alert_profit', 'alert_loss', 'alert_trailing',
    },
    'strategy.close': {'id', 'comment', 'qty', 'qty_percent', 'immediately', 'alert_message'},
    'strategy.close_all': {'comment', 'immediately', 'alert_message'},
    'strategy.cancel': {'id'},
    'strategy.cancel_all': set(),
    'strategy': {
        'title', 'shorttitle', 'overlay', 'format', 'precision', 'scale', 'pyramiding',
        'calc_on_order_fills', 'calc_on_every_tick', 'max_bars_back', 'backtest_fill_limits_assumption',
        'default_qty_type', 'default_qty_value', 'initial_capital', 'currency', 'slippage',
        'commission_type', 'commission_value', 'process_orders_on_close', 'close_entries_rule',
        'margin_long', 'margin_short', 'explicit_plot_zorder', 'max_lines_count', 'max_labels_count',
        'max_boxes_count', 'calc_bars_count', 'risk_free_rate', 'use_bar_magnifier',
        'fill_orders_on_standard_ohlc', 'max_polylines_count', 'dynamic_requests', 'behind_chart',
        'timeframe', 'timeframe_gaps', 'backadjustment',
    },
}

# Maps TradingView scoreboard case IDs to comment/string-stripped regexes measured on the real corpus.
CASE_USAGE_PATTERNS = {
    'tv-decl-initial-capital': r'\binitial_capital\s*=',
    'tv-decl-qty-fixed': r'\bstrategy\.fixed\b',
    'tv-decl-qty-cash': r'\bstrategy\.cash\b',
    'tv-decl-qty-percent-of-equity': r'\bstrategy\.percent_of_equity\b',
    'tv-decl-commission-percent': r'\bstrategy\.commission\.percent\b',
    'tv-decl-commission-cash-per-order': r'\bstrategy\.commission\.cash_per_order\b',
    'tv-decl-commission-cash-per-contract': r'\bstrategy\.commission\.cash_per_contract\b',
    'tv-decl-slippage': r'\bslippage\s*=',
    'tv-decl-pyramiding': r'\bpyramiding\s*=',
    'tv-decl-margin-long': r'\bmargin_long\s*=',
    'tv-decl-margin-short': r'\bmargin_short\s*=',
    'tv-decl-currency': r'\bcurrency\s*=',
    'tv-decl-process-orders-on-close': r'\bprocess_orders_on_close\s*=',
    'tv-decl-calc-on-every-tick': r'\bcalc_on_every_tick\s*=',
    'tv-decl-calc-on-order-fills': r'\bcalc_on_order_fills\s*=',
    'tv-decl-close-entries-rule-any': r'\bclose_entries_rule\s*=',
    'tv-decl-backtest-fill-limits-assumption': r'\bbacktest_fill_limits_assumption\s*=',
    'tv-decl-use-bar-magnifier': r'\buse_bar_magnifier\s*=',
    'tv-decl-fill-orders-on-standard-ohlc': r'\bfill_orders_on_standard_ohlc\s*=',
    'tv-decl-risk-free-rate': r'\brisk_free_rate\s*=',
    'tv-decl-calc-bars-count': r'\bcalc_bars_count\s*=',
    'tv-fn-entry-market-reversal': r'\bstrategy\.entry\s*\(',
    'tv-fn-entry-limit-stop': r'\bstrategy\.entry\s*\([^)]*\b(?:limit|stop)\s*=(?!=)',
    'tv-fn-entry-oca-cancel': r'\bstrategy\.oca\.cancel\b',
    'tv-fn-entry-oca-reduce': r'\bstrategy\.oca\.reduce\b',
    'tv-fn-entry-alert-params': r'\bstrategy\.entry\s*\([^)]*\b(?:alert_message|disable_alert)\s*=',
    'tv-fn-order-no-pyramiding-no-reversal': r'\bstrategy\.order\s*\(',
    'tv-fn-order-alert-params': r'\bstrategy\.order\s*\([^)]*\b(?:alert_message|disable_alert)\s*=',
    'tv-fn-exit-limit-stop': r'\bstrategy\.exit\s*\(',
    'tv-fn-exit-profit-loss-ticks': r'\bstrategy\.exit\s*\([^)]*\b(?:profit|loss)\s*=(?!=)',
    'tv-fn-exit-partial-qty-percent': r'\bstrategy\.exit\s*\([^)]*\bqty_percent\s*=',
    'tv-fn-exit-trailing-stop': r'\btrail_(?:points|price)\s*=',
    'tv-fn-exit-trailing-silent-offset': r'\btrail_offset\s*=',
    'tv-fn-exit-oca-and-alerts': r'\bstrategy\.exit\s*\([^)]*\b(?:oca_name|alert_message|alert_profit|alert_loss|alert_trailing|disable_alert)\s*=',
    'tv-fn-close-partial-and-comment': r'\bstrategy\.close\s*\(',
    'tv-fn-close-immediately-and-alerts': r'\bstrategy\.close\s*\([^)]*\b(?:immediately|alert_message|disable_alert)\s*=',
    'tv-fn-close-all': r'\bstrategy\.close_all\s*\(',
    'tv-fn-close-all-immediately-and-alerts': r'\bstrategy\.close_all\s*\([^)]*\b(?:immediately|alert_message|disable_alert)\s*=',
    'tv-fn-cancel': r'\bstrategy\.cancel\s*\(',
    'tv-fn-cancel-all': r'\bstrategy\.cancel_all\s*\(',
    'tv-fn-default-entry-qty': r'\bstrategy\.default_entry_qty\s*\(',
    'tv-fn-convert-currency': r'\bstrategy\.convert_to_(?:account|symbol)\s*\(',
    'tv-risk-allow-entry-in': r'\bstrategy\.risk\.allow_entry_in\s*\(',
    'tv-risk-max-position-size': r'\bstrategy\.risk\.max_position_size\s*\(',
    'tv-risk-max-drawdown': r'\bstrategy\.risk\.max_drawdown\s*\(',
    'tv-risk-max-intraday-loss': r'\bstrategy\.risk\.max_intraday_loss\s*\(',
    'tv-risk-max-intraday-filled-orders': r'\bstrategy\.risk\.max_intraday_filled_orders\s*\(',
    'tv-risk-max-cons-loss-days': r'\bstrategy\.risk\.max_cons_loss_days\s*\(',
    'tv-risk-alert-message': r'\bstrategy\.risk\.[a-z_]+\s*\([^)]*\balert_message\s*=',
    'tv-var-position': r'\bstrategy\.(?:position_size|position_avg_price|position_entry_name)\b',
    'tv-var-profit-summary': r'\bstrategy\.(?:netprofit|grossprofit|grossloss)(?:_percent)?\b',
    'tv-var-openprofit-equity-no-comm': r'\bstrategy\.(?:openprofit|equity)\b',
    'tv-var-openprofit-equity-with-comm': r'\bstrategy\.(?:openprofit|equity)\b',
    'tv-var-trade-counts': r'\bstrategy\.(?:closedtrades|opentrades|wintrades|losstrades|eventrades)\b',
    'tv-var-avg-trade-and-win': r'\bstrategy\.avg_(?:trade|winning_trade)(?:_percent)?\b',
    'tv-var-avg-losing-trade-sign': r'\bstrategy\.avg_losing_trade(?:_percent)?\b',
    'tv-var-max-drawdown-runup': r'\bstrategy\.max_(?:drawdown|runup)(?:_percent)?\b',
    'tv-var-max-contracts-held': r'\bstrategy\.max_contracts_held_(?:all|long|short)\b',
    'tv-var-margin-liquidation-price': r'\bstrategy\.margin_liquidation_price\b',
    'tv-var-closedtrades-first-index': r'\bstrategy\.closedtrades\.first_index\b',
    'tv-var-opentrades-capital-held': r'\bstrategy\.opentrades\.capital_held\b',
    'tv-ct-entry-fields': r'\bstrategy\.closedtrades\.entry_(?:bar_index|time|price|id|comment)\b',
    'tv-ct-exit-fields': r'\bstrategy\.closedtrades\.exit_(?:bar_index|time|price|id|comment)\b',
    'tv-ct-pnl-fields': r'\bstrategy\.closedtrades\.(?:size|profit|profit_percent|commission)\b',
    'tv-ct-excursion-fields': r'\bstrategy\.closedtrades\.max_(?:runup|drawdown)(?:_percent)?\b',
    'tv-ot-entry-fields': r'\bstrategy\.opentrades\.entry_(?:bar_index|time|price|id|comment)\b',
    'tv-ot-pnl-fields': r'\bstrategy\.opentrades\.(?:size|profit|profit_percent|commission)\b',
    'tv-ot-excursion-fields': r'\bstrategy\.opentrades\.max_(?:runup|drawdown)(?:_percent)?\b',
    'tv-broker-next-bar-open': r'\bstrategy\.entry\s*\(',
    'tv-broker-intrabar-ohlc-path': r'\bstrategy\.exit\s*\(',
    'tv-broker-gap-fill': r'\b(?:limit|stop)\s*=(?!=)',
    'tv-broker-margin-reject-and-call': r'\bmargin_(?:long|short)\s*=',
    'tv-broker-ruin': r'\binitial_capital\s*=',
    'tv-fn-silent-ignore-when': r'\bstrategy\.(?:entry|order|exit|close|close_all)\s*\([^)]*\bwhen\s*=(?!=)',
    'tv-fn-silent-ignore-unknown-kwarg': r'\bstrategy\.(?:entry|order|exit|close|close_all)\s*\([^)]*\bwhen\s*=(?!=)',
    'tv-fn-request-security': r'\b(?:request\.)?security\s*\(',
}


def make_corpus_bars(n: int = 500) -> list[list[float]]:
    bars = []
    t0 = 1704067200000
    step = 300000
    price = 42000.0
    for i in range(n):
        drift = 45.0 * math.sin(i / 18.0) + 18.0 * math.cos(i / 7.0) + 6.0 * math.sin(i / 3.0)
        o = round(price, 2)
        c = round(max(1000.0, o + drift), 2)
        amp = 35.0 + 25.0 * abs(math.sin(i / 5.0))
        h = round(max(o, c) + amp, 2)
        l = round(max(500.0, min(o, c) - amp), 2)
        v = round(100.0 + 50.0 * abs(math.cos(i / 9.0)), 2)
        bars.append([t0 + i * step, o, h, l, c, v])
        price = c
    return bars


def strip_comments_and_strings(src: str) -> str:
    lines = []
    for line in src.splitlines():
        if line.lstrip().startswith('//@version'):
            lines.append(line)
            continue
        out = []
        i = 0
        n = len(line)
        in_q = None
        while i < n:
            ch = line[i]
            if in_q:
                if ch == '\\' and i + 1 < n:
                    out.append('  ')
                    i += 2
                    continue
                if ch == in_q:
                    in_q = None
                    out.append(ch)
                else:
                    out.append(' ')
                i += 1
            else:
                if ch == '/' and i + 1 < n and line[i + 1] == '/':
                    break
                if ch in ('"', "'"):
                    in_q = ch
                    out.append(ch)
                    i += 1
                else:
                    out.append(ch)
                    i += 1
        lines.append(''.join(out))
    return '\n'.join(lines)


def extract_call_kwargs(code: str, fn_name: str) -> list[set[str]]:
    results = []
    pat = re.compile(r'(?<![\w.])' + re.escape(fn_name) + r'\s*\(')
    for m in pat.finditer(code):
        start = m.end()
        depth = 1
        i = start
        n = len(code)
        buf = []
        while i < n and depth > 0:
            ch = code[i]
            if ch in '([':
                depth += 1
            elif ch in ')]':
                depth -= 1
                if depth == 0:
                    break
            if depth == 1:
                buf.append(ch)
            i += 1
        kwargs = set()
        for part in ''.join(buf).split(','):
            km = re.match(r'^\s*([A-Za-z_]\w*)\s*=(?!=)', part)
            if km:
                kwargs.add(km.group(1))
        results.append(kwargs)
    return results


def detect_silent_ignores(clean_code: str) -> list[str]:
    hits = []
    for fn_name, allowed in ACCEPTED_KWARGS.items():
        for kw_set in extract_call_kwargs(clean_code, fn_name):
            if fn_name == 'strategy' and 'fill_orders_on_standard_ohlc' in kw_set:
                hits.append('strategy(fill_orders_on_standard_ohlc=)')
            if fn_name == 'strategy.exit':
                if 'trail_offset' in kw_set and 'trail_price' not in kw_set and 'trail_points' not in kw_set:
                    hits.append('strategy.exit(trail_offset=)')
                if 'comment_trailing' in kw_set and 'trail_price' not in kw_set and 'trail_points' not in kw_set:
                    hits.append('strategy.exit(comment_trailing=)')
            for kw in sorted(kw_set):
                if kw not in allowed:
                    hits.append(f'{fn_name}({kw}=)')
    return sorted(set(hits))


def normalize_failure_reason(ok: bool, err_diags: list[dict], warn_ignored: list[dict], silent: list[str], raw_err) -> str | None:
    if not ok:
        if err_diags:
            d = err_diags[0]
            code = d.get('code') or 'ERROR'
            msg = (d.get('message') or '').strip()
            if code == 'PINE0002' and 'version 5' in msg:
                return 'PINE0002: 不支持 Pine Script v5'
            if code == 'PINE0002' and 'version 4' in msg:
                return 'PINE0002: 不支持 Pine Script v4'
            if code == 'PINE0002':
                return 'PINE0002: 不支持其他/缺失 Pine 版本声明'
            if code == 'PINE9005':
                return 'PINE9005: strategy.exit 移动止损未实现'
            if code == 'PINE3010':
                return 'PINE3010: input 默认值要求编译期常量'
            if code == 'PINE4021':
                return 'PINE4021: request.security 跨更细周期未提供细粒度 K 线'
            if code == 'PINE3050':
                return 'PINE3050: 未定义内置颜色/常量'
            if code == 'PINE4008':
                return 'PINE4008: 未定义变量或内置指标（如 ta.vwap）'
            if code == 'PINE4007':
                return 'PINE4007: 缺少内置函数'
            if code == 'PINE3001':
                return 'PINE3001: 脚本缺少或重复声明 strategy()/indicator()'
            if code.startswith('PINE1'):
                return f'{code}: 词法或语法解析失败'
            return f'{code}: {msg[:60]}'
        return f'RUNTIME: {str(raw_err)[:60]}'
    if silent:
        return f'静默忽略参数（0 告警，如 {silent[0]}）'
    if warn_ignored:
        return 'PINE7001/7003/7005: 参数被引擎告警忽略'
    return None


def ensure_cached(scripts: list[dict]) -> dict[str, str]:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    token = os.environ.get('GITHUB_TOKEN') or os.environ.get('GH_TOKEN')
    missing = [s for s in scripts if not (CACHE_DIR / f"{s['blob_sha']}.pine").exists()]

    def fetch_one(s: dict) -> tuple[str, str | None]:
        fp = CACHE_DIR / f"{s['blob_sha']}.pine"
        if fp.exists() and fp.stat().st_size > 0:
            return s['blob_sha'], fp.read_text(encoding='utf-8', errors='replace')
        # Try pinned raw.githubusercontent.com first; fallback to GitHub blob API if token exists
        raw_url = f"https://raw.githubusercontent.com/{s['repo']}/{s['commit_sha']}/{s['path']}"
        headers = {'User-Agent': 'KATANAview-backtest-scoreboard'}
        try:
            req = urllib.request.Request(raw_url, headers=headers)
            with urllib.request.urlopen(req, timeout=20) as resp:
                txt = resp.read().decode('utf-8', errors='replace')
            fp.write_text(txt, encoding='utf-8')
            return s['blob_sha'], txt
        except Exception:
            if not token:
                return s['blob_sha'], None
            api_url = f"https://api.github.com/repos/{s['repo']}/git/blobs/{s['blob_sha']}"
            api_headers = {
                'Authorization': f'Bearer {token}',
                'Accept': 'application/vnd.github.raw+json',
                'User-Agent': 'KATANAview-backtest-scoreboard',
            }
            try:
                req = urllib.request.Request(api_url, headers=api_headers)
                with urllib.request.urlopen(req, timeout=20) as resp:
                    txt = resp.read().decode('utf-8', errors='replace')
                fp.write_text(txt, encoding='utf-8')
                return s['blob_sha'], txt
            except Exception:
                return s['blob_sha'], None

    if missing:
        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
            list(ex.map(fetch_one, missing))

    sources = {}
    for s in scripts:
        fp = CACHE_DIR / f"{s['blob_sha']}.pine"
        if fp.exists():
            sources[s['blob_sha']] = fp.read_text(encoding='utf-8', errors='replace')
    return sources


def run_corpus(runner=None, write_out: bool = True) -> dict:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding='utf-8'))
    scripts = manifest['scripts']
    sources = ensure_cached(scripts)
    if runner is None:
        runner = rw.PineWasmRunner(rw.WASM_PATH)

    bars = make_corpus_bars(500)
    t0 = time.perf_counter()
    case_counts = {cid: 0 for cid in CASE_USAGE_PATTERNS}
    compiled_pats = {cid: re.compile(pat) for cid, pat in CASE_USAGE_PATTERNS.items()}

    reason_counts = Counter()
    reason_examples: dict[str, list[str]] = {}
    script_rows = []
    missing_download = 0

    for s in scripts:
        src = sources.get(s['blob_sha'])
        if src is None:
            missing_download += 1
            reason = 'FETCH_ERROR: 无法从 GitHub 拉取该版本文件'
            reason_counts[reason] += 1
            script_rows.append({
                'repo': s['repo'],
                'path': s['path'],
                'commit_sha': s['commit_sha'],
                'blob_sha': s['blob_sha'],
                'html_url': s['html_url'],
                'version': s['declared_version'],
                'raw_ok': False,
                'strict_run_ok': False,
                'accurate': '红',
                'silent_ignored': [],
                'warn_ignored_codes': [],
                'failure_reason': reason,
            })
            continue

        clean = strip_comments_and_strings(src)
        for cid, pat in compiled_pats.items():
            if pat.search(clean):
                case_counts[cid] += 1

        silent = detect_silent_ignores(clean)
        try:
            raw = runner.run(src, bars, interval_ms=300000, tick=0.01)
        except Exception as e:
            raw = {'ok': False, 'error': f'wasm trap: {e}'}

        ok = bool(raw.get('ok'))
        diags = rw.extract_diagnostics(raw)
        warn_ignored = [d for d in diags if d.get('code') in rw.IGNORED_WARNING_CODES]
        err_diags = [d for d in diags if d.get('severity') != 'warning']
        strict_ok = ok and not warn_ignored and not silent
        acc = '未验' if strict_ok else '红'
        reason = normalize_failure_reason(ok, err_diags, warn_ignored, silent, raw.get('error'))
        if reason:
            reason_counts[reason] += 1
            ex_list = reason_examples.setdefault(reason, [])
            if len(ex_list) < 3:
                ex_list.append(f"{s['repo']}/{s['path']}@{s['commit_sha'][:7]}")

        script_rows.append({
            'repo': s['repo'],
            'path': s['path'],
            'commit_sha': s['commit_sha'],
            'blob_sha': s['blob_sha'],
            'html_url': s['html_url'],
            'version': s['declared_version'],
            'raw_ok': ok,
            'strict_run_ok': strict_ok,
            'accurate': acc,
            'silent_ignored': silent,
            'warn_ignored_codes': sorted({d.get('code') for d in warn_ignored if d.get('code')}),
            'failure_reason': reason,
        })

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    total = len(script_rows)

    def summarize(sub: list[dict]) -> dict:
        n = len(sub)
        raw_ok = sum(1 for r in sub if r['raw_ok'])
        strict_ok = sum(1 for r in sub if r['strict_run_ok'])
        silent_red = sum(1 for r in sub if r['raw_ok'] and r['silent_ignored'])
        warn_red = sum(1 for r in sub if r['raw_ok'] and not r['silent_ignored'] and r['warn_ignored_codes'])
        err_red = sum(1 for r in sub if not r['raw_ok'])
        acc_red = sum(1 for r in sub if r['accurate'] == '红')
        acc_unverified = sum(1 for r in sub if r['accurate'] == '未验')
        return {
            'total': n,
            'raw_ok': raw_ok,
            'raw_ok_pct': round(100.0 * raw_ok / max(1, n), 1),
            'strict_run_ok': strict_ok,
            'strict_run_ok_pct': round(100.0 * strict_ok / max(1, n), 1),
            'error_red': err_red,
            'silent_ignore_red': silent_red,
            'warn_ignore_red': warn_red,
            'accurate_red': acc_red,
            'accurate_unverified': acc_unverified,
        }

    by_version = {
        'v6': summarize([r for r in script_rows if r['version'] == 'v6']),
    }

    failure_reasons = [
        {
            'reason': reason,
            'count': cnt,
            'pct': round(100.0 * cnt / max(1, total), 1),
            'examples': reason_examples.get(reason, []),
        }
        for reason, cnt in reason_counts.most_common()
    ]

    case_usage = {
        cid: {'count': cnt, 'pct': round(100.0 * cnt / max(1, total), 1)}
        for cid, cnt in sorted(case_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    }

    report = {
        'schema_version': 1,
        'sampled_date': manifest['sampled_date'],
        'manifest_path': 'scripts/backtest-scoreboard/real-pine-corpus.json',
        'runner': 'python3 scripts/backtest-scoreboard/run_real_corpus.py (wasmtime)',
        'bars_count': len(bars),
        'interval_ms': 300000,
        'elapsed_ms': elapsed_ms,
        'total_scripts': total,
        'unique_repos': len({r['repo'] for r in script_rows}),
        'missing_downloads': missing_download,
        'by_version': by_version,
        'failure_reasons': failure_reasons,
        'case_usage': case_usage,
        'scripts': script_rows,
    }

    if write_out:
        OUT_PATH.write_text(rw.oxfmt_json(report) + '\n', encoding='utf-8')
    return report


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--no-write', action='store_true')
    args = parser.parse_args()
    report = run_corpus(write_out=not args.no_write)
    bv = report['by_version']
    print(f"Real Pine Corpus ({report['total_scripts']} scripts across {report['unique_repos']} repos, {report['elapsed_ms']} ms):")
    for k in ('v6',):
        s = bv[k]
        print(
            f"  {k:3s}: total={s['total']:3d} | raw_ok={s['raw_ok']:3d} ({s['raw_ok_pct']:5.1f}%)"
            f" | strict_run={s['strict_run_ok']:3d} ({s['strict_run_ok_pct']:5.1f}%)"
            f" | silent_red={s['silent_ignore_red']} | warn_red={s['warn_ignore_red']} | acc_red={s['accurate_red']}"
        )
    if not args.no_write:
        print(f'Wrote {OUT_PATH}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
