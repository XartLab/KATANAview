# 界面技能（2026-12-02，#2524）

从 `AGENTS.md`「界面技能」挪来，原文照搬。

Emil Kowalski 的界面技能随仓库带在 `.claude/skills/`（MIT，出处见 [.claude/skills/README.md](../../.claude/skills/README.md)），跟 KatanaUI 用同一份。做面板、应用适配层（`src/ui/`）的交互与动效时，到了下面哪一步就先用 Read 读那个文件再动手；`prototype`、`review-animations`、`learn-taste` 在上游标了不自动触发，不能等它自己出现。派给子代理的活，把要读的文件路径写进提示词。组件本身的活照旧去 KatanaUI 做。

| 什么时候 | 先读 |
| --- | --- |
| 动任何看得见的东西之前 | `.claude/skills/design-system/SKILL.md`：该用哪个现成件，要过哪四种情况 |
| 新面板或新交互的样子没定，两种以上做法都说得通 | `.claude/skills/prototype/SKILL.md`。只在用户点头的对齐卡里写明「做几个版本挑」时用；「不要没对齐就连做几个版本的样机」那条照旧 |
| 要加或改进出场、过渡、悬停 / 按下反馈 | `.claude/skills/animate/SKILL.md`（几个元素一起动再读 `choreograph`） |
| 改了数据展示的面板，交付前 | `.claude/skills/break-ui/SKILL.md`：拿最坏情况的真实数据压它 |
| PR 里有动效代码，交付前 | `.claude/skills/review-animations/SKILL.md`，结论是 Block 就修到 Approve |
| 用户在会话里纠正过样子或手感，收尾时 | `.claude/skills/learn-taste/SKILL.md` |
| 拖拽、甩动、长按（面板拖放、分栏、白板） | `.claude/skills/gestures/SKILL.md`、`apple-design` |
| 动画卡顿、掉帧 | `.claude/skills/animation-performance/SKILL.md` |
| 以上都不贴切的交互细节 | `.claude/skills/emil-design-eng/SKILL.md` |

本仓库的取舍（跟技能原文冲突时照这里）：
- `break-ui` 的最坏情况数据从本机服务的模拟行情源给（`pnpm dev:all`），不在前端放开发开关、不带样本数据（「不画假数据」那条照旧）。行情类的最坏情况要有：超长中文简称与带 `*ST` 前缀的名字、8 位以上小数的币价、负数与零、涨跌停、停牌缺值、空列表、一万行。
- `learn-taste` 提炼的规则不写 `DESIGN.md`：能用检查表达的做成 lint 或测试，用户确认的决定记进 `docs/decisions.md`，组件的规则去 KatanaUI 的文档站。
- 动效我们自己做（见 `AGENTS.md`「产品底线」），弹簧与时长只用 `@katana-ui/tokens` 的 motion token，不照抄技能里的数值；行情、盘口、表格这类高频刷新的面不加装饰动效。技能里关于 `prefers-reduced-motion` 的要求不适用（产品底线：不跟）。
