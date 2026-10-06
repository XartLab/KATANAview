# 决策记录

只记用户确认过的决定。每条写日期与来源。

## 2026-10-05 · 模块拆分与图表系统单独开项目（用户确认，暂不执行）

- 工作区：总览 / Desk / Lab / 组合 / 运行中心不做成固定标签，改成「新建工作区」时可选的模板；蓝图的「工作区 × 台面 × 面板」表就是模板目录。
- 仓库：先一个仓库多个包，以后哪块需要单独维护再挂出去。预定包名 `@katanaview/chart`（图表系统：引擎 + 工具条 / 图例 / 设置 / 指标库 / 绘图 / 品种搜索）、`@katanaview/ui`（组件库：tokens、基础件、自有件）、`@katanaview/market`（品种目录、交易所、搜索词）；应用放 `apps/console`。
- 第一个单独开的项目是图表系统，定位为 OpenAlice 的衍生项目。功能大体对齐 TradingView 与 Vela（LuxAlgo），不逐项严格对齐。做成可直接用的模板，别人在配置上定制（参照 TradingView Charting Library 的 disabled_features / enabled_features / overrides / studies_overrides / 主题 / 存取状态）。
- 协议：图表库与组件库用 AGPL-3.0，按第 7(b) 条附加署名要求（保留版权声明，在「关于 / 法律声明」写明来源；不要求图上水印）。
- 不着急开：现在只记下这件事，等用户说开再动。

## 2026-10-06 · 图表先补全，第一个数据源用加密货币公开行情（用户确认）

- 图表包从第一行起按独立包写（`packages/chart`），市场目录与数据源在 `packages/market`；仍在本仓库，暂不单独挂出去。
- 第一个数据源：币安公开行情（现货走 data-api.binance.vision，U 本位永续走 fapi），只读、不需要账号；在「连接」里开关。
- 顺序（Claude 提议，用户未逐条确认）：引擎 + 真实数据 → 技术指标与副图 → 常用绘图 → 订单流（从 KATANAview 的 ofc 移植）→ 告警、回放、对比、多图同步。
- KATANAview 里 TapeDelta 的闭源引擎、逆向脚本与依赖删除（分支 chore/remove-tapedelta）；仓库公开前清理 git 历史。

## 2026-10-06 · 动效照 OpenMarket，GPU 用 Three.js（用户确认）

- Console 的动效照 OpenMarket 学，不用 KATANAview `docs/design/MOTION.md` 的「最少动效」口径；不跟随系统的「减弱动态效果」。
- 先做动效，从图表引擎开始：拖动惯性、滚轮缩放缓动、价格轴自动缩放缓动、实时 K 线补间、刻度淡入淡出、补历史淡入、价格涨跌的小动画；再把界面时长与曲线换成 OpenMarket 的三档。参数以 OpenMarket 实测为准（Claude 从其样式表与图表引擎读出，见当日对话）。
- 滚轮缩放以右侧最新 K 线为锚（照 OpenMarket），不以光标为锚。
- 要做 GPU 加速；热力图、足迹、以后的 3D 用 Three.js（WebGPU 渲染器，没有 WebGPU 时它自动退回 WebGL2）。K 线与指标暂留 Canvas2D。
- Linux 暂不考虑；目标用户按 NVIDIA / AMD 独显的 Windows / macOS 桌面考虑。
- 性能计时、帧率、GPU 耗时这类数字只给开发调试用，不在界面上展示；用户只看图表。显卡按能力分档（检测到独显开更重的效果），不做 N 卡专属路线；跑在集成显卡上时只提示一次怎么切到独显。
- 引入 Three.js 前先做尖刺：Three.js 纹理热力对比 Canvas2D 缓存热力，用 KATANAview ofc 的基准场景测 1 / 4 / 12 个面板，按数字定（Claude 提议）。KATANAview 已有实测：PixiJS 对订单流无提速；每面板各开 GPU 画布、文字与 GPU 交替绘制会更慢；最大的杠杆是缓存画完的部分、每帧只画在变的东西。

## 2026-10-06 · K 线画法照 OpenMarket，回头走 GL（用户确认）

