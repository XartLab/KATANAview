# 本机服务与桌面外壳

[决策记录 0020](adr/0020-desktop-shell-and-local-service.md)定了形态：用户下载开源版、在自己电脑上跑，浏览器连不到 A 股的数据源和券商、
Key 也不能放进前端，所以前端与数据源之间有一层**自己的本机服务**，桌面外壳用 Electron。这一页写这两样东西现在是什么样（#323 搭的骨架）、各进程怎么分工、
怎么鉴权、前端怎么跟它说话。数据源、行情推送、Key、下单还没接，各开票做。

**不变量：前端只连本机服务，不直连任何数据源或券商；Key 与下单只在本机服务里。**

## 进程模型

```mermaid
flowchart LR
  subgraph shell["桌面外壳（Electron）"]
    main["主进程<br/>只拉起、监管、开窗口"]
    service["本机服务<br/>utilityProcess · Node<br/>packages/service"]
    page["窗口里的界面<br/>katana://app"]
  end
  main -- "init（token）/ shutdown<br/>私有消息通道" --> service
  service -- "ready（端口）" --> main
  main -- "IPC：地址与 token<br/>只给界面的主页面" --> page
  page -- "HTTP · 127.0.0.1:随机端口<br/>Authorization: Bearer" --> service
```

- **桌面外壳**（`packages/desktop`）：主进程不跑业务，只管服务的生死与窗口。服务跑在 Electron 的 utilityProcess 里；窗口用自定义协议
  `katana://app` 载入打包好的界面（来源固定，localStorage / IndexedDB 跨启动稳定；服务的端口每次随机，要是用 `http://127.0.0.1:端口` 托管，每次启动来源都变，工作区存档就丢了）。
- **本机服务**（`packages/service`）：TypeScript，只用 `node:http`。两个入口：`child.ts`（外壳里的 utilityProcess）、`standalone.ts`（开发时 Node 直接跑，`pnpm dev:service`）。
- **开发**：开发服务器（`pnpm dev`）里的界面连独立起的服务：服务监听后写一个只有当前用户读得了的交接文件，开发服务器的插件（`scripts/service-handoff-plugin.ts`）
  在同源的 `/__katana/service` 上把地址与 token 交给页面。也可以让外壳的窗口载入开发服务器（`pnpm desktop:dev`），那时服务仍由外壳拉起。
- **只开浏览器（正式构建）**：现在没有办法找到服务，界面显示「未连接本机服务」。以后由服务自己托管前端（Chrome 的 Local Network Access 不许公网网页连本机地址），另开票。

## 鉴权

做法照 OpenChart（`server/index.ts` 的 `localAccess`，2026-10-16 读；只照思路自己写），不照 TSP（CORS 全开、不设密码时本机免鉴权，浏览器里任意网页都能调本机服务）。

每个请求依次过三关（`packages/service/src/access.ts`，一个判断函数，HTTP 请求与以后的 WebSocket 升级共用）：

| 关 | 要求 | 不过 |
|---|---|---|
| Host | 必须是 `127.0.0.1:<实际端口>`（挡 DNS 重绑定：别人的域名解析到 127.0.0.1 时，Host 是他的域名；`localhost` 也不行） | 403，不带 CORS 头 |
| Origin | 必须在启动时给的清单里，逐个全等；没有 Origin 的请求也拒 | 403，不带 CORS 头（网页读不到响应） |
| token | `Authorization: Bearer <token>`，比较的是摘要（常量时间，不泄露长度与前缀）；**不接受查询串** | 401，带 CORS 头（界面读得到「token 不对」，去重新找服务） |

- 预检（OPTIONS）带不了凭据，只过前两关，回 204 与 CORS 头，只给这一个来源。
- token 每次启动随机（32 字节，base64url），只在内存里：桌面版经 utilityProcess 的私有消息通道交给服务，再经预加载脚本交给界面主页面；
  不进命令行参数、环境变量、URL、localStorage、日志。开发时经交接文件（0700 的目录里 0600 的文件，读与写之前都查属主与权限，符号链接不认）。
- 只绑 `127.0.0.1`，端口由系统挑（每次启动不同），不开放配置。
- 允许的来源：桌面版是 `katana://app`（开发时让窗口载入开发服务器，则是开发服务器的来源）；独立起的服务默认 `http://localhost:5173` 与 `http://127.0.0.1:5173`，
  开发服务器换了端口用 `KATANA_SERVICE_ORIGINS`（逗号分隔）或 `--origin` 告诉它。来源只认「协议://主机[:端口]」，不接受通配符、路径、`null`。
