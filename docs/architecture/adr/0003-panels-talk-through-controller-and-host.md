# 0003 — 面板修改只走控制器，面板只经 PanelHost 跟宿主打交道

**状态：** 已采纳 · **来源：** AGENTS.md 规则；2026-10-06 解耦时落实

## 背景

面板的修改既来自界面，也来自 Agent。两条路各写一套，行为会分叉，Agent 也绕得过界面上的校验。早期面板还直接引入了工作区的控制器，面板与工作区互相依赖。

## 决定

- 对面板的任何修改都变成一个 `PanelAction`，交给 `controller.panelAction`；界面与 `window.katana.exec` 共用。
- 面板读跨工作区的个人偏好、切换指标收藏，只经 `panels/kit/host.ts` 的 `PanelHost` 接口；工作区的控制器满足这个接口，在路由里挂上。
  跟账户走的自选列表也经它改，见 [0010](./0010-account-data-has-its-own-channel.md)。
- 少数面板要看见、改别的面板（告警面板汇总各磁带的提醒，每条一个开关）：`PanelHost` 给出各工作区里有哪些面板（只读），
  改别的面板经 `PanelHost.panelAction`，就是 `controller.panelAction`，不另开一条路。
- 视图状态不是对面板的修改：联动组内的十字线与可见时间范围每秒几十次、不存档，走 `PanelHost.link` 的短暂通道，见 [0012](./0012-group-sync-uses-a-transient-channel.md)。

## 后果与取舍

- Agent 能做的事跟界面一样多，不多也不少，而且都有日志。
- 面板能单独测试：给一个假的 `PanelHost` 就行。

## 不变量

**面板不引入 `workspace/`、`agent/`、`shell/`；修改面板只有 `controller.panelAction` 一条路。**