- K 线照 OpenMarket 的画法：横向对齐物理像素（实体宽 = 间距 × 70% − 1px、取奇数像素，影线在 2 倍以下缩放只有 1 个物理像素），纵向不取整、靠抗锯齿柔边；实体宽过 6px 带圆角（宽度的 10%，最多 6px）。参数读自 OpenMarket 的 WebGL K 线着色器（见当日对话）。
- 先用 Canvas2D 实现；回头 K 线也改走 GL。几何单独放在 `packages/chart/src/candle.ts`，与画法无关，GL 画法直接复用。
- 与 OpenMarket 已知的差别：它在宽实体上的柔边约 1 个 CSS 像素，Canvas2D 原生抗锯齿约 1 个物理像素；改走 GL 时补齐。
- 这一版（提交 5d9aaa4）先定为 K 线第一版。K 线外观之后还要专门设计，影线（竖线）也要优化；参数要做成方便一起调的。

## 2026-10-06 · 主图操作手感：照 OpenMarket，导航功能对齐 TradingView（用户要求）

- 滚轮与触控板照 OpenMarket：横向为主是触控板横滑（平移）；带 Ctrl 但没按 Ctrl 键是捏合（缩放更灵敏）；其余是滚轮缩放（Windows 乘 3、单次封顶 10%）；亚像素尾巴攒够再算。
- 拖动、甩、横滑、缩放动画中价格轴走包络（照 OpenMarket：出界才扩、多留 8%，宽出 1.6 倍才收），松手后平滑回到贴合；差不到半个像素不追。
- 时间刻度照 TradingView / lightweight-charts：对整段数据按级别挑，平移只取可见段，缩放到间隔变了才重挑。
- 回到最新按钮照 TradingView：最新一根滚出视野时在主图右下角出现，点了平滑滚回。看历史时来新 K 线视图不动（原已如此）。

## 2026-10-06 · 桌面端不急，跟 OpenAlice 的思路走；前端渲染不用 Rust（用户确认）

- 桌面端暂不做。要做时跟 OpenAlice 的思路对齐：网页界面外面套一层桌面外壳（它用的是 `apps/desktop` 的 Electron + electron-builder + electron-updater），不另起一套原生客户端。只跟思路，不照搬它的实现，工程质量按我们自己的标准。
- 图表引擎的对标是两个开源图表：TradingView 开源的 lightweight-charts 和 Vela（只参考功能与架构，不抄代码），不是 OpenAlice。
- 前端与图表渲染继续用 TypeScript（Canvas2D，GPU 部分用 Three.js），不改 Rust。Rust 只在实测需要时用于订单流聚合计算（WASM 放后台线程）或服务端。KATANAview 里的 Rust / GPUI 原生客户端路线维持「无限期推迟」。

## 2026-10-06 · 图表引擎对标 lightweight-charts 与 Vela 补工程（用户确认）

- 先补地基：坐标与范围接口、单击 / 双击事件、可画层接口（照 lightweight-charts 的 primitive，内置装饰也走它）、价格线；浏览器测试进仓库（Playwright：画布尺寸、截图对比、交互、接口）。
- 后续按优先级：分窗格分级重画（先测再改）、密集 K 线简化（照 Vela 的 LOD）、文字宽度缓存、性能基准与包体积预算；再补多序列 / 多价格轴（对比品种）、空档与逐根颜色、交互开关与格式化、OHLC 磁吸、回放、多图联动、存取状态。
- 截图基线在 Linux 上生成与比对；性能数字只给开发用，不上界面。

## 2026-10-06 · 图表单独开仓库，规范成文；不再靠预览页迭代（用户确认）

- 图表渲染效果到位，单独开仓库；规范写在 `packages/chart/docs/SPEC.md`（定位、坐标约定、渲染 / 动效 / 交互规范、接口、扩展、测试与代码规范、许可、路线）。
- 预览页不再迭代，之后在 Console 里与浏览器测试里验证。
- 同步方式（Claude 提议）：源头暂留 Console 的 `packages/chart`（跟面板一起改最顺手），用 `git subtree split` 带历史同步到图表仓库；图表包自带配置、测试与依赖，单独克隆即可装依赖、跑单测、类型检查与浏览器测试（已在独立目录验证）。等图表要对外或有人单独维护时，再把源头换到图表仓库。

## 2026-10-06 · 项目二次元形象：刀客看板娘米拉，照原神 / 明日方舟（用户确认；长相未定，不着急）

