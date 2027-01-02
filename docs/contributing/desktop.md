# 桌面外壳、网页版与本机服务

形态与鉴权见[本机服务与桌面外壳](../architecture/local-service.md)。这一页是怎么开发、怎么打包、怎么验证。

## 命令

| 命令 | 做什么 |
|---|---|
| `pnpm dev:all` | 一起起开发服务器（`pnpm dev`）和本机服务（`pnpm dev:service`）：日志每行加 `[ui]`、`[service]` 前缀，任何一个退出就把另一个也停掉，Ctrl+C 两个一起停。 |
| `pnpm dev:service` | 独立起本机服务（Node 直接跑，不用 Electron）。开发服务器里的界面经交接文件找到它。 |
| `pnpm desktop:setup` | 下载 Electron 二进制（约 100 MB）。装依赖时**不**下载（`pnpm-workspace.yaml` 里 electron 的安装脚本是关的），要跑或打包外壳才需要，只做一次。 |
| `pnpm desktop:dev` | 窗口载入开发服务器（先在另一个终端跑 `pnpm dev`；不在 `http://localhost:5173` 时设 `KATANA_DESKTOP_DEV_URL`，只认回环地址的 http），服务仍由外壳拉起。 |
| `pnpm desktop:build` | 界面构建（`pnpm build`）后，把主进程、预加载脚本、服务进程三个入口打进 `packages/desktop/dist`，界面拷到 `dist/web`；打包后检查 `service.cjs` 里没有模拟市场与测试车道的标记、`main.cjs` 里没有 `ws`（主进程只从服务包的 `access`、`protocol` 两个子出口取东西；`scripts/check-service-bundle.mjs`）。 |
| `pnpm desktop:pack` | 在 `desktop:build` 之上用 electron-builder 出未压缩的包（`packages/desktop/release/<平台>-unpacked`），能直接运行。 |
| `pnpm desktop:dist` | 出安装包：Linux AppImage、Windows NSIS、macOS dmg（在对应的系统上跑）。 |
| `pnpm desktop:smoke` | 用 Playwright 起真的外壳做冒烟验证，见下。 |
| `pnpm --filter @katanaview/desktop smoke:windows` | 多窗口的外壳验证：窗口记录与恢复、关一个窗口不关别的、屏幕不在了落到主屏（#399，[0028](../architecture/adr/0028-one-window-one-workspace.md)）。要先 `pnpm desktop:build`；没有显示器用 `xvfb-run -a`；不进 CI。 |

## 开发：浏览器里连独立起的服务

```bash
pnpm dev:service          # 终端 1：服务；打印地址（不打印 token）与允许的页面来源
pnpm dev                  # 终端 2：开发服务器；界面顶栏显示「已连接本机服务」
```

- 服务把地址与 token 写在交接文件里（默认 `$XDG_RUNTIME_DIR/katana-console/service.json`，没有就是临时目录下按用户分的目录；目录 0700、文件 0600）。
  几个工作副本同时开发时，各设一个 `KATANA_SERVICE_HANDOFF=<路径>`（服务与开发服务器都读这个变量）。
- 允许的页面来源默认是 `http://localhost:5173` 与 `http://127.0.0.1:5173`；开发服务器不在 5173 时，起服务前设
  `KATANA_SERVICE_ORIGINS=http://localhost:5174`（逗号分隔），否则浏览器的请求会被拒，界面显示「连不上本机服务」。
- 服务没起时界面显示「未连接本机服务」，其余功能照旧。
- 服务自己的默认是只有模拟行情；`pnpm dev:all` 默认给它设 `KATANA_OKX=live`（这样连接窗里的 OKX 才有 `/connections` 可存，不然一保存就 404），只要模拟行情就 `KATANA_OKX= pnpm dev:all`。`KATANA_OKX=live pnpm dev:service` 单独起服务时再装一个 OKX 数据源，连 OKX 官方的公开行情（现货 + 永续，不需要密钥）；
  `KATANA_OKX=fake pnpm dev:service` 连本地的假 OKX（离线、数据是构造的，用来看整条链路）；别的值直接退出。桌面版（`child.ts`）固定只有 OKX。
