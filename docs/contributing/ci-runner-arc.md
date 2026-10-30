# 在 WSL2 里用 k3s 和 ARC 跑自托管 runner（验证）

[#383](https://github.com/XartLab/KatanaConsole/issues/383)「方向更新」定的方向：自建池改用 GitHub 官方的
[ARC](https://docs.github.com/en/actions/concepts/runners/actions-runner-controller)（runner scale set 模式），在 WSL2 里起
k3s，每个任务一个新容器、用完即删，按排队数自动扩缩，容器任务（Playwright 官方镜像）用 dind 模式。

这篇文档是那个方向的**小验证（spike）**：脚本和步骤都在这里，**你在自己的机器上执行**，回来告诉我们结果。
验证期间不改 `ci.yml` 和 [在自托管 runner 上跑 CI](ci-runner.md)：现在的 systemd runner 照常工作，ARC 只响应
`arc-smoke.yml` 这个手动触发的 workflow。

跑不通就退回「一台机器手工装多个 systemd runner 实例」，并在 #383 记下原因。

## 要回答的三个问题

| # | 问题 | 通过的判据 |
|---|---|---|
| 1 | k3s 加 ARC 在 WSL2 里能不能稳定起来 | `install.sh verify` 通过；GitHub 的 Runners 页出现 scale set；重启 WSL 后 k3s 和 listener 自己回来 |
| 2 | dind 里能不能跑我们的容器任务 | `arc-smoke.yml` 的 `docker-hello`、`playwright-cli`、`container-job` 三项全绿 |
| 3 | 截图比对结果跟现在的自托管机一致吗 | 触发时填 `e2e_shard`，跑出的那一片 e2e 全过，且与同一个提交在现有 runner 上跑同一片的结果一致 |

## 钉死的版本

每个组件一个确切版本；当时（2026-10-18）还有发布冷却期的规则，所以选的是发布较久的版本（Curry 2026-10-28 已取消冷却期）。「日期」是标签对应提交的日期（GitHub 的发布页在写这篇的环境里读不到，
发布日期可能晚于它），读取日期都是 2026-10-18。

| 组件 | 版本 | 日期 | 为什么选它 |
|---|---|---|---|
| k3s | v1.36.5+k3s1 | 2026-09-24 | v1.37.x 同一天也有，选低一档的；二进制与 `install.sh` 的 sha256 写在脚本里，下载后重算过 |
| Helm | v3.22.0 | 2026-09-09 | ARC 文档要 Helm 3；v3.22.1（2026-10-15）当时太新；sha256 没法内置，见下面「待核对」 |
| ARC 的两个 chart | 0.14.2 | 2026-05-22 | 0.15.0 的提交是 2026-10-01，发布日期读不到，且chart 加测试的改动有 3500 多行，不选 |
| runner 镜像 `ghcr.io/actions/actions-runner` | 2.337.0 | 2026-08-26 | 2.338.0 的提交是 2026-10-06，当时太新；**这个版本会过期**，见「已知风险」 |
| dind 镜像 `docker` | 29.7.2-dind | 2026-08-05 | 与 runner 镜像里的 docker CLI 同一个版本（runner 2.337.0 的 Dockerfile 写 `DOCKER_VERSION=29.7.2`） |
| Playwright 镜像 | `v1.56.1-noble` | — | 与 `ci.yml` 一致，截图基线跟着它 |

升级任何一个：改 `install.sh` 顶上的变量；runner / dind 镜像还要同步改 [`values.yaml`](../../scripts/ci-runner/arc/values.yaml)
里的 `image`。升级 ARC 的 chart 要小心：ARC 的发布说明（actions-runner-controller 仓库的 `docs/gha-runner-scale-set-controller/README.md`）
写过某些版本的 CRD 有变化，要先卸掉旧的再装新的，Helm 不会自己升级 CRD。`install.sh uninstall` 再 `install.sh arc` 就是这个顺序；细节以 GitHub 文档的「Upgrading ARC」为准（那一页写这篇时读不到，待核对）。

## 前提条件

**跑 runner 的那台 Windows 机器：**

- WSL 2.5.1 以上（`wsl --version` 看；`wsl --update` 升级）。2.5.1 起 WSL 默认纯 cgroup v2，之前是 v1 与 v2 混用，
  k3s v1.36（Kubernetes 1.36）的 kubelet 不会在 cgroup v1 的节点上启动（出处在下面「出处」）。
- 一个**装了 systemd 的 WSL2 发行版**，建议新装一个专用的（Ubuntu 24.04），不要用现在跑 runner 的那个：回退时整个删掉即可。
  所有 WSL2 发行版共用同一个虚拟机和内核，**也共用同一个 IP**，所以专用发行版隔离不了网络和 iptables，见「已知风险」。
- 磁盘：发行版所在盘空闲 60 GB 以上；内存给 WSL 16 GB 以上更稳（脚本在不足 6 GB 时拒绝，不足 12 GB 时警告）。
- 能连 GitHub、`ghcr.io`、`registry.npmmirror.com`；`mcr.microsoft.com` 和 Docker Hub 在 dind 里用。出境慢的话先看「镜像加速」。

**GitHub 上：** 你对 `XartLab/KatanaConsole` 所在组织有建 GitHub App 的权限（组织所有者），或者能请所有者做。

## 第一步：在 GitHub 网页上做的事

认证用 **GitHub App**，不用 PAT：不绑个人账号、令牌一小时失效、权限固定。PAT 能用，见最后一行。

1. 打开 `https://github.com/organizations/XartLab/settings/apps/new`。
   ARC 仓库的旧版文档里有预填参数的写法（`...apps/new?webhook_active=false&public=false&administration=write`，2026-10-18 读），
   预填没生效就手动填：
2. 填：
   - **GitHub App name**：随便取一个唯一的，例如 `katana-arc-runner`。
   - **Homepage URL**：填仓库地址即可。
   - **Webhook**：取消勾选 Active。
   - **Repository permissions**：**Administration: Read and write**（GitHub 文档：只有 runner 注册在仓库级时才要）；Metadata: Read-only（自动带上）。
     其他一律不选。
   - **Where can this GitHub App be installed**：Only on this account。
3. 点 **Create GitHub App**。页面上记下 **App ID**（也可以用同页的 Client ID，两个都被接受）。
4. 拉到页面底部 **Private keys** → **Generate a private key**，浏览器会下载一个 `.pem`。**这是私钥，别发给任何人，别提交到仓库。**
5. 左边 **Install App** → 装到 `XartLab` → **Only select repositories** → 只选 `KatanaConsole` → Install。
6. 装完浏览器跳到形如 `https://github.com/organizations/XartLab/settings/installations/<数字>` 的地址，最后那串数字是 **Installation ID**。

记下三样：**App ID**、**Installation ID**、`.pem` 文件。

> Administration: Read and write 比「只管 runner」宽得多。这是 GitHub 文档给仓库级 scale set 的最小权限；换成组织级 scale set
> 以后只要组织权限 Self-hosted runners: Read and write（见 [#386](https://github.com/XartLab/KatanaConsole/issues/386)），到时候再收窄。
>
> 要用 PAT：细粒度 PAT 选这个仓库、Administration: Read and write；经典 PAT 选 `repo`。脚本加 `--pat`，令牌放环境变量
> `GITHUB_PAT` 或交互输入。PAT 绑个人、会过期，只用来先试。

## 第二步：准备 WSL

在 Windows 的 PowerShell 里：

```powershell
# 新装专用发行版。--name 要较新的 WSL（具体从哪版开始待核对）；不支持就去掉 --name，用默认名 Ubuntu-24.04。
wsl --install -d Ubuntu-24.04 --name katana-arc
```

进发行版（`wsl -d katana-arc`），确认 systemd 开着：

```bash
ps -p 1 -o comm=            # 应该是 systemd
stat -fc %T /sys/fs/cgroup  # 应该是 cgroup2fs
```

不是 systemd：在发行版里 `sudo nano /etc/wsl.conf` 写入

```ini
[boot]
systemd=true
```

然后在 PowerShell 里 `wsl --shutdown`，重新进来（微软文档的做法）。

`%USERPROFILE%\.wslconfig` 按机器调内存和核数（**全局，所有发行版共用一个虚拟机**），改完要 `wsl --shutdown`：

```ini
[wsl2]
memory=24GB
processors=8
```

> `wsl --shutdown` 会同时停掉现在跑 runner 的发行版；它的保活任务 30 秒内会把它拉起来（见 [ci-runner.md](ci-runner.md#怎么常驻)）。
> 挑没有任务在跑的时候做。

把脚本和私钥放进发行版（在发行版里，路径按你的 Windows 用户名改）：

```bash
mkdir -p ~/katana-arc
cp -r /mnt/c/Users/<你>/<仓库路径>/scripts/ci-runner/arc/. ~/katana-arc/
sed -i 's/\r$//' ~/katana-arc/*.sh ~/katana-arc/*.yaml  # 防 Windows 检出时把换行改成了 CRLF
cp /mnt/c/Users/<你>/Downloads/<下载的私钥>.pem ~/katana-arc/app.pem
chmod 600 ~/katana-arc/app.pem
```

用完删掉 Windows 下载目录里那份 `.pem`。

## 第三步：执行

在发行版里，`sudo -i` 切到 root，然后（把 `<…>` 换成第一步记下的）：

```bash
cd /home/<你>/katana-arc          # 或 ~/katana-arc 的绝对路径
A=(--repo-url https://github.com/XartLab/KatanaConsole --app-id <APP_ID> --installation-id <INSTALLATION_ID> --private-key-file /home/<你>/katana-arc/app.pem)

# 1. 只检查，什么都不装。会真的用 App 去调一次 GitHub API，认证、权限、时钟不对这里就报。
bash install.sh preflight "${A[@]}"

# 2. 装。第一次建议分步跑，看每步的 ok；它们是幂等的，失败了修好再跑同一条。
bash install.sh k3s
bash install.sh helm
DIND_HOSTPATH_CACHE=1 bash install.sh arc "${A[@]}" --max-runners 1
bash install.sh verify
```

`DIND_HOSTPATH_CACHE=1` 加 `--max-runners 1` 是验证期的做法：把 dind 的镜像目录放在宿主上，约 3.7 GB 的 Playwright 镜像
只在第一次拉，之后每个任务复用。不用它，每个任务的 pod 都从头拉一遍（见「已知风险」第 6 条）。

每一步做完脚本会打印 `ok:` 和检查到的东西，出错立刻停并说明是哪一步。`bash install.sh all "${A[@]}"` 是把上面连着跑。
`bash install.sh --help` 看全部选项；`bash install.sh status` 看现状。

`verify` 通过后：

- GitHub 仓库 **Settings › Actions › Runners** 里能看到 scale set `katana-arc`。
- 在发行版里看 pod：`k3s kubectl -n arc-systems get pods`（controller 和 listener）。

## 给池子打能力标签

不给 `--labels` 时，scale set 只有一个标签，就是它的名字，工作流只能写这个名字来找它，它离线任务就只能排队。正式接 CI 的池子要打上
与其他 runner 相同的能力标签（[ci-runner.md 的 runner 路由](ci-runner.md#runner-路由哪种-job-去哪台)），哪台在线哪台接：

| 池子 | `--labels` | 接什么 |
|---|---|---|
| 不带 dind 的池 | `katana` | 工程门禁 |
| dind 池 | `katana,docker` | 门禁、浏览器分片、报告汇总、截图更新 |

ARC 0.14.0 起一个 scale set 可以有多个标签（[GitHub changelog 2026-03-19](https://github.blog/changelog/2026-03-19-actions-runner-controller-release-0-14-0/)；
[Use ARC in a workflow](https://docs.github.com/en/actions/how-tos/manage-runners/use-actions-runner-controller/use-arc-in-a-workflow)，2026-10-26 读）。
脚本把它传给 chart 的 `scaleSetLabels`。ARC runner 不带 `self-hosted`、`linux` 这类默认标签（API 里它们的 labels 是空的），所以仓库变量里不写这两个。

**标签只在 scale set 第一次建时写进 GitHub**（0.14.2 的 `autoscalingrunnerset_controller.go`：GitHub 上已有同名 scale set 就不再改），
`helm upgrade` 改不了已有池子的标签。给已经装好的池子换标签，先卸掉这个 scale set 再装，controller 和 k3s 不动：

```bash
KUBECONFIG=/etc/rancher/k3s/k3s.yaml helm uninstall <scale-set-name> -n arc-runners --wait
bash install.sh arc "${A[@]}" --scale-set-name <scale-set-name> --labels katana,docker
bash install.sh verify
```

## 第四步：验证

[`arc-smoke.yml`](../../.github/workflows/arc-smoke.yml) 只能手动触发，要先在默认分支上才能触发（GitHub 的规则：手动触发的
workflow 文件要存在于默认分支；出处在下面）。它是新文件，合并没有副作用，所以**先合并带这篇文档的 PR，再触发**：

```powershell
gh workflow run arc-smoke.yml -R XartLab/KatanaConsole
gh run watch -R XartLab/KatanaConsole
```

scale set 的名字不是 `katana-arc` 时，先设仓库变量 `ARC_SCALE_SET`。想再做第三个问题（截图比对），触发时加
`-f e2e_shard=1/4`（要等 [#384](https://github.com/XartLab/KatanaConsole/pull/384) 合并后的 `test:e2e` 才支持 `--shard`）。

| job | 做什么 | 通过 | 失败了看哪 |
|---|---|---|---|
| `info` | 打印 runner 的系统信息 | 绿；`nproc`、`free -m` 与你给 WSL 的一致 | — |
| `docker-hello` | `docker run hello-world`，并打印 docker 的存储驱动和 cgroup 版本 | 绿；存储驱动应是 `overlayfs` 或 `overlay2`，**不是 `vfs`** | `k3s kubectl -n arc-runners logs <pod> -c dind` |
| `playwright-cli` | 拉 Playwright 镜像（计时），列出镜像里的浏览器，`npx playwright@1.56.1 --version` | 绿；记下「pull took … s」 | 同上；拉不动看「镜像加速」 |
| `container-job` | `jobs.<id>.container` 任务（`ci.yml` 的浏览器测试就是这种）：checkout、装包、本地的 `npx playwright --version` | 绿 | job 日志的「Initialize containers」一步 |
| `container-e2e` | 可选。同一个容器任务里跑一片真实 e2e | 全过 | 与同一提交在现有 runner 上跑同一片对比 |

通过以后，在 #383 回帖记下：各 job 的耗时、首次拉镜像用了多久、`nproc` / `free -m`、有没有 `vfs`、重启 WSL 后是否自己恢复。

## 镜像加速

出境带宽只有 0.2～0.4 MB/s 时，拉 `ghcr.io` 的 runner 镜像和 3.7 GB 的 Playwright 镜像要几个小时。有两处要加速，各自独立：

| 谁拉 | 拉什么 | 怎么配 |
|---|---|---|
| k3s 的 containerd | controller、runner、dind 镜像（任务 pod 的镜像） | `K3S_REGISTRIES_YAML=/路径/registries.yaml`，格式见 [k3s 文档的 Private Registry 一页](https://github.com/k3s-io/docs/blob/main/docs/installation/private-registry.md)；脚本复制到 `/etc/rancher/k3s/registries.yaml` 并重启 k3s |
| dind 里的 dockerd | `hello-world`、Playwright 镜像 | `DIND_REGISTRY_MIRRORS`（只对 Docker Hub 生效）和 `DIND_INSECURE_REGISTRIES`（http 的缓存仓库）；生成 daemon.json 挂进 dind |

Playwright 镜像在 `mcr.microsoft.com`，dockerd 的 `registry-mirrors` 管不到它。正式的做法是 #383 第 4 步在网内起一个对 MCR 的
pull-through 缓存，再把 `arc-smoke.yml` 的 `playwright_image` 填成缓存里的地址（同样的改法以后用在 `ci.yml` 上）。
验证期先用 `DIND_HOSTPATH_CACHE=1`。地址放在你机器上的环境变量里，不写进仓库。

## 已知风险

写在前面：这些都是**调研得来或推断的，没有在真机上验证过**，验证就是要回答它们。

1. **WSL2 里跑 k3s，k3s 官方文档没有提 WSL。** k3s 要求页只写「大多数现代 Linux」，已知问题页只有 iptables、Docker snap、rootless（2026-10-18 读，
   在 k3s-io/docs 仓库里查过 `wsl` 没有出现）。所以这条路是社区路线，出问题没有官方答案。
2. **systemd 必须开**（k3s 的安装脚本要 systemd 或 openrc），WSL 要在 `/etc/wsl.conf` 里开，只支持 WSL 2。
3. **cgroup 必须纯 v2。** Kubernetes 1.35 起 kubelet 默认不在 cgroup v1 节点上启动（`failCgroupV1`）；WSL 2.5.1 之前是混用（第三方资料说的，
   微软的发布说明待核对）。`preflight` 用 `stat -fc %T /sys/fs/cgroup` 查，要 `cgroup2fs`。
4. **dind 是特权容器**，任务代码等于拿到了 WSL 虚拟机里的 root。用完即弃的 pod 缓解了残留，但官方也说即使一次一用也不能保证环境干净。
   **所以这个池只能跑自己人的分支和 main，fork PR 要走 GitHub 托管机**（#386）。验证期仓库是私有的，没有这个问题。
5. **dind 的存储。** 容器自己的可写层是 overlayfs，上面再跑 overlay2 不被支持，所以 `values.yaml` 把 dockerd 的 `/var/lib/docker` 单独挂了卷
   （默认 emptyDir，落在发行版的 ext4 上）。`docker-hello` 会打印存储驱动，看到 `vfs` 说明这一步没生效，会很慢。
6. **每个任务都要重新拉 Playwright 镜像。** pod 是一次性的，dind 的镜像目录默认也是一次性的。三条路：
   - 验证期：`DIND_HOSTPATH_CACHE=1`（只能 1 个 runner；两个 dockerd 不能共用一个目录；残留状态坏了就删 `/var/lib/katana-arc/dind-docker`）。
   - 正式：NetBird 上的 MCR 缓存（见「镜像加速」）。
   - 备选：kubernetes 模式（见下）。
7. **所有 WSL 发行版共用一个虚拟机、一个 IP。** k3s 的 flannel / iptables 规则和现在 runner 发行版里的 dockerd（还有 Docker Desktop 的集成）在同一个网络里，
   理论上能互相干扰（例如 Docker 把 `FORWARD` 策略设成 `DROP`），没有实测。验证期挑 CI 空闲的时候做；出问题就 `k3s-killall.sh` 清掉 k3s 的规则，
   或 `wsl --shutdown`。
8. **WSL 空闲会被停。** 新发行版也要一个保活任务，抄 [ci-runner.md](ci-runner.md#怎么常驻) 的那个，把 `-d archlinux` 换成新发行版的名字。
   k3s 是 systemd 服务，发行版起来它就自己起。
9. **时钟。** Windows 休眠恢复后 WSL 的时钟常慢几分钟，GitHub App 的 JWT 对时钟敏感，会 401。`preflight` 会比对；出现就 `wsl --shutdown`。
10. **runner 镜像会过期。** GitHub 会拒绝太旧的 runner 版本（报 `Runner version … is deprecated`）。2.337.0 大约撑到 2.338.0 发布后一个月，
    到时候升到最新版。
11. **其他机器进池（加 k3s 节点、走 NetBird）这次不验。** WSL2 默认 NAT，别的机器连不进 6443，flannel 的 VXLAN（UDP 8472）也过不了 NAT；
    要镜像网络模式或端口转发。待核对，等单机验证过了再做。

### 如果 dind 跑不通：kubernetes 模式

GitHub 文档：容器任务、服务容器、容器 action 要把 `containerMode` 设成 `dind` 或 `kubernetes`，两种都支持。kubernetes 模式用 runner 镜像里自带的
container hooks（2.337.0 的镜像里有 `k8s` 0.7.0 和 `k8s-novolume` 0.8.1）把任务容器起成同一命名空间里的另一个 pod。对我们的好处：

- 不要特权容器；
- 镜像由 containerd 拉，**节点上有缓存**，`registries.yaml` 的镜像加速对所有仓库（含 MCR）都管用，6 的问题自然消失。

代价：没有 `docker` 命令；默认每个任务都必须有 `container:`（`ACTIONS_RUNNER_REQUIRE_JOB_CONTAINER`，设成 false 会让 runner pod 拿到创建 pod、读 secret
的权限）；`ci.yml` 的 `gate` 要改成容器任务；工作目录要一个 PVC（k3s 自带 local-path）。这次没做，dind 验证不过再换。

## 回退

**暂停**（不删任何东西，现有 CI 完全不受影响）：`k3s-killall.sh` 停掉所有 pod；要再起就 `systemctl start k3s`。

**卸载 ARC 和 k3s**：

```bash
ASSUME_YES=1 bash ~/katana-arc/install.sh uninstall
```

它先 `helm uninstall` scale set（controller 的 finalizer 会把它从 GitHub 上注销），再卸 controller，删命名空间，最后用 k3s 官方的 `k3s-uninstall.sh`
清掉 k3s 和它的 iptables 规则。helm 留着，不影响别的。

**彻底**：专用发行版整个删掉：`wsl --unregister katana-arc`。再到 GitHub：

- Settings › Actions › Runners：如果还留着离线的 scale set，手动删；
- 组织的 GitHub Apps：删掉那个 App，或者至少在 Private keys 里撤销这把私钥；
- 如果设过仓库变量 `ARC_SCALE_SET`，删掉；
- 保活任务如果新建过，`Unregister-ScheduledTask`。

**回到现在的 systemd runner**：这次的改动没动 `ci.yml`、没动 `RUNS_ON` / `RUNS_ON_DOCKER`，现在的 runner 一直在跑，什么都不用做。以后切过 ARC 再要退回：
把这两个仓库变量改回 [ci-runner.md](ci-runner.md) 里的值，用它「看状态」一节的命令确认 runner 在线，再把 ARC 暂停或卸载。

## 之后

验证通过了才做，不在这个 PR 里：`ci.yml` 与 `update-screenshots.yml` 的 `runs-on` 切到 scale set（浏览器分片任务继续用 `container:`），
MCR 缓存，组织级 runner 组（#386），把这篇文档并进 `ci-runner.md`。验证不通过：在 #383 记原因，退回多实例的做法。

## 出处

读取日期都是 2026-10-18。**待核对**的是没读到原文、靠间接材料或推断的。

| 内容 | 来源 |
|---|---|
| ARC 装法：controller 与 scale set 的 `helm install`（OCI 地址、命名空间 `arc-systems` / `arc-runners`）、`runs-on` 写安装名 | GitHub Docs「Quickstart for Actions Runner Controller」的 GHES 3.14 版（<https://docs.github.com/en/enterprise-server@3.14/actions/tutorials/use-actions-runner-controller/quickstart>）。github.com 版同一页在写这篇的环境里读不到，**待核对**是否一致 |
| `containerMode: dind` / `kubernetes`、容器任务需要哪种模式、`minRunners` / `maxRunners`、`ACTIONS_RUNNER_REQUIRE_JOB_CONTAINER` | GitHub Docs「Deploying runner scale sets」的 GHES 3.16 俄文版（<https://docs.github.com/ru/enterprise-server@3.16/actions/hosting-your-own-runners/managing-self-hosted-runners-with-actions-runner-controller/deploying-runner-scale-sets-with-actions-runner-controller>），按代码块和标识符取，叙述是我翻译的 |
| 认证：GitHub App 的最小权限（仓库级：Administration Read and write + Metadata Read-only；组织级：Self-hosted runners Read and write）、PAT 范围、Secret 的键名 | GitHub Docs「Authenticate to the API」（<https://docs.github.com/en/actions/how-tos/manage-runners/use-actions-runner-controller/authenticate-to-the-api>） |
| chart 0.14.2 的 values、dind 展开形态、`helm template` 为什么要给 `controllerServiceAccount`、Secret 的预建写法 | actions/actions-runner-controller 仓库，标签 `gha-runner-scale-set-0.14.2` 的 `charts/gha-runner-scale-set/` |
| runner 镜像：docker CLI 29.7.2、docker 组 gid 123、container hooks 版本 | actions/runner 仓库，标签 `v2.337.0` 的 `images/Dockerfile` |
| k3s 要求、已知问题、`registries.yaml`、HTTP 代理、`config.yaml.d` | k3s-io/docs 仓库 main（提交日期 2026-10-14）的 `docs/installation/requirements.md`、`known-issues.md`、`installation/private-registry.md`、`advanced.md`、`installation/configuration.md` |
| cgroup 版本的查法（`stat -fc %T /sys/fs/cgroup/`）、Kubernetes 1.35 起 kubelet 默认不在 cgroup v1 上启动 | kubernetes/website 仓库 main 的 `content/en/docs/concepts/architecture/cgroups.md` |
| `[boot] systemd=true`、`.wslconfig` 的 `memory` / `processors` / `kernelCommandLine`、`wsl --shutdown` | Microsoft Learn（<https://learn.microsoft.com/windows/wsl/wsl-config>、<https://learn.microsoft.com/ar-sa/windows/wsl/systemd>） |
| WSL 2.5.1 起默认纯 cgroup v2 | 第三方（<https://github.com/spurin/wsl-cgroupsv2>）。微软的发布说明没读到，**待核对** |
| `workflow_dispatch` 要文件在默认分支、跑过一次后才能 `--ref` 指别的分支 | github/docs 仓库 main 的 `events-that-trigger-workflows.md` |
| Playwright 官方镜像里没有 playwright 这个 npm 包，只有 node 和浏览器 | microsoft/playwright 标签 `v1.56.1` 的 `utils/docker/Dockerfile.noble` |
| 各组件版本的提交日期 | 各仓库 `git ls-remote` 与浅克隆标签读出的提交日期 |

读不到、没验证的：Helm 二进制的 sha256（get.helm.sh 在写脚本的环境里连不上，脚本运行时从同一站点取 `.sha256sum`，想钉死就设 `HELM_SHA256`）；
`docker:29.7.2-dind` 与 `ghcr.io/actions/actions-runner:2.337.0` 这两个镜像标签是否存在（registry 连不上，脚本的预拉取一步会在装之前就暴露）；
`wsl --install --name` 从哪版开始支持。
