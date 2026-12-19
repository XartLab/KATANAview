// 把 noUncheckedIndexedAccess 报出来的「按下标取值可能是 undefined」自动改成 at(数组, 下标)，
// at 越界会抛 RangeError（越界是我们自己的 bug，不该悄悄变成 undefined）。
//   node scripts/strict-index-fix.mjs packages/ledger            # 改并打印每一处
//   node scripts/strict-index-fix.mjs packages/ledger --dry      # 只列清单
// 只改能证明是「下标取值」的地方：出错的表达式本身是 a[i]，或出错的变量声明为 const x = a[i]。
// 其余（解构、参数、可选链、需要判断意图的）一律不动，列在「需要人看」里。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { readdirSync } from 'node:fs'

// 根目录的 typescript 是 7（原生版，没有 JS 接口）；改写要用编译器接口，取仓库里装着的 6.x。
const store = path.resolve('node_modules/.pnpm')
const six = readdirSync(store).find((name) => name.startsWith('typescript@6.'))
if (!six) throw new Error('node_modules/.pnpm 里没有 typescript@6（需要它的 JS 接口）')
const ts = createRequire(import.meta.url)(path.join(store, six, 'node_modules/typescript/lib/typescript.js'))

const [dir, ...flags] = process.argv.slice(2)
if (!dir) throw new Error('用法: node scripts/strict-index-fix.mjs <包目录> [--dry]')
const dry = flags.includes('--dry')
const skipTests = flags.includes('--skip-tests')
const root = path.resolve(dir)
const configPath = path.join(root, 'tsconfig.json')
const config = ts.readConfigFile(configPath, ts.sys.readFile)
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
parsed.options.noUncheckedIndexedAccess = true
const program = ts.createProgram(parsed.fileNames, parsed.options)
const checker = program.getTypeChecker()

const WANTED = new Set([2532, 18048, 2345, 2322, 2769, 2538, 2339])
const edits = new Map() // 文件 -> [{start, end, text}]
const manual = []
const needsHelper = new Set()

const diagnostics = ts
  .getPreEmitDiagnostics(program)
  .filter((d) => d.file && WANTED.has(d.code) && d.file.fileName.startsWith(root))

const isIndexAccess = (node) => ts.isElementAccessExpression(node) && !node.questionDotToken
const unwrap = (node) => {
  while (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) node = node.expression
  return node
}
function innermostAt(file, pos) {
  let found
  const visit = (node) => {
    if (pos >= node.getStart(file) && pos < node.getEnd()) {
      found = node
      ts.forEachChild(node, visit)
    }
  }
  visit(file)
  return found
}
// 只有数组、元组、类型化数组（有 length 与数字下标）才包 at()；Record 这类按键取值要人看。
function isIndexable(access) {
  const type = checker.getTypeAtLocation(access.expression)
  const apparent = checker.getApparentType(type)
  return (
    checker.isArrayType(apparent) ||
    checker.isTupleType(apparent) ||
    (apparent.getProperty('length') !== undefined &&
      checker.getIndexTypeOfType(apparent, ts.IndexKind.Number) !== undefined)
  )
}
// 写入目标（a[i] = x、a[i] += x、a[i]++、delete a[i]、解构赋值）不能换成函数调用
function isWriteTarget(access) {
  const parent = access.parent
  if (ts.isBinaryExpression(parent) && parent.left === access) {
    return (
      parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    )
  }
  if (
    (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) &&
    [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(parent.operator)
  )
    return true
  if (ts.isDeleteExpression(parent)) return true
  return false
}
// 作用域里已经有别的叫 at 的东西（局部变量、参数）：包上去会撞名，留给人
function shadowsAt(access) {
  return checker.getSymbolsInScope(access, ts.SymbolFlags.Value).some((symbol) => {
    if (symbol.name !== 'at') return false
    const declaration = symbol.declarations?.[0]
    return !(declaration && ts.isImportSpecifier(declaration))
  })
}
function wrap(file, access) {
  if (!isIndexable(access) || isWriteTarget(access) || shadowsAt(access)) return false
  const list = edits.get(file.fileName) ?? []
  const start = access.getStart(file)
  const end = access.getEnd()
  if (list.some((e) => e.start === start && e.end === end)) return true
  const object = access.expression.getText(file)
  const index = access.argumentExpression.getText(file)
  list.push({ start, end, text: `at(${object}, ${index})` })
  edits.set(file.fileName, list)
  needsHelper.add(file.fileName)
  return true
}
function repair(file, node, text, code) {
  // 1) 出错的就是 a[i] 本身（或它外面套了括号）
  let target = node
  while (target && !isIndexAccess(target) && target.parent && target.getStart(file) === node.getStart(file))
    target = target.parent
  if (target && isIndexAccess(target) && target.getStart(file) === node.getStart(file)) return wrap(file, target)
  // 1b) 出错的是对象字面量里的 key: a[i]（报在属性名上）
  const property = node.parent
  if (property && ts.isPropertyAssignment(property) && property.name === node) {
    const init = unwrap(property.initializer)
    if (isIndexAccess(init)) return wrap(file, init)
  }
  // 2) 出错的是个变量：声明是 const x = a[i] 就改声明
  const id = ts.isIdentifier(node) ? node : undefined
  if (id) {
    const symbol = checker.getSymbolAtLocation(id)
    const declaration = symbol?.declarations?.[0]
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer) {
      const init = unwrap(declaration.initializer)
      if (isIndexAccess(init) && declaration.getSourceFile() === file) return wrap(file, init)
    }
  }
  return false
}

