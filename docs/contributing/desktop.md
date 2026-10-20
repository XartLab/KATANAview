# 桌面外壳与本机服务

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
- 默认只有模拟行情。`KATANA_OKX=live pnpm dev:service` 再装一个 OKX 数据源，连 OKX 官方的公开行情（现货 + 永续，不需要密钥）；
  `KATANA_OKX=fake pnpm dev:service` 连本地的假 OKX（离线、数据是构造的，用来看整条链路）；别的值直接退出。桌面版（`child.ts`）固定只有 OKX。

## 本机实测 OKX 公开行情

CI 和云端沙箱连不上 okx.com，所以「真实行情」只能在本机看（#404 的验收）：

1. `KATANA_OKX=live pnpm dev:all`（或 `pnpm desktop:dev`，桌面版的服务固定是 OKX），打开界面，顶栏应是「已连接本机服务」，连接里有 OKX。
2. 搜索 `BTC-USDT` 现货和 `BTCUSDT.P` 永续各开一个图表：K 线在动、逐笔在滚、盘口（DOM / 热力图）在更新，控制台和网络没有报错，截图留证。
3. 盘口校验：盘口出不来，或状态一直是「盘口校验和不符，正在重订」，说明校验和的拼接规则（`okx/book.ts` 开头，待核对）和 OKX 官方文档对不上，先对着官方文档改规则，不要放宽校验。
4. 断线：拔网线或关 Wi-Fi 几秒再恢复，图表状态应先掉线再恢复，盘口重新出整本，K 线与逐笔没有缺口。

## 打包

- 工具：electron-builder 26.17.0，配置在 `packages/desktop/electron-builder.yml`；Electron 44.5.1。选 electron-builder 而不是 Electron Forge：配置是一个文件，三个平台的目标都有，
  以后加自动更新（electron-updater）顺着走；OpenChart 手搭 `@electron/packager` 的流程要自己写的东西更多。两个版本都写死在 `packages/desktop/package.json`，升级时一起看 `electron-builder` 的发行说明。
- 应用包里只有 `dist/`（三个打好的文件加 `web/` 界面）和 `package.json`，依赖都打进了文件，不带 `node_modules`。`electron-builder.yml` 里 `!**/node_modules/**` 不能删：
  工作区根目录有前端的 `node_modules`，electron-builder 会顺着往上找依赖打进来（实测 `app.asar` 从 18 MB 变 200 MB）。
- 服务入口 `service.cjs` 用 `asarUnpack` 放在 `app.asar.unpacked`，主进程从真实路径启动它。
- 现在只出未签名的包，没有自动更新。Linux 在这里验证过（`--dir` 打出的包能跑，冒烟全过）；Windows、macOS 的目标写好了，没有验证。

## 验证外壳

```bash
pnpm desktop:setup
pnpm desktop:pack
xvfb-run -a pnpm desktop:smoke        # 没有显示器的机器用 xvfb；有桌面直接 pnpm desktop:smoke
```

`scripts/smoke.mjs` 验证：界面显示「已连接本机服务」、来源是 `katana://app`；外壳里的真服务没有 token 回 401、Host 不对与 Origin 不对回 403；界面里的 Worker 换票据、带 Origin `katana://app` 连上 WebSocket 收到 `hello`，同一张票据第二次用被拒（#324）；再开一个实例会退出；
杀掉服务进程后界面显示「本机服务已断开」、外壳弹出重启提示（有 ImageMagick 的 `import` 时截全屏）；选「重启本机服务」后界面重新连上、端口与 token 都是新的；
正常退出时服务一起走，外壳被强杀时服务也不留下。截图写在 `.scratchpad/desktop-smoke/`。它不进 CI（要 Electron 二进制和显示）。
不打包也能跑：`pnpm --filter @katanaview/desktop build:main && pnpm --filter @katanaview/desktop smoke --unpackaged`（要先有 `dist/web` 才看得到界面，没有就先 `pnpm desktop:build`）。

CI 里跑的：服务的单测与「起真服务进程从外面打请求」的测试（`packages/service/src/standalone.test.ts`）、外壳的单测（监管、路径解析、窗口策略）、
浏览器测试 `e2e/local-service.spec.ts`（真服务进程 + 真开发服务器 + 真页面）、外壳三个入口能打包（`pnpm --filter @katanaview/desktop build`）。Electron 打包本身不进 CI（太重）。

## 踩过的坑

- **`pack`、`setup` 与 pnpm 自带的命令重名**：`pnpm pack` 会把包打成 tgz，`pnpm setup` 会改 shell 配置，都不是跑 package.json 里的同名脚本。
  所以根目录脚本写 `pnpm --filter @katanaview/desktop run pack`（加 `run`）；直接在包目录敲命令时同理。
- **容器里没有 dbus，Electron 会白等十几秒**：起之前设 `DBUS_SESSION_BUS_ADDRESS=`（空）。冒烟脚本已经设了。
- **以 root 跑要加 `--no-sandbox`**（Chromium 的沙箱不给 root）；冒烟脚本在 root 下自动加。正常用户不要加。
- **别用 `pgrep -f` / `pkill -f` 匹配 Electron 的命令行**来清理：命令行里有路径的写法会连带匹配到自己的 shell。按 `/proc/<pid>/exe` 找。
- **utilityProcess 被杀后**，状态灯在下一次健康检查（最多 3 秒）变红；外壳的 `exit` 事件是即时的，提示几乎同时弹出。
