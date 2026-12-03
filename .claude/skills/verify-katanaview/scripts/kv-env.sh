# 用法（在 worktree 根目录，Git Bash）：  . .claude/skills/verify-katanaview/scripts/kv-env.sh
# 之后用 kv_up / kv_doctor / kv_open / kv_click / kv_shot / kv_health / kv_down，浏览器命令直接用 $B。
# 环境变量（都可不设）：
#   KV_PORT  界面端口，默认 5174（服务端口由系统分配）
#   KV_OUT   证据目录，默认 .scratchpad/verify（不进仓库；想放 D: 就设成 D:/tmp/...）
#   KV_RUN   本次运行的数据目录与交接文件，默认 .scratchpad/verify-run（每次 kv_up 重建，所以总是从空数据开始）
#   KV_LIVE  设成 1 保留 dev:all 的默认外部数据源（还会开币安、A 股、Alpaca、宏观，要外网）；默认只留「模拟行情」和 OKX 的路由（不连任何账户）

KV_ROOT="$(git rev-parse --show-toplevel)"
KV_PORT="${KV_PORT:-5174}"
KV_OUT="${KV_OUT:-$KV_ROOT/.scratchpad/verify}"
KV_RUN="${KV_RUN:-$KV_ROOT/.scratchpad/verify-run}"
KV_URL="http://127.0.0.1:$KV_PORT/"
mkdir -p "$KV_OUT"

# gstack /browse 的无头浏览器（没有 Aside 时 /browse 就是用它）。先跑过 /browse 的 setup 才会存在。
B="${B:-$HOME/.claude/skills/gstack/browse/dist/browse}"
[ -x "$B" ] || [ -x "$B.exe" ] || echo "没找到 \$B（$B）：先走 /browse 的 NEEDS_SETUP 流程" >&2

# 提交号：证据里标它。工作区有未提交改动就加 +dirty；PR 里贴图前要先提交、重截一遍，让它指向真提交。
kv_sha() {
  local s; s="$(git -C "$KV_ROOT" rev-parse --short=10 HEAD)"
  [ -n "$(git -C "$KV_ROOT" status --porcelain --untracked-files=no)" ] && s="$s+dirty"
  echo "$s"
}

# 起 dev:all（界面 + 本机服务）。串行：端口被占就报错，不抢别人的实例。
kv_up() {
  if curl -s -o /dev/null "$KV_URL"; then echo "端口 $KV_PORT 已有应答，不是这次起的：换 KV_PORT 或先 kv_doctor" >&2; return 1; fi
  rm -rf "$KV_RUN"; mkdir -p "$KV_RUN/data"; chmod 700 "$KV_RUN"
  local abs; abs="$(cd "$KV_RUN" && { pwd -W 2>/dev/null || pwd; })"
  # Windows：dev-all 用 shell:true 起 `pnpm`，走的是 npm 全局的 pnpm.cmd；这台机器上它指向一个不存在的文件，
  # 起不来（「不是内部或外部命令」）。检测到就在 $KV_RUN/bin 放一个转给 pnpm.mjs 的 pnpm.cmd，只改本次的 PATH。
  if command -v cmd >/dev/null 2>&1 && ! cmd //c "pnpm --version" >/dev/null 2>&1; then
    local mjs; mjs="$(dirname "$(command -v pnpm)")/node_modules/pnpm/bin/pnpm.mjs"
    mkdir -p "$KV_RUN/bin"
    printf '@echo off\r\nnode "%s" %%*\r\n' "$(cygpath -w "$mjs")" > "$KV_RUN/bin/pnpm.cmd"
    export PATH="$KV_RUN/bin:$PATH"
  fi
  local extra=()
  if [ "${KV_LIVE:-}" != "1" ]; then extra=(KATANA_BINANCE=off KATANA_ASHARE=off KATANA_ALPACA=off KATANA_MACRO=off); fi
  ( cd "$KV_ROOT" && env "${extra[@]}" KATANA_SERVICE_ORIGINS="http://127.0.0.1:$KV_PORT" \
      KATANA_SERVICE_HANDOFF="$abs/service.json" KATANA_DATA_DIR="$abs/data" \
      nohup node scripts/dev-all.mjs --port "$KV_PORT" --host 127.0.0.1 > "$KV_RUN/dev.log" 2>&1 & )
  # 就绪 = 服务打印了「地址与 token」且界面端口有应答（只看端口不算，服务可能还没起来）。
  local i
  for i in $(seq 1 60); do
    if grep -q "地址与 token" "$KV_RUN/dev.log" && curl -s -o /dev/null "$KV_URL"; then
      # 记下这次起的两个监听者（界面端口、日志里打印的服务端口）的 PID，Cleanup 只按它们收。
      local sp p; sp="$(grep -oE '本机服务已启动：http://127.0.0.1:[0-9]+' "$KV_RUN/dev.log" | grep -oE '[0-9]+$' | head -1)"
      : > "$KV_RUN/pids"
      for p in "$KV_PORT" "$sp"; do netstat -ano | grep -E "127.0.0.1:$p .*LISTENING" | awk '{print $NF}' | head -1 >> "$KV_RUN/pids"; done
      echo "就绪：$KV_URL，服务端口 $sp，PID $(tr '\n' ' ' < "$KV_RUN/pids")（日志 $KV_RUN/dev.log）"; return 0
    fi
    grep -q "退出了" "$KV_RUN/dev.log" && break
    sleep 2
  done
  echo "没起来，日志末尾：" >&2; tail -15 "$KV_RUN/dev.log" >&2; kv_down; return 1
}

