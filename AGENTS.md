# KATANA Console agent guidance

- 功能以 ATAS 为底账；交互与布局照 TradingView / OpenMarket（ATAS 界面过时）；两者都没有的才是 KATANA 自有。不另出新设计。
- 外观：基础件（按钮、输入、数字框、下拉、分段、开关、菜单、对话框、提示、工具条、标签页）照抄 OpenMarket 实测样式（尺寸、圆角、白色透明度层级、阴影）；KATANA 自有件（StatusLED、LCD 读数、点阵、角括号、滑块、勾选）照组件卡（KATANAview `design/katana-console/project/components/`）。皮肤都在 `src/ui/ui.css`，颜色落到 `design/tokens.json` 生成的 token。
- 「对齐 TradingView」指功能、组件与图表功能，不是照搬它的动效；动效我们自己做（菜单从触发处轻升、对话框升起、弹簧滑移）。不做「减少动态效果」功能，也不跟系统的 `prefers-reduced-motion`。
- 不画假数据：没有连接就显示空态（未选品种 / 未连接 / 未实装），不放样本 K 线、样本盘口、演示品种。
- 面板的任何修改都走 `controller.panelAction`（UI 与 `window.katana` 共用），不另开旁路。
- 下单入口将来必须经过唯一 Execution Gateway 与全局交易锁；面板不得直连券商或 mock broker。fixture、模拟、回放、实盘账户不得混为一个模式。
- 模型 / Agent 输出只能作为带来源的建议，人工接受后才生效。
- 不提交 TradingView 受许可限制的 vendor bundle。
- 不保留兼容层：存档版本变了就直接换，不写迁移。
- 代码风格：无分号、单引号。新增或修改行为先补测试；交付前跑 `pnpm test` 与 `pnpm build`。