- 带 OKX 的开发入口（`live` 和 `fake`）有一个**内存里**的密钥保险箱，服务一停填的密钥就没了。离线看账户：`KATANA_OKX=fake pnpm dev:service`，在连接窗的「添加」里选 OKX、填假 OKX 认的那一组
  （`packages/service/src/dev/fake-okx-account.ts` 的 `FAKE_CREDENTIALS`：Key `FAKEKEY-aaaa-bbbb-cccc-0123456789`、Secret `FAKESECRET0123456789ABCDEF01234567`、口令 `FakePass-Demo-9`），
  账户就连上了，数据是假 OKX 构造的；填别的会被拒。

## 从本机 Katana 读取 QMT 快照

将 `KATANA_PEER_ROOT` 设为本机 `k-atana` 仓库的绝对路径。通过 `KATANA_PEER_CONFIG` 选择后端已有的对端配置文件，供数端须发布 `qmt.quotes`。更换对端后重启服务。先确认其 `backend/.venv` 中的 Python 能运行 `scripts/cli/data.py quotes <代码.市场>`，再启动服务。在 A 股数据源设置里为实时报价和五档盘口选择 `Katana QMT`，重新打开品种以更新订阅。

报价按交易所时间显示，盘后可能停在上一交易日，零价盘口按空档显示。分钟线、日线、下单核价与交易账户沿用原通道。

## 本机实测 OKX 公开行情

CI 和云端沙箱连不上 okx.com，所以「真实行情」只能在本机看（#404 的验收）：

1. `pnpm dev:all`（默认给服务设 `KATANA_OKX=live`；或 `pnpm desktop:dev`，桌面版的服务固定是 OKX），打开界面，顶栏应是「已连接本机服务」，连接里有 OKX。
2. 搜索 `BTC-USDT` 现货和 `BTCUSDT.P` 永续各开一个图表：K 线在动、逐笔在滚、盘口（DOM / 热力图）在更新，控制台和网络没有报错，截图留证。
3. 盘口校验：盘口出不来，或状态一直是「盘口校验和不符，正在重订」，说明校验和的拼接规则（`exchanges/okx/book.ts` 开头，待核对）和 OKX 官方文档对不上，先对着官方文档改规则，不要放宽校验。
4. 断线：拔网线或关 Wi-Fi 几秒再恢复，图表状态应先掉线再恢复，盘口重新出整本，K 线与逐笔没有缺口。

## 本机用模拟盘密钥实测 OKX 账户

CI 和云端沙箱连不上 okx.com，假 OKX 只能证明「我们按这套规则签名、按这套格式读」，所以 #405 的「用模拟盘密钥实测」只能在本机做。**只用模拟交易（Demo Trading）的密钥，权限选「只读」**；
实盘密钥会被 OKX 拒绝，也不要拿实盘账户试。

1. 在 OKX 网页端切到模拟交易，创建模拟盘 API（权限只读，记下口令），模拟盘里留一点余额。
2. 起服务：桌面版 `pnpm desktop:dev`（密钥加密存在用户数据目录的 `secrets/` 下；Linux 要先装好并解锁 libsecret 或 kwallet，否则界面会说保险箱用不了、不保存），
   或 `KATANA_OKX=live pnpm dev:all`（密钥只在内存里，服务停了就没了）。
