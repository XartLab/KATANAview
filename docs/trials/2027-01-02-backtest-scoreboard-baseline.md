# 回测记分牌 TradingView 87 格首轮基线与红格现场

- **想解决什么：** 给回测引擎对齐 TradingView 建一套可复跑、能看清错在哪根 K 线的记分与闭环系统（#3986）
- **试了什么：** 按 Pine v6 strategy.* 与策略测试器官方文档写 87 个手算测例，实跑 `pine.wasm`，自动落盘红格失败现场并按四类归因
- **前后实测：** 四栏基线：能跑 绿 63 / 红 24；算得对 绿 47 / 红 28 / 待核对 7 / 未验 5；点得到 红 24 / 未验 63；10k 根单跑中位 714.4 ms（沙箱 wasmtime）
- **留还是弃：** 留（见 `docs/parity/backtest-scoreboard.md` 与 `docs/parity/backtest-trials.jsonl`）
- **下次别再：** 引擎修红格前先用 `node scripts/backtest-scoreboard.mjs --case=<编号>` 看第一处不同在哪根 K 线，不靠猜。
