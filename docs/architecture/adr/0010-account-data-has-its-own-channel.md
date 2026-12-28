# 0010 — 跟账户走的数据存在个人偏好里，改动走控制器的另一个入口

**状态：** 已采纳 · **来源：** #39 决定 2（用户确认：自选列表跟账户走，所有工作区共用一份；后端没有之前先存在本机）；
#40 决定 3（价格告警同样跟账户走）

## 背景

自选列表不属于任何一个面板实例：换工作区、开第二个自选面板，看到的都应该是同一份（OpenMarket 也是列表跟账户、面板位置跟工作区）。
它也不是面板的设置，`controller.panelAction` 管不到它。可是它跟面板一样，界面和 Agent 都要能改。

## 决定

- 跟账户走的数据放进个人偏好（`Prefs`，存储键 `katana.console.prefs.v1`），跟指标收藏、数据源连接在一起；后端有了之后整份搬过去。
- 自选列表的任何修改都是一个 `WatchlistAction`，交给 `controller.watchlistAction`；面板经 `PanelHost.watchlistAction` 调它，
  Agent 经 `window.katana.watchlist` 调它，都留同样的结果，Agent 的另记日志。动作的纯函数在 `panels/kit/symbol/watchlists.ts`。
- 价格告警例外（#732，[0041](./0041-alerts-judged-in-local-service.md)）：告警簿存在本机服务里，不在个人偏好里；用户与 Agent 的修改仍是
  `AlertAction`，走 `controller.alertAction`（面板经 `PanelHost.alertAction`，Agent 经 `window.katana.alert`），由它发给服务；
  触发与到期由服务判定，页面只读 `GET /monitor/alerts` 的镜像。
- 品种收藏（#234）同理：`SymbolFavoriteAction` 交给 `controller.symbolFavoriteAction`，品种搜索（外壳对话框）经控制器调它，Agent 经
  `window.katana.symbolFavorite` 调它；存在个人偏好的 `symbolFavorites`，纯函数在 `panels/kit/symbol/symbol-favorites.ts`。
- 面板实例只记自己显示哪个列表（面板设置），不存列表的内容。
- 别的标签页改了个人偏好，这边收到存储事件就换成存储里的那份，免得下次写入把它盖掉。

## 后果与取舍

- 一份数据、一个入口：界面能做的，Agent 都能做，校验只写一遍（上限、最后一个列表删不掉、放不下就不挪）。
- 个人偏好整份一次写入；两个标签页几乎同时改，后写的那份赢（没有逐项合并）。后端接上之后由后端定。
- 存档格式变了直接换，不写迁移（AGENTS.md 的底线）；条目做成带类型的对象，第二版加分区不用改格式。

## 不变量

**自选列表只经 `controller.watchlistAction` 修改，价格告警只经 `controller.alertAction`（发给本机服务，页面不存告警簿）；面板不直接写个人偏好。**
