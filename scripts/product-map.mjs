// SPDX-License-Identifier: AGPL-3.0-only
// 产品地图：从源码抽出「每个界面能去哪」，不开浏览器。
// 节点是面板、分析工具、弹窗、设置页；边是代码里真正的跳转调用。函数级可达：界面 → 它用到的函数 → 跳转。
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'src')
const store = path.join(ROOT, 'node_modules/.pnpm')
const parserDir = fs
  .readdirSync(store)
  .filter((d) => d.startsWith('@babel+parser@'))
  .sort()
  .at(-1)
const { parse } = createRequire(path.join(store, parserDir, 'node_modules/@babel/parser/package.json'))(
  './lib/index.js',
)

const files = []
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (!/^(locales|__tests__)$/.test(e.name)) walk(full)
    } else if ((/\.tsx?$/.test(e.name) && !/\.(test|spec|stories)\.|\.d\.ts$/.test(e.name)) || e.name === 'spec.tsx')
      files.push(full)
  }
}
walk(SRC)
const fileSet = new Set(files)
const resolve = (from, spec) => {
  const base = spec.startsWith('.')
    ? path.resolve(path.dirname(from), spec)
    : spec.startsWith('@/')
      ? path.join(SRC, spec.slice(2))
      : null
  if (!base) return null
  return (
    [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')].find((p) =>
      fileSet.has(p),
    ) ?? null
  )
}

const HOPS = new Set([
  'showPanel',
  'openPanel',
  'openPanels',
  'placePanel',
  'openMenuPanel',
  'openPanelDialog',
  'openDialog',
  'openSettings',
  'openCompare',
  'openTemplates',
  'showScriptPanel',
  'showAlertOnChart',
  'showTripOnChart',
  'openJournal',
])
// 分析工具的出口不是调用跳转函数，是用环境里给的能力：联动、行菜单、加自选、加提醒、图上看那段
const EXITS = new Set(['link', 'rowActions', 'addToWatchlist', 'newAlert', 'showRange', 'openTable'])
const impls = new Map() // 组件名（Api 变量名）→ 实现
const apiNames = new Map() // file#Api 变量名 → 组件名
const decls = new Map() // file#name → { refs:Set, hops:[], types:Set, line }
const mods = new Map() // file → { imports, reexports, stars, local }
const specs = [] // { kind, key, file }
const tools = []
const str = (n) =>
  n?.type === 'StringLiteral'
    ? [n.value]
    : n?.type === 'TemplateLiteral' && !n.expressions.length
      ? [n.quasis[0].value.cooked]
      : n?.type === 'ConditionalExpression'
        ? [...str(n.consequent), ...str(n.alternate)]
        : n?.type === 'TSAsExpression'
          ? str(n.expression)
          : []
const prop = (o, k) =>
  o?.type === 'ObjectExpression'
    ? o.properties.find((p) => p.type === 'ObjectProperty' && (p.key.name ?? p.key.value) === k)?.value
    : undefined
// 子树里第一段中文，给人看的名字
const cjk = (n) => {
  if (!n || typeof n !== 'object') return null
  if (Array.isArray(n)) {
    for (const x of n) {
      const r = cjk(x)
      if (r) return r
    }
    return null
  }
  const text = n.type === 'StringLiteral' ? n.value : n.type === 'TemplateElement' ? n.value.cooked : null
  if (text && /[一-鿿]/.test(text)) return text
  for (const k in n)
    if (k !== 'loc' && !k.endsWith('omments')) {
      const r = cjk(n[k])
      if (r) return r
    }
  return null
}
const has = (o, k) => o.properties.some((p) => (p.key?.name ?? p.key?.value) === k)

