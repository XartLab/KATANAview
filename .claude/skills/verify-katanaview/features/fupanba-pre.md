---
id: fupanba-pre
entry: 顶栏「新建」→「从模板新建」→「盘前准备」
journey: e2e/journeys/fupanba-pre.journey.ts
parity: [fupanba:Z31, fupanba:Z34, fupanba:Z36, fupanba:Z86]
---
# 盘前准备

用户从模板新建「盘前准备」：开盘前过一遍。九格：市场状态条、早报、隔夜外盘与美股主题、A 股指数、昨日涨停今日、大盘直播、公告与增减持、竞价、题材热点。

## Sub-features

- `pre-overseas` 「隔夜外盘」十一项（美股三指数、纳指期货、恒生与恒生科技、日经、韩国综指、VIX、原油、黄金），每项自己的报价时刻（Z31）。
- `pre-prev` 涨停池预选「昨日涨停」，涨跌幅是今天的表现；昨日涨停没有的列（连板、首封、封单额、开板）写 —，不写 0（Z36、Z86）。
- `pre-notices` 「公告与增减持」：时间、公司、公告三列，新的在上，范围默认全部公告（Z34）。
- `pre-auction` 「竞价」五只，按竞价金额排；`pre-us-themes` 「美股主题」写「未接数据源」和缺什么（占位，对照表 Z32 是「等后端」）。
- `lane-lack` 「大盘直播」车道没有财经快讯，写「没有数据源提供」，Z14 不挂；「早报」没接 Agent，写「还没有稿」，Z30 本来是「部分」，不挂。

## How to get to it (user POV)

- 顶栏「新建」→「从模板新建」→「盘前准备」（「A 股 · 盘前准备」组）。要先连「模拟行情」。

## Driving it with agent-browser

前置：`pnpm verify launch --lane`，连上「模拟行情」。验收：`pnpm verify drive fupanba-pre`，八步。
走查：新建后读各格；外盘第一行 Sim Dow Jones 46,299.00 +0.65% 09-30 07:00；公告第一条 09-30 11:40 Sim main board。

## Gotchas

- 外盘与公告的名字是模拟源的英文，不是中文名；真实源是腾讯、新浪与巨潮，只对过响应形状，没在界面里对真实上游验证（对照表文首同样写了）。
- 车道里报价时刻是固定的，不证明「报价时刻跟着真实行情更新」。
