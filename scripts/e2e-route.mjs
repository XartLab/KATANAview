// SPDX-License-Identifier: AGPL-3.0-only
// pnpm test:e2e 的参数分派（#1074、#1171、#3737）：命令行参数 → 图表包、面板组、整个应用组各自的参数。纯函数，单测在 e2e-route.test.ts。
// 面板的两组（同一份 playwright.config.ts，E2E_GROUP 选组）按 e2e/app-specs.ts 的名单分：路径属于整个应用组的只给 app，其余给 panel；
// 混合 spec（里面有面板测试台 describe 的）与整个 e2e 目录两组都给。
// 规则：
// - 指向 spec 文件或目录的路径参数（以 `e2e/` 或 `packages/chart/` 开头，可带 `./`，可带 `:行号`）按归属只给对应那一套：
//   `e2e/…` 属于面板的两组之一（见上）；`packages/chart/…` 属于图表包，并改写成相对 `packages/chart` 的（Playwright 在那个目录里跑）。
// - 两边的路径都有，各跑各的；没有路径参数，两套都跑，参数原样（CI 的 --shard 靠这条）。
// - 无路径参数且带 --shard=i/n 时，scripts/e2e.mjs 可用 balanceSuiteArgs 按轮询取模分片，把 journeys 目录的长用例均匀打散到各分片。
// - 其余参数（--shard、--grep、--workers……）照旧交给要跑的每一套。
// - 路径只认上面两个前缀的写法；`--grep e2e/x` 这种空格分开的选项值也会被当成路径，要这样写请用 `--grep=e2e/x`。
import { APP_SPECS, MIXED_SPECS, inAppSpecs } from '../e2e/app-specs.ts'

const CHART_PREFIX = 'packages/chart/'
const PANEL_PREFIX = 'e2e/'

// `e2e/…` 路径属于面板的哪几组（相对 e2e/，去掉 :行号）。
function panelGroups(path) {
  const rel = path.slice(PANEL_PREFIX.length).replace(/:\d+(:\d+)?$/, '')
  if (rel === '' || rel === '/' || MIXED_SPECS.includes(rel)) return ['panel', 'app']
  if (inAppSpecs(rel)) return ['app']
  // 目录（可不带结尾斜杠）：整个落在名单的目录里只给 app；名单里有项落在它下面（或它就是 e2e/ 本身）两组都给
  const dir = rel.endsWith('/') ? rel : `${rel}/`
  if (inAppSpecs(dir)) return ['app']
  const below = APP_SPECS.filter((entry) => entry.startsWith(dir))
  if (below.length === 0) return ['panel']
  return ['panel', 'app']
}

// 参数是不是指向某一套的路径：返回 { suite, arg }（arg 是交给那一套的写法），不是路径返回 null。
function classify(arg) {
  if (arg.startsWith('-')) return null
  const path = arg.replaceAll('\\', '/').replace(/^(\.\/)+/, '')
  if (path === 'packages/chart') return { suite: 'chart', arg: null }
  if (path.startsWith(CHART_PREFIX)) return { suite: 'chart', arg: path.slice(CHART_PREFIX.length) || null }
  if (path === 'e2e' || path.startsWith(PANEL_PREFIX)) return { suite: 'panel', arg: path }
  return null
}

// 命令行参数中是否包含显式 spec/目录路径参数。
export function hasExplicitE2ePaths(args) {
  return args.some((arg) => classify(arg) !== null)
}

// 解析 Playwright 的 --shard=i/n 或 --shard i/n 参数，并返回剥离后的剩余参数。
export function parseShardFlag(args) {
  const rest = []
  let shard = null
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    let raw = null
    if (arg.startsWith('--shard=')) {
      raw = arg.slice('--shard='.length)
    } else if (arg === '--shard' && i + 1 < args.length) {
      raw = args[i + 1]
      i += 1
    }
    if (raw !== null) {
      const match = /^(\d+)\/(\d+)$/.exec(raw)
      if (match) {
        const index = Number(match[1])
        const total = Number(match[2])
        if (index >= 1 && total >= 1 && index <= total) {
          shard = { index, total }
          continue
        }
      }
      // 非法格式原样留给 Playwright 报错。
      if (arg === '--shard') rest.push(arg, raw)
      else rest.push(arg)
      continue
    }
    rest.push(arg)
  }
  return shard ? { ...shard, rest } : null
}

// 按字典序排序后做轮询取模分片（i % total === index - 1）：
// 保证各分片互不相交、并集 100% 覆盖全部 spec，同时将连续命名的慢目录均匀打散到各分片。
export function pickShardSpecs(specs, index, total) {
  const sorted = [...specs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return sorted.filter((_, i) => i % total === index - 1)
}

// 无显式路径且带有效 --shard=i/n 时，用轮询选出的 spec 列表替换 --shard 参数；该分片无 spec 时返回 null（跳过空套件）。
export function balanceSuiteArgs(args, specs, hasExplicitPaths) {
  if (args === null || hasExplicitPaths) return args
  const parsed = parseShardFlag(args)
  if (!parsed) return args
  const picked = pickShardSpecs(specs, parsed.index, parsed.total)
  if (picked.length === 0) return null
  return [...parsed.rest, ...picked]
}

export function routeE2eArgs(args) {
  const chart = []
  const panel = []
  const app = []
  let chartPaths = 0
  let panelPaths = 0
  let panelOnly = 0
  let appOnly = 0
  for (const arg of args) {
    const hit = classify(arg)
    if (!hit) {
      chart.push(arg)
      panel.push(arg)
      app.push(arg)
    } else if (hit.suite === 'chart') {
      chartPaths += 1
      if (hit.arg !== null) chart.push(hit.arg)
    } else {
      panelPaths += 1
      const groups = panelGroups(hit.arg)
      if (groups.includes('panel')) {
        panel.push(hit.arg)
        panelOnly += 1
      }
      if (groups.includes('app')) {
        app.push(hit.arg)
        appOnly += 1
      }
    }
  }
  if (chartPaths === 0 && panelPaths === 0) return { chart: args, panel: args, app: args }
  return {
    chart: chartPaths > 0 ? chart : null,
    panel: panelOnly > 0 ? panel : null,
    app: appOnly > 0 ? app : null,
  }
}
