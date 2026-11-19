# 0052 — 扩展包格式与装载层：清单在 package.json 的 katana 字段，类别注册表登记，Cordis 管撤销

**状态：** 已采纳 · **来源：** #2057（模块 M1），父规格 #2056；用户 2026-11-15：「我们要设计的是我们的工具能方便扩展，别人也能做插件完善……跟 Blender 一样」，并让参考 DeepSeek Harness。
**取号：** 0050 被 #1946 占用，0051 已有，取 0052。

## 背景

内置的功能（A 股的六个分析工具、集合竞价数据集、数据中心页）和第三方要加的东西是同一种东西：声明（数据集、工具、看板模板、配色、语言包、帮助）和 WASM（指标脚本）。
要有一条装载路径让两者走同一套登记接口，装的人能看到它要什么权限，装错了、卸载了什么都不留，开发时改了文件不重启就生效。

## 决定

1. **扩展包 = 一个 npm 包，清单写在 `package.json` 的 `katana` 字段**（照 DSH 的 `dsh` 字段，2026-11-15 读其 `docs/architecture.md`）。
   字段：`id`、`version`、`api`（只认 `"1"`）、`markets`（ISO 10383 MIC）、`permissions`（`network`：域名列表；`runner`：命令名列表；**没有 trade**，写了 trade 或别的键就拒绝并说明扩展不能下单）、`contributes`。
   清单的 schema 用服务已有的 zod（4.6.7，与市场包 wire 的数据集 schema 同一版）：`packages/service/src/packs/manifest.ts`。
2. **类别注册表。** `contributes` 的每一类由一个「类别」（`PackCategory`）登记自己的 schema、`after`（同包内的装载先后）、`needs`（这一段要用的域名与命令）、`load`（返回登记的项和可选的 `dispose`）。
   装载层只认这个接口，不认任何一类的内容；没登记的类别报「未知类别：<名字>」。公开接口在 `packs/types.ts`：`registerCategory`、`load`、`unload`、`reload`、`list`、`items(category)`、`get`、`inspect`、`setPatch`、`dump`、`onChange`、`revision`。
   登记表的键是（类别、包、项 id）：项 id 只要求在包内、类别内唯一，两个包可以各有一个 `demo-tool`，对外引用写 `<包>/<id>`；补丁键是「类别/包/项 id」。
   项的撤销由注册表保证（类别只返回项，卸载时注册表摘掉，再调类别给的 `dispose`），所以类别不会漏撤销；撤销链上每个 `dispose` 各自 try，一个抛错不截断后面的，错误汇总后抛出（Cordis 会吞掉 effect 清理里的异常，所以自己收）。
   类别的 `load` 拿到 `log`、`signal`（卸载或重载开始时中止）、`update(items)`（装载之后原子替换**本包本类别**的项，算差集一次换，监听方只看到一次变化，不跨类别写）和 `files`（除读文本、读字节外有 `resolve`、`hash`，给 M5 出带内容哈希的资源）。
   装载分两步：各类别先装出各自的项（只暂存），全部成功后同步一次性提交；热重载新旧一次换掉，监听方只看到一次变化，读的人不会撞见「全空」的中间态。
   本模块登记七类：`datasets`、`tools`、`boards`、`scripts`、`i18n`、`palettes`、`help`。`runners`（M3，#2059）与 `widgets`（M5，#2061）各自在 `createDefaultPackRegistry` 里加一行登记自己的类别，不改注册表。
3. **每类复用已有契约，不另写一份：**
   - `datasets`：`{ spec }` 用市场包 wire 的 `datasetSpecSchema`（0030）；`{ source }` 指向一份「按配置接数据源」的 YAML，用服务已有的 `parseConfig`（#450）校验，里面每个上游域名都要在 `permissions.network` 里声明。
   - `tools`、`boards`：`AnalysisDefinition`（0011/0039）与 `ConsoleWorkspace`（0001）的类型在应用里（`src/analysis`、`src/workspace`），服务不能引应用（依赖规则 `service-standalone`），所以装载层只查外壳形状，**深校验由前端接入（#2058）在导入时用 `checkDefinition` 等做**，过不了的不进目录。这是有意的两道关，不是遗漏。
   - `scripts`：JSON 声明（外壳）加 WASM；装的时候就编译并检查导入只有 0036 的 `katana.{out,input,seg,rect,stop,remove}`、导出有 `onBar`，不合格直接拒。
   - `i18n`（0034 的两种语言，`.po`）、`palettes`（token 集；值里有 `url(`、`@import`、分号、花括号的拒绝，扩展不带 CSS，0037）、`help`（Markdown，只收文本）。
