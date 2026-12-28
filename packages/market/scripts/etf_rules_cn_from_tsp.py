# SPDX-License-Identifier: AGPL-3.0-only
"""沪深 ETF 的交易所名单 (当天能卖的 T+0、涨跌幅 20% 的) 转成 src/etf-rules-cn.ts (#3039).

名单本身是交易所公布的事实, 这里照搬 TSP 整理好的快照 (shy3130/tick-stock-panel@e86be45, MIT,
packages/tivelo-market-cn/src/tivelo_market_cn/etf_presets/exchange.json, as_of 2026-12-18, 2026-12-24 读),
不按简称、不按代码段猜 (TSP etf_rules.py 头注释的口径: 「交易所名单按可确认的日期生效，禁止用简称猜例外」).
每个代码从哪天起适用: effective_from 有就用它, 没有用上市日 (listing_dates); history 里有截止日的区间单列.
来源网址 (sources) 原样带进生成的文件头.

用法 (在仓库根目录):
    python3 packages/market/scripts/etf_rules_cn_from_tsp.py <tick-stock-panel 目录>
再 `pnpm exec vp check --fix packages/market/src/etf-rules-cn.ts`. 只用标准库.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "src" / "etf-rules-cn.ts"
PRESET = "packages/tivelo-market-cn/src/tivelo_market_cn/etf_presets/exchange.json"
VENUES = {"SH": "XSHG", "SZ": "XSHE"}


def ref(symbol: str) -> str:
    code, venue = symbol.split(".")
    return f"{code}.{VENUES[venue]}"


def main() -> None:
    root = Path(sys.argv[1])
    data = json.loads((root / PRESET).read_text(encoding="utf-8"))
    commit = subprocess.run(
        ["git", "-C", str(root), "rev-parse", "--short=7", "HEAD"], capture_output=True, text=True, check=True
    ).stdout.strip()
    since = {**data["listing_dates"], **data["effective_from"]}

    def table(key: str) -> dict[str, str]:
        return {ref(s): since[s] for s in sorted(data[key])}

    history = [
        {"ref": ref(row["symbol"]), "from": row["effective_from"], "until": row["effective_to"], **(
            {"priceLimitPercent": round(row["limit_pct"] * 100)} if row.get("limit_pct") is not None else {}
        ), **({"settlement": "T+0" if row["sell_lag_sessions"] == 0 else "T+1"} if row.get("sell_lag_sessions") is not None else {})}
        for row in data["history"]
    ]
    sources = "\n".join(f"//   {url}" for url in data["sources"])
    lines = [
        "// SPDX-License-Identifier: AGPL-3.0-only AND MIT",
        "//",
        "// 生成的文件，别手改：packages/market/scripts/etf_rules_cn_from_tsp.py 从 TSP 整理的交易所名单快照转来（#3039）。",
        f"// 出处：shy3130/tick-stock-panel@{commit}（MIT）{PRESET}，快照日 {data['as_of']}，2026-12-24 读；",
        "// 原许可证：MIT License, Copyright (c) 2026 tick-stock-panel contributors（全文见 THIRD_PARTY_NOTICES.md 的 MIT 段）。",
        "// 名单是交易所公布的事实，TSP 收集自下面这些页面（原样照录）：",
        sources,
        "// 快照日之后新上市或调出名单的 ETF 不在表里：按交易所默认的 ±10%、T+1 算（待核对，名单要定期重转）。",
        "",
        f"export const ETF_RULES_AS_OF = '{data['as_of']}'",
        "",
        "/** 当天买入当天能卖（T+0）的 ETF：品种 id → 从哪天起（上市日或交易所公布的生效日）。跨境、债券、黄金、货币类大都在这里。 */",
        f"export const ETF_SAME_DAY: Readonly<Record<string, string>> = {json.dumps(table('same_day'), ensure_ascii=False)}",
        "",
        "/** 涨跌幅 20% 的 ETF（跟踪创业板、科创板等 20% 品种的指数）：品种 id → 从哪天起。 */",
        f"export const ETF_TWENTY_PERCENT: Readonly<Record<string, string>> = {json.dumps(table('twenty_percent'), ensure_ascii=False)}",
        "",
        "/** 只在一段日子里适用的（[from, until] 两头都含，交易所当地日期）。 */",
        "export const ETF_RULE_HISTORY: readonly {",
        "  ref: string",
        "  from: string",
        "  until: string",
        "  priceLimitPercent?: number",
        "  settlement?: 'T+0' | 'T+1'",
        f"}}[] = {json.dumps(history, ensure_ascii=False)}",
        "",
    ]
    OUT.write_text("\n".join(lines), encoding="utf-8")
    print(f"wrote {OUT}: {len(data['same_day'])} T+0, {len(data['twenty_percent'])} 20%, {len(history)} history")


if __name__ == "__main__":
    main()
