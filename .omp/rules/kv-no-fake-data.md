---
description: 产品里不画假数据
condition:
  - '\b(?:mock|fake|sample|demo)(?:Data|Bars|Candles|Quotes|Trades)\b'
scope: "tool:edit(src/**/*.ts), tool:write(src/**/*.ts), tool:edit(src/**/*.tsx), tool:write(src/**/*.tsx)"
---

没有数据就显示空态（未连接、没取到），不放样本行情。开发要行情用本机服务的模拟源（`pnpm dev:all`）。
