# 0053 — 扩展的前端代码部件跑在跨源 iframe 沙箱里：不透明源、每次加载一个 nonce 的 CSP、penpal 通道、心跳与洪泛闸

**状态：** 已采纳（来自 #2061 的规格；0052 已被 #2057 占用；2026-11-15 改成服务端出页面、一个 realm 一个子域） · **来源：** #2061（扩展包模块 M5）、父规格 #2056、[0052](./0052-extension-packs-format-and-loader.md)

## 背景

扩展包可以带前端代码部件（`contributes.widgets`）：第三方的 JS 画一块表格或小图，放进工作区的一个面板格子里。
这段代码不可信。**安全模型照 VS Code webview 与 Figma 插件（2026-11-15 主会话定）：沙箱保护宿主的完整性，不承诺数据保密。**
保的是：部件不能下单、拿不到密钥与账户、碰不到父页（cookie、存储、DOM），也拖不死宿主或别的格子。
不保的是：部件读到的行情与分析数据不会被带出本机。浏览器管得住 fetch、WebSocket、EventSource、sendBeacon 等（`connect-src`），
但**管不住页面导航与 WebRTC**，这两条只能检测、做纵深防御；经 DNS 查询带数据出去的路径（例如 `stun:` 地址里的域名）是推断，**未实测**。
所以装带部件的扩展时权限确认里明写这一点，部件格子的标题提示里也常显。隔离做在浏览器的 iframe 沙箱上，代码放在 `packages/widget-sdk/`。

## 决定

1. **一个部件一个 iframe，`sandbox="allow-scripts"` 且只有这一项。** 没有 `allow-same-origin`，所以页面是不透明源（`null`）：
   读不到宿主的存储与 cookie，也访问不了宿主 DOM。没有 `allow-popups`、`allow-forms`、`allow-top-navigation`；`allow=""` 不给任何权限策略；`referrerpolicy="no-referrer"`。
2. **页面由本机服务出，不再用 `srcdoc`；每个 realm 一个子域名。** 宿主给 iframe 的地址是 `http://w-<16 位随机十六进制>.localhost:<服务端口>/p/<包>/<部件>/<入口哈希>#<启动信息>`，
   服务端按请求生成页面：两段内联脚本（先跑的锁定脚本、部件入口本身），CSP 写在**响应头**里：
   `default-src 'none'; script-src 'sha256-<锁定脚本>' 'sha256-<入口>'; frame-src 'none'; child-src 'none'; worker-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'`，
   扩展在 `permissions.network` 里声明了域名才加 `connect-src https://<域名>`，没声明就没有 fetch / WebSocket 等出站（页面导航与 WebRTC 不在其内，见上与「已知的剩余风险」）。域名过 `NETWORK_HOST` 校验。启动信息（宿主 origin、通道名）放在 `#` 后面，不经服务。
   **script-src 用入口内容的 sha256，不用 nonce。** 独立安全审实测：nonce 部件读得到（`document.currentScript.nonce`），就能给任意 `<script src>` 带上它去加载外部脚本、`import()` 也能取外部模块。
   哈希放行的是内容：外链脚本、`import()`、eval、blob 脚本都没有放行来源。代价：**部件入口必须是单文件的自包含脚本**（构建时把依赖都打进去，不许动态 `import()` 别的文件）。
   入口里的 `</script`、`<!--` 改写成等价的转义，哈希按改写后的文本算。
   **锁定脚本**在部件入口之前跑：把 `RTCPeerConnection`、`RTCDataChannel` 等 WebRTC 构造器换成不可改的 `undefined`。CSP 与 Permissions-Policy 没有关 WebRTC 的开关（2026-11-15 查，待核对），
   所以这只是纵深防御。**部件能建子框架**（`srcdoc` 子 iframe 的子 realm 里 `RTCPeerConnection` 是原版，复审收到过 STUN 包；`worker-src` 管 Worker，管不到它）：宿主每次心跳读 `iframe.contentWindow.length`，大于 0 就拆掉这一格并写日志（「部件创建了子框架，已停止」）。这是检测不是拦截：两次心跳之间（默认 1 秒）子框架已经可以发出请求。
   **与规格的偏离（比规格更严，用户 2026-11-15 认可）：** 规格的 CSP 里有 `'self'` 与 `blob:` 脚本；`'self'` 在不透明源的页面上含义靠不住，`blob:` 脚本等于放开任意代码，两者都去掉。
