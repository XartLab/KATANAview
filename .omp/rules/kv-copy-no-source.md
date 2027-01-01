---
description: 界面文字不写参考产品、issue 号和工程过程
condition:
  - 't`[^`\n]*(?:tick-stock-panel|TSP|复盘吧|[（(]#\d{2,}|（照\s)'
  - 'message:\s*[''"`][^''"`\n]*(?:tick-stock-panel|TSP|复盘吧|[（(]#\d{2,}|（照\s)'
scope: "tool:edit(src/**/*.ts), tool:write(src/**/*.ts), tool:edit(src/**/*.tsx), tool:write(src/**/*.tsx), tool:edit(packages/**/*.ts), tool:write(packages/**/*.ts)"
---

界面上的字给交易的人看，只写「现在怎样、要做什么」。

- 参考了哪个产品、哪张票，写在代码注释里。
- 一句话说得完就一句，读起来是正常中文，不省成电报。
- 下单、平仓、止损、密钥的提示不许为了短而少了后果。
- `scripts/copy-guard.test.ts` 会查。