for (const file of files) {
  const ast = parse(fs.readFileSync(file, 'utf8'), {
    sourceType: 'module',
    plugins: ['typescript', ...(file.endsWith('x') ? ['jsx'] : [])],
  })
  const mod = { imports: new Map(), reexports: new Map(), stars: [], local: new Set() }
  mods.set(file, mod)
  const visit = (node, d) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const x of node) visit(x, d)
      return
    }
    if (typeof node.type !== 'string' || node.type.startsWith('TSType') || node.type === 'TSInterfaceDeclaration')
      return
    if (node.type === 'Identifier' || node.type === 'JSXIdentifier') d.refs.add(node.name)
    // import('./X')：整个模块都算用到；lazyBody(() => import(), 'Name') 取名字
    if (node.type === 'ImportExpression' || (node.type === 'CallExpression' && node.callee.type === 'Import')) {
      const target = resolve(file, (node.source ?? node.arguments[0])?.value ?? '')
      if (target) d.modules.add(target)
    }
    if (
      node.type === 'CallExpression' &&
      node.callee.name === 'createComponentImplementation' &&
      node.arguments[0]?.name
    ) {
      const name = `impl:${node.arguments[0].name}`
      const sub = {
        name,
        file,
        refs: new Set(),
        hops: [],
        types: new Set(),
        modules: new Set(),
        exits: new Set(),
        line: node.loc.start.line,
      }
      decls.set(`${file}#${name}`, sub)
      mod.local.add(name)
      impls.set(`${file}#${name}`, node.arguments[0].name)
      d.refs.add(name)
      for (const a of node.arguments.slice(1)) visit(a, sub)
      return
    }
    if (
      /^(Optional)?MemberExpression$/.test(node.type) &&
      EXITS.has(node.property.name) &&
      /env|host|props/i.test(node.object.name ?? '')
    )
      d.exits.add(node.property.name)
    if (node.type === 'CallExpression') {
      const c = node.callee
      const name =
        c.type === 'Identifier'
          ? c.name
          : c.type === 'MemberExpression' || c.type === 'OptionalMemberExpression'
            ? c.property.name
            : ''
      if (name?.startsWith('lazy')) d.lazy = [...(d.lazy ?? []), ...node.arguments.flatMap(str)]
      // 工具目录的短写法：tool('cn-xxx', () => t`名字`, () => t`说明`, cnXxx)
      if (name === 'tool' && str(node.arguments[0])[0]) {
        // 最后一个参数可能是函数名，也可能是现写的箭头函数，都单独算一个节点
        const key = `tool:${node.arguments[0].value}`
        const last = node.arguments.findLast(
          (a) =>
            a.type === 'Identifier' ||
            (a.type === 'ArrowFunctionExpression' && !/^(TemplateLiteral|TaggedTemplateExpression)$/.test(a.body.type)),
        )
        const sub = {
          name: key,
          file,
          refs: new Set(),
          hops: [],
          types: new Set(),
          modules: new Set(),
          exits: new Set(),
          line: node.loc.start.line,
        }
        decls.set(`${file}#${key}`, sub)
        if (last) visit(last, sub)
        tools.push({ id: node.arguments[0].value, file, ref: key, name: cjk(node) })
      }
      if (HOPS.has(name)) {
        const args = node.arguments
        // 弹窗名只在第一个参数，后面是给弹窗的参数
        let to = (name === 'openPanelDialog' ? args.slice(0, 1) : args).flatMap(str)
        let via = name
        if (name === 'openDialog' && args[0]?.type === 'ObjectExpression') {
          const page = str(prop(args[0], 'page'))
          to = str(prop(args[0], 'type')).map((t) => (page.length ? `${t}:${page[0]}` : t))
        }
        d.hops.push({ via, to, line: node.loc.start.line })
      }
      if (name === 'dispatch') for (const t of str(prop(node.arguments[0], 'type'))) d.types.add(t)
    }
    if (node.type === 'ObjectExpression' && d.name) {
      const kind = str(prop(node, 'kind'))[0]
      if (kind && has(node, 'Body') && has(node, 'tabs'))
        specs.push({ kind, key: `${file}#${d.name}`, dialogs: prop(node, 'dialogs') })
      // 组件契约：name + schema；工具定义：components 里一串 { component: 'X' }
      if (has(node, 'schema') && str(prop(node, 'name'))[0])
        apiNames.set(`${file}#${d.name}`, str(prop(node, 'name'))[0])
      const used = str(prop(node, 'component'))[0]
      if (used) (d.uses ??= new Set()).add(used)
      // 工具目录的长写法：{ id, get name(), get definition() { return cnXxx() } }
      const id = str(prop(node, 'id'))[0]
      const def = node.properties.find((p) => p.type === 'ObjectMethod' && p.key.name === 'definition')
      const ret = def?.body.body.find((x) => x.type === 'ReturnStatement')?.argument
      if (id && ret) tools.push({ id, file, ref: ret.callee?.name ?? ret.name, name: cjk(node) })
    }
    for (const k in node)
      if (
        k !== 'loc' &&
        k !== 'leadingComments' &&
        k !== 'typeAnnotation' &&
        k !== 'typeParameters' &&
        k !== 'typeArguments'
      ) {
        if (node.type === 'MemberExpression' && k === 'property' && !node.computed) continue
        if (node.type === 'ObjectProperty' && k === 'key' && !node.computed) continue
        visit(node[k], d)
      }
  }
  const add = (name, node) => {
    const d = {
      name,
      file,
      refs: new Set(),
      hops: [],
      types: new Set(),
      modules: new Set(),
      exits: new Set(),
      node,
      line: node.loc.start.line,
    }
    decls.set(`${file}#${name}`, d)
    mod.local.add(name)
    visit(node, d)
  }
  const top = (s) => {
    if (s.type === 'ImportDeclaration' && s.importKind !== 'type') {
      const t = resolve(file, s.source.value)
      if (t)
        for (const i of s.specifiers)
          mod.imports.set(i.local.name, [
            t,
            i.type === 'ImportSpecifier' ? i.imported.name : i.type === 'ImportNamespaceSpecifier' ? '*' : 'default',
          ])
    } else if (s.type === 'ExportNamedDeclaration') {
      if (s.source) {
        const t = resolve(file, s.source.value)
        if (t) for (const e of s.specifiers) mod.reexports.set(e.exported.name, [t, e.local.name])
      } else if (s.declaration) top(s.declaration)
    } else if (s.type === 'ExportAllDeclaration') {
      const t = resolve(file, s.source.value)
      if (t) mod.stars.push(t)
    } else if (s.type === 'ExportDefaultDeclaration') add('default', s.declaration)
    else if (s.type === 'FunctionDeclaration' || s.type === 'ClassDeclaration') add(s.id.name, s)
    else if (s.type === 'VariableDeclaration')
      for (const v of s.declarations) {
        if (v.id.type === 'Identifier') add(v.id.name, v.init ?? v)
        else for (const p of v.id.properties ?? []) if (p.value?.name) add(p.value.name, v.init)
      }
  }
  for (const s of ast.program.body) top(s)
}

