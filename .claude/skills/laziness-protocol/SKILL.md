---
name: laziness-protocol
description: "在重构、评估差异规模或准备增加抽象、层次、状态传递时使用。优先删除复杂度，以能解决问题的最小改动收敛，并让同一决策只有一个权威来源。"
---

# 最小改动原则

优先删减复杂度，选择确实解决问题的最小改动。不要因为可以增加抽象、层次或信号传递，就把它们加进去。

- **集中决策。** 不在多个位置重复作出同一选择。让决策只有一个权威来源，并把结果以简单标记等明确形式传给需要它的位置。
- **缩小差异。** 只改解决问题所需的内容。更少、更直接的代码优于为“优雅”而增加的样板。

最小改动仍须完整解决问题并可验证；不要通过省略必要行为或隐藏根因来缩小差异。

## 来源

依据 [cursor/plugins pstack 的 principle-laziness-protocol](https://github.com/cursor/plugins/blob/ab69380dd50ee47d426b35cb8369cffdddafc218/pstack/skills/principle-laziness-protocol/SKILL.md) 适配，固定版本 `ab69380dd50ee47d426b35cb8369cffdddafc218`。本文记录上游方法及跨宿主适配，不表示已在当前项目执行或验证。