- 像 OpenAlice 的 Alice 一样，给项目一个二次元形象，方向是刀客，做成原神、明日方舟那样的看板娘；不要中国味，也不要日式名字。
- 名字：米拉（Mira），用户定。来历：鲸鱼座的变星 Mira，亮度一涨一落，像行情。起名的路子照那两款游戏：西式名字的中文音译，要顺嘴，含义放在第二位；不直接叫 KATANA。
- 成年人设定，身材成熟；衣服尺度照原神、明日方舟的范围。
- 用途：产品里的助手形象；基地主屏。照明日方舟的分法（Claude 提议，用户认可）：助手用立绘或半身像，基地主屏用 Q 版小人（可以是像素的）；台词按真实事件触发（连接、告警、收盘、新高）。
- 画交给 Codex，不着急。现在只要有个想法。
- 长相与衣服：Claude 之前的设定稿不算定稿，名字定了再一起改。画的时候先出一版，不一次出几版。
- TradingView / lightweight-charts / Vela / OpenMarket / ATAS 剩下的对齐功能由用户交给 Codex 做。

## 2026-10-06 · 图表路线改序：先多序列与拆分（用户确认）

- Claude 评估：单品种 K 线的画面、手感、测试已扎实；缺口是一张图只有一个序列、`chart.ts` / `render.ts` 两个大文件、性能没量过。
- 路线改为：多序列与多价格轴 + 按模型 / 视图 / 画法拆分 → 性能基准与分级重画、LOD → 序列级小项 → 绘图工具 → 订单流（GPU）→ 回放、联动、存取。
  见 `packages/chart/docs/roadmap.md`。Codex 铺功能前先把拆分做掉。
- 项目要解耦、文件命名统一，方便维护（用户要求；规则见下一条）。

## 2026-10-06 · 文件命名与依赖方向（用户确认命名；分层为 Claude 提议、用户同意）

- 命名：React 组件文件首字母大写、文件名等于组件名（用户选的）；其他文件与目录短横线小写（照 lightweight-charts）。
- 依赖方向：应用 → 市场包 → 图表包；应用内 styles → ui、connections → panels → workspace → agent → shell → 入口；
  图表包内 motion → model → render → primitives → view → api（照 lightweight-charts 的分层）。
- 规则写成检查进门禁，不只写在文档里：ls-lint 管命名，dependency-cruiser 管依赖方向（两个都是成熟工具），
  组件文件与组件同名由 `scripts/check-components.mjs` 查。图表包的规则暂由 Console 仓库把关（源头在 Console）。
- 仓库迁到 XartLab 组织（用户转移，不是新建）：`XartLab/KatanaConsole`、`XartLab/KatanaViewChart`。

## 2026-10-06 · 项目介绍照 Vela 与 lightweight-charts 的规范写（用户要求，尤其照 Vela）

- 两个仓库的 README 照 Vela 的结构：居中的标题、一句话定位、特性短语、徽章、导航链接；简介；What's in the box；
  安装；Quick start；功能各节；扩展方式；文档；开发；许可与署名。lightweight-charts 补充了 AI coding assistants 一节的写法。
- README 用英文（跟两个参考项目一致），只写已经做到的；没上 npm、没有 CI，就不放对应的徽章。

## 2026-10-06 · 先把规范定齐再开发，流程做成可复用的技能（用户确认）

- 开发之前先把规范全部做好：照 Vela 与 lightweight-charts 补齐按读者分的文档（使用 / 架构 / 贡献，含架构决策记录）、
  CHANGELOG 与版本规则、CONTRIBUTING、SECURITY、GitHub 问题与合并请求模板、CI、按 Vela 的 Agent Guide 重写的 AGENTS.md。
- 文档语言：对外英文（README、CONTRIBUTING、SECURITY、CHANGELOG、GitHub 模板），对内中文（docs、决定记录、AGENTS）。
- 这套流程要能复用：放在我们自己的 GitHub 仓库 `XartLab/Agentskills`，开发时用到的技能、遇到的问题（前端开发为主）都记进去；
  设计那一段归 design-pipeline，遇到跟它有关的问题顺手给它提 PR。
- CI 的浏览器测试在 Playwright 官方镜像里跑，截图基线也在同一个镜像里生成（Claude 提议：本地生成的基线在 CI 上差 1%–3% 的像素）。

## 2026-10-06 · 开发走 issue 和 PR（用户要求）