const find = (file, name, seen = new Set()) => {
  const at = `${file}#${name}`
  if (decls.has(at)) return [at]
  if (seen.has(at)) return []
  seen.add(at)
  const m = mods.get(file)
  if (!m) return []
  if (name === '*') return [...m.local].map((n) => `${file}#${n}`)
  const r = m.reexports.get(name) ?? m.imports.get(name)
  if (r) return find(r[0], r[1], seen)
  return m.stars.flatMap((s) => find(s, name, seen))
}
const memo = new Map()
const next = (key) => {
  if (memo.has(key)) return memo.get(key)
  const d = decls.get(key)
  const m = mods.get(d.file)
  const out = new Set()
  for (const r of d.refs) {
    if (m.local.has(r)) out.add(`${d.file}#${r}`)
    else if (m.imports.has(r)) for (const k of find(...m.imports.get(r))) out.add(k)
  }
  for (const t of d.modules)
    for (const k of d.lazy?.flatMap((n) => find(t, n)).length ? d.lazy.flatMap((n) => find(t, n)) : find(t, '*'))
      out.add(k)
  memo.set(key, out)
  return out
}
const BASIC = new Set([
  'Row',
  'Column',
  'Text',
  'Card',
  'Button',
  'Tabs',
  'List',
  'Divider',
  'Icon',
  'Image',
  'Modal',
  'Slider',
  'TextField',
  'CheckBox',
  'ChoicePicker',
  'DateTimeInput',
])
const specKeys = new Set(specs.map((x) => x.key))
const where = (d, line = d.line) => `${path.relative(ROOT, d.file).replaceAll('\\', '/')}:${line}`
const implOf = new Map() // 组件名 → 实现
for (const [key, api] of impls) {
  const [file] = key.split('#')
  for (const k of find(file, api)) if (apiNames.has(k)) implOf.set(apiNames.get(k), key)
}
const reach = (starts, stop = specKeys) => {
  const seen = new Set(starts)
  const q = [...starts]
  const hops = []
  const types = new Set()
  const exits = new Set()
  const uses = new Set()
  while (q.length) {
    const key = q.pop()
    const d = decls.get(key)
    for (const h of d.hops) hops.push({ ...h, at: where(d, h.line) })
    for (const t of d.types) types.add(t)
    for (const e of d.exits) exits.add(e)
    for (const u of d.uses ?? []) {
      uses.add(u)
      const k = implOf.get(u)
      if (k && !seen.has(k)) {
        seen.add(k)
        q.push(k)
      }
    }
    for (const k of next(key))
      if (!seen.has(k) && !stop.has(k) && !k.includes('#impl:')) {
        seen.add(k)
        q.push(k)
      }
  }
  return { hops, types: [...types], exits: [...exits], uses: [...uses], size: seen.size }
}
const toolNodes = tools.map((x) => ({ id: x.id, name: x.name, ...reach(find(x.file, x.ref)) }))
const toolDefs = new Set(tools.flatMap((x) => find(x.file, x.ref)))
const panels = specs.map((x) => ({
  kind: x.kind,
  file: where(decls.get(x.key)),
  ...reach([x.key], new Set([...specKeys, ...toolDefs].filter((k) => k !== x.key))),
}))
const all = [...decls.values()].flatMap((d) => d.hops.map((h) => ({ ...h, at: where(d, h.line) })))