4. **装载用 Cordis**（npm 包 `cordis` **4.0.0-rc.12**，MIT，钉死；DSH 所用的同一版本，rc.13 已发但 DSH 没验过）。一个包一根 fiber，装载是 fiber 的 effect，effect 返回的撤销函数在 `fiber.dispose()` 时跑。
   2026-11-15 做了尖刺（三件事都过）：
   - 撤销：`fiber.dispose()` 后 effect 登记的东西全撤掉；失败的装载抛错、fiber 进 FAILED，已装载的类别一并撤销（测试覆盖）。
   - 按依赖排序：声明了 `inject` 的插件等提供者装好才启动，提供者卸载时依赖方自动卸载（反过来再装回来）。**尖刺验证过，本模块没有用它**：跨包依赖 #2056 列为待定，同一个包内类别的先后是自己写的 `order()`（`after` 字段，卸载时反过来）。M3 不要以为现成可用。
   - 热重载：fiber 卸载再装新的就是换新实现；文件变动由 `fs.watch`（递归、去抖 100 ms）触发。清单写坏时包进入 `failed` 并带错误，改好存盘后自动恢复。
   一个要注意的行为：Cordis 不等异步 effect，`apply` 里必须 `await ctx.effect(...)`，否则 `await fiber` 先返回。写在代码注释里并有测试守着。
   **用 npm 包而不是把源码放进仓库**：我们用到的只有 `Context`、`plugin`、`effect`、`dispose`，没有改上游的需要；DSH 放源码是因为有 28 条本地改动（vendor/README.md 的 V1–V28），我们一条都用不上。
   钉 rc.12 因为 Cordis 自己写明 API 未稳定（它的 README），升级时重跑 `registry.test.ts`。
5. **安装照 DSH 的 plugin-manager：** `katana packs add <github:owner/repo#ref | npm 名 | 绝对路径>`、`remove`、`list`、`--dump`。经 pnpm 装进服务数据目录下的 `packs/`（一个专用的 `package.json`，`node_modules/<包名>` 是装好的包），
   数据目录里的 `.npmrc` 写 `ignore-scripts=true`（不靠每条命令各带参数：`pnpm remove` 在 pnpm 10 上不认 `--ignore-scripts`），`add` 另带 `--ignore-scripts`，装的过程不执行包里任何脚本；装完先读清单、校验，列出网络域名与运行器命令，**人确认后才登记**（命令行 `--yes` 给测试用，没有终端又没有 `--yes` 就不装）；确认不了或登记失败，只撤本次新装的（装之前已经有的不动），撤不干净照实报错、不吞。
   **确认过的权限（network、runner）记在 profile 里**；启动或重载时清单申请的比记下的多，这个包不装载，状态写「权限变了，待确认」，`katana packs confirm` 重新确认后才装载（开发时用 `link:` 装的包也一样，改了权限要再确认一次）。
   **可恢复**：改 profile 与改 pnpm 依赖是两处，所以先写意图（`intent.json`），做完提交再删；启动与下一次 `add` / `remove` 开头按意图修复，同名重试能恢复。已经装着的包再 `add` 直接拒绝，不动它。
   开发时用 `link:/绝对路径` 装，目录是符号链接，监听跟着真实路径。
6. **profile + 补丁层（照 DSH 的 app-boot）。** 只有 `default` 一个 profile：`packs/profiles/default.yaml`（`packs:` 列出叠哪些包，安装与卸载自动改它）；补丁文件 `packs/patch.yaml` 按「类别/项 id」摘行（`disabled: true`）或改字段（`set:`，对象逐层合并）。
   选 YAML 是因为服务已有 `yaml` 依赖（自定义数据源配置也用它）。`--dump` 打出每一行从哪几层来（`pack:<id> > profile:default > patch`），被补丁摘掉的标明，补丁里没对上任何项的行点名（拼错了）。
   补丁的合并结果不再过类别的 schema：改出来的字段对不对由使用方（前端接入）校验；以后需要再给类别加 `item` schema。
