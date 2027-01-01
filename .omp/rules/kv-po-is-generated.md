---
description: 中文文案改代码里的原文，不手改 zh-CN.po
condition:
  - 'msgstr "'
scope: "tool:edit(src/**/zh-CN.po), tool:write(src/**/zh-CN.po)"
---

`zh-CN.po` 由 `pnpm i18n:extract` 从代码生成，手改的下次会被盖掉。去改代码里的原文，再跑一次提取。
