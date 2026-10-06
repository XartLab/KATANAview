# KatanaViewChart 文档

KatanaViewChart 是 KATANAview 的图表引擎：无头引擎 + Canvas 渲染 + 指标 + 数据源接口。面板界面（工具条、图例、设置对话框、
品种搜索）在宿主应用里，经公开接口驱动引擎。功能对齐 TradingView 与 Vela，工程对标 lightweight-charts，操作手感与动效照
OpenMarket 实测参数；只参考功能与架构，不抄代码。

## 一个心智模型

> **数据和计算在 model，画法在 render，往图上加的东西只走可画层，DOM、动效和输入在 view，api 只负责接线。**

依赖只往下走（箭头指向被依赖的一层）：

```mermaid
flowchart TB
  api["api<br/>公开接口与 createChart"] --> view["view<br/>DOM、两层画布、动效、输入"]
  view --> primitives["primitives<br/>可画层接口与内置可画层"]
  primitives --> render["render<br/>画法"]
  render --> model["model<br/>数据、坐标轴、窗格、格式"]
  model --> studies["studies<br/>指标计算"]
  model --> motion["motion<br/>缓动、惯性、补间"]
  data["data<br/>数据源接口"] -.->|只用类型| model
```

规则写成检查，违反即门禁红，见 [边界与不变量](architecture/boundaries.md)。

## 文档怎么组织

- **使用**：把图挂到页面上、接数据、加指标、往图上画东西。
  [快速上手](user/quickstart.md) · [接口参考](user/api-reference.md) · [选项](user/options.md) ·
  [数据源](user/datafeed.md) · [可画层](user/primitives.md)
- **架构**：引擎为什么是这个形状、各层能做什么不能做什么、画法 / 动效 / 交互的硬规则与实测参数。
  [总览](architecture/overview.md) · [边界与不变量](architecture/boundaries.md) · [渲染](architecture/rendering.md) ·
  [动效](architecture/motion.md) · [交互](architecture/interaction.md) · [GPU 技术验证](architecture/gpu-spike.md) ·
  [架构决策记录](architecture/adr/README.md)
- **贡献**：装环境、提交流程、测试、代码规范，以及往引擎里加东西的步骤。
  [环境](contributing/setup.md) · [工作流程](contributing/workflow.md) · [测试](contributing/testing.md) ·
  [代码规范](contributing/code-style.md) · [加一个指标](contributing/adding-a-study.md) ·
  [加一种图型](contributing/adding-a-series-style.md) · [加一个内置可画层](contributing/adding-a-built-in-primitive.md)
- **路线**：[还没做的](roadmap.md)。路线上的东西不是已有功能。

## 阅读路线

- 「我要在页面上挂一张图」→ [快速上手](user/quickstart.md)
- 「我要接自己的行情」→ [数据源](user/datafeed.md)
- 「我要在图上画委托线、标记」→ [可画层](user/primitives.md)
- 「我要改画法或手感」→ [渲染](architecture/rendering.md) / [动效](architecture/motion.md) / [交互](architecture/interaction.md)，
  先看那里的实测参数和出处
- 「我要加一个指标、一种图型」→ [加一个指标](contributing/adding-a-study.md) / [加一种图型](contributing/adding-a-series-style.md)
- 「我要弄懂为什么这样分层」→ [总览](architecture/overview.md)，再看 [架构决策记录](architecture/adr/README.md)
- 「我要提交代码」→ [环境](contributing/setup.md)，再看 [工作流程](contributing/workflow.md)

## 许可

AGPL-3.0-only，按第 7(b) 条附加署名要求：在「关于 / 法律声明」写明「基于 KATANAview（OpenAlice 衍生项目）」，
不要求图上水印。见仓库根目录的 `LICENSE` 与 `NOTICE`。