3. 打开「菜单 › 连接」，点「添加」，提供方选 OKX（环境只有模拟盘）。
4. 填 Key、Secret、Passphrase，点「保存」：服务先向 OKX 验一次，通过才存；列表多一行「OKX 模拟盘」，三盏灯都是灰的「未连接」（存好的连接默认断开）。点「连接」：行情、账户灯应在几秒内变绿，能否下单灰着（账户只读）；展开「账户概览」应和 OKX 网页端模拟盘的总权益、币种、持仓一致。保存成功后输入框应已清空。
5. 再添加一个填错密钥（或实盘密钥）的连接：应在表单里提示 OKX 拒绝，列表不多一行；OKX 返回的错误码与文案是否和 `dev/fake-okx-account.ts` 里写的一致（那里来自记忆，待核对），记在 PR 里。
6. 在 OKX 网页端模拟盘挂一张远离市价的限价单：几秒内应弹「外部下单」提示，概览的「在途委托」加一；撤掉后在途委托减一。再用市价单成交一笔：「近期成交」加一、持仓变化。
7. 持仓模式：概览的「持仓模式」应和 OKX 网页端模拟账户的设置一致（净持仓或双向持仓，两种都支持，「能否下单」都不会因此变黄）。在网页端切换一次（要空仓），重新连接（删掉密钥再填，或重启服务）后，概览应显示另一种；程序不会去改它。
8. 断线：关 Wi-Fi 几秒再恢复。行情、账户两盏灯应先变黄再恢复；恢复后「近期成交」的笔数和 OKX 网页端一致，没有重复也没有缺（断线期间可以在网页端成交一笔再恢复，看它是否补上）。
9. 点这一行的「删除」并确认：行消失，服务里这个连接的密钥一起删掉（GET /connections 里没有了）。「断开」只关灯，不删密钥。
10. 不外露：搜服务的终端输出和界面「日志」面板里没有 Key、Secret、口令；桌面版再看用户数据目录 `secrets/conn-<连接 id>.enc.json` 是密文（`grep` 不到你的 Key）。

## 打包

- 工具：electron-builder 26.17.0，配置在 `packages/desktop/electron-builder.yml`；Electron 44.5.1。选 electron-builder 而不是 Electron Forge：配置是一个文件，三个平台的目标都有，
  以后加自动更新（electron-updater）顺着走；OpenChart 手搭 `@electron/packager` 的流程要自己写的东西更多。两个版本都写死在 `packages/desktop/package.json`，升级时一起看 `electron-builder` 的发行说明。
- 应用包里只有 `dist/`（三个打好的文件加 `web/` 界面）和 `package.json`，依赖都打进了文件，不带 `node_modules`。`electron-builder.yml` 里 `!**/node_modules/**` 不能删：
  工作区根目录有前端的 `node_modules`，electron-builder 会顺着往上找依赖打进来（实测 `app.asar` 从 18 MB 变 200 MB）。
- 服务入口 `service.cjs` 用 `asarUnpack` 放在 `app.asar.unpacked`，主进程从真实路径启动它。
- 现在只出未签名的包，没有自动更新。Linux 验证过（打出的包冒烟全过）；Windows 安装包能在 Linux 上打出来（要 wine，见下），没在 Windows 上装过；macOS 的目标写好了，没有验证。
- 在 Linux 上打 Windows 安装包：`electron-builder --win` 要用 wine 跑 32 位的 NSIS 安装程序来生成卸载程序，所以要装 `wine32`（Ubuntu 上 `dpkg --add-architecture i386` 后装
  `wine wine64 wine32:i386`）；只装 64 位的会报 `syswow64\ntdll.dll` 找不到。`signAndEditExecutable: false` 绕不过这一步。

## 网页版

网页版（[0035](../architecture/adr/0035-web-edition-served-by-the-local-service.md)）不用外壳：本机服务自己托管界面。入口 `packages/service/src/web.ts`（可执行文件的入口 `web-main.ts`），托管与会话在 `site.ts`。

```bash
pnpm web:dist        # 界面构建后打发布包：packages/service/release/katana-console-web-<版本>-{win-x64.zip,linux-x64.tar.gz}
```

- `packages/service/scripts/package-web.mjs`：`vp pack` 把入口打成一个 CommonJS 文件（`dist/katana-web.cjs`，依赖全打进去，查过没有模拟市场与测试车道），
  用 Node 的 single executable application 注入一份同版本的 node，旁边放界面的 `web/`。Windows 版 node 按当前 node 的版本下载（`NODE_MIRROR` 改下载源），缓存在 `release/.cache/`。
  `--target win-x64` / `--target linux-x64` 只出一个。不出 macOS。