// 面板登记了哪些弹窗：dialogs: { a: X, ...另一组 }
const dialogKeys = (file, node, seen = 0) => {
  if (!node || seen > 4) return []
  if (node.type === 'ObjectExpression')
    return node.properties.flatMap((p) =>
      p.type === 'SpreadElement' ? dialogKeys(file, p.argument, seen + 1) : [p.key.name ?? p.key.value],
    )
  if (node.type === 'TSSatisfiesExpression' || node.type === 'TSAsExpression')
    return dialogKeys(file, node.expression, seen)
  const member = node.type === 'MemberExpression' ? node.property.name : null
  const name = member ? node.object.name : node.name
  return find(file, name).flatMap((k) => {
    const d = decls.get(k)
    return dialogKeys(d.file, member ? prop(d.node, member) : d.node, seen + 1)
  })
}
const findings = []
const say = (rule, what, at) => findings.push({ rule, what, at })
const kinds = new Map(panels.map((p) => [p.kind, p]))
const opened = new Map()
for (const [i, x] of specs.entries()) {
  const own = new Set(dialogKeys(x.key.split('#')[0], x.dialogs))
  panels[i].dialogs = [...own]
  for (const h of panels[i].hops)
    if (h.via === 'openPanelDialog')
      for (const to of h.to) {
        opened.set(to, true)
        // 盘口类面板自己带确认框（use-panel-trading 传 confirm），走不到默认的 orderConfirm
        if (!own.has(to) && !(to === 'orderConfirm' && h.at.includes('cancel-orders')))
          say('dialog-missing', `${x.kind} 能走到「打开 ${to}」，但它没登记这个弹窗`, h.at)
      }
}
for (const h of all) if (h.via === 'openPanelDialog') for (const to of h.to) opened.set(to, true)
for (const p of panels)
  for (const k of p.dialogs) if (!opened.has(k)) say('dialog-unused', `${p.kind} 登记了弹窗 ${k}，没有入口`, p.file)
