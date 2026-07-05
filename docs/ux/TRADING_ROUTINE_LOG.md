# Trading Routine Log（盯盘摩擦日志）

用户每日一句盯盘摩擦（用真实 ATAS/其他平台盯盘时遇到的具体不爽点），沉淀成默认工作区/
默认参数的依据。不是需求清单，是"真实使用中的摩擦点"——比 UX_DECISION_LEDGER 更原始、
未必都会变成决策，但每一条都值得记录以供后续模式识别。

## 记录格式

```
### YYYY-MM-DD

> 用户原话（逐字，不改写）

**关联面板/token**：<面板名 or interactionTokens 路径 or 无（待分类）>
**是否已转化为决策**：否 / UX_DECISION_LEDGER.md#D-00X
```

## 日志

### 2026-07-06

> 价格基准分叉：DESK真机两次采样复现——quote lane/K线/DOM ladder 跑在 ~228-229，但
> tape(逐笔成交)+footprint(足迹图POC) 锚死在 ~226.1x，两边差~3个点永不收敛。

**关联面板/token**：kd-feed 核心（DOM/Tape/Footprint/Liquidity/Quote 共享价格基准）
**是否已转化为决策**：是，`UX_DECISION_LEDGER.md#D-005`

> positions-orders.tsx 已按规范订阅每个持仓 symbol 的 quote lane，但拿到的 AAPL 价与
> watchlist/K线不是一个基准；BTC-USDT 持仓现价死在入场 mark 不动。

**关联面板/token**：持仓面板（PositionsOrdersPanel）+ kd-feed quote lane 自驱动性
**是否已转化为决策**：是，`UX_DECISION_LEDGER.md#D-005`（价格基准）/ `#D-006`（liquidity lane
推进计数器，同批排查中发现的相邻问题）

---

## 待分类 / 未成形摩擦点

（暂无——本文件随会话增量记录，新会话开工前应先扫一遍本节，若某条摩擦已被多次独立提及，
优先级应上调进入下一个 issue 的验收范围）
