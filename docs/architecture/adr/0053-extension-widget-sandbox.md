# 0053 — 扩展的前端代码部件跑在跨源 iframe 沙箱里：不透明源、每次加载一个 nonce 的 CSP、penpal 通道、心跳与洪泛闸

**状态：** 已采纳（来自 #2061 的规格；0052 已被 #2057 占用） · **来源：** #2061（扩展包模块 M5）、父规格 #2056、[0052](./0052-extension-packs-format-and-loader.md)

## 背景

扩展包可以带前端代码部件（`contributes.widgets`）：第三方的 JS 画一块表格或小图，放进工作区的一个面板格子里。
这段代码不可信：不许碰宿主的 cookie、存储、DOM、网络，不许拖死宿主或别的格子。隔离做在浏览器的 iframe 沙箱上，代码放在 `packages/widget-sdk/`。

## 决定

1. **一个部件一个 iframe，`sandbox="allow-scripts"` 且只有这一项。** 没有 `allow-same-origin`，所以页面是不透明源（`null`）：
   读不到宿主的存储与 cookie，也访问不了宿主 DOM。没有 `allow-popups`、`allow-forms`、`allow-top-navigation`；`allow=""` 不给任何权限策略；`referrerpolicy="no-referrer"`。
2. **页面用 `srcdoc`，入口脚本内联。** 每次加载换一个 nonce，CSP 写在页面的 `<meta>` 里：
   `default-src 'none'; script-src 'nonce-…'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'`，
   扩展在 `permissions.network` 里声明了域名才加 `connect-src https://<域名>`，没声明就没有任何出站。域名过 `NETWORK_HOST` 校验，内联脚本里的 `</script` 与 `<!--` 转义。
   **与规格的偏离：** 规格写的 CSP 里有 `'self'` 与 `blob:` 脚本；不透明源下 `'self'` 没有意义，`blob:` 脚本等于放开任意代码，两者都去掉。
3. **通道用 penpal 8.0.1（MIT，写死版本），不用 comlink。** penpal 就是为 iframe 设计的：握手、方法调用、超时、销毁都带着，
   消息只在两个 window 之间走；comlink 要自己接 `MessagePort` 与握手，还默认透传函数与对象，攻击面更大。不透明源的子页没有可核对的 origin，
   所以宿主侧 `allowedOrigins: ['*']`，靠 `event.source` 必须是自己那个 iframe 的 window 来认人（penpal 的 `WindowMessenger` 就是这么做的）；
   子页侧的宿主 origin 从启动 `<meta name="katana-widget">` 里读。
4. **宿主给的 API 很窄：** `query`（数据集，经数据集提供者）、`call`（平台函数，现在只有 `closes(symbol, interval, count)`）、`setParams`、`openPanel`、`askAgent`、`resize`。
   参数一律 zod 校验：数据集 id 正则、只收 JSON、长度上限；不收函数、不收 DOM。部件出来的数据不直接生效：`openPanel` 与 `setParams` 走 `controller.panelAction`，`askAgent` 只是带来源的建议。
5. **一个部件死了不连累别人。** 宿主做三道闸：
   - 握手超时与版本检查（`hello` 带 `WIDGET_API_VERSION`，不一致就停）；
   - 心跳（宿主 `ping`，超时未回就停），逮住死循环；
   - 洪泛闸（单位时间消息数）与在途调用数上限，逮住刷屏。
   子页的 `error`、`unhandledrejection`、`securitypolicyviolation` 报回宿主，写进日志。停掉的格子显示原因与「重新加载」，销毁由调用方负责，销毁时取消在途的宿主调用。
6. **主题只给精选的一份 token（`WIDGET_TOKENS`，28 个）**，宿主用 `getComputedStyle` 读、主题换了重读，子页用 `documentElement.style.setProperty` 套上；不给整套 token，也不给样式表。
7. **面板格子标出处。** 部件声明了网络域名时，格子头写「扩展自取，未经数据集」：这条数据没过我们的数据集，来源与新鲜度我们不担保。
8. **进程隔离的实测发现（Chrome 153，2026-11-15）：默认情况下同站的沙箱 iframe 归在同一个渲染进程，一个死循环的部件会冻住其他部件。**
   浏览器测试用 `--site-per-process` 加 `--enable-features=IsolateSandboxedIframes:grouping/per-document` 才证明得了「只停死循环的那一格」。
   正式环境的办法是让每个 realm 从自己的子域名取页面（实测 `*.localhost` 在默认 Chrome 里就分进程），由 M1 的服务层按部件发地址（`PackFiles.resolve` / `hash`）。
   **未做，未验证：** Electron 桌面壳里的行为没测；子域名分发没做。在此之前，死循环的后果是心跳超时后同站的几个部件一起被标「已停止」，宿主本身不受影响（宿主在另一个站点的进程里）。
9. **数字都是「待定」。** 握手 8 秒、心跳 1 秒、心跳超时 3 秒、洪泛 1 秒 600 条、在途 32 个、单次参数 64 KiB、最高 4000 px、入口脚本 4 MB、参数文本 4000 字，都是占位，没有实测依据，量法与阈值见测量票。
10. **服务端登记已接，资源地址还没接。** `packages/service/src/widgets/` 的 `widgets` 类别（zod 4 的清单校验，入口文件用 `PackFiles.hash` 取哈希，联网域名取包的 `permissions.network`）已在 `createDefaultPackRegistry` 登记；
    widget-sdk 里留一份 zod 3 的同样 schema（前端用），两边各自的测试对同一组预期。浏览器取入口文件暂走 `/extension-assets/<扩展>/…`（浏览器测试在这个前缀上拦截）；
    服务端按 `<包>/<哈希>/<入口>` 发资源（带 CSP 与长缓存）、每个 realm 一个子域名、前端改读登记表，是下一步，没做。

## 待办（未做）

- 服务端发资源的路由与每 realm 子域名；前端从登记表（`widgets` 类别的项）取部件清单，去掉 `/extension-assets` 的临时前缀。
- 测量票里的数字与 Electron 里的进程隔离。
