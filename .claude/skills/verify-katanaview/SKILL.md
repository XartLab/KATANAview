---
name: verify-katanaview
description: "在真实浏览器里启动并驱动 KATANAview 工作台（Vite 开发服务器 + 本机服务，模拟行情），像用户一样点自己改的功能，并产出贴 PR 的「操作后截图 + commit SHA」与控制台/网络错误记录。改了界面要自己点一遍、要复现界面问题、要看报错是否友好、或要盘点哪里该减该修时用。"
---

# 验证 KATANAview 工作台

给第一次碰这个仓库、正在改界面的代理。目标是维护者的那条规矩：**GUI 改动由作者在真实浏览器里亲手点自己的功能，PR 里贴操作之后的截图并标 commit SHA**
（AGENTS.md「独立审」、`docs/contributing/testing.md#改了界面自己点一遍贴截图`）。这份技能负责起得来、点得到、证据收得全；点什么、看什么算对，由你按下面「像用户一样测」自己判断。

表面：浏览器里的工作台（`#/w/…`）。桌面壳、扩展包、图表包的像素断言不在这里（图表包见 `packages/chart/docs/contributing/testing.md`）。
驱动：gstack `/browse`（Skill 工具，名字 `browse`）。这台宿主没有 Aside 时 `/browse` 用它自己的无头 Chromium，命令是 `$B …`；下面的脚本都按 `$B` 写。禁止 `mcp__claude-in-chrome__*`。
仓库自带的 agent-browser 也能用（`docs/contributing/testing.md`「浏览器里验证用什么」），但本技能的命令和脚本不依赖它。

## 回归归谁，这份技能不替代它们

- **样子变没变**：pixelgate 视觉基线（试点 #2130）。这个仓库目前没有 pixelgate 的 package script 或配置（只有 `happo.config.ts` 的试用），所以这里没有可跑的命令；有了再补，别在报告里写「pixelgate 过了」。
- **流程走不走得通**：10 条冒烟 spec，`pnpm test:e2e`（`E2E_DEV=1` 连开发服务器只跑一条）：`e2e/connect-from-empty.spec.ts`、`e2e/settings-window.spec.ts`、`e2e/journeys/` 下的 `j01 j02 j03 j04 j05 j08 j09 j12`。它们只断言用户看得见的东西，选择器就是本技能 `kv_click` 用的角色加名字，抄它们最稳。
- **你改的这个功能真的能用**：只有你自己点。冒烟集不会替你点新功能，截图也不会被拿来比对，它是「点过」的证明。

## Launch

```bash
pnpm install --frozen-lockfile              # 新 worktree 才要（本机实测约 5 分钟）
. .claude/skills/verify-katanaview/scripts/kv-env.sh
export KV_OUT=D:/tmp/<本次>/evidence KV_RUN=D:/tmp/<本次>/run   # 可选：Windows 上把证据和运行目录放 D:，默认在仓库的 .scratchpad/ 下
kv_up                                        # 起 dev:all（界面 + 本机服务），默认端口 5174
kv_open                                      # 浏览器打开开屏页、切中文、进工作台
```

`kv_up` 做的事：删掉并重建 `$KV_RUN`（所以总是从空数据开始，没有上次的连接和模拟账户）；只开「模拟行情」（币安、A 股、Alpaca、宏观 `off`；OKX 保持 dev:all 的默认，否则服务没有 `/connections` 路由，打开连接管理时控制台会冒 404；要全部外部公开行情设 `KV_LIVE=1`）；
界面端口是 `KV_PORT`（默认 5174），服务端口系统分配。**就绪信号**：`$KV_RUN/dev.log` 里有 `地址与 token 写在 …` 且界面 HTTP 200，`kv_up` 返回 0 并打印两个监听 PID（存进 `$KV_RUN/pids`，Cleanup 只按它们收）。
就绪以后 `kv_open` 返回的地址要是 `…/#/w/tab-1`；开屏页头几秒 `$B snapshot -i` 是空的，`kv_open` 已经等过。

