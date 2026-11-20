# 用法：在仓库根目录 `. .claude/skills/verify-katanaview/scripts/ab-env.sh`，之后用 $AB、ab_open、ab_facts。
# 找不到浏览器时先设 AGENT_BROWSER_EXECUTABLE_PATH=<chrome 或 headless_shell 的路径>。
AB="node node_modules/agent-browser/bin/agent-browser.js"
VERIFY_OUT="${VERIFY_OUT:-.scratchpad/verify}"
mkdir -p "$VERIFY_OUT"

# 打开开屏页。界面语言跟浏览器语言走：三个变量少一个就是英文界面，按中文名字找的控件全找不到。
ab_open() {
  $AB close >/dev/null 2>&1
  LANGUAGE=zh_CN LANG=zh_CN.UTF-8 LC_ALL=zh_CN.UTF-8 $AB open "${1:-http://localhost:5173/}" | tail -1
  $AB set viewport 1600 900 >/dev/null
  $AB wait 4000 >/dev/null
}

# 用户眼前有什么：主题、屏幕上看得见的按钮数、打开的对话框数、每一格的名字 / 高度 / 头高 / 底部标签条高 / 按钮数 / 是不是空态。
ab_facts() {
  $AB eval "(() => { const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }; const panes = [...document.querySelectorAll('.kc-panel')].map((p) => ({ name: p.getAttribute('aria-label'), height: Math.round(p.getBoundingClientRect().height), header: Math.round(p.querySelector('header')?.getBoundingClientRect().height ?? 0), bottomTabs: Math.round(p.querySelector(':scope > [role=tablist]')?.getBoundingClientRect().height ?? 0), buttons: [...p.querySelectorAll('button')].filter(vis).length, empty: !!p.querySelector('.k-empty, [class*=empty]') })); return JSON.stringify({ theme: document.documentElement.dataset.theme, buttonsOnScreen: [...document.querySelectorAll('button,[role=button],[role=tab],[role=menuitem]')].filter(vis).length, dialogs: [...document.querySelectorAll('[role=dialog]')].map((d) => d.getAttribute('aria-label')), panes }) })()"
}

# 屏幕上某段文字出现了几处（看得见的文本节点）。例：ab_count SIM1USDT
ab_count() {
  $AB eval "(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n = 0, t; while ((t = w.nextNode())) if (t.textContent.includes('$1') && t.parentElement.getClientRects().length) n++; return n })()"
}

# 旅程结束时收集控制台、未捕获异常、网络请求，存进证据目录。用法：ab_logs j1
ab_logs() {
  local f="$VERIFY_OUT/${1:?旅程名}-logs.txt"
  { echo "## console"; $AB console; echo "## errors"; $AB errors; echo "## network requests"; $AB network requests; } > "$f" 2>&1
  echo "$f"
}
