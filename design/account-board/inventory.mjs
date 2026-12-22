// SPDX-License-Identifier: AGPL-3.0-only
// 在仓库里运行 node design/account-board/inventory.mjs。分析已安装版的声明和实际发布的 JS，不读图库或文档站。
// 静态可达指生产入口能沿值引用走到，不表示当前账号、布局或市场一定能看到该组件。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

// 仓库顶层的 TypeScript 7 原生包不再提供 JS 编译器 API。使用锁文件中已有的 TS 6 编译器。
const ts = createRequire(import.meta.resolve('tla-ts'))('@typescript/typescript6')

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const kit = '@katana-ui/react'
const dir = resolve(root, 'node_modules', kit)
const pkg = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'))
const entries = Object.entries(pkg.exports)
  .filter(([, entry]) => entry.types && entry.default)
  .map(([key, entry]) => ({
    name: kit + key.slice(1),
    types: resolve(dir, entry.types),
    js: resolve(dir, entry.default),
  }))
const source = (file) => relative(root, file.fileName).replaceAll('\\', '/')
const options = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  strict: true,
  skipLibCheck: true,
  types: [],
}

// 应用查声明（包括 JSX 的类型），库内引用查同版编译产物。后者禁用 .d.ts 重定向，否则查不到组件函数体。
function analyze(files, js = false) {
  const opts = js ? { ...options, allowJs: true, noLib: true, maxNodeModuleJsDepth: Number.MAX_SAFE_INTEGER } : options
  const host = ts.createCompilerHost(opts)
  if (js) {
    const exists = host.fileExists
    host.fileExists = (file) =>
      file.endsWith('.js') && file.replaceAll('\\', '/').includes('/@katana-ui/react/lib/') && exists(file)
  }
  const program = ts.createProgram(files, opts, host)
  const check = program.getTypeChecker()
  const actual = (s) => (s?.flags & ts.SymbolFlags.Alias ? check.getAliasedSymbol(s) : s)
  const at = (node) => actual(check.getSymbolAtLocation(node))
  const exportsOf = (symbol) => check.getExportsOfModule(symbol).map((exp) => [exp.name, actual(exp)])
  const api = new Map()
  for (const entry of entries) {
    const file = program.getSourceFile(js ? entry.js : entry.types)
    for (const [name, symbol] of exportsOf(at(file))) {
      if (!(symbol.flags & ts.SymbolFlags.Value)) continue
      const prior = api.get(name)
      if (prior && prior.symbol !== symbol) throw new Error('不同声明共用导出名 ' + name)
      if (!prior) api.set(name, { symbol, entries: [] })
      api.get(name).entries.push(entry.name)
    }
  }

  // 按声明建图而非按文件计数。一个文件导出多个组件时，只沿被引用的声明走。
  const edges = new Map()
  const sites = new Map()
  const roots = new Set()
  function link(owner, target) {
    if (!target || target === owner) return
    if (!edges.has(owner)) edges.set(owner, new Set())
    edges.get(owner).add(target)
  }
  function visit(node, owner) {
    if (
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isTypeNode(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node)
    )
      return
    const add = (s) => {
      if (s?.flags & ts.SymbolFlags.Value) link(owner, s)
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const module = at(node.arguments[0])
      if (module) {
        if (module.valueDeclaration && ts.isSourceFile(module.valueDeclaration)) {
          link(owner, module.valueDeclaration)
        }
        // 工作台 lazyBody(() => import('./Body'), 'Body') 按导出名加载面板。
        const parent = node.parent.parent
        const named =
          ts.isCallExpression(parent) &&
          ts.isIdentifier(parent.expression) &&
          parent.expression.text === 'lazyBody' &&
          parent.arguments[1]
        for (const [name, value] of exportsOf(module)) {
          if (!named || !ts.isStringLiteral(named) || named.text === name) add(value)
        }
      }
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const key = node.propertyName ?? node.name
      if (ts.isIdentifier(key)) add(actual(check.getTypeAtLocation(node.parent).getProperty(key.text)))
    }
    if (ts.isShorthandPropertyAssignment(node)) add(actual(check.getShorthandAssignmentValueSymbol(node)))
    if (ts.isIdentifier(node)) add(at(node))
    if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression))
      add(at(node.argumentExpression))
    ts.forEachChild(node, (child) => visit(child, owner))
  }
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile) continue
    const path = source(file)
    if (
      !js &&
      (!path.startsWith('src/') ||
        /(?:[.-](?:test|spec|stories)[.-]|\/(?:__tests__|__fixtures__|tests?|fixtures|specs|testing)\/|\/test-)/.test(
          path,
        ))
    )
      continue
    if (js && !file.fileName.replaceAll('\\', '/').includes('/@katana-ui/react/lib/')) continue
    if (!js && files.includes(resolve(file.fileName))) roots.add(file)
    for (const statement of file.statements) {
      // 只把运行时模块设为可达，不能把 import type 带进图的文件当成入口。
      if (
        !js &&
        (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
        statement.moduleSpecifier &&
        !statement.isTypeOnly &&
        !statement.importClause?.isTypeOnly
      ) {
        const target = at(statement.moduleSpecifier)?.valueDeclaration
        if (target && ts.isSourceFile(target)) {
          link(file, target)
        }
      }
      const declarations = ts.isVariableStatement(statement) ? statement.declarationList.declarations : [statement]
      for (const node of declarations) {
        const owner = node.name && ts.isIdentifier(node.name) ? at(node.name) : file
        sites.set(owner, path)
        visit(node, owner)
      }
    }
  }
  return { api, roots, edges, sites, check }
}

