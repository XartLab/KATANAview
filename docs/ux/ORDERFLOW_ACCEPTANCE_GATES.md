# Orderflow Acceptance Gates（五道门）

订单流类面板（DOM/Tape/Footprint/Heatmap/OFC）改动落地前，逐一过这五道门。不是可选检查表——
每道门都有具体的验证手段，不接受"看起来对"作为通过依据。

## Gate A — 功能：数据来自 kd-feed，无面板私造数据

**判据**：
- 面板不得自建 `setInterval`/`setTimeout` 循环产出跳动数据（仓内既有铁律，见
  `lib/kd-feed.ts` 顶部注释"面板禁止自带 setInterval"）
- 面板的价格/挂单量/成交量等热数据必须来自 `subscribeLane`/`subscribeOrderflowSummary`
  的回调，不得读取独立于 kd-feed 的本地随机游走（见 `UX_DECISION_LEDGER.md#D-005`
  价格基准分叉教训）
- 组件卸载时必须调用订阅返回的取消函数（unsubscribe），否则会产生僵尸订阅

**验证手段**：
- 代码审查：grep 面板文件是否有 `setInterval`/`setTimeout` 字面量
- `tests/visual/*.test.ts`：用 `advanceFixtureClock` 驱动确定性快进，断言数据形状符合预期
- E2E（人工/soak-qa）：`preview_network` 校验面板运行期间无来源不明的轮询请求

## Gate B — 视觉：0/5/30min 截图无残影/无糊屏/无错位

**判据**：
- 冷启动（t=0）截图：数据完整、无骨架屏残留、无布局跳动
- 5 分钟截图：气泡/热力/DOM 行数在合理范围内，无明显视觉退化
- 30 分钟截图：与 5 分钟对比，不应出现糊屏（气泡/文字堆叠不可辨）、行错位/重复、
  容器塌陷（如 `.footprint-chart` 高度归零）

**验证手段**：
- 真实浏览器截图基建不存在时，用 `tests/visual/` 的确定性数据级回归代替（见下方
  "降级策略"）
- 有 preview 工具时（本仓 `.claude/skills/soak-qa`），用 `preview_screenshot` 在
  t=0/5min/30min 三个时间点截图对比
- 数据级代理断言：ring buffer 是否封顶（`heatmap-ringbuffer.test.ts`）、气泡是否有界
  （`orderflow-longrun.test.ts`）、DOM 行数/tick 间距是否稳定（`dom-ladder-density.test.ts`）

## Gate C — 交互：键鼠/右键/锁交易文档化

**判据**：
- 每个面板的交互枚举（滚轮/拖拽/双击/右键菜单）必须在对应的
  `docs/ux/atas-capture/<panel>.md`「交互枚举」章节中有记录，不允许"隐藏功能"
- 交易类交互（下单/撤单/平仓）在锁定态下必须 100% 触发提示而非静默失败或误执行
- 键盘快捷键（如 Footprint 的 Shift+K）若实现，需在同一文档记录

**验证手段**：
- 代码审查对照文档：新增的 `on*` 事件处理器是否都能在文档里找到对应条目
- 单元测试覆盖交互触发的状态转换（参照 `workspace-transitions.test.ts` 的纯函数测试模式）

## Gate D — 性能：FPS/draw time/ring buffer/无订阅泄漏，给数字不给"感觉"

**判据**（数字来自 `lib/perfTelemetry.ts` 汇总的渲染器上报，非主观判断）：
- 5 分钟窗口 FPS P95 > 50
- 30 分钟窗口堆内存增长 < 20%（`performance.memory.usedJSHeapSize`，浏览器不支持时降级为
  "对象计数不得无界增长"的代理断言）
- DOM 可见行数 ≤ viewport + buffer（虚拟列表约束，非全量渲染）
- 气泡/热力列等累积型渲染 ≤ interactionTokens 声明的上限
- 组件卸载后，对应渲染器的 `perfTelemetry` 样本必须被清理（`clearRendererStats`），
  不得残留僵尸样本

**验证手段**：
- `OrderflowDebugPanel`（issue #10 §7）dev 模式下直接读取真实 FPS/draw time/object
  count/dropped frames/heap hint 数字
- `tests/visual/` 的确定性快进断言（详见下方降级策略）
- 渲染器必须实现 `getDebugStats()`（Renderer Doctrine 统一接口，见
  `docs/ux/RENDERING_DOCTRINE.md`）

## Gate E — 用户锁定：裁判 → 进 ledger → token 更新

**判据**：
- 任何"手感"层面的改动（时长/密度/阈值调整）必须最终对应到 `lib/interactionTokens.ts`
  的一个字段变化，不允许散落在组件里的裸字面量调参
- 用户给出四选一反馈（能用/太吵/不像 ATAS/密度不够）后，必须在
  `docs/ux/UX_DECISION_LEDGER.md` 新增一条决策记录，注明 Locked by 日期
- 已锁定的决策不得静默覆盖——需要变更时必须新增条目并标注 superseded 关系

**验证手段**：
- PR 描述中列出本次改动触达的 token 字段 + 对应的 ledger 条目锚点
- `UX_DECISION_LEDGER.md` 是否有对应新增条目（人工核对，不做自动化门禁）

---

## 降级策略：没有真实浏览器截图基建时

`tests/visual/` 目录下的测试文件不是真实浏览器截图测试——本仓 vitest 环境是 `node`
（见 `vitest.config.ts`），无 DOM 布局引擎，无法断言真实像素/computed style。

降级为**确定性数据级回归测试**：用 `lib/kd-feed.ts` 的 `configureDeterministicFixture` +
`advanceFixtureClock` 在毫秒级模拟"长时间 soak"，断言底层数据形状不退化（有界累积、
价格基准一致、bar 数量增长受控等），已知回归清单全部落地为用例：

| 已知回归 | 测试文件 | 修复 commit |
|---|---|---|
| 气泡糊屏 | `tests/visual/orderflow-longrun.test.ts` | `3809eda` |
| live bar 全高巨柱 | `tests/visual/orderflow-longrun.test.ts` | `523e538` |
| 全市场单边涨 | `tests/visual/footprint-accumulation.test.ts` | `9d291a9` |
| 足迹图塌陷 | `tests/visual/heatmap-ringbuffer.test.ts` | `f880e61` |
| 价格基准分叉（新） | `tests/visual/dom-ladder-density.test.ts` | 本 issue 会话内 |
| liquidity lane 数值溢出（新） | `tests/visual/heatmap-ringbuffer.test.ts` | 本 issue 会话内 |

真实像素级验收仍由 `.claude/skills/soak-qa` 人工兜底——**自动化以 tests/visual 为准，
soak-qa 补自动化覆盖不到的真实渲染细节（如实际配色对比度、真实布局塌陷）**。
