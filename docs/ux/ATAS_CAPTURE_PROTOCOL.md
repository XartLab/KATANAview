# ATAS Capture Protocol（每 widget 采样模板）

定位：Operator-in-the-loop，不是 User-as-QA。用户是 domain oracle，只给稀疏裁判输入——
本协议存在的目的是把这份稀疏输入的信息密度榨到最大，agent 侧尽量少来回问。

## 用户单次投喂的固定格式

每个 widget（面板）只需要用户给：

1. **1 张截图**（当前 ATAS 真机默认态）
2. **20-60 秒录屏**（典型操作序列——不用剪辑，原始屏幕录制即可）
3. **3 句话**：
   - 主要看什么（这个 widget 存在的核心用途）
   - 最常操作（鼠标/键盘上最高频的一个动作）
   - 最讨厌什么（当前实现或对比其他平台时最烦的一点）

**禁止索取更多**——不问"具体像素/具体毫秒数/具体色值"，这些由 agent 从截图/录屏反推
+ 参照 `docs/ux/atas-capture/*.md` 已抓取的官方文档参数表估算，估算不准时才二次追问
（且追问必须是"这个具体点"而不是重新要一遍完整素材）。

## 采样模板（agent 拿到素材后填写，产出 `docs/ux/atas-capture/<panel>.md`）

```markdown
# <面板名> — ATAS 参照

## User Intent
一句话：这个 widget 解决用户的什么问题（不是功能列表，是意图）。

## Visual Priority
按重要性排序的 2-4 个视觉元素（如"价格阶梯 > 挂单量深度条 > 今日量"）。
用户最先看哪、次看哪——决定渲染层的 z-index/对比度分配。

## Interaction Priority
按频率排序的 2-4 个交互动作（如"滚轮缩放 > 双击居中 > 右键菜单"）。
决定哪些交互必须零延迟、哪些可以有过渡动画。

## Layout Anatomy
- 列序 / 列宽（若适用）
- 行高（compact vs regular，参照 interactionTokens.density）
- 价格是否居中锚定
- 闪烁/高亮区域范围

## State Model
覆盖以下状态在本 widget 下的具体视觉表现（不适用的状态标注"不适用"并给理由）：
- empty（无数据）
- loading（数据源初始化中）
- fixture playback（默认态，FIXTURE PLAYBACK 徽章常驻）
- live（预留，S1 才实现）
- paper（预留）
- disconnected（kd-feed 心跳丢失）
- locked trading（若含交易列）
- 持仓/挂单相关状态（若适用）
- replay（若支持历史回看）

## Default Parameters
本 widget 消费的 interactionTokens 字段 + 默认值，出处（ATAS 官方文档 vs 推断 vs 用户样本）。

## Anti-patterns
明确"不做"什么，以及为什么（避免过度实现文档没给出验收基准的细节）。

## Acceptance（"像 ATAS"的判据）
可验证的具体断言，不是"看起来对"。优先给：
- 数据级断言（可写进 tests/visual）
- 若必须像素级验收，给出截图对比的具体检查点（不依赖真实浏览器截图基建时降级为
  "人工 soak-qa 检查项"，标注清楚）
```

## 与 docs/ux/atas-capture/*.md 已有内容的关系

`docs/ux/atas-capture/` 下已有 dom-ladder.md / footprint.md / heatmap-depthmap.md /
smart-tape.md / templates-presets.md / hotkeys-riskgate.md / workspace-layout.md ——这些是
**从 ATAS 官方帮助文档抓取的参数表**（非用户素材），标注了"文档没有的（需用户手感样本）"
缺口清单。本协议的采样流程正是用来填补这些缺口：用户投喂截图/录屏后，agent 把结论写回
对应文件的"我们的差距（实现后回填）"章节，不新建重复文件。

新 widget 若在 `docs/ux/atas-capture/` 下没有对应页：**先向用户要素材，不得凭空实现**
（沿用原 atas-reference/README.md 的规矩，归并后此规则不变）。

## 行为规则（禁止事项，写入本文件顶层供所有 agent 遵守）

用户不写详细规格，只给稀疏 operator 反馈。**禁止主动问**：
- "行高多少 px？"
- "动画时长多少 ms？"
- "用什么颜色？"
- "DOM 该怎么滚动？"

正确回路（与 `UX_DECISION_LEDGER.md` 顶部一致）：

```
专业默认值（本协议 + interactionTokens 里的出厂值）
  → 实现
  → 截图/录屏证据（soak-qa 或 tests/visual）
  → 用户四选一：能用 / 太吵 / 不像 ATAS / 密度不够 + 一句"最烦的是__"
  → 更新 token + 在 UX_DECISION_LEDGER.md 锁定
```

报告不许说"done"，除非同时满足：
1. 文件清单（改了哪些文件）
2. typecheck/测试跑过的证据（命令 + 结果，不是"应该没问题"）
3. mock 边界明示（哪些数据是 fixture、哪些是真实计算）
4. 视觉证据（截图，或数据级回归测试的通过记录）
