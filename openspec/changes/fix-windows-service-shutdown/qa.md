# 验证记录

## 根因与反证

1. 原 Windows standalone 用例预期退出码 0，实际 null；原文件原样运行得到 4 passed、1 failed、1 个既有权限 skip。Node 的 Windows `kill('SIGTERM')` 使用强制终止，不执行 JavaScript 信号收尾，见 [官方说明](https://nodejs.org/download/release/v26.3.1/docs/api/child_process.html#subprocesskillsignal)。
2. 先接入 IPC 测试而不加服务 handler，两个关闭请求以原 5000ms 超时失败。该轮另一个关闭用例遇到 EPERM rename，单独保留为清理干扰，不混称三个纯净反证。加 handler 后进程测试 6 passed、1 个原有权限 skip；本机服务浏览器 7/7 通过。
3. 桌面构建原先在 Windows `spawnSync('pnpm', args)` 得到 ENOENT、status=null。改为通过命令 shell 执行固定字面量后，实际打出三个入口、检查服务包并复制前端产物；未跳过 pack 或检查器。
4. 首轮完整前端浏览器为 746 passed、4 failed：两个 DPR 都在隐藏设置按钮和两天成交量分布失败。前者的 call log 明确停在 hidden 按钮；后者两份快照都写“1 天前的柱没建出来：通道开得太快了，稍后再试”，服务确实返回 rate_limited，历史日加载以 done 终结，再等待不会恢复。
5. 设置入口改走“更多视图工具 → 设置…”后，全文件 36/36 通过，全部原 dropdown、引擎与画布断言保留。历史请求的新增回归在修前 3 failed、2 passed；修后与已有线路一致性／限流检查合计 32/32 通过。原成交量分布全文件两 DPR 4/4 通过，session 用例约 20 秒完成，原 150 秒等待、两天要求和 POC 像素断言未改。
6. 第二轮完整前端浏览器 749 passed、1 failed：回放读数已为 00:31，但图表仍在加载，原即时断言预期 00:30、实际为旧实时图的 03:00。共享选起点工具原先只等控制条暂停；现新增精确等待图表最后一根等于所选起点，再返回基线。默认 5 秒，原后续时间与根数断言不改。修后回放全文件两 DPR 32/32 通过；该第二轮仍如实保留为失败记录。

## 实现边界

- standalone 复用现有协议解析器与 stop：等待关闭监听、按本次 token 删除交接文件、exit(0)。新增控制入口只走私有 Node IPC，正式桌面入口不变；POSIX 仍测试真实 SIGTERM。
- 共享 `.get` 请求遇到 rate_limited 等 1000ms 后最多重开一次，保留相同参数，清掉失败尝试片段；取消同时停止等待与在途通道。再次限流与其他错误仍拒绝，不改服务 200 open/s 或最大通道数。
- `replay.set` / `replay.end` 不自动重发，避免旧控制命令在后续命令之后生效。`depth.history` 不以 `.get` 结尾，保持原行为。
- Windows dev-all 的进程树强杀边界保持，不冒充优雅关闭。

## 工程与浏览器门禁

2026-10-18，本机 Windows、Node 26.3.1、pnpm 11.20.0 官方 CLI；项目 Playwright 1.56.1、匹配的 Chromium 141.0.7390.37。

| 检查 | 当前结果 |
|---|---|
| 完整 test（格式、lint、结构、文档、单元） | 265 文件；2514 passed、4 个既有 skip、0 failed，exit 0 |
| 完整 typecheck | Console、chart、service、desktop 全链通过，exit 0 |
| 前端 build | 通过，exit 0 |
| desktop build | 三入口、服务包检查与前端复制通过，exit 0 |
| 图表包全量浏览器 | 134/134，exit 0 |
| 前端全量浏览器最终复测 | 750/750，exit 0，6.1 分钟；六个相关源／测试文件运行起止 SHA 完全一致 |
| OpenSpec 严格校验 | 通过；收尾文档也执行校验与文档检查 |

4 个既有 skip 来自 handoff 的 3 条权限／符号链接检查和 standalone 的 1 条目录／文件权限检查；本轮正常关闭与显式 IPC 用例全部实跑，没有新增 skip。

浏览器的两个 DPR 都执行。原生 Windows 依仓库测试规则显式使用 `--ignore-snapshots --update-snapshots=none`；原有行为和数值像素断言保留，未改限值、超时或强制点击。官方 Linux 截图比较未执行：本机 Docker Desktop 后端启动后退出，Linux engine 不可用。该项须由 CI 的 Playwright 1.56.1 noble 镜像补验，不能记为已通过。

独立只读审查覆盖 IPC 生命周期、测试断言、桌面静态 shell 命令、菜单入口和只读限流恢复，无高置信阻断发现；审查不替代上述实际运行。原始失败与成功日志、环境、退出码、哈希随当前会话证据包交付。

验证完成后已将源码推送至现有草稿 PR #385，源码提交为 ac3b441c29ec356679feae72ea433d532ceca8dd；后续文档提交只补充本记录与旧任务的闭环状态，不改变已验证源码。远端 main 仍为 04fb590。未合并 PR。

## 与前轮状态化审计的关系

前轮相同 16 状态、44 断言的原始告警 48→45、178 incomplete 的结果保持为历史实测，原始 check 仍 failed；本轮不把单元或浏览器门禁全绿当作全站 WCAG 通过，也没有关审计规则。新增修改针对进程、构建、测试入口与行情请求恢复，本轮不重复生成一套状态化审计历史。
