# SPDX-License-Identifier: AGPL-3.0-only
"""公告归类与「取全了没有」的金样例（#2745）：写出 packages/market/src/cn-announcements.vectors.json。

两部分来历不同：
- classify：手工逐条标注。标题是巨潮资讯上真实的公告原题（2026-12-06 从 www.cninfo.com.cn/new/hisAnnouncement/query 读），
  每条带公告编号 announcementId、披露日、代码，标的类别是人按「今日重要提醒」的意思判的，不是跑 TS 实现得来的；
  note 写判的理由（尤其是容易错的）。
- window / complete / coverage / scan：这个脚本自己用 Python 算（不读、不调 TS 实现），口径照 cn-announcements.ts 顶上的注释。
  交易日历只写本样例用到的休市日：2026-10-01~10-07（国庆）。

重跑：python3 -I packages/market/scripts/cn_announcements_vectors.py，再 pnpm exec vp check --fix packages/market/src/cn-announcements.vectors.json（仓库的格式）。
"""

import json
import pathlib
from datetime import date, datetime, timedelta, timezone

OUT = pathlib.Path(__file__).resolve().parent.parent / "src" / "cn-announcements.vectors.json"
BJ = timezone(timedelta(hours=8))
HOLIDAYS = {date(2026, 10, d) for d in range(1, 8)}

