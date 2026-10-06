# 0001 — 自研引擎，只参考功能与架构

**状态：** 已采纳 · **来源：** 2026-10-05 / 2026-10-06，用户确认（见 KatanaConsole `docs/decisions.md`）

## 背景

KATANAview 需要一个能长期按自己的产品改的图表引擎。现成的开源图表（lightweight-charts、Vela）许可要求在图上或页面上署它们的名，
改动受限；TradingView Charting Library 不开源、受许可限制。同时这些项目在功能、工程和手感上都是成熟的参照。

## 决定

- 引擎自己写，包名 `@katanaview/chart`，AGPL-3.0-only 加第 7(b) 条署名要求。
- 功能对齐 TradingView 与 Vela（大体对齐，不逐项严格），工程对标 lightweight-charts 与 Vela，操作手感与动效照 OpenMarket 实测参数。
- 只参考功能与架构，不抄代码。参考到的设计在注释里写出处（例：「照 OpenMarket 的 …，2026-10-06 读自其源码」）。

## 后果与取舍

- 许可与署名由我们自己定，不背第三方图表的水印要求。
- 要自己把工程质量做上去：分层、测试、截图对比都得自己建（见 0002 与测试文档）。
- 对照参考项目时只能读、量、描述，不能复制；评审时看到疑似照搬的代码要拦。

## 不变量

**仓库里没有 lightweight-charts、Vela、OpenMarket、TradingView 的代码；借鉴的设计都在注释里写明出处。**
