# 回测记分牌 MetaTrader 5 策略测试器 50 格基线

- **想解决什么：** 把 MetaTrader 5 策略测试器与 MQL5 回测官方文档全部核心功能纳入统一记分牌和失败现场（#3986）
- **试了什么：** 按 14 份 MT5/MQL5 官方文档写 50 格测例（8 条实跑 `pine.wasm` 探针 + 41 条功能/报表核对 + 1 条速度基准），生成 40 份 MT5 红格失败现场
- **前后实测：** MT5 50 格基线：能跑 绿 12 / 红 38；算得对 绿 6 / 红 35 / 待核对 4 / 未验 5；点得到 红 38 / 未验 12；Netting 部分平仓探针实测 FIFO 赚 6.0 vs MT5 均价赚 4.0
- **留还是弃：** 留（见 `docs/parity/backtest-scoreboard.md` 与 `scripts/backtest-scoreboard/mt5.json`）
- **下次别再：** 不要把单图 FIFO 撮合当成 Netting 账户；逐笔建模、真实点差/隔夜息与多品种回测均需独立内核能力。
