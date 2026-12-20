# 0041 — 价格告警在本机服务里判断，页面关着也触发

**状态：** 已采纳（分票落地中：#730 只搬代码，判定仍在前端） · **来源：** #728，2026-10-23 定（照 Curry 定过的两条：决策卡默认取推荐项；告警、数据管线、运维要无人值守地跑）

修订 [decisions.md 的 #40 告警](../../decisions.md#2026-10-08--告警40用户确认按推荐做) 决定 1（「这一轮只在前端、页面开着时判断」），
并放开决定 2 里「不做 webhook」一条（只放开 Webhook，不做邮件）。决定 3（告警跟账户走）不变。

## 背景

#40 定告警时为了先做出来，判定只放在前端：`src/workspace/monitors/alert-monitor.ts` 在页面开着时盯着生效告警的品种，几个标签页里选一个判断。
关掉浏览器、电脑睡眠，告警就不响。告警的用处恰恰是人不在屏幕前时提醒，这跟「无人值守地跑」的要求对不上。

参照（2026-10-23 读）：

- OpenMarket：告警在服务器上判断，推送有应用内提示、邮件、Webhook（[告警推送](https://openmarket.xyz/learn/faq/alerts/alerts-on-phone-discord-telegram)、[指标告警](https://openmarket.xyz/learn/faq/alerts/alerts-on-indicators-and-scripts)）。
- TradingView：告警在服务器上跑，浏览器关着也触发。
- 本仓的先例：执行网关与台账的纯核心做成不带 Node 与 DOM 的包，浏览器和本机服务加载同一份（[0029](./0029-gateway-lock-and-risk-live-in-the-service.md)）。

## 决定

- **判定搬进本机服务**（`packages/service`）：服务存告警、盯行情、判断触发与到期，页面关着也照常。前端只发增删改（`AlertAction`），收触发记录来显示。
- **判定的纯核心是一个独立包 `@katanaview/alerts`**（`packages/alerts`）：告警的格式、编解码（`decodeAlerts`）、增删改校验（`applyAlertAction`）、
  判定（`crossed`、`createWatch`、`findTriggers`、`dueAlerts`）与结果的记录（`recordAlerts`）。照台账包的做法：不带 Node、DOM、浏览器存储，
  依赖规则 `alerts-standalone`、`alerts-no-node-builtins` 与 `scripts/execution-purity.test.ts` 守着；浏览器和服务的 Node 进程加载同一份，搬家期间两边判断的结果不会不一样。
  界面上的中文名（条件、频率、窗口、状态）与条件的写法（`describeRule`）留在应用的 `src/panels/kit/alerts/alerts.ts`。
- **推送默认是本机桌面通知加日志**，不用配置就有；**Webhook 可选**，预设飞书、Discord、Telegram 与通用 JSON。不做邮件。
- **分票落地**（#728 的子票）：
  1. #730：只搬代码，建 `@katanaview/alerts`，写这条记录。**行为一点不变**：这一票合了以后，告警仍在前端、页面开着时判断。
  2. #731：本机服务存告警、判断告警。
  3. #732：前端改用服务的告警，删掉页面里的判定（`alert-monitor.ts`）。
  4. #733：推送通道（桌面通知、日志、Webhook）。

## 后果与取舍

- 告警的存储从前端的个人偏好挪到服务（#731 的事）；服务没起来时告警不判断，跟现在页面没开时一样，但服务是常驻的，比页面开着的时间长得多。
- 判定从「几个标签页里选一个」变成「服务里一份」，提示音与系统通知不再由页面发；页面开着时的弹出提示照旧由前端显示。
- 包里的校验报错（例：「通道的上沿要高过下沿」）还是中文字面量，跟台账包一样留在国际化门禁的清单里，等服务端的报错统一走文案目录时再搬。
- 在 #732 合并前，`src/workspace/monitors/alert-monitor.ts` 仍是判定的入口，它的开头注释指向这条记录。
