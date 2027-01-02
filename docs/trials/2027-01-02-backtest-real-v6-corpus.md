# 真实 Pine v6 公开策略 272 份实跑与静默忽略门禁

- **想解决什么：** 验证真实 GitHub 公开 Pine v6 策略在回测引擎里能跑几成，并把参数静默忽略和真实高频功能排到最前面（#3995）
- **试了什么：** 从 GitHub 抽样 272 份公开 Pine v6 策略（171 仓库，仅存 URL 和版本号）实跑 `pine.wasm`，新增 `when=false`、`nonsense=1` 与 `request.security` 探针，并按真实脚本出现率重排 76 道规则题
- **前后实测：** 原样无报错 244/272（89.7%），严格能跑 195/272（71.7%，红 77：告警忽略 37、报错 28、静默忽略 12）；TradingView 90 格：能跑 绿 64 / 红 26，算得对 绿 48 / 红 30 / 待核对 7 / 未验 5
- **留还是弃：** 留（见 `docs/parity/backtest-scoreboard.md` 与 `docs/parity/backtest-real-corpus.json`）
- **下次别再：** 只看原样不报错容易虚高 18 个百分点；引擎未告警静默吞掉 `when=false`、未知参数与 `fill_orders_on_standard_ohlc` 必须继续作为固定红格门禁。
