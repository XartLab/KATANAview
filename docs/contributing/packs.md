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

## 现在接到哪了

装载层（注册表、七个类别、命令）已就绪，**还没接进服务启动，也没开热重载的监听**：那由 #2058 做（前端从服务拿「装了哪些」，开发模式传 `watch: true`）。
`tools` 与 `boards` 在服务一侧只查外壳，深校验（组件名、数只来自平台函数、不含网址）由应用在导入时做（#2058，决策记录 0055）。

**看板模板的格式**：`{ "name", "market"?, "layout" }`，`layout` 要跟「工作区管理 › 导出」导出的工作区里的 `layout` 一模一样（`panes`、`tree`、`focusedPaneId`、`maximizedPaneId`，每个面板有 `id`、`kind`、联动组、`config` 里的列、工具条、图层都要带全）。最省事的做法：在控制台里摆好一个工作区，导出，把里面的 `name`、`market`、`layout` 抄进模板文件。手写的简化形状会被拒并在「设置 › 扩展」详情里写明原因。

**配色值**：只认颜色（十六进制、颜色关键字、`rgb()`、`hsl()`、`oklch()` 等颜色函数），别的一律拒（含 `image-set(`、`url(`、`var()`）；token 名是小写字母、数字、短横线。
