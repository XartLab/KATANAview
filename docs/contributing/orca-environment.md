# 工作区环境（Orca 配方）

Orca 的每个工作区都可以有自己的运行环境。`orca.yaml` 里的 `environmentRecipes` 描述这个环境怎么起、怎么停，
`scripts.setup` 负责把环境准备到能干活的状态。这份文档写的是本仓库当前用的那套：**环境就是这台 Windows 主机本身**。

## 为什么是「本机」而不是容器

这一版不建镜像、不起容器，工作区环境直接用跑 Orca 的这台机器。理由：

- 桌面外壳（`packages/desktop`）与本机服务本来就在这台机器上跑，容器方案要额外解决「容器里怎么连本机的服务」。
- 图纸包、Playwright 浏览器测试、pnpm 的全局 store 都在本机，容器里再装一遍又慢又容易和本机版本不一致。
- 代价是多个工作区共用这台机器的资源；靠**独立 profile + 独立端口**隔开，不靠隔离。

以后要换成容器或云快照，改的是 `environmentRecipes` 里那几个入口脚本，`scripts.setup` 与凭据那一套可以照搬。

## 配方长什么样

```yaml
environmentRecipes:
  - id: local-windows-host
    name: 本机 Windows 主机
    create: '.\scripts\orca-vm\create.cmd'
    suspend: '.\scripts\orca-vm\suspend.cmd'
    resume: '.\scripts\orca-vm\resume.cmd'
    destroy: '.\scripts\orca-vm\destroy.cmd'
    timeoutSeconds:
      create: 300
      suspend: 120
      resume: 300
      destroy: 120
    passEnv:
      - GH_TOKEN
      - GITHUB_TOKEN
      - ORCA_CLI_COMMAND

scripts:
  setup: node scripts/orca-vm/orca-vm.mjs setup
```

四件事要知道：

- **入口是 cmd 批处理，不是 Node 脚本。** Orca 用 `cmd.exe` 跑配方入口，路径必须写 `.\scripts\...`：cmd 不认 `./` 开头的路径。
  批处理文件要存成 **ASCII + CRLF**：cmd 按系统代码页读文件（中文 Windows 是 GBK），非 ASCII 会变乱码；CRLF 是 cmd 自己的行尾。
  所以中文说明写在 `orca-vm.mjs` 里，`.cmd` 里只留英文注释。仓库的 `.gitattributes` 里给 `scripts/orca-vm/*.cmd` 定了 `text eol=crlf`，检出时就是 CRLF。
  （实测：这四个入口都是一趟读完的脚本，没有 `goto` 标签，cmd.exe 读 LF 行尾也照样跑；CRLF 是 cmd 的常规写法，仓库里就按它存。）
- **`scripts.setup` 是脚本正文，不是路径。** 这里的值就是要执行的命令行。
- **`passEnv` 按名字透传环境变量**，只透传名字，不透传值以外的任何东西；没列进来的变量不透传给配方脚本（`PATH`、`HOME`、`APPDATA` 这些基础变量永远保留）。
- **`timeoutSeconds` 按阶段给上限**，没写的阶段不限时。

## 一个实例是什么

每个工作区实例对应一份本地状态：

