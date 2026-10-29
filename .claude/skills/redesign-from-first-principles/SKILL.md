---
name: redesign-from-first-principles
description: "把新需求接入现有设计时使用。先理解全部受影响部分，再假设该需求从一开始就存在来重新考虑结构，同步类型、文档与示例，并按可验证增量交付。"
---

# 从第一原则重新设计

接入变化前，先设想新需求从一开始就是基础假设。围绕这个假设重新考虑设计，避免只在原结构上不断附加特殊情况。

- 阅读所有受影响的文件，理解当前设计。
- 问：“如果从零开始，并已知这个新需求，我们会构建什么？”
- 将变化贯穿所有引用，包括类型、文档、示例和设计理由。
- 先想清整体设计，再逐步交付。

这种方法用于在改造现有设计时保留未来选择空间，不意味着默认进行大规模重写。以当前需求为范围，把完整思考落实为可审阅、可验证的增量。

## 来源

依据 [cursor/plugins pstack 的 principle-redesign-from-first-principles](https://github.com/cursor/plugins/blob/ab69380dd50ee47d426b35cb8369cffdddafc218/pstack/skills/principle-redesign-from-first-principles/SKILL.md) 适配，固定版本 `ab69380dd50ee47d426b35cb8369cffdddafc218`。本文记录上游方法及跨宿主适配，不表示已在当前项目执行或验证。
