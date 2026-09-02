# Compatibility Spec · Themes

## Colors iron rule（不可违反）

面板/引擎/测试渲染中出现的颜色**只允许**取自主题 CSS 变量：

- 涨跌：`--term-up` / `--term-down`
- Material：`--md-sys-color-*`
- 热图色板：由 `--term-up`/`--term-down` 派生（rg / by / mono 三方案）

禁止硬编码 hex/rgb 值（测试断言用计算后的 CSS 变量结果，不写死色值）。

## 主题分离（source-discrepancies.md 扩展）

- 上游 demo 外壳（GitHub 风格 `#0d1117/#161b22`）与图表引擎 documented dark theme 是**两套**。
- 本项目：Shell Theme 与 Chart Theme 分开；面板一律消费主题 CSS 变量，随宿主换肤自动切换。
- 引擎不持有色值字面量，仅接收「从 CSS 变量解析出的色值回调」。

## 热图 LUT

- LUT 为近似色板（rg/by/mono 派生），**不冒充上游精确 LUT**（上游未公开精确映射，见 source-discrepancies.md）。
- 归一化语义见 heatmap.md `setHeatmapRange(min,max)`。