| 东西 | 在哪 |
|---|---|
| 实例目录 | `%LOCALAPPDATA%\orca-vm\<实例 id>\` |
| Orca 的 profile | 实例目录下的 `profile\`（每个实例一份，不跟桌面上正在跑的 Orca 抢同一个 profile） |
| 状态文件 | 实例目录下的 `state.json` |
| serve 的端口 | 每次起的时候挑一个空闲端口，记在 `state.json` 里 |

`state.json` 只存非密信息（端口、进程号、路径）。**Orca 的 authToken、加密私钥都不写进这里，也不写进仓库。**

## 四个生命周期脚本

`scripts/orca-vm/orca-vm.mjs` 是干活的脚本，四个 `.cmd` 只是入口。Orca 按阶段调：

| 阶段 | 做什么 | stdout |
|---|---|---|
| `create` | 起一个 `orca serve`（独立 profile、独立端口、只监听 127.0.0.1），等它吐出配方 JSON | 配方 JSON（`pairingCode`、`projectRoot`、`userData`） |
| `suspend` | 停掉 serve，profile 与状态留着 | 空 |
| `resume` | 重起 serve（端口能复用就复用），打印新的配方 JSON | 配方 JSON |
| `destroy` | 停掉 serve，删掉整个实例目录 | 空 |

规矩：

- **stdout 只放配方 JSON。** Orca 把 stdout 整个当一个 JSON 对象解析，所以进度与错误一律走 stderr。
- **`suspend` / `resume` / `destroy` 从 stdin 读生命周期载荷**（JSON），`create` 用不到。
- **`resume` 必须重新打印一份配方 JSON**，配对码是新的。
- 配方结果是 **schemaVersion 1**（`projectRoot` + `pairingCode`）。Orca 要 schemaVersion 2（`provisioned-root`）时这个配方用不了。

Windows 上跑 serve 要注意：**真正跑服务的是 `node.exe`（orcad 运行时），不是 `orca.exe`**。停服务时按进程名筛 `orca|electron` 会把它漏掉，
profile 里的文件还锁着，实例目录就删不掉（EPERM）。所以 pid 一律取自本实例自己的 `orca-runtime.json` / `state.json`，直接停，不看进程名。

## setup 脚本：装依赖、配凭据

`node scripts/orca-vm/orca-vm.mjs setup` 做两件事：

1. `pnpm install --frozen-lockfile --prefer-offline`（跟锁文件一致，优先用本地 store）。
2. 给这个工作区配 Git 凭据助手：
   ```bash
   git config --local credential.https://github.com.helper ""            # 先清空继承来的 helper
   git config --local --add credential.https://github.com.helper "!<node> <orca-vm.mjs> credential-helper"
   git config --local core.askPass ""                                     # 关掉 askpass
   ```

   第一步的**空值**是关键：git 读到空值会把已累积的 helper 列表清掉，而本地配置最后读，所以全局的 gh 助手与系统级的 GCM 都被清掉，
   只剩我们这一条。这样凭据的来源只有一处（环境变量），不会在「问 gh」「问 GCM」之间摇摆。
   第三步关掉 askpass：没有令牌时 git 会弹 GUI 问框，在没人接的终端里会挂住十几秒；关掉以后没有令牌就快速失败。

   这三条都写进**仓库的本地配置**（`.git/config`），不进版本库，也不影响别的仓库。

## Git 凭据怎么走

**令牌只在环境变量里，不落盘、不进仓库、不进提交。**

- `GH_TOKEN` 或 `GITHUB_TOKEN` 由 `passEnv` 按名字透传给配方脚本，助手只从环境变量里读。
- 环境变量里没有时，助手退回 `gh auth token`（也就是 `gh auth login` 存下来的那份）。要关掉这个退回，设 `ORCA_VM_DISABLE_GH_CREDENTIAL=1`。
  所以这台机器上要先 `gh auth login`（或导出 `GH_TOKEN`），否则访问不了私有库。
- **没有令牌时助手什么都不打印**（而不是报错）：git 问不到凭据就会自己去问下一个 helper 或弹交互框，在没有人接的终端里弹框会挂住。

助手只回答「取」（`get`）操作，`store` 与 `erase` 不出声——不往磁盘写任何凭据。

## 两个 doctor 怎么跑、怎么读

```bash
orca vm recipe doctor local-windows-host --json              # 只静态检查，不起东西
orca vm recipe doctor local-windows-host --provision --json  # 真起一遍再停掉
orca vm env doctor --run-setup --json                        # 检查这个环境能不能干活
```

读法：

- **配方 doctor**：`ok: true` 才是过。`--provision` 会真跑一遍 create 再跑一遍 destroy，两步都要过。
- **环境 doctor**：`ok` 只表示没有「失败」；**警告仍然算过，但要一条条读**。它查的东西：工具在不在（git、node、pnpm）、
  agent CLI 在不在、登录了没有（Claude、Codex）、Git remote 通不通、能不能干跑一次 push、setup 脚本跑没跑、磁盘还剩多少。

`git.fetch` 与 `git.push` 这两项要一个**有效的** GitHub 令牌（有这个私有库的读写权）。令牌不对时的报错长这样：

```
Cannot reach remote "origin".
fatal: could not read Username for 'https://github.com': terminal prompts disabled
```

第二种是**令牌没送到**，不是网络不通。区分办法：

```bash
GIT_TERMINAL_PROMPT=0 git ls-remote origin HEAD
```

- 报 `Invalid username or token` → 令牌送到了，但不对，换一个有权的令牌。
- 报 `could not read Username` → 令牌压根没送到，检查 `passEnv` 与助手的配置。

## 已知限制

- **只在这台 Windows 主机上成立。** 配方入口是 `.cmd`，换到别的系统要重写入口（脚本主体 `orca-vm.mjs` 是跨平台的）。
- **一次只服务一个工作区实例的 profile。** 同一台机器上可以同时跑多个实例（端口与 profile 都分开），但每个实例都会起一个 serve 进程。
- **磁盘是共享的。** 每个实例的 profile 与依赖都占这台机器的盘；环境 doctor 的 `disk.free` 那一项盯的就是它。
- **令牌不在环境变量里时，Git 就没法访问私有库。** 这是设计如此：宁可访问不了，也不把凭据写进磁盘。
- **setup 会改这个仓库的本地 Git 配置**（清空继承来的 helper、只留我们这条、关掉 askpass）。
  好处是凭据来源只有一处、没有令牌时快速失败；代价是这个仓库里 `git push` 不再弹 GUI 问框——
  要推送就先把 `GH_TOKEN` 导出来，或者在这台机器上 `gh auth login` 一次（助手会退回 `gh auth token`）。
- **`.cmd` 的行尾会被本机的 `.git/info/attributes` 改掉。** git 读属性时 `$GIT_DIR/info/attributes` 排在仓库的 `.gitattributes` 后面，
  同一属性以它为准；这台机器的 `info/attributes` 里有 `* text=auto eol=lf`，会把 `scripts/orca-vm/*.cmd` 检出成 LF。
  实测 cmd.exe 照样跑（见上面），所以不改也能用；要跟仓库里存的一样，在 `info/attributes` 里补一行
  `scripts/orca-vm/*.cmd text eol=crlf`（本地文件，不进版本库）。
