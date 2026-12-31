---
description: 界面件用组件库的，不手写 button、input、table
condition:
  - '<(?:button|input|select|textarea|table)(?=[\s>])'
scope: "tool:edit(src/panels/**/*.tsx), tool:write(src/panels/**/*.tsx), tool:edit(src/shell/**/*.tsx), tool:write(src/shell/**/*.tsx), tool:edit(src/analysis/**/*.tsx), tool:write(src/analysis/**/*.tsx), tool:edit(src/workspace/**/*.tsx), tool:write(src/workspace/**/*.tsx)"
---

组件库 `@katana-ui/react` 已经有按钮、输入框、下拉、表格和 A 股的卡片，产品里不从零写。

- 先在 `node_modules/@katana-ui/react/lib` 里搜名字，用现成的。
- 件差一个能力：去 KatanaUI 仓库给它加属性，不在这里另写一份。
- `pnpm lint:ratchet` 会数手写的个数，只许减少。