- 开发时正常用 issue 和 PR，方便接上下文：每件事先开 issue，每个改动走 PR，CI 全绿再合。细则见 `docs/contributing/workflow.md`。
- 要用户拍板的（方向、外观、取舍）等用户回复再合；纯技术、门禁全绿的改动 Claude 自己合（Claude 提议）。
- 前端开发不只用 Playwright：需要什么工具就用什么，开发中需要记的东西可以直接存进 `XartLab/Agentskills`。

## 2026-10-06 · 数据走自己的后端，开发与测试用模拟市场；先做 DOM 与 Tape，GPU 先量再上（用户确认）

- **不接币安。** 现有的币安公开行情连接删掉。理由（用户）：照着交易所接口写容易写错，交易所也不是我们的合作方。
- **正式行情走我们自己的后端**，照参考项目的做法：OpenMarket 是自己的后端统一接口（REST 取历史、WebSocket 取实时，
  按数据类型取数据集，后端聚合多个交易所）；Vela 的数据源是可替换的接口。前端只认一个数据接口，覆盖 K 线、逐笔成交、
  盘口，并能按时间段取历史；回测也从这里拿数据。前端不直连任何交易所。
- **模拟市场只给开发和测试用**（用户），不进用户看得到的连接列表。成交、全深度盘口、K 线由同一个模型产生，固定种子可复现；
  测试改用它。
- **先做 DOM，再做 Tape**，功能照 OpenMarket 的文档（Order Book DOM、Tape）。
- **渲染**：DOM 与 Tape 用 Canvas2D 加缓存；热力图（含 ATAS Heatmap 那样的 3D 模式与成交气泡）用 Three.js，照图表包的
  决策记录 0006 先做技术验证、按数字定（1 / 4 / 12 个面板；每面板一块画布对比整个工作区共用一块画布）。
  Claude 一度提议 PixiJS，查到 0006 与 KATANAview 的实测后撤回：PixiJS 与 Canvas2D 同一量级，每面板一块 GPU 画布在
  4 个面板以上更慢；杠杆是每帧少发图元。
- **K 线暂不迁 GPU**（用户同意 Claude 的建议）：现在能用，等 GPU 这层在热力图上证明可靠再迁；K 线几何已与画法分开。
- 顺序见 [路线](roadmap.md)。

## 2026-10-07 · 市场深度默认用 Ocean 配色（用户确认）

- 市场深度（DOM）有两个主题：Ocean 照 OpenMarket 文档截图（热力紫 → 黄，主动买绿、主动卖红），KATANA 用设计 token 里给盘口梯子定的
  买卖两色阶（买蓝、卖橙）。**默认 Ocean**（用户选；Claude 原本建议 KATANA），KATANA 留在设置里可切。

## 2026-10-07 · 智能磁带的设置照 ATAS，分两批（用户确认）

- 磁带的功能照 OpenMarket 的 Tape，设置照 ATAS 的 Smart Tape（用户：「设置应该跟 ATAS 一样，有设置能改配色」）。
- 第一批进磁带的第一个 PR：配色（背景、隔行背景、表头背景与文字、买、卖，留空用主题色）、字号、行高、价格小数位、
  数量缩写与小数位、时间显示毫秒。
- 第二批另开 PR，都要用到成交那一刻的买一卖一：价差内 / 高于卖一 / 低于买一的配色、成交前买一卖一列、累计成交（带最小 /
  最大量）、区间高亮、提醒（背景色、整行高亮、声音）、强弱指示。

## 2026-10-07 · 渲染照 Perspective 的架构，画图搬进 Worker（用户定方向，细节按基准定）

- 用户提出用 Perspective（perspective-dev/perspective）优化渲染速度，但它直接用不适合我们的图表。定下的方向：不 fork，照它的
  架构做我们自己的，先补基准再改（用户确认 Claude 的建议）。用户说现在不觉得慢，是想提前打好底，最在意 DOM 与磁带的刷新。
- 基准结果（au-5090，两次，见图表包的 [GPU 技术验证 · 第二轮](../packages/chart/docs/architecture/gpu-spike.md#第二轮画图搬出主线程)）：
  主线程忙时，在主线程上画的帧间隔 p95 到 36–44ms，画布整块交给 Worker 的一直是 16.8–17.5ms，CPU 一样；
  Perspective 默认的「位图贴回主线程」一样会卡（30–42ms）。
- 据此（技术选择用户交给 Claude）：热力图、DOM、磁带的画布都交给一个画图 Worker，不用位图贴回；写进图表包的决策记录 0006。
  K 线进 Worker 跟迁 GL 一起做。