function reachable(graph, roots) {
  const seen = new Set(roots)
  for (const current of seen) {
    for (const next of graph.edges.get(current) ?? []) seen.add(next)
  }
  return seen
}

const app = analyze([
  ...readdirSync(resolve(root, 'src'))
    .filter((name) => name === 'main.tsx' || name.endsWith('-worker.ts'))
    .map((name) => resolve(root, 'src', name)),
  ...entries.map((entry) => entry.types),
])
const lib = analyze(
  entries.map((entry) => entry.js),
  true,
)
const active = reachable(app, app.roots)
const usedInLibrary = reachable(
  lib,
  [...app.api]
    .filter(([, value]) => active.has(value.symbol))
    .map(([name]) => lib.api.get(name)?.symbol)
    .filter(Boolean),
)
const callers = new Map()
for (const owner of active) {
  for (const target of app.edges.get(owner) ?? []) {
    if (!callers.has(target)) callers.set(target, new Set())
    callers.get(target).add(owner)
  }
}
// 通过 src/ui 的包装函数和转发变量反查调用文件，跳过无人调用的适配器。
function usesOf(target) {
  const paths = new Set()
  const seen = new Set([target])
  for (const current of seen) {
    for (const owner of callers.get(current) ?? []) {
      const path = app.sites.get(owner)
      paths.add(path)
      if (path.startsWith('src/ui/')) seen.add(owner)
    }
  }
  return [...paths].sort()
}

// 0.8.0 的 JSX 组件都是大写开头、返回 React 元素的可调用值。有些上下文在 React 19 类型里也可调用，单独排除。
function component(name, symbol) {
  if (!/^[A-Z]/.test(name) || !symbol.valueDeclaration) return false
  const type = app.check.getTypeOfSymbolAtLocation(symbol, symbol.valueDeclaration)
  if (type.symbol?.name === 'Context') return false
  return type
    .getCallSignatures()
    .some((sig) => /\b(?:Element|ReactNode|ReactElement)\b/.test(app.check.typeToString(sig.getReturnType())))
}
const inventory = []
for (const [name, item] of app.api) {
  if (!component(name, item.symbol)) continue
  const implementation = lib.api.get(name)
  if (!implementation) throw new Error('发布包缺少声明对应的实现 ' + name)
  const uses = usesOf(item.symbol)
  inventory.push({
    name,
    entry: item.entries[0],
    entries: item.entries,
    uses,
    indirect: !uses.length && usedInLibrary.has(implementation.symbol),
  })
}
inventory.sort((a, b) => a.name.localeCompare(b.name, 'en'))
console.log({
  version: pkg.version,
  entries: entries.length,
  files: new Set(app.sites.values()).size,
  lib: new Set(lib.sites.values()).size,
  exports: inventory.reduce((sum, row) => sum + row.entries.length, 0),
  total: inventory.length,
  direct: inventory.filter((i) => i.uses.length).length,
  indirect: inventory.filter((i) => i.indirect).length,
  unused: inventory.filter((i) => !i.uses.length && !i.indirect).length,
})

