# 在 au-5090 上跑 CI

CI 默认跑在 GitHub 的 `ubuntu-latest` 上。仓库变量 `RUNS_ON` 设成 `["self-hosted","linux","katana"]`，三个 job（门禁、
浏览器测试、Update screenshots）就改到 au-5090 的自托管 runner 上跑。来由见 [#259](https://github.com/XartLab/KatanaConsole/issues/259)：
Actions 因账单被挡，云端机器只有 2 核，全量浏览器测试一轮要 20～35 分钟。

runner 装在 WSL2 的 Ubuntu 里，不装在 Windows 上：浏览器测试要在 Playwright 官方镜像里跑（截图基线跟着它），
GitHub 只有 Linux runner 能跑容器里的 job。

## 装一次

1. **WSL2 与 Ubuntu。** PowerShell（管理员）里 `wsl --install -d Ubuntu-24.04`，装完重启，进 Ubuntu 建好用户。
2. **Docker。** 装 Docker Desktop，在 Settings › Resources › WSL integration 里给 Ubuntu-24.04 打开；在 Ubuntu 里
   `docker run --rm hello-world` 能跑就行。
3. **取注册命令。** 仓库 Settings › Actions › Runners › New self-hosted runner，选 Linux、x64，照页面上的命令在 Ubuntu 里
   下载、解压。注册那一步加上标签与名字：

   ```bash
   ./config.sh --url https://github.com/XartLab/KatanaConsole --token <页面上的 token> --labels katana --name au-5090
   ```

4. **装成服务**，开机自己起来：`sudo ./svc.sh install && sudo ./svc.sh start`。服务的用户要能用 Docker
   （`sudo usermod -aG docker <用户>`，重进一次 Ubuntu）。
5. **切过去。** 仓库 Settings › Secrets and variables › Actions › Variables，新建变量 `RUNS_ON`，值
   `["self-hosted","linux","katana"]`。删掉这个变量就回到 `ubuntu-latest`。

装好后在 Runners 页面看到 au-5090 是 Idle，随便推一次 PR 看 CI 是否在它上面跑。

## 注意

- **一台 runner 一次只跑一个 job。** 门禁和浏览器测试会排队跑；浏览器测试本身按机器核数并行（`fullyParallel`）。
- **仓库公开后切回 `ubuntu-latest`。** 自托管 runner 会执行 PR 里的代码，公开仓库谁都能提 PR。公开仓库用 GitHub 的
  标准机器不收费。
- **容器里以 root 跑。** 浏览器测试与 Update screenshots 的最后一步放开工作目录的权限，免得 runner 下次清理时删不掉。