3. **通道用 penpal 8.0.1（MIT，写死版本），不用 comlink。** penpal 就是为 iframe 设计的：握手、方法调用、超时、销毁都带着，
   消息只在两个 window 之间走；comlink 要自己接 `MessagePort` 与握手，还默认透传函数与对象，攻击面更大。不透明源的子页没有可核对的 origin，
   所以宿主侧 `allowedOrigins: ['*']`，靠 `event.source` 必须是自己那个 iframe 的 window 来认人（penpal 的 `WindowMessenger` 就是这么做的）；
   子页侧的宿主 origin 从地址 `#` 后面的启动信息里读。
4. **宿主给的 API 很窄：** `query`（数据集，经数据集提供者；**只放行情与分析类的命名空间** `cn`、`crypto`、`macro`、`us`、`sim`、`test`，服务里没有给数据集登记类别，所以按编号第一段白名单，账户、台账、持仓、委托、对账类编号与将来新加的命名空间默认不放行）、`call`（平台函数：`closes(symbol, interval, count)` 与 `bars(symbol, interval, count)`，见文末 2026-11-21 修订）、`setParams`、`setLinkedSymbol`（2026-11-21 加）、`openPanel`、`askAgent`、`resize`。
   参数一律 zod 校验：数据集 id 正则、只收 JSON、长度上限；不收函数、不收 DOM。部件出来的数据不直接生效：`setParams` 走 `controller.panelAction`；`openPanel` 只放行情与分析类的只读面板（白名单，下单票、盘口梯、账户、持仓、委托、Agent 对话、决策队列等一律拒，新加的面板默认不在里面）；
   `askAgent` 的文字作为草稿接在输入框已有内容后面，前面标「来自扩展 <名字>」，不重置用户当前的会话，由用户自己发。
5. **一个部件死了不连累别人。** 宿主做三道闸：
   - 握手超时与版本检查（`hello` 带 `WIDGET_API_VERSION`，不一致就停）；
   - 心跳（宿主 `ping`，超时未回就停），逮住死循环；
   - 洪泛闸（单位时间消息数；从连接一建就数，握手之前也数；一条消息只算一次，不按 penpal 挂了几个处理函数算）与在途调用数上限，逮住刷屏；
   - 单条消息大小：消息一到先做有上限的遍历量大小（不用 `JSON.stringify`，部件发一条 300 MB 的调用能把宿主页撑崩），超限不处理、直接拆掉这一格；
   - 握手分两段：页面载完（`load` 事件）的上限，和载完之后连上宿主的上限；不 hello 的部件被拆；
   - iframe 的 `load` 第二次触发说明部件把自己导航走了：立刻拆掉，格子写「部件试图跳转，已停止」，日志记一条；
   - 被拒的调用日志每格每秒合并成一条，带这一秒里的次数，刷被拒的调用冲不掉宿主日志。
   子页的 `error`、`unhandledrejection`、`securitypolicyviolation` 报回宿主，写进日志。停掉的格子显示原因与「重新加载」，销毁由调用方负责，销毁时取消在途的宿主调用。
6. **主题只给精选的一份 token（`WIDGET_TOKENS`，28 个）**，宿主用 `getComputedStyle` 读、主题换了重读，子页用 `documentElement.style.setProperty` 套上；不给整套 token，也不给样式表。
7. **面板格子标出处。** 部件声明了网络域名时，格子头写「扩展自取，未经数据集」：这条数据没过我们的数据集，来源与新鲜度我们不担保。
8. **进程隔离靠「一个 realm 一个站点」。** 实测（Chromium 1243，2026-11-15）：同站的沙箱 iframe 默认共用一个渲染进程，一个死循环的部件会冻住同站的别的部件；
   所以每个 realm 用自己的 `w-<随机>.localhost` 子域名，浏览器按站点分进程，死循环只拖住自己，心跳超时后只有那一格标「已停止」，宿主与别的部件照常。
   浏览器测试用完整 Chromium 的默认配置（`channel: 'chromium'`，不加任何站点隔离的启动参数）证明这一点。
   Playwright 默认的 headless shell **不做站点隔离**（所有 iframe 与宿主页挤在一个进程），在那里证明不了，所以不用它。
   **待定：** Electron 桌面壳里是否按站点分进程没测（Electron 的站点隔离默认值与 Chrome 不同，待核对）；没测之前，桌面壳里一个死循环的部件可能拖住宿主页。
   每个 realm 一个子域名也意味着每个 realm 各有一份缓存（脚本不能跨 realm 复用 HTTP 缓存），入口脚本小，暂不处理。
