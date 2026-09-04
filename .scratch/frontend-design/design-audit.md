# KATANAview 首屏设计审查基线

日期：2026-09-01

## 页面分类

APP UI：工作区驱动、数据密集、任务导向，不应采用营销页式卡片拼贴。

## 证据

- 桌面截图：`C:\Users\Administrator\AppData\Local\Temp\omp-sshots-156e106925ef947e.webp`
- 移动截图：`C:\Users\Administrator\AppData\Local\Temp\omp-sshots-156e107dc89d9d2a.webp`
- 移动端测量：viewport 390px，但 `.dashboard-grid` 宽 960px；第一个面板宽 230px，第二个面板从 x=246 开始，内容横向不可用。
- 桌面端测量：顶部 `.command-bar` 高 122px，工作区从 y=257px 开始；首行同时放置自选股、图表、DOM、TAPE，图表宽 469px。

## Findings

### F-001 — 首行核心交易面板被压成四列

**Severity：High**

I notice 自选股、图表、DOM、TAPE 四个核心模块在同一行，图表只有 469px 宽，TAPE 只有 231px 宽。

I wonder 用户是否能在不缩放的情况下同时读取价格结构、盘口和逐笔。

What if 首行只承载图表、DOM、TAPE；自选股下移为上下文面板，给主图和订单流更多空间。

### F-002 — 桌面顶部状态条占用过多垂直空间

**Severity：High**

I notice 1440px 桌面仍触发 command bar 换行，命令栏高 122px；来源、CASE、PROTO、SEQ、CLOCK、QUALITY 又与面板内状态重复。

I think 这使首屏在进入交易区域前损失约三分之一的可视高度。

What if 桌面宽度超过 1100px 保持单行；窄屏才折行。

### F-003 — 移动端沿用桌面固定 12 列工作区

**Severity：Critical**

I notice 390px viewport 下 dashboard grid 仍是 960px，面板横向排列，用户看到的是桌面左侧切片而不是移动工作区。

What if 移动端切换为单列、只读面板顺序，并禁用拖拽/缩放；桌面布局不被移动端持久化覆盖。

### F-004 — 视觉语言混用

**Severity：Medium**

I notice Material Web、TradingView、terminal 调试标签和多套状态徽章同时出现；边框和状态文案成为视觉主角。

What if 首屏先统一“工作区层级、数据层级、状态层级”，组件库只负责行为，不强行替换交易图表和盘口视觉。

## Litmus scorecard

1. 首屏能否识别产品：YES（MKT 终端明确），但信息过载。
2. 是否有单一视觉锚点：NO。
3. 仅扫描标题能否理解页面：NO。
4. 每个区块是否只有一个任务：PARTIAL。
5. 卡片是否都必要：NO，当前面板平铺过多。
6. 动效是否改善层级：未观察到有意义的层级动效。
7. 去掉阴影后是否仍显高级：PARTIAL，边框和小字号承担过多视觉重量。

## Initial score

Design：4.5/10
AI-slop：4/10（不是营销页模板，但存在“面板拼贴 + 状态标签堆叠”问题）