# ---- classify：手工标注 ---------------------------------------------------------------
# (公告编号, 披露日, 代码, 标题, 类别, 理由)
CLASSIFY = [
    ("1225708771", "2026-12-04", "688489", "关于股票交易严重异常波动的公告", "severeAbnormal", ""),
    ("1225697802", "2026-11-30", "688066", "关于股票交易严重异常波动公告", "severeAbnormal", "*ST 名字的票"),
    ("1225697899", "2026-11-30", "300044", "关于股票交易严重异常波动暨退市风险的提示性公告", "severeAbnormal", "同时提退市风险，先按严重异常波动"),
    ("1225706308", "2026-12-04", "000536", "股票交易异常波动公告", "abnormal", ""),
    ("1225710178", "2026-12-04", "002528", "关于公司股票交易异常波动暨风险提示的公告", "abnormal", ""),
    ("1225710324", "2026-12-04", "603169", "兰石集团关于对《兰石重装关于股票交易异常波动的问询函》的回函", "abnormal", "大股东对异常波动问询的回函，跟异常波动走，不按「问询函」归监管"),
    ("1225709537", "2026-12-04", "600571", "关于信雅达科技股份有限公司股票交易异常波动征询函的复函", "abnormal", ""),
    ("1225710264", "2026-12-04", "603501", "关于收到上海证券交易所关于购买资产相关事项的监管问询函的公告", "regulatory", ""),
    ("1225707156", "2026-12-04", "603083", "关于收到上海证券交易所《关于购买股权资产事项的问询函》的公告", "regulatory", ""),
    ("1225356378", "2026-06-07", "301319", "关于对深圳证券交易所关注函回复的公告", "regulatory", ""),
    ("1225709736", "2026-12-04", "300384", "关于收到北京证监局警示函的公告", "regulatory", ""),
    ("1225708822", "2026-12-04", "002073", "关于收到青岛证监局对公司采取责令改正并对相关责任人出具警示函措施的公告", "regulatory", ""),
    ("1225707970", "2026-12-04", "300294", "关于收到江西证监局《行政监管措施决定书》的公告", "regulatory", ""),
    ("1225709881", "2026-12-04", "300957", "关于落实云南证监局行政监管措施决定的整改报告", "regulatory", ""),
    ("1225704647", "2026-12-01", "920152", "关于公司收到中国证券监督管理委员会立案告知书的公告", "regulatory", ""),
    ("1225710246", "2026-12-04", "920023", "关于公司及相关当事人收到中国证券监督管理委员会广西监管局《行政处罚事先告知书》的公告", "regulatory", ""),
    ("1225412917", "2026-07-07", "002221", "联合资信评估股份有限公司关于东华能源股份有限公司及相关当事人收到深圳证券交易所公开谴责处分决定的关注公告", "regulatory", ""),
    ("1225710241", "2026-12-04", "920023", "关于公司股票被叠加实施退市风险警示的提示性公告", "regulatory", ""),
    ("1225707707", "2026-12-04", "300477", "关于公司股票被叠加实施其他风险警示相关事项的进展公告", "regulatory", ""),
    ("1225708686", "2026-12-04", "300152", "关于公司股票可能被终止上市的第八次风险提示公告", "regulatory", ""),
    ("1225709393", "2026-12-04", "688496", "清越科技关于收到股票终止上市决定的公告", "regulatory", ""),
    ("1225707491", "2026-12-04", "301076", "关于江苏新瀚新材料股份有限公司申请向特定对象发行股票的审核问询函的回复", "other", "再融资的审核问答，不是监管动作"),
    ("1225707470", "2026-12-04", "000552", "关于延期回复《关于甘肃能化股份有限公司发行股份购买资产申请的审核问询函》的公告", "other", "同上"),
    ("1225709306", "2026-12-04", "300267", "关于最近五年被证券监管部门和交易所采取监管措施或处罚及整改情况的公告", "other", "再融资例行披露"),
    ("1225706789", "2026-12-04", "603969", "天津银龙集团股份有限公司关于最近五年未被证券监管部门和交易所采取处罚或监管措施的公告", "other", "再融资例行披露"),
    ("1225709272", "2026-12-04", "002858", "关于开立募集资金现金管理专用结算账户并签订募集资金三方监管协议的公告", "other", "监管协议不是监管动作"),
    ("1225706271", "2026-12-04", "601992", "北京金隅集团股份有限公司海外监管公告", "other", ""),
    ("1225708243", "2026-12-04", "600926", "杭州银行关于董事任职资格获监管机构核准的公告", "other", ""),
    ("1225709861", "2026-12-05", "688059", "董事会关于本次交易相关主体不存在《上市公司监管指引第7号——上市公司重大资产重组相关股票异常交易监管》第十二条或《上海证券交易所上市公司自律监管指引第6号——重大资产重组》第三十条规定情形的说明", "other", "异常交易不是异常波动；超长标题"),
    ("1225710245", "2026-12-04", "920023", "股票停牌一个交易日公告", "suspend", ""),
    ("1225709857", "2026-12-05", "688059", "关于发行股份及支付现金购买资产并募集配套资金停牌前一个交易日前十大股东和前十大流通股股东持股情况的公告", "other", "重组的股东名单，不是停牌公告"),
    ("1225705459", "2026-12-04", "603030", "关于股票复牌暨风险提示的公告", "resume", ""),
    ("1225706337", "2026-12-04", "600180", "关于股票交易停牌核查结果暨复牌的风险提示公告", "resume", "含停牌也含复牌，说的是复牌"),
    ("1225709863", "2026-12-05", "688059", "关于披露发行股份及支付现金购买资产并募集配套资金预案的一般性风险提示暨公司股票复牌的公告", "resume", ""),
    ("1225709730", "2026-12-04", "300922", "关于控股股东、实际控制人增持公司股份计划实施完毕的公告", "holdings", ""),
    ("1225709075", "2026-12-04", "600530", "关于控股股东权益变动触及1%刻度暨增持计划实施进展的提示性公告", "holdings", "ST 名字的票"),
    ("1225706323", "2026-12-02", "920189", "持股 5%以上股东减持股份结果公告", "holdings", ""),
    ("1225704674", "2026-12-02", "605060", "联德股份关于控股股东之一致行动人提前终止减持计划暨未实施减持的公告", "holdings", "终止减持也是增减持的事"),
    ("1225705317", "2026-12-04", "000987", "关于增持北京控股股份的进展公告", "holdings", "公司对外买股，标题分不出，归增减持（已知误归）"),
    ("1225710418", "2026-12-04", "300091", "关于投资者诉讼事项进展的公告", "other", ""),
    ("1225710083", "2026-12-04", "300396", "关于公司股票交易被实施其他风险警示暨可能被实施退市风险警示相关事项的进展公告", "regulatory", ""),
    ("", "", "", "", "other", "空标题"),
    ("", "", "", "关于筹划重大资产重组不停牌的公告", "other", "沿用 #2474 的排除词：说的是没停牌（没读到真实实例，自拟）"),
]