Windows 上 `pnpm dev:all` 直接起可能失败：`scripts/dev-processes.mjs` 用 `shell: true` 起 `pnpm`，走 npm 全局的 `pnpm.cmd`，这台宿主上它指向不存在的 `…\node_modules\pnpm\pnpm`，两个子进程都报「不是内部或外部命令」后 dev-all 退出（退出码 1）。`kv_up` 检测到 `cmd /c pnpm --version` 失败时，在 `$KV_RUN/bin` 放一个转给 `pnpm.mjs` 的 `pnpm.cmd` 并只改本次 PATH；宿主本身不动。

一次只起一个实例（宿主内存紧，见 Cleanup）。端口已有应答时 `kv_up` 直接报错，不会去抢别人的服务。

## Doctor

出现意外先跑，只读：

```bash
kv_doctor
```

它回答「这个实例值得继续驱动吗」：提交号（带 `+dirty` 表示有未提交改动）、界面 HTTP 要 200、谁在监听界面端口、`dev.log` 里的服务启动行与报错、浏览器守护进程状态、当前页和 `navigator.languages`。
语言不是 `zh-CN` 就先 `kv_lang`，不然控件名全是英文，下面所有中文名都找不到。

## Drive

- **按角色加名字点**：`kv_click button "新建"`，第三个参数限定范围：`kv_click button "添加" "[role=dialog]"`。名字是 snapshot 里的无障碍名（子串匹配），和 e2e 里 `getByRole('button', { name })` 一一对应。找不到时它会打印这一屏的候选。
- **没有按钮角色的行**（搜索结果、快速换品种里的行，只有 `cursor:pointer`）：`kv_click_text SIM2 "[role=dialog]"`，内部给元素挂 `data-kv-hit` 再用浏览器真实点击。不要用 `el.click()`，合成事件不走指针事件，弹层的关闭逻辑可能和真点不同。
- **打字、按键**：`$B type "SIM1"`、`$B press Enter`。键盘路径和鼠标路径要分开各走一遍，结果可能不同（见 [选品种](features/pick-symbol.md) 的 Gotchas）。
- **读状态**：`$B snapshot -i -c`（交互元素）、`$B snapshot -i -c -s "[role=dialog]"`（只看对话框）、`$B js "<表达式>"`（例：`document.querySelectorAll('[role=dialog]').length`）。导航或重建整格以后 `@e` 引用全部失效，重新 snapshot。
- **等界面**：`sleep 1`～`sleep 3` 之后再读，不凭上一步的输出推断；也可以 `$B wait <选择器>`。
- **整页重载会丢中文**：`$B goto` / `$B reload` 之后再 `kv_lang`。工作区内的 hash 路由跳转不丢。
- 选择器优先级：ARIA 角色与名字 > `aria-label`（面板是 `.kc-panel[aria-label]`）> `data-testid` > CSS 类。不用坐标和 tab 次序。

### 像用户一样测：每个功能过一遍这张清单

- **看着对不对**：对话框、菜单、空态有没有被截断、重叠、错位；文字是不是完整的中文；加载中和空态有没有说明；图表有没有画出来（读屏摘要或截图，不是只看元素在不在）。
- **顺不顺**：几步能走到；有没有多余的步骤或必须猜的地方；焦点落在哪；Esc、Enter、点外面能不能关；鼠标路径和键盘路径结果一不一样；操作后有没有反馈（提示条、状态变化）。
- **真能用**：做完的结果要从第二个地方读回来（下单看订单表和仓位、加连接看顶栏计数、选品种看三个联动面板的名字）；刷新或重开以后还在不在。
- **报错友好吗**：故意走一条会失败的路（空输入、没有匹配、没有账户时点下单、断开连接后操作），读它说了什么：是不是人话、说没说下一步、有没有裸异常或英文栈。
- **控制台和网络**：旅程开始前 `$B console --clear; $B network --clear`，结束时 `kv_health <旅程名>`；任何 error / warning、非 2xx 请求、未处理异常都要写进报告，原样摘录。