9. **数字都是「待定」。** 页面载完最多等 60 秒（`loadMs`）、载完后握手 8 秒（握手从 `load` 事件算起，不含载入页面与脚本的时间：机器忙时载入就是慢，那不是部件的错）、心跳 1 秒、心跳超时 3 秒、洪泛 1 秒 600 条、在途 32 个、单次参数 64 KiB、最高 4000 px、入口脚本 4 MB、参数文本 4000 字，都是占位，没有实测依据，量法与阈值见测量票。
10. **服务端：登记表与出口。** `packages/service/src/widgets/` 的 `widgets` 类别（清单 schema 只有 widget-sdk 里 `manifest.ts` 一份，用 zod 4 的写法，服务端直接引；
    入口文件用 `PackFiles.hash` 取哈希，联网域名取包的 `permissions.network`）在 `createDefaultPackRegistry` 登记；
    `GET /widgets`（要 token）列出部件与哈希；部件子域上只出两样：页面 `/p/<包>/<部件>/<哈希>` 与入口脚本 `/a/<包>/<哈希>/<入口>`（`Cache-Control: public, max-age=31536000, immutable`，读出的字节再核一遍哈希，磁盘上被改过的不发）。
    Host 不是 `w-<16 位十六进制>.localhost:<端口>` 的请求走主接口原有的三关；是这种子域的请求不过 token 关（iframe 导航带不了），也到不了主接口的任何路由。
    本机服务依赖 widget-sdk 只限它不碰 DOM 的几个文件（依赖规则 `service-uses-widget-sdk-pure-only`）。

## 不做

- 不给部件任何写交易的路径：没有下单、撤单、改仓的 API，也不会有；下单只经 Execution Gateway。
- 不做 Worker / WASM 沙箱：画界面要 DOM，iframe 是现成的、浏览器自己守边界的那一种。

## 修订 2026-11-21（#2237，协议版本 2）

外部开发者主要来写可视化部件，缺三样：点一行切联动组、取 K 线、查得到什么数据。协议版本 1 → 2（不写兼容层，宿主与客户端一起升），加：