# ---- window ------------------------------------------------------------------------


def is_trading_day(d: date) -> bool:
    return d.weekday() < 5 and d not in HOLIDAYS


def previous_trading_day(d: date) -> date:
    d -= timedelta(days=1)
    while not is_trading_day(d):
        d -= timedelta(days=1)
    return d


def ms(dt: datetime) -> int:
    return int(dt.timestamp() * 1000)


def bj(y, mo, d, h=0, mi=0) -> datetime:
    return datetime(y, mo, d, h, mi, tzinfo=BJ)


def window(now: datetime, requested: str | None):
    today = now.astimezone(BJ).date()
    if requested is not None:
        day = date.fromisoformat(requested)
        if day > today:
            return None
        start = datetime(day.year, day.month, day.day, tzinfo=BJ)
        return {"from": ms(start), "to": ms(start + timedelta(days=1)), "firstDate": requested, "lastDate": requested, "sinceClose": False}
    local = now.astimezone(BJ)
    closed = is_trading_day(today) and local.hour * 60 + local.minute >= 15 * 60
    if closed:
        since = today
    else:
        # 今天之前（含今天，只要还没收盘就不算）最近的一个交易日：严格早于今天的那一个。
        since = previous_trading_day(today)
    end = datetime(today.year, today.month, today.day, tzinfo=BJ) + timedelta(days=1)
    return {
        "from": ms(datetime(since.year, since.month, since.day, 15, tzinfo=BJ)),
        "to": ms(end),
        "firstDate": since.isoformat(),
        "lastDate": today.isoformat(),
        "sinceClose": True,
    }


WINDOW_CASES = [
    ("周五盘中：上一个交易日 15:00 以来", bj(2026, 12, 4, 10, 0), None),
    ("周五 14:59 还没收盘", bj(2026, 12, 4, 14, 59), None),
    ("周五 15:00 收盘那一刻起算今天", bj(2026, 12, 4, 15, 0), None),
    ("周六上午：周五 15:00 以来", bj(2026, 12, 5, 9, 0), None),
    ("北京时间周六 00:30（UTC 还是周五）", bj(2026, 12, 5, 0, 30), None),
    ("周一盘前：周五 15:00 以来", bj(2026, 12, 7, 8, 30), None),
    ("国庆假期里：节前最后一个交易日 15:00 以来", bj(2026, 10, 3, 12, 0), None),
    ("节后第一个交易日盘前", bj(2026, 10, 8, 9, 0), None),
    ("写了日子：那一天全天", bj(2026, 12, 6, 10, 0), "2026-12-04"),
    ("写了日子：周六也行", bj(2026, 12, 6, 10, 0), "2026-12-05"),
    ("写了今天", bj(2026, 12, 4, 10, 0), "2026-12-04"),
    ("写了明天：还没到", bj(2026, 12, 6, 10, 0), "2026-12-07"),
]

# ---- complete ----------------------------------------------------------------------


def scan_complete(frm: int, oldest, has_more: bool) -> bool:
    if not has_more:
        return True
    return oldest is not None and oldest < frm


F = ms(bj(2026, 12, 4, 0, 0))
COMPLETE_CASES = [
    ("上游说没有下一页了", F, F + 3_600_000, False),
    ("空页、没有下一页", F, None, False),
    ("这一页最早的早于起点", F, F - 1, True),
    ("正好等于起点：同一刻的可能还在下一页", F, F, True),
    ("还没翻到起点", F, F + 60_000, True),
    ("空页但上游说还有", F, None, True),
]

# ---- coverage ----------------------------------------------------------------------


def coverage(frm, to, read_at, complete, oldest):
    end = min(to, read_at)
    if complete:
        reached = frm
    else:
        reached = max(frm, min(end if oldest is None else oldest, end))
    return {"from": frm, "to": end, "reached": reached, "complete": complete}


W_FROM = ms(bj(2026, 12, 3, 15, 0))
W_TO = ms(bj(2026, 12, 5, 0, 0))
READ = ms(bj(2026, 12, 4, 10, 0))
COVERAGE_CASES = [
    ("取全：查到起点，终点是读取时刻", True, ms(bj(2026, 12, 3, 9, 0))),
    ("没取全：查到 12-04 00:00 为止", False, ms(bj(2026, 12, 4, 0, 0))),
    ("没取全、一条都没翻到", False, None),
    ("没取全、翻到的有晚于读取时刻的（上游写 23:59:59 的）", False, ms(bj(2026, 12, 4, 23, 59))),
]

