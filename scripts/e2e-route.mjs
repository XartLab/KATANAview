// SPDX-License-Identifier: AGPL-3.0-only
// pnpm test:e2e 的参数分派（#1074）：命令行参数 → 图表包、面板两套 Playwright 配置各自的参数。纯函数，单测在 e2e-route.test.ts。
// 规则：
// - 指向 spec 文件或目录的路径参数（以 `e2e/` 或 `packages/chart/` 开头，可带 `./`，可带 `:行号`）按归属只给对应那一套：
//   `e2e/…` 属于面板；`packages/chart/…` 属于图表包，并改写成相对 `packages/chart` 的（Playwright 在那个目录里跑）。
// - 两边的路径都有，各跑各的；没有路径参数，两套都跑，参数原样（CI 的 --shard 靠这条）。
// - 其余参数（--shard、--grep、--workers、--update-snapshots……）照旧交给要跑的每一套。
// - 路径只认上面两个前缀的写法；`--grep e2e/x` 这种空格分开的选项值也会被当成路径，要这样写请用 `--grep=e2e/x`。
const CHART_PREFIX = 'packages/chart/'
const PANEL_PREFIX = 'e2e/'

/** 参数是不是指向某一套的路径：返回 { suite, arg }（arg 是交给那一套的写法），不是路径返回 null。 */
function classify(arg) {
  if (arg.startsWith('-')) return null
  const path = arg.replaceAll('\\', '/').replace(/^(\.\/)+/, '')
  if (path === 'packages/chart') return { suite: 'chart', arg: null }
  if (path.startsWith(CHART_PREFIX)) return { suite: 'chart', arg: path.slice(CHART_PREFIX.length) || null }
  if (path === 'e2e' || path.startsWith(PANEL_PREFIX)) return { suite: 'panel', arg: path }
  return null
}

/**
 * @param {string[]} args pnpm test:e2e 收到的参数
 * @returns {{ chart: string[] | null, panel: string[] | null }} 每套配置要跑时的参数；null 表示这次不跑那一套
 */
export function routeE2eArgs(args) {
  const chart = []
  const panel = []
  let chartPaths = 0
  let panelPaths = 0
  for (const arg of args) {
    const hit = classify(arg)
    if (!hit) {
      chart.push(arg)
      panel.push(arg)
    } else if (hit.suite === 'chart') {
      chartPaths += 1
      if (hit.arg !== null) chart.push(hit.arg)
    } else {
      panelPaths += 1
      panel.push(hit.arg)
    }
  }
  if (chartPaths === 0 && panelPaths === 0) return { chart: args, panel: args }
  return { chart: chartPaths > 0 ? chart : null, panel: panelPaths > 0 ? panel : null }
}
