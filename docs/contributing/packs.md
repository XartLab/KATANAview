# 扩展包命令（katana packs）

`katana packs` 装、卸载、列出扩展包，打出登记表每一行来自哪一层。格式与装载层的决策与取舍在 [0052](../architecture/adr/0052-extension-packs-format-and-loader.md)，代码在 `packages/service/src/packs/`。

## 怎么跑

```
pnpm --filter @katanaview/service katana packs add <写法> [--yes]   # github:owner/repo#ref、npm 名、绝对路径（link:/绝对路径 给开发用）
pnpm --filter @katanaview/service katana packs remove <包名>
pnpm --filter @katanaview/service katana packs confirm <包名>       # 包申请的权限变了之后重新确认
pnpm --filter @katanaview/service katana packs list
pnpm --filter @katanaview/service katana packs --dump               # 每一行来自哪几层：pack:<id> > profile:default > patch
pnpm --filter @katanaview/service katana packs schema               # 清单的 JSON Schema
```

- 都带 `--data-dir <目录>` 指定服务的数据目录；不给用服务的默认位置（Linux `~/.local/share/katana-console`、macOS `~/Library/Application Support/katana-console`、Windows `%LOCALAPPDATA%\katana-console`）。
- `add` 先经 pnpm 装好，列出这个包要连的网络域名与要起的运行器命令，**你确认后才登记**；没有终端又没加 `--yes` 就不装（`--yes` 是给测试和脚本用的）。装的时候不跑包里的任何脚本。
- 已经装着的包再 `add` 会被拒，不会动它；要换版本或来源，先 `remove`。
- 包被改过、申请的权限比你确认过的多：启动时这个包不装载，状态写「权限变了，待确认」，`confirm` 之后才装载。
- 中途被杀不会留下半截：下次 `add`、`remove` 或启动时先按 `intent.json` 修复（回滚没提交的安装、做完没做完的卸载）。

## 数据目录里的东西

```
<数据目录>/packs/
  package.json        专用的 package.json，依赖就是装了的包
  .npmrc              ignore-scripts=true：这个目录里任何 pnpm 命令都不跑包里的脚本
  node_modules/<包名>  装好的包
  profiles/default.yaml   packs: 列出叠哪些包，以及每个包你确认过的权限（network、runner）
  patch.yaml          你的补丁：按「类别/包/项 id」摘行或改字段，不用 fork 扩展包
  intent.json         正在进行的安装 / 卸载（平时不存在）
```

补丁文件的写法：

```yaml
tools/demo-pack/demo-tool:        # 类别/包/项 id
  set:
    definition: { title: 我改的标题 }   # 对象逐层合并
help/demo-pack/intro:
  disabled: true                  # 摘掉这一行
```

## 写一个扩展包（作者指南，#2060）

### 起步

```
pnpm katana-pack create ~/work/my-pack --name "My pack"   # 从 templates/katana-pack 起一个（以后会搬到独立仓库；用 KATANA_PACK_TEMPLATE 指别处）
pnpm katana-pack check ~/work/my-pack                     # 清单 schema 校验 + 试取一次每个数据集（--offline 只校验；--params '{"数据集":{...}}' 给试取的参数）
pnpm katana-pack dev ~/work/my-pack                       # 校验、用 link: 装进数据目录，之后每次存盘重新校验
pnpm katana-pack pack ~/work/my-pack                      # 校验、把 widgets-src/ 里的部件编译成单文件、pnpm pack 出 tarball
```

- `check` 跑的就是装载层自己的那一遍（清单外壳、每类的 schema、文件存在且不越界、权限覆盖），再对每个数据集试取：按配置接的数据源发一次请求（要 token 的跳过并写明），运行器真起一次进程取一张表。试取失败只是提醒，不影响退出码；校验不过才是 1。
- `dev` 装进哪个数据目录（#2272）：`--data-dir` > 环境变量 `KATANA_DATA_DIR` > **运行中的本机服务正在用的目录**（服务启动时把它写进交接文件，`pnpm dev:all` 的是 `$TMPDIR/katana-dev-data`）> 默认位置；用了哪个目录、为什么，开头都打印。没找到运行中的服务时会明说「装进默认目录，服务要用同一个目录启动才看得见」，不静默装到别处。所以先 `pnpm dev:all`，再在另一个终端跑 `katana-pack dev`，不用加任何选项。
- `dev` 的热重载：开发入口（`pnpm dev:all`）总是监听装着的包，存盘就重载（正式入口要 `KATANA_PACKS_WATCH=1`）；新清单不合格时包停在「失败」并写原因，改好存盘再重载。新装的包要重启一次服务才会装载（待改进）。
- 部件装好后，工作台里：菜单 › 新面板 › 扩展部件 › 设置，填扩展 id 与部件 id（`/widgets` 能列出，开发入口的主范围与测试车道两张登记表都看）。
- 部件（`contributes.widgets`）的源码放 `widgets-src/<名>.tsx`，入口写 `dist/<名>.js`；`pack` 把它连 React 与 SDK 打成一个 IIFE。SDK（`@katana/widget-sdk`）还没发到 npm，所以现在只能在本仓库里编译。
- 发现：给仓库加 GitHub topic `katana-pack`；装的时候写 `github:owner/repo#ref`。

