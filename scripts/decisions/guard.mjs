// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { join, posix } from 'node:path'
import { parseSync } from 'vite-plus'
import { businessFile, owner } from './context.mjs'

// 沿用 execution-purity / market-wire-purity 和 single-gate 的边界。另查重新导出、动态导入、
// 可选链和下标取值。既有运行期反例仍须跑，语法检查不能证明权限、风险或最终交付。
const pure = new Map([
  ['domain-primitives', '0029'],
  ['execution', '0029'],
  ['ledger', '0029'],
  ['alerts', '0041'],
  ['attention', '0057'],
  ['script', '0036'],
])
const writes = new Set([
  'panelAction',
  'watchlistAction',
  'symbolFavoriteAction',
  'alertAction',
  'ledgerAction',
  'addWidget',
  'setWorkspaceLayout',
  'movePanel',
  'submitPending',
])
const human = new Set([
  'setAgentGrant',
  'removeAgent',
  'acceptPending',
  'rejectPending',
  'acceptTrial',
  'revertTrial',
  'verifyAgentWork',
  'setLocked',
  'importAll',
])

function visit(node, check) {
  if (!node || typeof node !== 'object') return
  if (node.type) check(node)
  for (const value of Object.values(node)) visit(value, check)
}

function literal(node) {
  if (node?.type === 'Literal') return node.value
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked
}

function dependency(file, name) {
  if (typeof name !== 'string') return
  const pkg = /^@katanaview\/([^/]+)(?:\/(.*))?$/.exec(name)
  if (pkg) return 'packages/' + pkg[1] + '/src/' + (pkg[2] || 'index') + '.ts'
  if (!name.startsWith('.')) return
  const path = posix.join(posix.dirname(file), name)
  return posix.extname(path) ? path : path + '.ts'
}

export function examine(file, source) {
  const errors = []
  const dependencies = new Set()
  const result = {
    errors,
    get dependencies() {
      return [...dependencies]
    },
  }
  if (!businessFile(file)) return result
  if (!owner(file))
    errors.push('未登记业务边界 ' + file + '，请在 scripts/decisions/routes.mjs 的 owns 关联既有决定、反例或复核依据')
  if (!/\.[cm]?[tj]sx?$/.test(file) || /\.(?:test|spec)\.[cm]?[tj]sx?$/.test(file)) return result
  // 0009 允许单测线协议和分析工具的模拟夹具。生产模块也不能通过夹具间接引入模拟源。
  const fixture = /(?:\/|-)test-(?:env|service)\.tsx?$/
  const parsed = parseSync(file, source)
  if (parsed.errors.length) {
    errors.push(file + ' 无法分析业务边界 ' + parsed.errors[0].message)
    return result
  }
  const id = file.startsWith('packages/market/src/wire/') ? '0020' : pure.get(file.match(/^packages\/([^/]+)\//)?.[1])
  const agent = file.startsWith('src/agent/') && file !== 'src/agent/test-agent.ts'
  const packs = file.startsWith('packages/service/src/packs/')
  function reject(adr, node, message) {
    const line = source.slice(0, node.start).split('\n').length
    errors.push('ADR ' + adr + ' ' + file + ':' + line + ' ' + message)
  }
  visit(parsed.program, (node) => {
    const request =
      node.source ?? (node.type === 'CallExpression' && node.callee.name === 'require' ? node.arguments[0] : undefined)
    if (request) {
      const name = literal(request)
      if (typeof name === 'string') {
        const path = dependency(file, name)
        if (path && businessFile(path)) dependencies.add(path)
        if (id && isBuiltin(name)) reject(id, node, '纯核心不能依赖 ' + name)
        if (
          file.startsWith('src/') &&
          !fixture.test(file) &&
          (/^@katanaview\/market\/sim(?:\/|$)/.test(name) || fixture.test(path))
        )
          reject('0009', node, '工作台不能内置模拟行情源')
        if (
          packs &&
          (/^@katanaview\/(?:execution|ledger)(?:\/|$)/.test(name) ||
            (path && /^packages\/(?:execution|ledger|service\/src\/(?:trading|secrets))\//.test(path)))
        )
          reject(
            '0052',
            node,
            '扩展包装载层不能引入交易网关、台账或密钥库（' +
              name +
              '）；请通过声明式契约或只读数据接口解耦（见 ADR 0052 / 0056）',
          )
      }
    }
    if (node.type !== 'MemberExpression') return
    const key = node.computed ? literal(node.property) : node.property.name
    if (
      id &&
      ['globalThis', 'document', 'localStorage', 'sessionStorage', 'indexedDB', 'process'].includes(node.object.name)
    ) {
      reject(id, node, '纯核心不能访问宿主 ' + node.object.name)
    }
    if (agent && human.has(key)) reject('0018', node, '只允许人操作 ' + key)
    if (agent && file !== 'src/agent/ops.ts' && writes.has(key))
      reject('0018', node, 'Agent 写入口只能在 ops.ts 使用 ' + key)
  })
  return result
}

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })
export function scan(files, read) {
  const errors = []
  const dependencies = new Set()
  for (const file of files.filter(businessFile)) {
    const source = read(file)
    if (source === undefined) continue
    const result = examine(file, source)
    errors.push(...result.errors)
    for (const path of result.dependencies) dependencies.add(path)
  }
  return { errors, paths: [...new Set([...files, ...dependencies])] }
}

export function working(files, cwd = '.') {
  const paths =
    files ??
    git(cwd, 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', 'src', 'packages')
      .split('\0')
      .filter(Boolean)
  return scan(paths, (file) => (existsSync(join(cwd, file)) ? readFileSync(join(cwd, file), 'utf8') : undefined))
}

export function staged(cwd = '.') {
  // git diff HEAD 可能把已暂存的坏版本与未暂存的修复相抵。提交只认索引中的 blob。
  const files = git(cwd, 'diff', '--cached', '--no-renames', '--diff-filter=ACMT', '--name-only', '-z')
    .split('\0')
    .filter(Boolean)
  return scan(files, (file) => git(cwd, 'show', ':' + file))
}
