## Parent

2233admin/KATANAview#4

## What to build

**P0.5 手感工程基建(ATAS-like UX Engineering System)**。定位:Operator-in-the-loop,不是 User-as-QA——把用户的 ATAS 手感经验通过"采样→规格→token/preset→测试→锁定"固化成系统,以后用户只做少量裁判输入,不再被反复询问偏好。

**本 issue 吸收并取代 #9(动效基建)**:motion tokens 成为 interactionTokens 的一个类别,#9 的主时钟插值原语、GSAP/motion/number-flow 选型、reduced-motion 约束全部并入本 issue 交付。

### 0. Hard Context

- Desk = 高密度订单流执行面;Lab = 节点化研究面;Desk 不节点化
- 热路径必须来自 kd-feed fixture playback / market-data stream;**面板禁止自己 setInterval 造假抖动**(现有约束,保持)
- StatusBar 必须明示 FIXTURE PLAYBACK / PAPER / LIVE(已有,不得伪装 live)
- P0/P1 禁止真钱交易;交易控件默认锁定
- 用户是 domain oracle,不是全职 QA

### 1. UX Capture Protocol(文档系统)

建 `docs/ux/`:

- `ATAS_CAPTURE_PROTOCOL.md` — 每 widget 采样模板:User Intent / Visual Priority / Interaction Priority / Layout Anatomy(列序/列宽/行高/价格居中/闪烁区)/ State Model(空仓/持仓/挂单/锁交易/断线/回放/fixture/live)/ Default Parameters / Anti-patterns / Acceptance("像 ATAS"的判据)。用户每 widget 只给:1 截图 + 20-60s 录屏 + 3 句话(主要看什么/最常操作/最讨厌)
- `UX_DECISION_LEDGER.md` — 用户裁过的决策落账:Decision / Reason / Locked by(日期)/ Impacted files / Do not change unless。**裁过的事不再问**
- `TRADING_ROUTINE_LOG.md` — 用户每日一句盯盘摩擦,沉淀成默认工作区依据
- `ORDERFLOW_ACCEPTANCE_GATES.md` — 五道门:A 功能(数据来自 kd-feed,无面板私造数据)/ B 视觉(0/5/30min 截图无残影/无糊屏/无错位)/ C 交互(键鼠/右键/锁交易文档化)/ D 性能(FPS/draw time/ring buffer/无订阅泄漏,给数字不给"感觉")/ E 用户锁定(裁判→进 ledger→token 更新)
- `ATAS_COMPATIBILITY_MATRIX.md` — 对标矩阵
- **归并**:把现有 `docs/atas-reference/`(e316f09 刚建的骨架)并入 `docs/ux/atas-capture/` 结构,不留两套

### 2. Interaction Token System

`src/modules/orderflow/interactionTokens.ts`(或按仓内现有目录惯例放 lib/),导出 `density / motion / visibility / safety / colorIntensity / typography / zIndex / hitTargets` 八类,含专业默认值(参考:compactRowHeight 18 / tradeFlashDecayMs 450 / domLevelMoveMs 80 / maxTickBubbles 120 / tickBubbleTtlMs 900 / imbalanceRatio 3.0 / stackedImbalanceMinCount 3 / heatmapAlphaMax 0.78 / tradingLockedByDefault true / showFixtureBadge true / confirmFlatten & confirmReverse true)。

**全部订单流 widget 的魔法数字改读 token**——OFC 引擎的 BUBBLE_MIN_SIZE/BUBBLES_PER_BAR/PRINTS_CAP、足迹图密度、热力 alpha 全部迁入。与 #8(设置 schema)的关系:**token = 全局专业默认值,实例 config = 用户按面板覆盖**,settings 的 default 从 token 取。

以后用户说"DOM 太跳"→改 domLevelMoveMs/tradeFlashDecayMs;"气泡糊屏"→改 maxTickBubbles/tickBubbleTtlMs/largeTradeMinNotional;"太网页了"→改 density/motion——**改 token,不乱改组件**。

