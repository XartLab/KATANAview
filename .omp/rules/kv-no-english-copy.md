---
description: 不补英文翻译
condition:
  - 'msgstr "[^"\n]*[A-Za-z]{3,}[^"\n]*"'
scope: "tool:edit(src/**/en.po), tool:write(src/**/en.po)"
---

界面只做中文（用户 2026-12-29 定）。`en.po` 的新条目留空，跑 `pnpm i18n:extract` 就够了。
