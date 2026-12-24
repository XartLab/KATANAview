# 学 FINOS Workspace（OpenBB Workspace 的开源版）

读自 [finos-labs/finos-workspace](https://github.com/finos-labs/finos-workspace) 提交 `7116534`（2026-12-11 读）。Apache-2.0，与本仓库的 AGPL-3.0 兼容，可以照搬，照搬时文件头写出处并记进 `THIRD_PARTY_NOTICES.md`。
用户 2026-12-11 给的是 fork `openbq-org/finos-workspace`，它比上游只多一个 PR（恢复他们自己的部署工作流），所以读上游就行。

它的第一个提交叫 "Initial snapshot of OpenBB Workspace"。OpenBB Workspace 早就是我们登记过的参照（看板的 40 列网格、格子平铺与联动，见 [decisions.md](../decisions.md)），所以它不算新的参照产品，也不受补全计划「12/12 之前不加参照产品」的限制。区别是以前只能从外面量，现在能直接读源码。

**结论：** 它的看板就是 react-grid-layout 拼卡片，是 BI 那一路，工作台本体照旧对齐 ATAS（[#2561](https://github.com/XartLab/KATANAview/issues/2561)）。值得学的是它的三层：数据接入契约、插件沙箱、Agent 读部件。三层都对得上我们已开着的票，下面按票列，不另开方向。

## 我们的沙箱已经比它严的地方（不用改）

拿 [0053](../architecture/adr/0053-extension-widget-sandbox.md) 对 `frontend/src/plugins/` 和 `docs/reference/plugins/` 逐条比：

- 进程隔离：我们一个 realm 一个子域，死循环只拖住自己那一格。它用 `srcdoc`，同站的格子共用一个渲染进程。
- WebRTC：我们有锁定脚本，还检测子框架。它的文档里没有提 WebRTC。
- 心跳：我们 1 秒，3 秒超时。它 5 秒一次，连漏 3 次（`limits.ts` 的 `PING_INTERVAL_MS`、`MISSED_PINGS`）。
- 跳转检测：两边都靠「iframe 第二次触发 `load`」（它在 `PluginFrame.tsx` 的 `onLoad`）。[#2121](https://github.com/XartLab/KATANAview/issues/2121) 第 1 条说的「跳到一个永远载不完的页面」，它同样没解决，这一条只能我们自己想。

## 值得学的，按票列

### 插件 SDK 与市场：[#2618](https://github.com/XartLab/KATANAview/issues/2618)、[0056](../architecture/adr/0056-everything-is-a-plugin.md)

1. **模块契约用 anywidget（AFM）。** 部件是一个 ES 模块，导出 `initialize` 和 `render({ model, el })`，跟 Jupyter 部件同一套写法（`docs/reference/plugins/module-contract.mdx`）。我们的研究在 Python 笔记本里做（#2618 正文），用这套契约，笔记本里写的部件不改就能搬进工作台。这是最该学的一条。
2. **trait 绑定，不用专门的方法。** 部件读写的都是 trait，清单里把它绑到宿主状态上：`data`、`param:<名>`、`config:<键>`、`state`。写回时宿主回声确认，被拒的回声旧值，再触发一次 `change:`。设置是用户、部件、Agent 三方共用的同一个值：Agent 用 `read_widget` / `update_widget` 读写的就是部件写的那份。我们现在只有一个 `setParams`。
3. **权限加命令，按 capability 降级。** 清单申请权限，超级管理员审批，组织管理员只能收窄、不能放宽。部件先读 `capabilities` trait 再调命令，缺了权限就优雅退化（`commands-and-permissions.mdx`）。我们现在的 API 是固定的一窄条，这一条能给我们的扩展包一条往外放能力的路，而不是每多一项能力都改协议版本。
4. **版本绑摘要，开发态热改。** 新版本先是 `discovered`，审批绑的是审过的那份 SHA-256；本机开发时可以把在用版本复制成 `development`，改了立刻生效，审批后冻结（`lifecycle.mdx`）。这正好对上 [#2272](https://github.com/XartLab/KATANAview/issues/2272)（照文档做的部件在 `dev:all` 里出不来）。
5. **代理与密钥。** 部件只给代理名和参数，URL 和请求头由服务端按清单里的模板拼，密钥在服务端注入，部件从头到尾见不到（`proxies.mdx`）。我们现在只能让部件自己 fetch 声明过的域名，带不了 Key，付费数据接口进不来。
6. **预设。** 部件的设置加状态可以存成有名字的预设，组织可以发布默认预设。对上我们的「存成模板」（[#2619](https://github.com/XartLab/KATANAview/issues/2619)）。

### 沙箱加固：[#2121](https://github.com/XartLab/KATANAview/issues/2121)、[#2072](https://github.com/XartLab/KATANAview/issues/2072)

1. **先跑金丝雀再给代码。** 部件代码进框架之前，壳先自检：`self.origin` 是不是 `"null"`、存储和 cookie 是不是都不可用、读 `parent.document` 会不会抛错，再拿 CSP 禁掉的每一条指令各发一个探针，必须都触发违规。有一项没过就不发代码，格子直接写「沙箱不可用」和是哪一项没过（`docs/reference/protocols/plugin-frame.mdx`「Starting a frame」）。我们没有这一步：浏览器或 Electron 的沙箱行为一旦变了，我们是不会知道的。这条正好补 0053 里「Electron 下是否隔离没测」那一块。
2. **握手后换成 `MessageChannel` 端口。** 宿主只认自己那个 iframe 的 window 发来的 `ready`，回一个端口，此后只走这个端口，消息里的任何字段都不拿来认人。我们靠 penpal 的 `event.source` 认人，目前也没有漏洞；换成端口以后，「认人」就从每条消息都要判断，变成握手时判断一次。
3. **消息大小。** 它的 `approximateSize`（`protocol.ts`）跟我们一样是带上限的遍历。[#2121](https://github.com/XartLab/KATANAview/issues/2121) 第 4 条（300 MB 被拒后主线程还卡约 1 秒）它也没解决，没有可抄的。
4. **[#2072](https://github.com/XartLab/KATANAview/issues/2072) 的待定数字有了一个参照值。** 摘自 `frontend/src/plugins/limits.ts`：消息每秒 100 条、突发 200 条；在途命令最多 32 个；命令 10 秒超时；`initialize`、`render` 各 15 秒；10 秒内违规 3 次就拆。这是它的取值，不是实测，能当出处写进测量票，不能直接当我们的定值。
5. **CSP 校验器两份实现，共用一套用例。** TypeScript 和 Python 各一份，跑同一批测试用例，有测试保证两边一致（`frame-policy.mdx`「Sources」）。我们的 `NETWORK_HOST` 校验只有一份，以后服务端改用 Rust 时可以照这个做。
6. **靠近视口才建框架。** 格子靠近视口才建框架，滚远了或页签不在前台就释放。工作台面板一多就要用上。

### Agent 读部件：[#2121](https://github.com/XartLab/KATANAview/issues/2121) 第 2 条、[#350](https://github.com/XartLab/KATANAview/issues/350)

1. **部件把「我在显示什么」交给 Agent。** 部件导出 `copilotContext()`（当前的筛选、选中的东西，最多 256 KB）和 `copilotRows()`（全部行，Agent 当成表用 SQL 查）。Agent 读部件时，宿主现调这两个函数，结果不留存（`module-contract.mdx`「Exports」）。我们的 `askAgent` 是部件往输入框里塞一段文字，方向是反的：应该由 Agent 来拉，内容是结构化的。这样 #2121 第 2 条「来源标记能伪造」也就不存在了，因为来源是宿主根据「调的是哪一格的导出」写的，部件说什么都改不了。
2. **取数据走浏览器，凭据不进 Agent。** Agent 要某个部件的数据时，先结束这一轮回复、发一个函数调用；浏览器经 API 取完，带着结果再发一轮。缓存按「用户 + 会话 + 部件 + 参数」分（`agent-widget-data.mdx`）。这跟我们「Agent 只出带来源的建议」的底线一致，可以照这个形状做。

### 数据接入契约：[#2196](https://github.com/XartLab/KATANAview/issues/2196)、[#1613](https://github.com/XartLab/KATANAview/issues/1613)

[#2196](https://github.com/XartLab/KATANAview/issues/2196) 写的「照 openbb-api」，源头就是这里：`docs/reference/schemas/widgets-json.mdx` 是完整规格，`backend-api/backend/reference-data/widgets_schema.json` 有导出的 JSON Schema。可以学的有：

- 参数类型：`text`（带 `options`、`multiSelect`、`multiple`）、`number`、`boolean`、`date`（默认值可以写宏，如 `$currentDate-1M`）、`endpoint`（选项由后端给，`optionsParams` 里用 `$country` 依赖别的参数）、请求头参数。一个参数也可以是一组，作为参数条的一行。
- `raw: true`：同一个接口加 `raw=true` 就返回画面背后的行，供 Agent、MCP 和用户查看。
- `streamEndpoint`：服务端代开 WebSocket、注入凭据，会话或权限没了就关掉。
- 凭据只属于连接，不属于参数，因为参数会存进看板、也显示在界面上。契约会拒绝跟连接凭据同名的参数。

我们的数据集契约（0044、[#1613](https://github.com/XartLab/KATANAview/issues/1613)）比它严（带时点、来源），所以不照搬格式。只搬两样：参数条的类型表（尤其是参数之间的依赖），和 `raw` 这条「看得到的画面都能拿到背后的行」的规矩。

## 不学的

- react-grid-layout 的卡片看板和带框的卡片风格：用户 2026-12-02 说过工作台要去掉格子的框线和盒子卡片。
- `srcdoc` 出页面：0053 在 2026-11-15 已经因为进程隔离改成了子域，不退回去。
- 它的心跳间隔：比我们的松。