# ---- scan --------------------------------------------------------------------------


def scan(pages, frm, max_pages):
    seen, kept, oldest, done, n = set(), [], None, False, 0
    for i in range(max_pages):
        if i >= len(pages):
            page = {"rows": [], "hasMore": False}
        else:
            page = pages[i]
        n = i + 1
        rows = page["rows"]
        for r in rows:
            oldest = r["time"] if oldest is None else min(oldest, r["time"])
            if r["time"] < frm or r["id"] in seen:
                continue
            seen.add(r["id"])
            kept.append(r["id"])
        last_oldest = min((r["time"] for r in rows), default=None)
        done = scan_complete(frm, last_oldest, page["hasMore"] and len(rows) > 0)
        if done:
            break
    return {"ids": kept, "pages": n, "complete": done, "oldest": oldest}


def row(i, t):
    return {"id": f"a{i}", "time": t}


H = 3_600_000
S0 = ms(bj(2026, 12, 4, 0, 0))
SCAN_CASES = [
    (
        "两页翻到起点之前就停，早于起点的不留",
        [
            {"rows": [row(1, S0 + 5 * H), row(2, S0 + 4 * H)], "hasMore": True},
            {"rows": [row(3, S0 + H), row(4, S0 - H)], "hasMore": True},
            {"rows": [row(5, S0 - 2 * H)], "hasMore": False},
        ],
        S0,
        10,
    ),
    (
        "翻页期间新公告把行往后挤：同一条出现两次只留一次",
        [
            {"rows": [row(1, S0 + 5 * H), row(2, S0 + 4 * H)], "hasMore": True},
            {"rows": [row(2, S0 + 4 * H), row(3, S0 + 3 * H)], "hasMore": False},
        ],
        S0,
        10,
    ),
    (
        "只写日子的一大块（都是 00:00）：等于起点要接着翻",
        [
            {"rows": [row(1, S0 + 2 * H), row(2, S0)], "hasMore": True},
            {"rows": [row(3, S0), row(4, S0)], "hasMore": True},
            {"rows": [row(5, S0), row(6, S0 - 9 * H)], "hasMore": False},
        ],
        S0,
        10,
    ),
    (
        "翻到页数上限还没到起点：没取全",
        [
            {"rows": [row(1, S0 + 6 * H), row(2, S0 + 5 * H)], "hasMore": True},
            {"rows": [row(3, S0 + 4 * H), row(4, S0 + 3 * H)], "hasMore": True},
            {"rows": [row(5, S0 + 2 * H)], "hasMore": True},
        ],
        S0,
        2,
    ),
    ("第一页就是空的", [{"rows": [], "hasMore": False}], S0, 10),
]


def main():
    out = {
        "classify": [
            {"id": i, "date": d, "code": c, "title": t, "type": k, **({"note": n} if n else {})}
            for (i, d, c, t, k, n) in CLASSIFY
        ],
        "window": [
            {"name": name, "now": ms(now), **({"requested": req} if req else {}), "expected": window(now, req)}
            for (name, now, req) in WINDOW_CASES
        ],
        "complete": [
            {"name": name, "from": frm, "last": {"oldest": oldest, "hasMore": more}, "expected": scan_complete(frm, oldest, more)}
            for (name, frm, oldest, more) in COMPLETE_CASES
        ],
        "coverage": [
            {
                "name": name,
                "window": {"from": W_FROM, "to": W_TO},
                "readAt": READ,
                "scan": {"complete": complete, "oldest": oldest},
                "expected": coverage(W_FROM, W_TO, READ, complete, oldest),
            }
            for (name, complete, oldest) in COVERAGE_CASES
        ],
        "scan": [
            {"name": name, "pages": pages, "from": frm, "maxPages": mp, "expected": scan(pages, frm, mp)}
            for (name, pages, frm, mp) in SCAN_CASES
        ],
    }
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