# 只读：这个实例值得继续驱动吗？
kv_doctor() {
  echo "提交：$(kv_sha)    界面：$KV_URL"
  echo "界面 HTTP：$(curl -s -o /dev/null -w '%{http_code}' "$KV_URL")（要 200）"
  echo "端口占用（界面 $KV_PORT）："; netstat -ano 2>/dev/null | grep -E ":$KV_PORT .*LISTENING" || echo "  没人监听"
  grep -E "本机服务已启动|数据源：|地址与 token" "$KV_RUN/dev.log" 2>/dev/null | sed 's/^/  /'
  grep -iE "error|退出了|EADDRINUSE" "$KV_RUN/dev.log" 2>/dev/null | head -5 | sed 's/^/  日志里有：/'
  echo "浏览器：$($B status 2>&1 | tail -1)（没起的话这一问会顺手把它拉起来）"
  echo "当前页：$($B url 2>&1 | tail -1)    语言：$($B js 'navigator.languages.join()' 2>&1 | tail -1)（要 zh-CN，见 kv_open）"
}

# 界面语言跟 navigator.languages 走，无头浏览器默认 en-US，控件名全是英文（Enter workspace…），
# e2e 里抄来的中文名就找不到。应用监听 languagechange，所以覆盖后发一次事件；整页重载（$B goto / reload）会丢，重载后再 kv_lang。
kv_lang() {
  $B js "(()=>{Object.defineProperty(navigator,'languages',{get:()=>['zh-CN','zh'],configurable:true});window.dispatchEvent(new Event('languagechange'));return navigator.languages.join()})()" | tail -1
}
# 打开开屏页 → 切中文 → 进工作台。
kv_open() {
  $B viewport 1600x900 >/dev/null
  $B goto "$KV_URL" >/dev/null
  sleep 4; kv_lang >/dev/null; sleep 1
  kv_click button "进入工作台" && sleep 2
  echo "地址：$($B url | tail -1)"
}

# 按「角色 + 名字子串」点第一个匹配的控件。例：kv_click button 新建 ；第三个参数是 CSS 范围，例 "[role=dialog]"。
# 名字是 snapshot 里看到的无障碍名（≈ e2e 里 getByRole 的 name）。找不到返回 1 并打印这一屏的候选。
kv_ref() {
  local scope=(); [ -n "$3" ] && scope=(-s "$3")
  $B snapshot -i -c "${scope[@]}" | grep -m1 -oE "@[ec][0-9]+ \[$1\] \"[^\"]*$2[^\"]*\"" | grep -oE "^@[ec][0-9]+"
}
kv_click() {
  local ref; ref="$(kv_ref "$1" "$2" "$3")"
  if [ -z "$ref" ]; then echo "找不到 [$1] \"$2\"${3:+ 在 $3 里}；这一屏有：" >&2; $B snapshot -i -c ${3:+-s "$3"} | grep -E "^\s*@e" | head -25 >&2; return 1; fi
  $B click "$ref" >/dev/null && echo "点了 $ref [$1] $2"
}