- **`setLinkedSymbol(symbol)`**：经 `ctx.dispatch` 的 `symbol` 动作（即 `controller.panelAction`）把这个格子所在联动组的品种换掉。没进联动组时是空操作并回 `{ ok: false, reason }`。**只改品种**，不能改联动组本身，也不碰别的设置。`reason` 一律是给开发者看的英文短句（部件自己另行本地化），宿主端的本地化文字不交给部件。
  宿主端按这个次序拒：没进联动组；**没有用户在这一格里操作**（见下）；两次真正的换品种之间不到 200 ms（起步值，待定，测量票 #2250，只管手抖连点与循环刷屏）；品种没有已连接的数据源提供、或品种目录里查不到（比面板自己的「换品种」严：那条路上没连接、目录没到时照样让设，部件这条路不行，否则部件能往用户的「最近品种」里写垃圾，每次还触发存档与广播）；最后才是 `panelAction` 自己的长度与场所校验。
  - **攻击面（#2237 独立安全审 S1）：品种掉包。** 以前只有用户能换联动组的品种；若部件能在任何时刻换，同组里有盘口梯（点价下单）或下单票时，恶意部件可以在用户正要点价时把品种换掉。所以只认用户在这一格里操作时发来的调用。
  - **不能用焦点判断。** 2026-11-21 在 Chromium（Playwright，`e2e/pack-sdk.spec.ts` 的恶意部件夹具）里实测：沙箱跨源 iframe 在后台自己调 `window.focus()` **能**抢到焦点（宿主页的 `activeElement` 变成这个 iframe，部件里 `document.hasFocus()` 为 true）；不调则为 false。所以「iframe 是焦点元素且窗口在前台」挡不住。
  - **现在的做法：** 宿主检查三条同时成立：指针这一刻在这一格的 iframe 上（`:hover`）；所在窗口有一次未过期的用户手势（`navigator.userActivation.isActive`；手势发生在跨源 iframe 里也会激活父窗口，e2e 实测）；**宿主页自己最近一次手势已经过了回看窗口**（`src/panels/extension-widget/widget-gesture.ts`）。
    第三条的来由：复审时在浏览器里复现了只有前两条的口子——用户在同组的图表上点一下（宿主页上的手势，窗口里就有了未过期的激活），指针再掠过部件，部件就借这一下换掉品种；部件看得到自己身上的 `pointerover`，所以能确定性地利用。
    跨源 iframe 里的点击与按键不会派发到宿主文档，宿主在所在窗口上用捕获阶段监听 `pointerdown`、`pointerup`、`keydown`（只认 `isTrusted`）记下最后一次宿主页手势的时间；它已经过了回看窗口、窗口里却还有未过期的激活，这次激活就只可能来自部件里的用户操作。脚本调用既不产生手势，也让指针不在格子上。
    回看窗口 5500 ms（Chromium 瞬时激活时长 5 s 加 500 ms 余量）：5 s 读自 Chromium 的实现与 MDN，没在本机量过，余量没有依据，都标待核对，测量票 #2250。
  - **代价与剩下的：** 用户在宿主别处点过之后、回看窗口之内再点部件里的行，**第一次会被拒**（示例显示「没能切换品种」），再点一下即可；交易场景下宁可多拒。只用键盘（不动指针）操作部件时换不了联动品种（宿主看不到跨源 iframe 里的按键）。
    没在 Electron 里验证（本机跑不了），Electron 同是 Chromium，`userActivation`、`:hover` 与事件派发行为预期一致，待核对。
    纵深防御另开票、不在本次：同组下单类面板（盘口梯、下单票）在品种被别的面板或部件换掉后的一小段时间里拒收点价（照 Chromium 的 `InputEventActivationProtector`），它还能保护用户自己换品种的场景。
- **平台函数 `bars`**：最近 `count` 根的 `{ time, open, high, low, close, volume }`，升序。参数与上限同 `closes`（count 2..2000，待定，#2072、#2250）。宿主只交这六个字段，K 线上的衍生品维度与价位明细不进协议。
- **数据集目录**：本机服务 `GET /datasets`（要 token）列标准数据集的编号、名字、形状、市场、参数（JSON Schema）、字段（含单位、角色）；`katana-pack types` 由它生成 `.d.ts`，`host.query` 的编号、参数与行有类型。
  目录与宿主共用 `WIDGET_DATASET_NAMESPACES`（在 `packages/widget-sdk`）：目录里没有的，部件也查不到。
- **外观开关与 KatanaUI**：上下文加 `appearance`（`data-theme`、`data-updown`、`data-transparency`），客户端写到 iframe 的 `<html>`；部件把 KatanaUI 的 tokens、样式与字体编进入口脚本
  （`@katana/widget-sdk/client/katana-ui.css`，字体按 `data:` 内联，因为 CSP 的 `font-src` 只认 `data:`），就跟宿主同一套外观。CSP 不变。

## 已知的剩余风险与待办

- **部件把自己导航走。** `sandbox="allow-scripts"` 不拦 iframe 自己改 `location`：部件可以导航到别的地址，把拿到的数据拼进 URL 带出去（CSP 的 `connect-src` 管不到导航，`navigate-to` 没有被浏览器采纳）。
  宿主没有办法在导航发出之前拦住；能做的是 iframe 的 `load` 再触发时拆掉 realm（发出的那一次请求拦不回来）。是否值得改成部件页内再套一层 iframe、或接受这个风险，待独立安全审的意见。
- 桌面壳（Electron）里的进程隔离没测，见第 8 条。
- 测量票里的数字（第 9 条）。
