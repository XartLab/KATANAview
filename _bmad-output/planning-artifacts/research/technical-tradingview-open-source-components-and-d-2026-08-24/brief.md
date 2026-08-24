# TradingView 技术调研 Brief

## 决策

为 KATANAview 的独立 `TradingView` 主题建立证据充分的颜色规范；不修改“彭博·深色”和“彭博·浅色”，本轮不改代码。

## 核心问题

1. TradingView 官方有哪些开源组件库、图表库和可复用主题接口？哪些并非开源？
2. 当前 TradingView 深色产品界面真实使用哪些背景、表面、边界、文字和行情语义色？
3. 产品外壳颜色、图表绘制颜色、买卖/涨跌语义色之间如何分层？
4. 蓝色在 TradingView 中到底承担什么角色、出现范围多大；是否应进入 KATANA 的 TradingView 主题？
5. KATANA 应如何只修改 `.tv` 主题，避免污染其他主题，并减少硬编码色值？

## 范围与证据

- 优先：TradingView 官方 GitHub、官方文档、官方页面、开源源码中的主题/默认色。
- 辅助：实际 TradingView 页面 DOM/computed style、用户提供的已登录页面截图。
- 不接受：仅凭记忆、第三方“TradingView 风格”模板、未经源码或页面验证的旧色板。

## 调研方式

- 类型：technical，explore。
- 拓扑：breadth-first，3 路并行。
- 预设：standard；每轮最多约 8 个来源；最多 2 轮；normal 验证。
- 输出：中文决策报告与可直接用于 `.tv` 的颜色角色表，不包含代码修改。
