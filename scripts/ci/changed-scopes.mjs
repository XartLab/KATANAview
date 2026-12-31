// SPDX-License-Identifier: AGPL-3.0-only
// PR 改没改界面与受影响工作区包（#1337、#3737）：
// 1. 界面范围（ui=true|false）：没改界面的 PR 跳过浏览器测试；
// 2. 工作区依赖图闭包（packages=...、root=...、scripts=...）：按各子包 package.json 的 workspace:* 边
//    沿反向依赖传递展开受影响的包，供 run-parallel-gates.mjs --changed 与 CI 按图只跑受影响目标。
// 工作区反向依赖闭包算法参考 stencil-hq/tern（MIT License）tools/build/changed-packages.py。
// 用法：git diff --name-only <分叉点> HEAD | node scripts/ci/changed-scopes.mjs
// 读不到改动列表（空输入）按全量与改了界面算：宁可多跑，不漏跑。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO = fileURLToPath(new URL('../../', import.meta.url))

// 反过来列：只有确定不影响浏览器测试与构建的路径才算「没改界面」，其余一律算改了。
// 列「改了界面」的路径容易漏（e2e 入口脚本、测试服务插件散在 scripts/ 下，#1387 审查），漏了就会该跑的不跑。
const NOT_UI = [/^docs\//, /\.md$/, /^\.changes\//, /^\.claude\//, /^design\/katana-console\//, /^LICENSE$/]

// 命中这些全局配置或 CI 基础设施时，保守退回全量包检查。
const GLOBAL_CONFIG_PATTERNS = [
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^tsconfig(?:\.[^/]+)?\.json$/,
  /^vite(?:\.[^/]+)?\.config\.[cm]?[jt]s$/,
  /^\.github\/workflows\/ci\.yml$/,
  /^scripts\/ci\//,
  /^scripts\/run-parallel-gates\.mjs$/,
  /^scripts\/check-workspace-contracts\.mjs$/,
]

export function touchesUi(files) {
  if (files.length === 0) return true
  return files.some((file) => !NOT_UI.some((pattern) => pattern.test(file)))
}

// 扫描各工作区包的 package.json，构建工作区内部 workspace:* 依赖图与反向依赖表。
export function loadWorkspaceGraph(repoRoot = REPO) {
  const packagesDir = join(repoRoot, 'packages')
  const dirs = readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

  const nameToDir = new Map()
  const rawDeps = new Map()
  for (const dir of dirs) {
    const manifestPath = join(packagesDir, dir, 'package.json')
    if (!existsSync(manifestPath)) continue
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (manifest.name) nameToDir.set(manifest.name, dir)
    const edges = []
    for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [depName, spec] of Object.entries(manifest[section] ?? {})) {
        if (typeof spec === 'string' && spec.startsWith('workspace:')) edges.push(depName)
      }
    }
    rawDeps.set(dir, edges)
  }

  const deps = new Map(dirs.map((dir) => [dir, new Set()]))
  const dependents = new Map(dirs.map((dir) => [dir, new Set()]))
  for (const [dir, edges] of rawDeps.entries()) {
    for (const depName of edges) {
      const target = nameToDir.get(depName)
      if (!target || target === dir) continue
      deps.get(dir)?.add(target)
      dependents.get(target)?.add(dir)
    }
  }
  const rootScriptIncludes = new Set()
  const rootTsconfigPath = join(repoRoot, 'tsconfig.json')
  if (existsSync(rootTsconfigPath)) {
    const rootTsconfig = JSON.parse(readFileSync(rootTsconfigPath, 'utf8'))
    for (const entry of rootTsconfig.include ?? []) {
      if (typeof entry === 'string' && entry.startsWith('scripts/')) {
        rootScriptIncludes.add(entry.replaceAll('\\', '/'))
      }
    }
  }
  return { dirs, deps, dependents, rootScriptIncludes }
}

// 根据改动文件列表与工作区依赖图，计算受影响的包集合及是否涉及根应用/脚本 tsconfig。
export function affectedPackages(files, graph) {
  const allResult = () => ({
    all: true,
    packages: [...graph.dirs],
    includeRoot: true,
    includeScripts: true,
  })
  if (files.length === 0) return allResult()

  const affected = new Set()
  let includeRoot = false
  let includeScripts = false
  const dirSet = new Set(graph.dirs)

  for (const rawFile of files) {
    const file = rawFile.replaceAll('\\', '/')
    if (NOT_UI.some((pattern) => pattern.test(file))) continue
    if (GLOBAL_CONFIG_PATTERNS.some((pattern) => pattern.test(file))) return allResult()

    const pkgMatch = /^packages\/([^/]+)\//.exec(file)
    if (pkgMatch) {
      const dir = pkgMatch[1]
      if (!dirSet.has(dir)) return allResult()
      affected.add(dir)
      includeRoot = true
      continue
    }
    if (/^(?:src|e2e|public)\//.test(file) || file === 'index.html') {
      includeRoot = true
      continue
    }
    if (file.startsWith('scripts/')) {
      includeScripts = true
      if (graph.rootScriptIncludes?.has(file)) includeRoot = true
      continue
    }
    return allResult()
  }

  // BFS 沿反向依赖边展开受影响的下游包。
  const queue = [...affected]
  while (queue.length > 0) {
    const current = queue.shift()
    for (const next of graph.dependents.get(current) ?? []) {
      if (!affected.has(next)) {
        affected.add(next)
        queue.push(next)
      }
    }
  }

  return {
    all: false,
    packages: [...affected].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    includeRoot,
    includeScripts,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = readFileSync(0, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const scope = affectedPackages(files, loadWorkspaceGraph())
  console.log(`ui=${touchesUi(files)}`)
  console.log(`packages=${scope.all ? 'all' : scope.packages.join(',')}`)
  console.log(`root=${scope.includeRoot}`)
  console.log(`scripts=${scope.includeScripts}`)
}
