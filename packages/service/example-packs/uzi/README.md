# UZI research pack

Wraps [UZI-Skill](https://github.com/2233admin/UZI-Skill) (MIT, pinned at `3a295334e8ec175b7642a7b2ffd3746bfe8d4f1f`, not modified) as a runner and maps its cache files onto four datasets:
`uzi.consensus` (judge votes by school; an all-abstain school is "unavailable", never neutral), `uzi.valuation`, `uzi.catalysts`, `uzi.lhb`.

Judge votes are research notes only: they never feed alerts, discipline rules or orders.

Setup: `node scripts/fetch-upstream.mjs`, then `pip install -r vendor/UZI-Skill/requirements.txt`, then `katana packs add <path>`.

Not verified: a real UZI run needs Python, akshare and network; this was developed offline and the mapping is tested against sample JSON from UZI's `data-contracts.md`.
Pending numbers (no measurement yet): timeouts 20 / 25 minutes (a full UZI run takes minutes; upstream gives no figure), cache 1 hour, `permissions.network` hosts are a guess from akshare's usual sources (待核对).
The mapping of lhb record columns (`交易日期`, `营业部名称`, `买入金额`, `卖出金额`) is from UZI's `fetch_lhb.py`; the date column name is 待核对.
