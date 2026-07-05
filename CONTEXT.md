# KATANAview 领域词汇表

术语在代码、讨论、PRD 中统一使用以下名字。改语义先改这里。

## 面板体系

- **面板清单(PanelSpec)**:每个面板文件导出的自描述契约:`{ type, component, meta(label/icon/尺寸/lane), commands, quoteBound, multiInstance, settings }`。注册表从 spec 数组推导出全部接线(type union / META / 命令映射 / 渲染查找),dashboard 只消费注册表。加面板 = 写一个文件。
- **面板实例(PanelInstance)**:工作区里的一个具体面板:`{ id, type, group, config }`。id 与 type 分离(同类型可开多实例);config 按 spec 的 settings schema 存值,随工作区持久化。
- **设置 schema(FieldSpec)**:spec 里声明的少量可调参数(boolean/select/number),通用设置抽屉自动渲染,面板组件吃 `config` prop。自定义设置 UI 是预留逃生舱槽位(v1 不实现)。试点面板:足迹图(卖/买/POC 显隐)、OFC(气泡阈值/每 bar 气泡数)、K线图。
- **单例面板**:spec `multiInstance: false` 的面板(自选股/新闻/日志类),沿用一类一个的语义。

## 品种联动

- **联动组(link-group)**:ATAS 式分组。quote-bound 面板归属 🔴A / 🔵B / 🟢C / 🟡D 四组之一,或"独立"。改组内任一面板的 symbol = 改全组。
- **主组(A 组)**:GO bar 敲符号、自选股点击**永远**驱动 A 组——"命令行=主组"一句话语义。B/C/D 只从面板头部的 symbol 选择器改。独立面板不受任何全局入口影响。

## 工具分工

- **Lovable 车道**(2026-07-04 起替代 v0,v0 已退役):只当**参考皮/交互 mockup 生成器**——新面板动工前在 Lovable 出变体供用户挑,选中的**截图+结构描述**进 `docs/ux/atas-capture/` 当素材,agent 用本仓 Material Web 栈重写;**代码不直接落仓**(Lovable 输出 Tailwind/shadcn,栈不合)。禁区:订单流 canvas 引擎、注册表/架构、任何契约层、整应用生成(不造第二套壳)。接线(kd-feed 订阅、PanelSpec 注册、interactionTokens、PAPER 锁)一律归 agent/人。

## 既有概念(沿用)

- **kd-feed / lane**:单主时钟 fixture 回放源(kd-protocol v0);lane = dom/tape/footprint/liquidity/quote。
- **工作区(Workspace)**:panels + layout + universe 的持久化单元,带市场宇宙过滤。
- **GO bar**:顶部命令行,动词语法(`bt rsi btc-usdt`),bare symbol = 切品种(即:切 A 组)。
- **Evidence / PAPER 边界**:演示交易安全语义,AI 不可执行真实交易。
