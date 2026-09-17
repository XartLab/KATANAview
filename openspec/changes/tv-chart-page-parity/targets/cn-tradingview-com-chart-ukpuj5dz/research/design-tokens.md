# Design tokens — cn.tradingview.com/chart/UkpUJ5dZ/（布局名 QWQ）

同一次采集（2026-09-17 10:51 UTC+8，视口 1920×855，dpr 1）。值来自计算样式、CSS 自定义属性与
canvas 取样，非目测配色。

## 1. 主题

- `<html class="is-authenticated is-pro theme-dark">`，`data-theme="dark"`
- 站点底色 `rgb(46,46,46)` = `#2e2e2e`（外壳），正文色 `rgb(219,219,219)` = `#dbdbdb`
- **图表画布底色 `#000000`**（canvas 像素取样，主图空白处 3 点全为纯黑）——外壳灰、画布纯黑，两层不同

## 2. 涨跌色（方向：绿涨红跌）

| 角色 | 值 | 来源 |
|---|---|---|
| 涨 | `#089981` | CSS 变量 `--color-growing` |
| 跌 | `#f23645` | CSS 变量 `--color-falling` |

即 TradingView 自 2023 起的默认配色，用户未改。KATANAview 侧若沿用「红涨绿跌」A 股习惯，
与本目标页方向相反——这是一条必须由用户裁定的冲突项，不要默默对齐。

## 3. 字体

- 全站 `-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif`
- 基础字号 `14px`；顶栏同族、同 14px，高度 38px

## 4. 几何

| 项 | 值 |
|---|---|
| 顶栏高 | 38px（图表区从 y=42 起，中间 4px 为分隔） |
| 右侧栏宽 | 370px + 44px 图标条 |
| 价格轴宽 | 66px |
| pane 高（主/2/3） | 491 / 136 / 117 px |
| bar spacing | 6.736 px/bar（采集时的缩放档位） |
| 可见区间 | 2026-07-09T08:00Z → 2026-09-20T08:00Z（8 小时 K，约 219 根） |
| 时区 | Asia/Shanghai（UTC+8） |

## 5. 未采到

- 网格线颜色、十字线颜色、价格轴文字色的精确值：`TradingViewApi.activeChart().getChartProperties()`
  在站点版返回 null（与 Charting Library 版 API 形状不同），canvas 取样也分不出网格与背景 —— `unknown`
- 明亮主题下的对应值：用户这份布局是深色，未切换（切换会写回账号设置，未做）—— `unknown`