- 前端那头也设防：交接来的地址只认 `http://127.0.0.1:<端口>`，指到别处不连，免得 token 发给不该收的人。

## 线上约定（v1，现在只有健康检查）

`GET /health`，三关都过才回：

```json
{ "ok": true, "service": "katana-service", "protocol": 1, "version": "0.1.0" }
```

`protocol` 是线上约定的版本：响应形状或鉴权方式有不兼容改动时加一，两边（`packages/service/src/protocol.ts` 的 `PROTOCOL_VERSION`、
`src/connections/local-service.ts` 的 `SERVICE_PROTOCOL`）一起改；界面见到不认识的版本显示「协议版本不符」。认证之后没有的路径回 404，GET 以外的方法回 405。

决策记录 0020「暂不定」里，本次只定了健康检查与鉴权；WebSocket 的消息形状、数据源路由、Key、下单的接口都留给后续的票（WebSocket 不能带 Authorization 头，
鉴权方式到那时再定，查询串仍然不行）。定下来之后写回 0020。

## 监管

主进程（`packages/desktop/src/service-supervisor.ts`，不碰 Electron，注入 fork，单测用假子进程）：

- **没就绪就报错**：15 秒内没收到 `ready`、或启动中就退出、或发来认不得的消息，杀掉子进程、等它走了，弹「没能启动」并退出。
- **意外退出**：就绪之后自己退出了（不是我们请的），界面的状态灯会变红（「本机服务已断开」），外壳弹「重启本机服务 / 退出」；重启后端口与 token 都是新的，
  主进程通知窗口重新找，界面不用刷新就重新连上。重启失败了再问，直到起来或者用户选退出。
- **退出**：先发 `shutdown`，5 秒没走就强杀，等 `exit` 事件；外壳被强杀时，服务进程也不留下（Electron 的 utilityProcess 随主进程消失，冒烟验证过）。
- **单实例**：再开一个实例会退出，原来的窗口前置。

## 前端怎么连

`src/connections/local-service.ts`（不碰 React 与 DOM）：找服务（外壳的桥 `window.katanaDesktop.service()`，或开发时的 `/__katana/service`）、
每 3 秒做一次健康检查、把状态报给界面。状态四种：

| 状态 | 灯 | 文字 | 什么时候 |
|---|---|---|---|
| connected | 绿 | 已连接本机服务 | 健康检查通过 |
| checking | 蓝 | 正在连接本机服务 | 刚开始找 |
| absent | 灰 | 未连接本机服务 | 没有办法找到服务（浏览器里没起服务）：空态，不是错误 |
| disconnected | 红（连上过）/ 琥珀（从没连上过） | 本机服务已断开 / 连不上本机服务 | 找到过地址但连不上，原因在提示里 |

断开后每一轮都重新找地址，服务重启（端口与 token 都变）自动连上；没人看（没有组件订阅）就不检查。界面：顶栏上的状态灯加一句话（点开连接窗），连接窗里的「本机服务」一节。
状态变化记进日志面板（来源「本机服务」），不记 token。

## 分层

```
前端：src → @katanaview/market → @katanaview/chart        （不引入 service、desktop）
本机服务：packages/service                                  （将来只经出口用 market）
桌面外壳：packages/desktop → packages/service 的出口         （只用消息约定）
```

规则写成了 `.dependency-cruiser.cjs` 的 `frontend-not-service`、`service-standalone`、`desktop-standalone`，见[边界与不变量](boundaries.md)。
前端与外壳之间的桥（`window.katanaDesktop`）形状在两边各写一份（`src/connections/local-service.ts` 的 `DesktopBridge`、`packages/desktop/src/preload.ts`）：前端不进外壳的依赖图，外壳也不进前端的。

## 这一版没做

- 数据源、行情推送、Key（加密存盘、钥匙串）、下单网关：各开票。
- 代码签名与自动更新（0020「暂不定」）；Windows、macOS 的打包配置写好了，没有在这些平台上验证。
- 窗口的内容安全策略（CSP）：打包版现在没有设，要先量一遍界面用到的来源（Worker、three.js、字体）再收紧。
- 服务的日志落盘与诊断导出。