动效轮子(承 #9):GSAP(timeline+Flip 管面板迁移)+ motion(React 组件级)+ number-flow(行情数字)+ View Transitions(surface/工作区切换);canvas 内自研 RAF 插值**挂 kd-feed 主时钟**(tick 间插值到目标值,多面板同一事件同帧起动);prefers-reduced-motion 全局尊重;高频元素只许 opacity/transform。

### 3. Preset System

`orderflowPresets.ts`:WorkspacePreset / DomPreset / FootprintPreset / HeatmapPreset / TapePreset。至少内置:`atas_scalping_default` / `atas_footprint_focus` / `atas_dom_focus` / `katana_replay_review` / `katana_paper_trading`。preset 含布局/激活 widget/默认品种周期/DOM 列/footprint 模式/热力强度/交易锁状态。本地持久化(localStorage,沿用工作区存档机制),与现有 WORKSPACE_TEMPLATES 归并不留两套。

### 4. DOM 列模型(schema 先行,UI 后置)

DOM 不写死成一张 table。`DomColumnId`(price/bids/asks/bidAskLadder/myOrders/latestTrade/depthChanges/liquidityMap/orderFlow/footprint/rollingFootprint/pnlOrders/queue)+ `DomColumnDefinition`(label/defaultWidth/minWidth/align/requiresTrading/requiresOrderflow/visibleByDefault)+ add/remove/reorder 的 config 函数。参照 ATAS Smart DOM columns 文档语义。Smart DOM 是交易执行中心:结构上预留 账户状态/交易锁/快速数量/撤单/平仓/持仓/价格居中/paper-live 状态(P0 全 mock,结构要在)。

### 5. Footprint 模式模型

`FootprintMode = 'volume' | 'trades' | 'bidAsk' | 'delta'` + `FootprintSettings`(mode/tickSize/priceGrouping/showPoc/showImbalance/imbalanceRatio/stackedImbalanceMinCount)。实现可先只做 bidAsk+delta,**类型系统不留死路**。

### 6. Long-run Visual QA(测试骨架)

`tests/visual/`:orderflow-longrun / dom-ladder-density / footprint-accumulation / heatmap-ringbuffer。fixture playback 采样 T+0s / T+5min / T+30min / T+120min;真实时间太贵→**在 kd-feed 实现确定性快进模式**(注入 clock/rng 种子——即架构报告 C4 的注入缝,借此一并落地)。断言:气泡无无界累积 / 热力 ring buffer 封顶 / DOM 行不重复不漂 / tooltip与crosshair清理 / renderer destroy 干净 / 无面板私造行情 / fixture 模式 StatusBar 显示 FIXTURE PLAYBACK / widget 卸载订阅关闭。已知回归清单(本 session 修过的:气泡糊屏/live bar 巨柱/单边涨/足迹塌陷)全部进用例。`.claude/skills/soak-qa` 保留为人工兜底,自动化以 tests/visual 为准。

### 7. Debug Telemetry

`OrderflowDebugPanel` + `perfTelemetry`:FPS / draw time / object count / active subscriptions / heap hint / dropped frames / fixture 回放位置 / renderer 模式。默认隐藏,dev 模式可开。renderer 统一实现 `getDebugStats()`(objectCount/lastDrawMs/droppedFrames/memoryHint)。**验收给数字不给"看起来流畅"**:5min FPS P95>50;30min heap 增长<20%;DOM 可见行≤viewport+buffer;气泡≤token 上限。

### 8. Renderer Doctrine(渲染分层守则)

`RENDERING_DOCTRINE.md`:Level 1 有轮子不自研(K线/常规指标/equity curve=lightweight-charts 或 adapter)/ Level 2 叠加走 overlay canvas 或 SVG / Level 3 真没轮子的 footprint/heatmap/DOM 才自研,且必须:DOM ladder=虚拟列表+RAF batching;tick bubble=ring buffer+TTL;tooltip=DOM portal 不在 canvas 里画;renderer 实现统一接口(resize/setData/appendData/draw/clear/destroy/getDebugStats)。

### 9. 行为规则(写进 CLAUDE.md 或 docs/ux 顶部)

用户不写详细规格,只给稀疏 operator 反馈。**禁止问**"行高多少/动画多久/什么颜色/DOM 该怎么动"——正确回路:专业默认值→token 实现→截图/录屏证据→用户四选一(能用/太吵/不像 ATAS/密度不够)+一句"最烦的是__"→更新 token+ledger 锁定。报告不许说"done"除非:文件清单+typecheck/测试跑过+mock 边界明示+视觉证据。

## Acceptance criteria

- [ ] docs/ux/ 五件套齐全,atas-reference 归并,capture 模板可直接投喂
- [ ] interactionTokens 落地,OFC/足迹图/热力图现有魔法数字全部改读 token(含 #9 全部交付物:主时钟插值原语+轮子选型+reduced-motion)
- [ ] orderflowPresets 落地,≥5 个内置 preset,与工作区模板归并
- [ ] DomColumn/FootprintMode/FootprintSettings schema 落地(实现可后置,类型不留死路)
- [ ] kd-feed 确定性快进模式(clock/rng 注入)+ tests/visual 四件套骨架跑通,已知 4 个回归全部有用例
- [ ] OrderflowDebugPanel dev 模式可开,给出 FPS/draw/objects/subscriptions 真数字
- [ ] UX_DECISION_LEDGER 建档并预填本 session 已锁决策(fixture 不伪装 live/交易默认锁/气泡 TTL+上限/涨跌色由主题定义)
- [ ] `npx tsc --noEmit` 与生产构建通过;报告附 0/5/30min 三张截图

## Blocked by

None - can start immediately(与 #5/#6 并行;**#7/#8 新增依赖本 issue**——组切换动效与设置默认值都消费 token)