// 对照 0.8.0 各组件公开 props 与下列生产文件（2026-12-22）。只标出重合部分，不能据此删掉面板逻辑。
const replacements = [
  [
    'OrderBook',
    'src/panels/order-book/OrderBookBody.tsx',
    '普通盘口的分档与累计量可复用。现有面板还要合并多场所报价，切换 Delta 和 DOM 时保留订阅与历史。',
  ],
  [
    'DepthChart',
    'src/panels/depth-chart/DepthChartBody.tsx',
    '可显示买卖累计曲线。现有深度订阅、绘制和悬停读数由绘图 Worker 协作完成，需要先衔接盘口快照。',
  ],
  [
    'TradeTape',
    'src/panels/tape/TapeBody.tsx',
    '可显示逐笔成交和大单。工作台用 Worker 收成交并绘制行，还要保留列配置、成交速率、冻结和清空。',
  ],
  [
    'OrderTicket',
    'src/panels/order-ticket/OrderTicketBody.tsx',
    '库版表单只支持限价和市价。工作台还需计划委托、有效期、交易锁、网关预检和按金额确认。',
  ],
  [
    'Watchlist',
    'src/panels/watchlist/WatchlistTable.tsx',
    '可显示基础报价和排序。工作台还要支持分组折叠、跨组拖放、多选菜单、键盘调序和图表联动。',
  ],
  [
    'TickerTape',
    'src/panels/ticker-tape/TickerTapeBody.tsx',
    '可复用横向行情条。取自选列表、订阅已连接的数据源、点击后派发联动换股仍由面板负责。',
  ],
  [
    'ReplayTransport',
    'src/panels/chart/replay/ReplayBar.tsx',
    '可复用播放、步进和倍速控件。图上选起点、回放模板、跨图表周期及按 K 线估算提示仍由工作台管理。',
  ],
  [
    'MiniChart',
    'src/ui/MiniIntraday.tsx',
    '库版支持时段、时间域和昨收基线。现有小图接收算好的 SVG 坐标，需从上游传原始时间和价格并保留对称纵轴。',
  ],
  [
    'SymbolSearch',
    'src/shell/menus/SymbolSearch.tsx',
    '可复用检索与选择。工作台要按资产展开各交易所合约，并保留账户收藏、已存视图和已连接数据源筛选。',
  ],
  [
    'SymbolNote',
    'src/panels/kit/symbol/SymbolNoteDialog.tsx',
    '笔记编辑可复用。面板还要按代码与场所读写个人偏好，支持清空后删除，并从自选和图例打开。',
  ],
  [
    'PanelTabs',
    'src/workspace/pane/PaneFrame.tsx',
    '可复用格子里的标签切换、关闭和排序。面板拖放依赖标签在同级中的位置，切换后还要恢复焦点和提醒标记。',
  ],
  [
    'CommandPalette',
    'src/shell/menus/QuickSearch.tsx',
    '可复用命令列表。工作台还要校验工作区占用、通过面板动作执行、记录成功历史并在失败时保留窗口。',
  ],
].map(([name, source, note]) => ({ name, source, note }))

const sources = new Set(app.sites.values())
for (const { name, source } of replacements) {
  if (!inventory.some((row) => row.name === name) || !sources.has(source))
    throw new Error('请重新核对替换案例 ' + name + ' / ' + source)
}
const render = (name, shape, rows) =>
  'export const ' +
  name +
  ': Array<' +
  shape +
  '> = [\n' +
  rows.map((row) => '  ' + JSON.stringify(row) + ',').join('\n') +
  '\n]\n'
const data =
  '// SPDX-License-Identifier: AGPL-3.0-only\n' +
  '// 由 node design/account-board/inventory.mjs 生成。数据来自 ' +
  kit +
  ' ' +
  pkg.version +
  ' 与 src/ 的生产入口。\n' +
  '// 同名同声明只计一次。uses 为业务与适配层引用文件，indirect 仅在只经组件库内部传递引用时为真。\n' +
  render(
    'inventory',
    '{ name: string; entry: string; entries: string[]; uses: string[]; indirect: boolean }',
    inventory,
  ) +
  '\n' +
  render('replacements', '{ name: string; source: string; note: string }', replacements)
writeFileSync(resolve(here, 'inventory-data.ts'), data)