## Evidence

**目录**：`$KV_OUT`（默认 `.scratchpad/verify/`，不进仓库）。文件名带提交号：`<旅程>-<序号>-<名字>@<sha>.png`。

**操作后截图 + SHA（贴 PR 的那种）**：

1. 先把要验证的改动提交成一个提交（至少本地提交；要贴进 PR 的图，SHA 必须是 PR 里最终会有的那个提交，推送后再核对一次 `git rev-parse HEAD`）。工作区有未提交改动时 `kv_sha` 会带 `+dirty`，这种图只当走查记录，不贴 PR。
2. 走到「功能被操作之后」的状态：菜单开着、对话框里填了值、品种换成了新的、报错提示出来了。只截首页或没动过的界面不算（规矩原文）。
3. `kv_shot j2-02-after-pick`：先在页面左下角临时盖一条 `<sha> · <时间>`，截 1600×900 视口，再把这条去掉。SHA 同时在文件名和图里，图被转发也带着出处。
4. 把几张图贴进 PR，正文写：改了什么功能、每张图对应哪一步操作、截图的 commit SHA。截完又改了代码就重新点、重新截。

**控制台 / 网络**：`kv_health <旅程名>` 把 console 的 error/warning、非 200/204/304 的请求（`pending` 的长连接另看）、当前对话框 / 面板 / 提示条存成 `$KV_OUT/<旅程名>@<sha>.txt`，同时打印。只贴有问题的行进 PR，`[]` 或「没有」也要在报告里写一句。
`$B console` 看全部消息，`$B network` 看全部请求，`$B dialog` 看 alert/confirm。

**副作用**：改数据的动作（下单、开账户、加连接）从第二个地方再读一次，写进报告。

走不到的路径照实写：试了什么命令、缺什么前置条件；不拿别的入口顶替。

## Cleanup

```bash
kv_down
```

只按 `$KV_RUN/pids` 里记的两个监听 PID 结束本次起的进程树（`taskkill /T /F`，dev-all 在子进程退出后自己收尾），再确认界面端口已放开、停掉 `$B` 守护进程。端口还有人监听时返回 1 并列出占用者，**不按进程名杀**，由你确认是不是本次的。
下过模拟单要先平掉（见 [下单](features/place-order.md)）。证据目录和 `$KV_RUN/dev.log` 保留；模拟盘账户、连接都在 `$KV_RUN/data` 里，下次 `kv_up` 会重建，不用手清。

## Helpers

`scripts/kv-env.sh`（`source` 之后可用）：`kv_up`、`kv_doctor`、`kv_lang`、`kv_open`、`kv_click`、`kv_click_text`、`kv_ref`、`kv_shot`、`kv_health`、`kv_sha`、`kv_down`。脚本头部注释写了环境变量。
`scripts/ab-env.sh`：agent-browser 的旧写法（`$AB`、`ab_open`、`ab_facts`、`ab_count`），没有 gstack `/browse` 的宿主与还没改成 `$B` 的几份功能地图用它。
需要 Git Bash、`curl`、`netstat`、`taskkill`（Windows）。`$B` 默认指向 `~/.claude/skills/gstack/browse/dist/browse`，先走一遍 `/browse` 的 `NEEDS_SETUP` 流程装好。

## 功能地图

[features/README.md](features/README.md)：首次打开与连接、选品种、格子与面板、下单、设置与外观。改了功能的入口或路径时，同一个 PR 里改地图（维护方法见 `maintain-verification-skill`）。

## 报告怎么写

每条旅程一段：用户想做什么 → 走了几步、每步看到什么 → 卡在哪 / 多余的是什么 → 控制台与网络 → 建议（先减后加）。数字和原文都来自命令输出，没走完的标「未走完」。