- 在仓库根跑 `pnpm katana-pack <命令> <路径>`；相对路径按你调用时所在的目录解析（`INIT_CWD`），所以在你的包目录里写 `.` 也行：`pnpm --dir <KatanaConsole> katana-pack check .`。也可以把 bin 放进 PATH：`pnpm --dir <KatanaConsole>/packages/service link --global`，之后直接 `katana-pack check .`。
- `check` 只查工具与看板的外壳（深校验在装进应用时做，命令行暂不跑），并核对清单引用的文件都在 `pnpm pack --dry-run` 的文件清单里（`package.json` 的 `files` 漏了就报错）。
- `dev` 装的时候跟 `katana packs add` 一样列出网络域名与运行器命令、问一句；只有 `--yes` 才跳过。已装的包只重载，不重装。
- **`check`（联网时）与 `dev` 会启动包里声明的运行器命令**，跟 `npm install` 跑脚本同一级的信任：不要对不信任的仓库跑。

### 每类贡献的格式（`contributes` 下的键，完整 schema 用 `katana packs schema` 打印）

| 键 | 写法 | 例子 |
| --- | --- | --- |
| `datasets` | `{ spec }`（能力声明，可写 `shape`：`table` / `series` / `event` / `matrix`，不写当 `table`，见决策记录 0058）或 `{ source: "./x.yaml" }`（按配置接数据源，上游域名要进 `permissions.network`） | 模板的 `datasets/indices.yaml` |
| `tools` | `{ id, file }`，一份 JSON 一个分析工具（声明式组件，数只来自平台函数）；文案写 `pack.<包 id>.…`，由包自己的 `.po` 翻译 | `templates/katana-pack/tools/symbol-readout.json` |
| `boards` | `{ id, file }`，一份看板模板（工作区格式：panes、tree、focusedPaneId、maximizedPaneId）；格子里引用本包的工具写 `ext:<包 id>:<工具 id>`；`name` 写字面文字，不走 `.po` | `example-packs/ashare-market/boards/` |
| `runners` | 进程外运行器：命令、超时、并发、缓存键、网络域名必填（没有默认值，也没有上限）；工具经 stdio 上的 MCP 交一张表，登记数据集写在 tool 的 `_meta["katana/dataset"]`；命令要同时列进 `permissions.runner` | `example-packs/uzi/` |
| `widgets` | `{ id, name, entry }`，单文件前端部件，在跨源沙箱 iframe 里跑（0053）；联网只能去 `permissions.network` | `templates/katana-pack/optional/widget/` |
| `scripts` | 指标脚本：声明加 `.wasm` | `packs/fixtures/demo-pack/scripts/` |
| `i18n` | `{ locale: "zh-CN" \| "en", file }`，`.po` | 模板的 `i18n/` |
| `palettes` | 配色 token | `packs/fixtures/demo-pack/palettes/` |
| `help` | `{ id, title, file }`，Markdown | 模板的 `help/` |

### 新东西放哪

（照 DeepSeek Harness `docs/architecture.md` 的 “Where new behavior goes”，MIT，2026-11-15 读。）

| 想加的东西 | 放哪 |
| --- | --- |
| 一个新的 HTTP 数据源，映射到已有的标准数据集 | 扩展包的 `datasets`（`source` YAML） |
| 要算出来的数据（要 Python、要多步抓取） | 扩展包的 `runners`（进程外，交表） |
| 看数据的格子，用现成组件能搭出来 | 扩展包的 `tools`（声明式） |
| 声明式表达不了的界面（表格联动、自绘） | 扩展包的 `widgets`（代码部件） |
| 一组摆好的格子 | 扩展包的 `boards` |
| 新的标准数据集（所有数据源都要认的口径） | 平台：`packages/market/src/wire/` 加定义，再提 PR；不是扩展包能做的 |
| 新的组件类型、新的联动通道 | 平台：`src/analysis/`，提 PR |
| 下单、读账户、读密钥 | 都不行：扩展永远不能碰（0029） |
| 评委、模型、Agent 的输出 | 只作带来源的研究注解，不进告警、纪律规则与下单 |

### 两个样板包

- `packages/service/example-packs/ashare-market`：纯声明。四个工具（连板梯队、龙虎榜、盘口异动、竞价看板）、两个看板模板，数据用平台自带的 A 股数据集。竞价看板照复盘吧的竞价数据页，抢筹评分与五档分组要等竞价数据集（`cn.auction`，不在这个分支上），**未实装**，不画。
- `packages/service/example-packs/uzi`：带运行器。包一层 [UZI-Skill](https://github.com/2233admin/UZI-Skill)（MIT，钉提交 `3a295334`，不改上游，`node scripts/fetch-upstream.mjs` 克隆到 `vendor/`），把它的缓存映射成评委共识（按流派，全员弃权写「不可用」）、估值摘要、催化剂日历、龙虎榜席位四张表。映射用 UZI 契约里的样例做夹具测过；**真实运行（要 Python、akshare、联网）没有验证**。

## 现在接到哪了

装载层已接进服务启动（#2058），前端从服务拿「装了哪些」；`KATANA_PACKS_WATCH=1` 开热重载的监听。
`tools` 与 `boards` 在服务一侧只查外壳，深校验（组件名、数只来自平台函数、不含网址）由应用在导入时做（#2058，决策记录 0055）。

**看板模板的格式**：`{ "name", "market"?, "layout" }`，`layout` 要跟「工作区管理 › 导出」导出的工作区里的 `layout` 一模一样（`panes`、`tree`、`focusedPaneId`、`maximizedPaneId`，每个面板有 `id`、`kind`、联动组、`config` 里的列、工具条、图层都要带全）。最省事的做法：在控制台里摆好一个工作区，导出，把里面的 `name`、`market`、`layout` 抄进模板文件。手写的简化形状会被拒并在「设置 › 扩展」详情里写明原因。

**配色值**：只认颜色（十六进制、颜色关键字、`rgb()`、`hsl()`、`oklch()` 等颜色函数），别的一律拒（含 `image-set(`、`url(`、`var()`）；token 名是小写字母、数字、短横线。