for (const h of all)
  if (/^(showPanel|openPanel|openMenuPanel)$/.test(h.via))
    for (const to of h.to)
      if (/^[a-z][A-Za-z]+$/.test(to) && !kinds.has(to)) say('panel-unknown', `跳到不存在的面板 ${to}`, h.at)
for (const x of toolNodes)
  if (!x.exits.length && !x.hops.length) say('tool-dead-end', `「${x.name}」看完没有下一步：不能联动，没有行菜单`, x.id)
for (const x of toolNodes)
  for (const u of x.uses)
    if (/^[A-Z]/.test(u) && !implOf.has(u) && !BASIC.has(u))
      say('component-missing', `「${x.name}」用到 ${u}，没找到实现`, x.id)

// 主线：每一段要有一条真实的路。直达 = 点了就把对方带出来；联动 = 只换品种，对方没开就什么也不发生
const ALIAS = { showAlertOnChart: 'chart', showTripOnChart: 'chart', openJournal: 'journal' }
const go = (from) => new Set((kinds.get(from)?.hops ?? []).flatMap((h) => [ALIAS[h.via] ?? h.via, ...h.to]))
const LINES = {
  算法交易: [
    ['chart', 'indicators'],
    ['chart', 'backtest'],
    ['backtest', 'runCenter'],
    ['runCenter', 'chart'],
    ['runCenter', 'trace'],
    ['runCenter', 'backtest'],
    ['journal', 'chart'],
  ],
  手动交易: [
    ['orderTicket', 'chart'],
    ['orders', 'chart'],
    ['orders', 'trace'],
    ['positions', 'chart'],
    ['positions', 'close'],
    ['positions', 'protect'],
    ['positions', 'trace'],
    ['positions', 'journal'],
    ['trades', 'chart'],
    ['trades', 'trace'],
    ['trades', 'journal'],
    ['today', 'journal'],
  ],
  看盘提醒: [
    ['alerts', 'chart'],
    ['inbox', 'chart'],
    ['news', 'chart'],
    ['screener', 'chart'],
    ['watchlist', 'chart'],
    ['watchlist', 'alert'],
    ['symbolDetails', 'alert'],
    ['symbolDetails', 'chart'],
    ['tickerTape', 'chart'],
    ['cnWatchRules', 'chart'],
  ],
}
const lines = []
for (const [line, steps] of Object.entries(LINES))
  for (const [from, to] of steps) {
    const p = kinds.get(from)
    const state = go(from).has(to) ? '直达' : to === 'chart' && p?.types.includes('symbol') ? '联动' : '没路'
    lines.push({ line, from, to, state })
    if (state === '没路') say('line-broken', `${line}：${from} → ${to} 没有路`, p?.file ?? from)
  }
// 谁都不指向的面板：只能从「加面板」里翻出来
const inbound = new Map()
for (const p of panels)
  for (const h of p.hops)
    for (const t of h.to) if (kinds.has(t) && t !== p.kind) inbound.set(t, (inbound.get(t) ?? new Set()).add(p.kind))
const out = process.argv[2]
if (out)
  fs.writeFileSync(
    out,
    JSON.stringify(
      {
        panels,
        tools: toolNodes,
        hops: all,
        lines,
        findings,
        inbound: Object.fromEntries([...inbound].map(([k, v]) => [k, [...v]])),
      },
      null,
      1,
    ),
  )
console.log(
  `文件 ${files.length}，函数 ${decls.size}，面板 ${panels.length}，分析工具 ${toolNodes.length}，组件 ${implOf.size}，跳转点 ${all.length}，问题 ${findings.length}`,
)
for (const l of lines) if (l.state !== '直达') console.log(`  ${l.state}  ${l.line}：${l.from} → ${l.to}`)
// 弹窗没登记、面板不存在时点了什么也不发生（WorkspaceCanvas 直接 return），这两类当错误
const dead = findings.filter(
  (f) => f.rule === 'dialog-missing' || f.rule === 'panel-unknown' || f.rule === 'component-missing',
)
for (const f of dead) console.error(`✗ ${f.what}（${f.at}）`)
if (dead.length) process.exitCode = 1
