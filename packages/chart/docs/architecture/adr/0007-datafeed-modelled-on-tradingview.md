# 0007 — 数据源接口照 TradingView Datafeed，引擎不带交易所

**状态：** 已采纳 · **来源：** 2026-10-06，用户确认

## 背景

引擎要接多个市场、多家交易所，也要接录下的行情做测试。数据源写进引擎，就会跟具体交易所绑死。

## 决定

- 引擎只定义 `Datafeed`（`getBars` 向左翻页 + `subscribeBars` 实时），形状照 TradingView Charting Library 的 Datafeed。
- `attachDatafeed` 负责首屏、翻页、实时合并与状态；具体交易所的实现放在别的包（KatanaConsole 的 `@katanaview/market`）。
- 拿不到数据就报状态，不退回样本数据。

## 后果与取舍

- 换交易所、换数据来源不动引擎。
- 市场包只用引擎的类型（`Bar`、`Datafeed`），这条也写进了依赖规则。

## 不变量

**`src/` 里没有任何交易所的代码与地址；`data/` 只依赖 `model/types.ts`；没有连接时不画样本数据。**