- 不打包也能跑：`pnpm build && pnpm --filter @katanaview/service exec vp pack`，再 `node packages/service/dist/katana-web.cjs --web-root dist`。
- 验证：解压发布包、运行，打开它打印的登录链接，右上角应是「已连接本机服务」；刷新仍连着；不带登录直接开 `http://127.0.0.1:7731` 是「连不上本机服务」；再运行一次应打印并打开一个新的登录链接（关了浏览器的人就这样重新进）。发布包里有 `LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md` 与 Node 的 `LICENSE.node.txt`。
  Windows 版在 Linux 上可以用 wine 起来看能不能服务页面（`wine katana-console.exe --no-open`）。

## 发版

在 GitHub 的 Actions 里手动触发「Release」（`.github/workflows/release.yml`）：在自托管 runner 的 Playwright 镜像里装 wine，打网页版的两个发布包、Linux AppImage 与 Windows 安装包，
发一个标签为 `v<版本>` 的预发布版本（标签指向触发时的提交），四个包作为附件。版本取 `packages/desktop/package.json`；标签已存在就失败，不覆盖已发的版本。

发新版：把根目录、`packages/desktop`、`packages/service` 三个 `package.json` 的版本号一起改掉，CHANGELOG 照[工作流程 · CHANGELOG](workflow.md#changelog) 的发版步骤合成，合进 `main` 后触发。
macOS 没有 runner，不出。

## 验证外壳

```bash
pnpm desktop:setup
pnpm desktop:pack
xvfb-run -a pnpm desktop:smoke        # 没有显示器的机器用 xvfb；有桌面直接 pnpm desktop:smoke
```

`scripts/smoke.mjs` 验证：界面显示「已连接本机服务」、来源是 `katana://app`；外壳里的真服务没有 token 回 401、Host 不对与 Origin 不对回 403；界面里的 Worker 换票据、带 Origin `katana://app` 连上 WebSocket 收到 `hello`，同一张票据第二次用被拒（#324）；再开一个实例会退出；
杀掉服务进程后界面显示「本机服务已断开」、外壳弹出重启提示（有 ImageMagick 的 `import` 时截全屏）；选「重启本机服务」后界面重新连上、端口与 token 都是新的；
正常退出时服务一起走，外壳被强杀时服务也不留下。截图默认写在系统临时目录的 `katana-desktop-smoke/`（`--out <目录>` 可改）。它不进 CI（要 Electron 二进制和显示）。
不打包也能跑：`pnpm --filter @katanaview/desktop build:main && pnpm --filter @katanaview/desktop smoke --unpackaged`（要先有 `dist/web` 才看得到界面，没有就先 `pnpm desktop:build`）。

CI 里跑的：服务的单测与「起真服务进程从外面打请求」的测试（`packages/service/src/standalone.test.ts`）、外壳的单测（监管、路径解析、窗口策略）、
浏览器测试 `e2e/local-service.spec.ts`（真服务进程 + 真开发服务器 + 真页面）、`e2e/connection-list.spec.ts`（真服务进程连测试进程里的假 OKX，添加连接、三盏灯、账户概览与外部下单、密钥不外露）、外壳三个入口能打包（`pnpm --filter @katanaview/desktop build`）。Electron 打包本身不进 CI（太重）。

## 踩过的坑

- **`pack`、`setup` 与 pnpm 自带的命令重名**：`pnpm pack` 会把包打成 tgz，`pnpm setup` 会改 shell 配置，都不是跑 package.json 里的同名脚本。
  所以根目录脚本写 `pnpm --filter @katanaview/desktop run pack`（加 `run`）；直接在包目录敲命令时同理。
- **容器里没有 dbus，Electron 会白等十几秒**：起之前设 `DBUS_SESSION_BUS_ADDRESS=`（空）。冒烟脚本已经设了。
- **以 root 跑要加 `--no-sandbox`**（Chromium 的沙箱不给 root）；冒烟脚本在 root 下自动加。正常用户不要加。
- **别用 `pgrep -f` / `pkill -f` 匹配 Electron 的命令行**来清理：命令行里有路径的写法会连带匹配到自己的 shell。按 `/proc/<pid>/exe` 找。
- **utilityProcess 被杀后**，状态灯在下一次健康检查（最多 3 秒）变红；外壳的 `exit` 事件是即时的，提示几乎同时弹出。
