---
name: encode-lessons-in-structure
description: "当同一条指令写了第二遍，或同一种纠正反复出现时使用。将规则编码为 lint、元数据标记、运行时检查或脚本；需要判断而无法编码的部分，再保留清楚的说明与失败示例。"
---

# 把经验写进结构

当同一条指令写了第二遍，或同一种纠正反复出现时，检查能否把规则变成 lint、元数据标记、运行时检查或脚本。让结构承担可以机械执行的约束，减少依赖反复提醒。

如果经验需要判断、无法可靠编码，就把说明放在更容易看到的位置，并补一个失败模式示例，让使用者知道何时应作出什么判断。

**推论：如果结构性修改已经完整解决问题，只保留结构性解决方式；不要为了同一约束继续叠加重复指令。** 需要反复提醒往往是结构缺口的表现。

## 来源

依据 [cursor/plugins pstack 的 principle-encode-lessons-in-structure](https://github.com/cursor/plugins/blob/ab69380dd50ee47d426b35cb8369cffdddafc218/pstack/skills/principle-encode-lessons-in-structure/SKILL.md) 适配，固定版本 `ab69380dd50ee47d426b35cb8369cffdddafc218`。本文记录上游方法及跨宿主适配，不表示已在当前项目执行或验证。
