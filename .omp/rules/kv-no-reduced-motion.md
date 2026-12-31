---
description: 不做「减少动态效果」
condition:
  - '(?:@media|matchMedia)[^\n]*prefers-reduced-motion'
scope: "tool:edit(src/**/*.css), tool:write(src/**/*.css), tool:edit(src/**/*.ts), tool:write(src/**/*.ts), tool:edit(src/**/*.tsx), tool:write(src/**/*.tsx)"
---

动效不跟系统的 `prefers-reduced-motion`（见 AGENTS.md「产品底线」）。