for (const d of diagnostics) {
  const file = d.file
  const node = innermostAt(file, d.start)
  const text = ts.flattenDiagnosticMessageText(d.messageText, ' ')
  const { line, character } = file.getLineAndCharacterOfPosition(d.start)
  const where = `${path.relative(process.cwd(), file.fileName)}:${line + 1}:${character + 1}`
  if (!node || !repair(file, node, text, d.code)) manual.push(`${where}  TS${d.code} ${text.slice(0, 90)}`)
}

const helperPath = path.join(root, 'src', 'at.ts')
let changed = 0
for (const [fileName, list] of edits) {
  let source = readFileSync(fileName, 'utf8')
  // a[b[i]] 这种嵌套：只改最外层，里层留给下一轮（脚本可以重复跑，直到不再有可改的）
  const outer = list.filter(
    (e) =>
      !list.some((o) => o !== e && o.start <= e.start && e.end <= o.end && (o.start !== e.start || o.end !== e.end)),
  )
  for (const edit of outer.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, edit.start) + edit.text + source.slice(edit.end)
    changed++
  }
  const relative = path.relative(path.dirname(fileName), helperPath).replace(/\\/g, '/').replace(/\.ts$/, '.ts')
  const importPath = relative.startsWith('.') ? relative : `./${relative}`
  if (!/from '[^']*\/at\.ts'/.test(source) && fileName !== helperPath) {
    const lines = source.split('\n')
    let last = -1
    lines.forEach((line, i) => {
      if (/^import .* from /.test(line) || line.startsWith('} from ')) last = i
    })
    lines.splice(last + 1, 0, `import { at } from '${importPath}'`)
    source = lines.join('\n')
  }
  if (!dry) writeFileSync(fileName, source)
}
if (changed > 0 && !dry && !existsSync(helperPath)) {
  writeFileSync(
    helperPath,
    `/** 下标一定在范围内的取值；越界是我们的 bug，抛出来，别悄悄变成 undefined。 */
export function at<T>(values: ArrayLike<T>, index: number): T {
  const value = values[index]
  if (value === undefined) throw new RangeError(\`index \${index} out of range \${values.length}\`)
  return value
}
`,
  )
}
console.log(`${dry ? '将改' : '已改'} ${changed} 处，涉及 ${edits.size} 个文件；需要人看 ${manual.length} 处`)
for (const line of manual) console.log('  ' + line)
