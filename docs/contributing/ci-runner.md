# 在自托管 runner 上跑 CI

未命中下述专用路由时，CI 默认跑在 GitHub 的 `ubuntu-latest` 上。设了仓库变量 `RUNS_ON` 与 `RUNS_ON_DOCKER`（见下面「runner 路由」），工程门禁、
浏览器测试与 Update screenshots 就改到自托管 runner 上跑：浏览器与截图任务去 Linux + Docker runner，工程门禁可由 Linux 或原生 Windows runner 承担。来由见 [#259](https://github.com/XartLab/KatanaConsole/issues/259)：
Actions 因账单被挡，云端机器只有 2 核，全量浏览器测试一轮要 20～35 分钟。

下文的 `<runner-name>` 是装 runner 时自己起的名字（`config.sh --name`），不写进仓库。

浏览器测试与截图更新要在 Playwright 官方镜像里跑（截图基线跟着它），GitHub 的容器 job 只支持 Linux runner。原生 Windows runner
只分担不使用容器的工程门禁，不接浏览器分片、报告汇总或截图更新。

下文保留两台 Linux runner 的安装记录：第一台和一台笔记本（见文末「第二台」），另见「原生 Windows 工程 runner」的本机配置。
安装记录不代表当前在线；实时在线与忙闲状态以 GitHub 的 Runners 页面为准。

## runner 路由：哪种 job 去哪台

下表描述未命中专用条件时的 fallback 路由。`ci.yml` 已有专用路线：`CI_5070X_ENABLED` 为 `true` 时，任一分支上的 `push` 或
`workflow_dispatch`、以及本仓库分支开的 PR，工程门禁、DCO 和浏览器报告汇总走 `ci-5070x-linux`，浏览器分片走 `ci-5070x-docker`。
fork 来的 PR 不在其内：每个 `runs-on` 表达式先判 fork，fork 一律走托管 runner。
Windows 接入只补充 fallback 工程池，不改变该开关或既有路线；`Update screenshots` 仍使用下表的 Docker 路由。

| job | 要不要 Docker | 读哪个仓库变量 | 派给谁 |
|---|---|---|---|
| 门禁（结构、文档、单测、类型、打包） | 不要，直接在机器上跑 | `RUNS_ON` = `["self-hosted","katana"]` | 打了 `katana` 标签的 Linux 或 Windows runner |
| 浏览器测试、报告汇总、Update screenshots | 分片与截图更新在 Playwright 官方镜像里跑；汇总沿用同一路由 | `RUNS_ON_DOCKER` = `["self-hosted","linux","katana","docker"]` | 只派给同时带 Linux、`katana`、`docker` 标签的 runner |

- 不装 Docker 的机器（只帮着跑门禁）：自定义标签只打 `katana`，要有 Node 22、npm、pnpm（`pnpm/action-setup` 按项目版本安装）、能连上 npm 源；Windows 还要有 Git for Windows 的 Bash。
- 装了 Docker 的机器：标签加一个 `docker`。在 Runners 页点进这台 runner，在 Labels 里加；或者重新注册时 `--labels katana,docker`。
- `RUNS_ON_DOCKER` 不设，浏览器测试就跟门禁一样读 `RUNS_ON`；那时没有 Docker 的机器也可能被派到浏览器测试，起容器那一步就会挂。

## 单测并发与离线进程验收

`vite.config.ts` 在设置 `CI` 时把 Vitest 的 `maxWorkers` 固定为 4；未设置 `CI` 的本地开发沿用默认值。
`shared` 与 `isolated` 两个 project 共用这份活动任务预算，不是各开 4 个。原有文件选择、隔离和 `fsModuleCache`
不变。正在退出的 worker 与测试启动的服务子进程可能短暂共存，因此这个值不是操作系统中 Node 进程数量的硬上限。

高核数不等于单个 runner 有同等内存。2026-10-27 的本机 ARC 任务在 6 GiB 限额下按 CPU 数启动大量 Vitest
进程，测试开始 132 秒后被 OOM 杀死；GitHub 又过 9 分 8 秒才把该 job 标为失败。增加进程数会放大排队和返工，
不能把状态反馈滞后算作有效测试时间。

同一天在相同镜像、Node 22.23.4、pnpm 11.20.0、6 GiB 限额下，用 `118581a` 源码加相同的离线 fixture 与
fork 语义测试补丁，串行运行完整 Vitest 套件。两档均通过 489 个文件、4710 个测试：

| worker 预算 | 命令总耗时 | 容器采样内存最大值 | OOM 增量 |
|---|---:|---:|---:|
| 2 | 61.50 s | 3.04 GiB | 0 |
| 4 | 30.91 s | 3.50 GiB | 0 |
| 2（反序复测） | 66.77 s | 2.66 GiB | 0 |

这些是复用容器和转换缓存的候选对比，不是整个 GitHub CI 的提速倍数；内存按 250 ms 采样，不冒充每轮独立的
`memory.peak`。因此选择 4 作为当前 CI 预算，而不提高 runner 内存或修改池优先级。

`trading-process.test.ts` 验收 SIM 交易、真实 SQLite、SIGKILL 后恢复与目录锁，不验收公网交易所。
它像已有的 `standalone.test.ts` 一样，仅在自己启动的子进程环境里设置 `KATANA_BINANCE=off`、
`KATANA_ASHARE=off`，避免外部品种目录拖住交易初始化。测试数据、断言和等待时限不变，生产连接器默认行为也不变。

`scripts/ci-routing.test.ts` 使用官方 `@actions/expressions` 求值器和 YAML 解析器验证实际 workflow 的
`runs-on` 与生效的 `pnpm_config_registry`，不检查某种字符串前缀。外 fork 在接单开关开启、关闭或未设置，
以及路由变量含恶意标签或坏 JSON 时，都必须走 `ubuntu-latest` 和 npm 官方源；坏 JSON 必须被真实短路，
解析或求值失败不会被测试当作安全默认值。

## 原生 Windows 工程 runner

2026-10-22 接入维护者的 Windows runner（名字不写进仓库），只分担工程门禁。本机专属目录为
`<runner 目录>`，官方 runner 在其中的 `runner/`；以下相对路径以该专属目录为准。保留默认的 `self-hosted`、`Windows`、`X64` 标签，正式接工程门禁时自定义标签只用 `katana`，不加 `linux`、`docker` 或 `katana-arc`。

- **用户级常驻。** 当前用户 Startup 中的 `<runner 启动项>.lnk` 在登录时以隐藏 PowerShell 调用 `bootstrap/start-runner.ps1`，
  再运行官方 `run.cmd`；本机互斥量防止重复实例。这不是 Windows 服务，未登录或退出登录时不保证在线。
  启动入口已手动运行，快捷方式的目标与参数已读回；尚未以重启或注销后重新登录验证自动启动。
- **工具与环境独立。** 私有 Node 为 `runtime/node-v22.23.3-win-x64`，pnpm 11.20.0 的 JS 入口为 `tools/pnpm/bin/pnpm.mjs`，
  `tools/bin` 提供启动器；Bash 使用 Git for Windows。启动脚本只给 runner 进程及子进程设置 PATH、私有 HOME / USERPROFILE、npm 配置与缓存、PNPM_HOME，不改用户或系统的工具链。
  workflow 仍由 `pnpm/action-setup` 与 `setup-node` 设置 job 内的工具，不能用预装版本代替实际 job 的验证。
- **LF 与失败退出码。** 启动脚本通过 `GIT_CONFIG_GLOBAL` 加载 `bootstrap/gitconfig`，设 `core.autocrlf=false`、`core.eol=lf`，在首次 checkout 前生效。
  工程门禁仍逐条执行 `bash scripts/ci/annotate.sh`；脚本保留被执行命令的失败退出码。真实 Actions 接单与完整门禁结果需另行核验，不能把准备完成写成门禁通过。

PR / fallback 路径的浏览器分片、汇总与截图更新继续走 `RUNS_ON_DOCKER`，默认分支的专用路线照旧；镜像、截图基线、并发、时限与断言不变，接入时不停止现有任务。

## 第一台 Linux runner 装成什么样

| 项 | 值 |
|---|---|
| WSL 发行版 | `archlinux`（WSL2，默认发行版，`/etc/wsl.conf` 里开着 systemd） |
| 跑 runner 的用户 | `runner`（uid 1000，在 `docker` 组里），不用 root |
| runner 目录 | `/home/runner/actions-runner`，工作目录 `_work` |
| runner | 名字 `<runner-name>`，标签 `self-hosted`、`Linux`、`X64`、`katana`、`docker`；2026-10-14 装的是 2.338.0，之后它自己升级 |
| 服务 | systemd 的 `actions.runner.XartLab-KatanaConsole.<runner-name>.service`（`svc.sh` 生成，开机自启） |
| Docker | archlinux 自带的 dockerd（pacman 的 `docker` 包），runner 连 `/run/docker-arch.sock` |
| 常驻 | Windows 计划任务 `KatanaConsole-runner-wsl-keepalive` |

**Docker 为什么不用 Docker Desktop。** archlinux 打开了 Docker Desktop 的 WSL 集成，集成会把 `/run/docker.sock` 换成它的代理，
所以在 archlinux 里直接敲 `docker` 连的是 Docker Desktop。runner 不走这条路：Docker Desktop 要有人登录 Windows 才起来，
出过故障（句柄泄漏要重启），archlinux 一停它的代理就退出、要在弹框里点重启。runner 只连 archlinux 自己的 dockerd：

- `/etc/systemd/system/docker.service.d/katana-runner.conf` 让 dockerd 在 `/run/docker.sock` 之外再听一个
  `/run/docker-arch.sock`（属主 `root:docker`，0660），这个 socket 只属于本机 dockerd。
- `/home/runner/actions-runner/.env` 里写 `DOCKER_HOST=unix:///run/docker-arch.sock`，runner 与它跑的 job 都用这个；
  `/home/runner/.bash_profile` 里也 export 了同一个值，以 `runner` 身份手敲 `docker` 时跟服务一致。
- 镜像存在 archlinux 的 `/var/lib/docker`（Playwright 镜像约 3.7GB），不占 Docker Desktop 的磁盘。

**PATH 只留 Linux 的目录。** WSL 默认把 Windows 的 PATH 接在后面，里面有 Windows 版的 `npm`、`pnpm` 脚本，job 里可能被误用。
`/home/runner/actions-runner/.path` 改成了 `/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`。

## 怎么常驻

WSL 发行版没有客户端连着时会被停掉，Windows 重启后也不会自己起来。计划任务 `KatanaConsole-runner-wsl-keepalive` 管这件事：

- **触发：** 开机时（`AtStartup`），以 Administrator 的 S4U 身份跑（「不管用户是否登录都要运行」，不存密码），没有窗口。
- **做什么：** 一个循环：`wsl.exe -d archlinux -u runner --exec /usr/bin/sleep infinity`，退出了就等 30 秒再起。这个 `sleep`
  一直连着，archlinux 就不会被停；archlinux 被停掉（`wsl --terminate`、`wsl --shutdown`）后 30 秒内又起来。
- **不限时：** 去掉了默认的「运行超过 3 天就停止」，用电池时也照跑。

**重启 Windows 后靠什么起来：** 开机 → 计划任务（不用登录）→ `wsl.exe` 拉起 archlinux → systemd 起 `docker.service` 与 runner
服务 → runner 连上 GitHub。登录后 Docker Desktop 也会因为 WSL 集成去拉起 archlinux，两边互不影响。

2026-10-14 实测（没有真的重启机器）：

- 手动 `Start-ScheduledTask` 以 S4U 身份跑起来，archlinux 里有 `runner` 的 `sleep infinity`。
- `wsl --terminate archlinux`（19:39:31）后，archlinux 停掉；计划任务的循环在 19:40:03 把它拉起来，runner 服务 19:40:08
  `Listening for Jobs`，GitHub 上一直是 online。
- 「开机触发」本身没有用真的重启验过。

**想让 archlinux 真停下来**（例如改 `.wslconfig` 后要它保持停着）：先在 PowerShell 里
`Disable-ScheduledTask -TaskName KatanaConsole-runner-wsl-keepalive`，再 `Stop-ScheduledTask` 同名任务，用完
`Enable-ScheduledTask` + `Start-ScheduledTask`。

## 看状态

```powershell
# GitHub 上：status 应是 online
gh api repos/XartLab/KatanaConsole/actions/runners --jq '.runners[] | {name, status, busy, labels: [.labels[].name]}'

# 服务与日志
wsl -d archlinux -u root -- systemctl status actions.runner.XartLab-KatanaConsole.<runner-name>.service
wsl -d archlinux -u root -- journalctl -u actions.runner.XartLab-KatanaConsole.<runner-name>.service -n 50

# runner 用的 Docker：应显示 Arch Linux，不是 Docker Desktop
wsl -d archlinux -u runner -- bash -lc 'docker info --format "{{.OperatingSystem}} {{.ServerVersion}}"'

# 保活任务：State 应是 Running
Get-ScheduledTask -TaskName KatanaConsole-runner-wsl-keepalive
Get-ScheduledTaskInfo -TaskName KatanaConsole-runner-wsl-keepalive
```

## 从头装

以下都在那台机器的 PowerShell（管理员）里跑；`wsl … -- bash -lc '…'` 的命令在 archlinux 里执行。

1. **Docker。** archlinux 里要有 pacman 的 `docker` 包，`docker.service` 已启用。加上给 runner 的 socket：把下面存成
   `/etc/systemd/system/docker.service.d/katana-runner.conf`，然后
   `wsl -d archlinux -u root -- bash -lc 'systemctl daemon-reload && systemctl restart docker.service'`：

   ```ini
   [Service]
   ExecStart=
   ExecStart=/usr/bin/dockerd -H fd:// -H unix:///run/docker-arch.sock --containerd=/run/containerd/containerd.sock
   ```

2. **用户。** `wsl -d archlinux -u root -- useradd -m -s /bin/bash -G docker runner`。
3. **下载 runner。** 版本号与 SHA-256 看 [actions/runner 的最新发布](https://github.com/actions/runner/releases/latest)
   （发布说明末尾的「SHA-256 Checksums」）。以 `runner` 身份在 `~/actions-runner` 里下载 `actions-runner-linux-x64-<版本>.tar.gz`，
   `echo "<sha256>  <文件名>" | sha256sum -c -` 通过再 `tar xzf`。依赖（icu、krb5、openssl、zlib、curl、git）archlinux 里已有，
   `bin/installdependencies.sh` 不认 pacman，不用跑。
4. **注册。** token 一小时内有效，现取现用，不要打印出来：

   ```powershell
   $env:RUNNER_TOKEN = gh api -X POST repos/XartLab/KatanaConsole/actions/runners/registration-token --jq .token
   $env:WSLENV = 'RUNNER_TOKEN/u'
   wsl -d archlinux -u runner -- bash -lc 'cd ~/actions-runner && ./config.sh --unattended --url https://github.com/XartLab/KatanaConsole --token "$RUNNER_TOKEN" --labels katana --name <runner-name> --work _work'
   Remove-Item Env:RUNNER_TOKEN, Env:WSLENV
   ```

5. **环境。** `~/actions-runner/.env` 加一行 `DOCKER_HOST=unix:///run/docker-arch.sock`；`~/actions-runner/.path` 换成
   `/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`；`~/.bash_profile` 末尾
   `export DOCKER_HOST=unix:///run/docker-arch.sock`。重新跑 `config.sh` 后要再看一遍这两个文件。再让 `runner` 的 git 信任工作目录：
   `wsl -d archlinux -u runner --exec git config --global --add safe.directory '/home/runner/actions-runner/_work/*'`。
   容器 job 以 root 跑，checkout 留下的 `.git` 属主是 root；之后门禁（以 `runner` 身份）里 `lint:docs` 调 `git remote -v`
   会报「detected dubious ownership」，2026-10-14 第一次在这台 runner 上跑 CI 就因此挂了。

   装包慢也在同一个 `.env` 里改：**pnpm 只认 `pnpm_config_*`，`npm_config_*` 对它无效**，设了
   `npm_config_registry` 它照样从 registry.npmjs.org 拉：

   ```
   pnpm_config_registry=https://registry.npmmirror.com
   npm_config_registry=https://registry.npmmirror.com
   ```

   改完 `sudo systemctl restart actions.runner.<名字>.service` 生效。svc 模式下 `.env` 照样管用：Runner.Listener 启动时读它
   （`src/Runner.Listener/Program.cs` 的 `LoadAndSetEnv`），并把这些变量带进每个 job。注意它不会出现在
   `/proc/<pid>/environ` 里（Linux 的 environ 是 exec 时的快照，.NET 后续 `setenv` 不改那块内存），别拿这个判断有没有生效。
6. **装成服务。** `wsl -d archlinux -u root -- bash -lc 'cd /home/runner/actions-runner && ./svc.sh install runner && ./svc.sh start'`。
7. **保活任务。**

   ```powershell
   $loop = 'while ($true) { C:\Windows\System32\wsl.exe -d archlinux -u runner --exec /usr/bin/sleep infinity; Start-Sleep -Seconds 30 }'
   $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
     -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -Command `"$loop`""
   $trigger = New-ScheduledTaskTrigger -AtStartup
   $principal = New-ScheduledTaskPrincipal -UserId "$env:COMPUTERNAME\Administrator" -LogonType S4U -RunLevel Limited
   $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries `
     -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
   Register-ScheduledTask -TaskName KatanaConsole-runner-wsl-keepalive -Action $action -Trigger $trigger -Principal $principal -Settings $settings
   Start-ScheduledTask -TaskName KatanaConsole-runner-wsl-keepalive
   ```

8. **切过去。** 仓库 Settings › Secrets and variables › Actions › Variables，新建两个变量：`RUNS_ON`，值
   `["self-hosted","katana"]`；`RUNS_ON_DOCKER`，值 `["self-hosted","linux","katana","docker"]`。后者保留 Linux 与 Docker 要求，不能跟着门禁变量删掉；两个都删掉就回到 `ubuntu-latest`。

装好后在 Runners 页面看到 `<runner-name>` 是 Idle，随便推一次 PR 看 CI 是否在它上面跑。

## 卸掉

1. 删掉仓库变量 `RUNS_ON` 和 `RUNS_ON_DOCKER`，CI 回到 `ubuntu-latest`。
2. 停保活：`Unregister-ScheduledTask -TaskName KatanaConsole-runner-wsl-keepalive -Confirm:$false`。
3. 停服务、注销 runner（注销用 remove token，同样不要打印）：

   ```powershell
   wsl -d archlinux -u root -- bash -lc 'cd /home/runner/actions-runner && ./svc.sh stop && ./svc.sh uninstall'
   $env:RUNNER_TOKEN = gh api -X POST repos/XartLab/KatanaConsole/actions/runners/remove-token --jq .token
   $env:WSLENV = 'RUNNER_TOKEN/u'
   wsl -d archlinux -u runner -- bash -lc 'cd ~/actions-runner && ./config.sh remove --token "$RUNNER_TOKEN"'
   Remove-Item Env:RUNNER_TOKEN, Env:WSLENV
   ```

4. 删用户与目录：`wsl -d archlinux -u root -- userdel -r runner`。
5. 清镜像、删 Docker 的附加 socket：先 `wsl -d archlinux -u root -- docker -H unix:///run/docker-arch.sock image prune -a`
   清掉本机 dockerd 里不要的镜像，再删掉 `/etc/systemd/system/docker.service.d/katana-runner.conf`，`systemctl daemon-reload`
   后重启 `docker.service`。

## 浏览器测试：固定分 4 片，再汇总

`ci.yml` 的浏览器测试拆成这几个 job：

| job 名 | 数量 | 做什么 |
|---|---|---|
| `Browser tests shard 1/4` … `4/4` | 4 | 每片在 Playwright 镜像里跑 `pnpm test:e2e --shard=<片号>/4`，传出这一片的 blob 报告 |
| `Browser tests` | 1 | 依赖 4 个分片：下载 4 份 blob 报告，合成一份 HTML 报告；任何一片没过它就不过 |

- **片数固定是 4，不随在线机器数变，也不查 runners 接口。** 池里有几个空闲 runner 就并行几片，只有一个就依次跑，结果一样，只是快慢不同。
  不用 GitHub 托管机兜底（#383）：池全部离线时 job 就排队。
- **分片切法。** `pnpm test:e2e` 是 `scripts/e2e.mjs`：图表包、面板组、整个应用组依次各跑一遍（面板和整个应用是同一份配置，`E2E_GROUP` 选组，每组只起自己要的开发服务器，#1171），命令行参数原样交给每一组，所以 `--shard=2/4`
  对三组都生效。Playwright 的 `--shard` 在 `fullyParallel` 下按用例连续切块，每个用例只属于一片，每组各自切成 4 份。
  三组都跑完再以退出码 1 报失败（不是前一组挂了就不跑后一组），分片的 blob 报告才完整。
- **并行数写死 8。** 两个 `playwright.config.ts` 在 CI（`CI` 环境变量）下 `workers: 8`，不再按机器核数取一半：同一套件在不同核数的机器上负载不同，
  偶发的画面不稳也就跟着机器变。要调就改这两处配置。一台机器上同时跑 K 个分片（多个 runner 实例）时，总 worker 数是 8 × K，实例数要按核数和内存定。
- **blob 报告。** CI 下报告器是 `list` + `github` + `blob`。每片写 `blob-report/`（面板）、`blob-report/app/`（整个应用）和 `packages/chart/blob-report/`（图表包）各一个 `report-<片号>.zip`，
  合起来作为 artifact `blob-report-<片号>` 传出，保留 1 天，只给汇总任务用。成功的分片里只有结果；比对不过的图这类附件只在失败时才有
  （配置里 trace、视频、截图附件都没开）。自托管 runner 出境只有约 0.2 MB/s，所以只传这一份，不另传 `test-results`。
- **汇总。** `Browser tests` 把三组的 zip 改成不重名的名字放进同一个目录，跑 `playwright merge-reports -c scripts/ci/playwright-merge.config.ts --reporter html,list`（两套配置的 `testDir` 不同，Playwright 默认拒绝合并，这个配置文件给一个公共的目录）。有分片没过时，
  把合成的 `playwright-report` 传出来保留 7 天（下载后 `pnpm exec playwright show-report playwright-report` 打开）。
- **必需检查只要求固定名字。** 分支保护或 ruleset 里的必需检查写 `Browser tests`（还有门禁 `Structure, docs, unit tests, types, build`），不要写分片的名字。
  以前的检查名 `Browser tests (chart and panels)` 已经没有了，设过必需检查的要换掉。
- **在本地复现某一片。** 在 Playwright 官方镜像里（或接受截图基线对不上，加 `--ignore-snapshots`）：

  ```sh
  CI=1 pnpm test:e2e --shard=2/4        # 跟 CI 同一片、同样 8 个 worker；三个 blob 目录里各有 report-2.zip
  pnpm test:e2e --shard=2/4 --workers=2 # 机器核数少时降并行度；不设 CI 就不写 blob，只在终端出报告
  ```

  合并几片的 blob：把各片的 `report-*.zip` 放进同一个目录（图表包与面板的重名，先改名），`pnpm exec playwright merge-reports -c scripts/ci/playwright-merge.config.ts --reporter html <目录>`。

### Update screenshots 的分片

`update-screenshots.yml` 同样分 4 片，分三步：

1. 每片 `Regenerate shard i/4`：`pnpm test:e2e:update --shard=i/4`，只重写这一片用例里比对不过的基线（`--update-snapshots=changed`）。
   PR 触发时紧接着用自己的新基线把这一片再跑一遍（各片合起来就是把整套再跑一遍）。
2. 每片把自己改过 / 新增的基线文件打成一个 `baselines-<片号>.tgz` 传出（没改就不传）。
3. `Merge the baselines and commit` 下载 4 个包，**先查有没有同一个文件出现在不止一个包里，有就报错退出**，再全部解开到工作目录，提交一次。
   有分片没过就不提交，只摘标签并报失败。

各片的基线文件不重叠，是因为每个用例只属于一片，基线路径由 `{testDir}/__screenshots__/{测试文件}/{图名}-{项目名}-{平台}` 决定（#383 调研时对图表包的配置实测：
不分片重写 16 张，两片分别写 12 和 4 张，没有重叠，并集相同）。上面第 3 步的检查是兜底：假设哪天破了，报错而不是让后一片悄悄盖掉前一片。

## 注意

- **一台 runner（实例）一次只跑一个 job。** 门禁、4 个浏览器分片和汇总任务共 6 个 job，池里有几个空闲实例就并行几个，只有一个就依次跑；每个分片里 Playwright 开 8 个 worker（下一节）。
- **fork 来的 PR 一律走 `ubuntu-latest`（#767）。** 自托管 runner 会执行 PR 里的代码，公开仓库谁都能提 PR，所以 workflow 里
  每个 `runs-on` 都先判「是不是 fork 的 PR」，是就走 GitHub 托管机器、装包走 npm 官方源，不管仓库变量怎么设；
  `scripts/ci-routing.test.ts` 检查这一点。本仓库分支开的 PR 和 main 照旧按变量走自托管。公开仓库用 GitHub 的标准机器不收费。`runner` 在 `docker` 组里，等于在 archlinux 里有 root 权限。
- **容器里以 root 跑。** 浏览器测试与 Update screenshots 的最后一步放开工作目录的权限，免得 runner 下次清理时删不掉
  （Linux 门禁直接以 `runner` 身份运行；Windows 门禁使用独立工作目录）。
- **archlinux 停过之后 Docker Desktop 会弹框：**「WSL integration with distro 'archlinux' unexpectedly stopped」。点
  「Restart the WSL integration」恢复 archlinux 里默认 `docker` 连 Docker Desktop；不要点「Skip WSL distro integration」，那会改
  Docker Desktop 的设置。不点也不影响 runner。

## 第二台

2026-10-15 装的。跟第一台同一套做法，以下只写不一样的地方。

| 项 | 值 |
|---|---|
| 机器 | 笔记本（RTX 5070），Windows 11 家庭版，Ryzen 9 9955HX3D 16 核 32 线程，32 GB；插电不睡眠，24 小时开着 |
| 进去 | 内网 SSH 进，账户 `<ssh-user>`（管理员组；内置 `Administrator` 是禁用的，别启用），公钥在 `C:\ProgramData\ssh\administrators_authorized_keys` |
| WSL | `Ubuntu`（26.04，NAT 模式），systemd |
| Docker | Ubuntu 里原生 dockerd（Docker Engine 29.1.3），没有 Docker Desktop，runner 用默认 `/run/docker.sock` |
| 网络 | Ubuntu 里**不走代理**直连 GitHub（runner 包约 21 MB/s，Playwright 镜像 1 分钟拉完）。Windows 环境变量里的 `HTTPS_PROXY=127.0.0.1:7897` 是失效的旧值，runner 的 `.env` 里不能有代理变量 |
| runner | `/home/runner/actions-runner`，2.338.0，服务 `actions.runner.XartLab-KatanaConsole.<runner-name>.service`；`.path` 只留 Linux 路径，`runner` 的 git 有 `safe.directory '/home/runner/actions-runner/_work/*'` |
| 常驻 | 计划任务 `KatanaConsole-runner-wsl-keepalive`，开机触发、`<ssh-user>` 的 S4U 身份；动作是 `C:\ProgramData\KatanaConsole\katana-keepalive.ps1`，每次 wsl 退出记进同目录的 `katana-keepalive.log` |

**跟第一台不同的坑：**

- **`installdependencies.sh` 装了包：** 新装 `libicu78`、`liblttng-ust1t64`（带出 `liblttng-ust-common1t64`、`liblttng-ust-ctl6`、`libnuma1`），
  把 `openssl`、`libssl3t64`、`openssl-provider-legacy` 从 3.5.5-1ubuntu3.5 升到 3.5.5-1ubuntu3.7。没有整体升级。
- **经 SSH 进 WSL，默认目录是 Windows 的 `/mnt/c/Users/<ssh-user>`：** `wsl --cd` 进不去 Linux 家目录时会留在那里，命令就作用在 Windows 上。
  解压、写文件一律用绝对路径（`tar … -C /home/runner/actions-runner`）。
- **保活脚本只用 ASCII：** Windows PowerShell 5.1 读不带 BOM 的脚本按 ANSI 解码，中文注释会把整段脚本读坏。
- **验收保活不要在 terminate 之后马上 `wsl …` 去看：** 那条命令自己就会把 Ubuntu 拉起来。看 `katana-keepalive.log` 的退出时刻与
  Ubuntu 里进程的启动时刻差 30 秒才算数。2026-10-15 实测：wsl 23:59:44 退出，Ubuntu 00:00:14 起来，runner 同时 `Listening`。
- **开机触发没用真的重启验过。**

**卸掉第二台：** 在这台上 `Unregister-ScheduledTask -TaskName KatanaConsole-runner-wsl-keepalive -Confirm:$false`，删
`C:\ProgramData\KatanaConsole`；Ubuntu 里 `cd /home/runner/actions-runner && ./svc.sh stop && ./svc.sh uninstall`，用 remove token
`./config.sh remove`（token 从 stdin 读，别放命令行），再 `userdel -r runner`。只删这一台时不要动仓库变量 `RUNS_ON`。