# 截图：文件名带提交号，页面左下角临时盖一条「提交号 · 时间」（截完去掉），图自己就带证据。用法：kv_shot j2-02-after-pick
kv_shot() {
  local sha; sha="$(kv_sha)"
  local f="$KV_OUT/$1@${sha/+/-}.png"
  $B js "(()=>{const d=document.createElement('div');d.id='kv-sha';d.textContent='$sha · $(date '+%F %H:%M')';d.style.cssText='position:fixed;left:6px;bottom:4px;z-index:2147483647;font:11px monospace;color:#fff;background:#000c;padding:1px 6px;pointer-events:none';document.body.appendChild(d)})()" >/dev/null
  $B screenshot --viewport "$f" | tail -1
  $B js "document.getElementById('kv-sha')?.remove()" >/dev/null
}

# 一屏的健康账：控制台错误/警告、非 2xx 的请求、页面上的对话框 / 面板 / 提示条。每个旅程结束时跑一次，输出存进证据目录。
# 先 $B console --clear 与 $B network --clear 再开始走，这里看到的才只属于这次旅程。
kv_health() {
  local sha; sha="$(kv_sha)"
  local f="$KV_OUT/${1:-health}@${sha/+/-}.txt"
  {
    echo "## console（error/warning）"; $B console --errors | grep -v "UNTRUSTED"
    echo "## network 非 200/204/304（pending 的另看是不是长连接）"; $B network | grep -vE "→ (200|204|304)" | head -40
    echo "## 屏幕上的对话框 / 面板 / 提示条"
    $B js "JSON.stringify({dialogs:[...document.querySelectorAll('[role=dialog]')].map(d=>d.getAttribute('aria-label')),panes:[...document.querySelectorAll('.kc-panel')].map(p=>p.getAttribute('aria-label')),toasts:[...document.querySelectorAll('.kc-toast-title')].map(t=>t.textContent)})"
  } | tee "$f"
  echo "已存：$f"
}

# 收尾：只关本次 kv_up 起的那一棵进程树（按记录的 PID；再按端口确认已放开），再停浏览器。
kv_down() {
  # kv_up 记下的是端口监听者的 Windows PID（Git Bash 的 $! 在 subshell 退出后查不到，不可靠）；父进程 dev-all 在子进程退出后自己收尾。
  if [ -f "$KV_RUN/pids" ]; then
    local p; for p in $(cat "$KV_RUN/pids"); do taskkill //PID "$p" //T //F >/dev/null 2>&1; done
  fi
  sleep 3
  if netstat -ano 2>/dev/null | grep -qE ":$KV_PORT .*LISTENING"; then
    echo "端口 $KV_PORT 还有人监听（不按进程名杀，请人工确认是不是本次的）：" >&2
    netstat -ano | grep -E ":$KV_PORT .*LISTENING" >&2; return 1
  fi
  $B stop >/dev/null 2>&1
  echo "已停：界面端口 $KV_PORT 已放开，浏览器已关；证据留在 $KV_OUT，运行目录 $KV_RUN 保留（含 dev.log）"
}

# 点屏幕上「文字恰好是这段」的那一行（快速换品种、搜索结果这种没有按钮角色、只有 cursor:pointer 的行）。
# 先在页面里给它挂 data-kv-hit，再用浏览器的真实点击（el.click() 是合成事件，弹层的关闭逻辑可能不走，结果会和真点不同）。
# 用法：kv_click_text SIM2 "[role=dialog]"。范围默认整页；多处匹配取第一个看得见的，并打印匹配了几处。
kv_click_text() {
  local r
  r="$($B js "(()=>{document.querySelectorAll('[data-kv-hit]').forEach(e=>e.removeAttribute('data-kv-hit'));const root=document.querySelector('${2:-body}');const hits=[...root.querySelectorAll('*')].filter(e=>e.children.length===0&&e.textContent.trim()==='$1'&&e.getClientRects().length);if(!hits.length)return 'NOT_FOUND';let t=hits[0];while(t.parentElement&&getComputedStyle(t).cursor!=='pointer')t=t.parentElement;t.setAttribute('data-kv-hit','1');return hits.length+' match(es)'})()" | tail -1)"
  if [ "$r" = NOT_FOUND ]; then echo "找不到文字 $1" >&2; return 1; fi
  $B click "[data-kv-hit]" >/dev/null && echo "点了文字 $1（$r）"
}