7. **文件读取只在包目录内。** 路径必须相对、不含 `..` 这一段（`..help/a.md` 这种合法文件名放行），符号链接解开后仍在包目录里；先 `stat`，不是普通文件或超过上限的一个字节都不读；单文件上限 4 MiB（同 0036 的 WASM 内存页上限）。
   **所有数字上限**（文件大小、各类别最多几项、字符串长度、pnpm 命令 10 分钟超时、监听去抖 100 ms）都集中在 `packs/limits.ts`，**全部「待定」**：没有实测，也没有上游规定，先取宽松值挡住明显的滥用，测量票 #2065 收齐真实扩展包的大小后再定。
   网络域名的通配（`*.example.com`）不能落在公共后缀上（`*.co.uk`、`*.github.io` 被拒），判断用 `tldts`（Public Suffix List，MIT，钉死 7.5.4）。
8. **装载层碰不到网关、台账、密钥库（0029）：** `packs/` 只引入 zod、yaml、cordis、市场包 wire 与自定义数据源的配置解析，不引入 `@katanaview/execution`、`trading/`、`secrets/`。清单里没有 trade 权限。
9. **报错文字是中文**，给装包的人在终端里读（同体检命令 0046），`vite.config.ts` 的 `katana-i18n/no-cjk-literal` 对 `packages/service/src/packs/**` 关掉。

10. **清单的 JSON Schema** 由 zod 4 的 `z.toJSONSchema` 生成（`katana packs schema`，提交在 `packs/katana-pack.schema.json`，测试保证与代码一致），`contributes` 下列出每个已登记类别的 schema，给 M4 的作者文档与编辑器补全。

## 搬了什么、没搬什么

| 来自 DeepSeek Harness（MIT，commit `39163dd`） | 怎么用 |
| --- | --- |
| `plugin-manager/src/install-spec.ts` | **搬**：`parseInstallSpec`（pnpm 认的几种写法），只留这一个函数，报错译成中文，文件头写出处，记进 THIRD_PARTY_NOTICES.md |
| `plugin-manager` 的安装 / 卸载 / 列出流程 | **照做、自写**：经 pnpm 装进专用目录，依赖变化找到新装的包名；它的 `index.ts` 1468 行带构建批准、更新、GitHub 连接检查，我们的包不构建，没搬 |
| `app-boot` 的 profile + 补丁层、`--dump-config` | **照做、自写**：一个 `default` profile，补丁按行，`--dump` 标出层；没搬 bundle 与多 profile、`!!js` 表达式 |
| Cordis（`vendor/cordis` 的上游） | **用 npm 包**，不放源码 |
| `vendor/loader`、`vendor/include`、`vendor/hmr`、`vendor/schemastery` | **没搬**：loader/include 是 YAML 配置树，我们的包是声明文件，不需要；hmr 是 JS 模块热替换，我们重载的是声明，用 `fs.watch` 加 `reload` 就够；schema 用 zod |
| `git-transport.ts`（HTTPS 不通改 SSH） | **没搬**：先不处理自托管 git 主机；用到再加 |
| 同源 `script-realm-iframe` | **没搬**，M5 另做跨源沙箱 |


## 后果与取舍

- 加一个直接依赖 `cordis`（带 `cosmokit`、`@standard-schema/spec`）。API 不稳定，钉死版本；换掉它只动 `registry.ts`，接口（`types.ts`）不变。
- `tools`、`boards` 在服务一侧只查外壳：好处是服务不依赖应用，代价是错误要到前端接入时才完全暴露；#2058 必须在导入时跑深校验。
- 热重载失败时包停在 `failed` 而不是回退到旧版本：开发模式下直接看到错误比悄悄用旧的好；生产环境不开 `watch`。
- 服务启动接入装载层、开发模式开 `watch`，以及 `tools`（含拒绝 `dataModel` 里的 `data.url` 之类网址）、`boards` 的深校验，都由 #2058 做；M1 只在注册表层面证明热重载成立。
- **待定：桌面发行版没有 pnpm。** `defaultRunner` 直接调 `pnpm`，打包后的桌面应用不一定带它；发行版怎么装扩展（内置 pnpm、改用 npm 的 `pack` 加解包，还是只给网页版 / 开发版用）没有定，不在这个 PR 解决。
- `datasets` 的 `{ source }` 只登记配置，真把它建成连接（带 token）是连接管理的事，不在装载层。

## 不变量

**扩展包只能登记声明与 WASM；没声明的网络域名与运行器命令一律拒绝；卸载后登记表回到装之前的样子；装载层不引入网关、台账、密钥库。**
