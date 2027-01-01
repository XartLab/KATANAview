// SPDX-License-Identifier: AGPL-3.0-only
// 依赖卫生守卫（`pnpm lint:harness`）：
// 检查根 package.json、pnpm-workspace.yaml（catalog）与各 packages/*/package.json 中核心共享依赖的版本漂移，
// 避免同一工具链或运行时库在工作区内出现多份版本；所有例外必须显式登记原因。
// 同时检查 CI 工作流里写死的 Playwright 版本（容器镜像、npx playwright@x）与 npm 包一致。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = fileURLToPath(new URL('../', import.meta.url))

/** 工作区内要求版本一致的核心共享依赖。 */
export const ALIGNED_PACKAGES = [
  'typescript',
  'vite-plus',
  'three',
  '@types/three',
  '@types/node',
  '@types/react',
  '@modelcontextprotocol/client',
  '@modelcontextprotocol/core',
  '@modelcontextprotocol/node',
  '@modelcontextprotocol/server',
  'hyparquet',
  'zod',
]

/**
 * 经过核实的显式例外（key = `${scope}:${section}:${dep}`）。
 * 任何例外必须写明上游约束来源，上游解除后应删除。
 */
export const ALLOWED_EXCEPTIONS = {
  // @a2ui/react 0.15/0.17 的 peerDependencies.zod 仍锁定 "^3.25.76"；工作区子包（market/service/widget-sdk）统一使用 zod 4。
  'root:dependencies:zod': '3.25.76',
  // @katanaview/chart 是对外发布库，peerDependencies.three 按包规范写区间（docs/contributing/packages.md）。
  'chart:peerDependencies:three': '^',
}

function readCatalog(root) {
  const raw = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')
  const catalog = {}
  let inCatalog = false
  for (const line of raw.split(/\r?\n/)) {
    if (/^catalog:\s*$/.test(line)) {
      inCatalog = true
      continue
    }
    if (inCatalog) {
      if (/^\S/.test(line)) {
        inCatalog = false
        continue
      }
      const m = line.match(/^\s+['"]?([^'":]+)['"]?:\s*['"]?([^'"\s#]+)['"]?/)
      if (m) catalog[m[1]] = m[2]
    }
  }
  return catalog
}

function normalizeVersion(spec, dep, catalog) {
  if (spec === 'catalog:' && catalog[dep]) return catalog[dep]
  return spec.replace(/^[\^~]/, '')
}

function isAllowedException(scope, section, dep, spec) {
  const rule = ALLOWED_EXCEPTIONS[`${scope}:${section}:${dep}`]
  if (!rule) return false
  if (rule === '^') return spec.startsWith('^')
  return spec === rule
}

// 镜像不管从哪个镜像站拉都认，标签末尾的系统代号（-noble）不算版本，预发布后缀算。
const IMAGE_PIN = /\/playwright:v(\d+\.\d+\.\d+(?:-(?!(?:focal|jammy|noble|resolute)\b)[\w.]+)?)/g
// npm 包连预发布后缀一起比；eslint-plugin-playwright 这类别的包不算。
const PACKAGE_PIN = /(?<![\w@/-])(?:playwright(?:-core)?|@playwright\/test)@v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)/g
// 引号里的 # 不是注释；引号不配对时整行照查，宁可误报不漏报。
const COMMENT = /^((?:'[^']*'|"[^"]*"|[^'"])*?)(?:^|\s)#.*$/

/**
 * 工作流里的 Playwright 版本必须等于 npm 包版本：镜像里只有它那一版的浏览器，
 * 对不上时所有浏览器测试都报 `Executable doesn't exist`（#1708）。
 * 只认镜像标签和 npm 包版本。`Version x.y.z` 这种输出比较看不出是哪个工具，工作流里不手写，从这两处取。
 * @param {string} expected 根 package.json 的 @playwright/test 版本
 * @param {{ file: string, text: string }[]} workflows
 */
export function findPlaywrightPinDrift(expected, workflows) {
  const errors = []
  for (const { file, text } of workflows) {
    text.split(/\r?\n/).forEach((line, index) => {
      const code = line.replace(COMMENT, '$1')
      for (const [, version] of [...code.matchAll(IMAGE_PIN), ...code.matchAll(PACKAGE_PIN)]) {
        if (version === expected) continue
        errors.push(
          `[playwright-pin] ${file}:${index + 1} 写的是 Playwright ${version}，npm 包是 ${expected}\n` +
            `  [FIX] 把这一行改成 ${expected}；升级 Playwright 时，npm 包和所有工作流里的版本在同一个 PR 里改。`,
        )
      }
    })
  }
  return errors
}

/** `playwright test` 实际跑的是 playwright 包，它与 playwright-core 单独写版本，升级漏改一个，CI 就会去找镜像里没有的浏览器。 */
const PLAYWRIGHT_PACKAGES = ['@playwright/test', 'playwright', 'playwright-core']

/**
 * 各 package.json 直接依赖的 Playwright 包必须是同一版。
 * @param {string} expected 根 package.json 的 @playwright/test 版本
 * @param {{ scope: string, dep: string, version: string }[]} entries
 */
export function findPlaywrightPackageDrift(expected, entries) {
  return entries
    .filter(({ version }) => version !== expected)
    .map(
      ({ scope, dep, version }) =>
        `[playwright-pin] ${scope} 的 ${dep} 是 ${version}，根 @playwright/test 是 ${expected}\n` +
        `  [FIX] 把 ${dep} 改成 ${expected}，再跑 pnpm install；三个包（${PLAYWRIGHT_PACKAGES.join('、')}）要一起升。`,
    )
}

function readWorkflows(root) {
  const dirs = ['.github/workflows']
  for (const entry of readdirSync(join(root, 'packages'), { withFileTypes: true })) {
    if (entry.isDirectory()) dirs.push(`packages/${entry.name}/.github/workflows`)
  }
  return dirs
    .filter((dir) => existsSync(join(root, dir)))
    .flatMap((dir) =>
      readdirSync(join(root, dir))
        .filter((name) => /\.ya?ml$/.test(name))
        .map((name) => ({
          file: `${dir}/${name}`,
          text: readFileSync(join(root, dir, name), 'utf8'),
        })),
    )
}

/** 扫描根与所有工作区包的共享依赖版本，返回带修复提示的漂移列表。 */
export function checkDependencyHygiene(root = REPO) {
  const catalog = readCatalog(root)
  const manifests = [['root', join(root, 'package.json')]]
  const pkgsDir = join(root, 'packages')
  for (const entry of readdirSync(pkgsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const pj = join(pkgsDir, entry.name, 'package.json')
    if (existsSync(pj)) manifests.push([entry.name, pj])
  }

  const seen = new Map()
  const playwrightEntries = []
  for (const dep of ALIGNED_PACKAGES) seen.set(dep, [])

  for (const [scope, file] of manifests) {
    const pkg = JSON.parse(readFileSync(file, 'utf8'))
    for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
      const group = pkg[section]
      if (!group) continue
      for (const dep of PLAYWRIGHT_PACKAGES)
        if (dep in group) playwrightEntries.push({ scope, dep, version: normalizeVersion(group[dep], dep, catalog) })
      for (const dep of ALIGNED_PACKAGES) {
        if (!(dep in group)) continue
        const spec = group[dep]
        if (isAllowedException(scope, section, dep, spec)) continue
        seen.get(dep).push({
          scope,
          section,
          spec,
          normalized: normalizeVersion(spec, dep, catalog),
        })
      }
    }
  }

  const errors = []
  for (const [dep, entries] of seen.entries()) {
    const versions = new Set(entries.map((e) => e.normalized))
    if (versions.size > 1) {
      const detail = entries.map((e) => `${e.scope}(${e.section})=${e.spec}`).join(', ')
      errors.push(
        `[dep-drift] ${dep} 在工作区内存在多份版本：${detail}\n` +
          `  [FIX] 将各处 ${dep} 对齐为同一版本（或统一指向 pnpm-workspace.yaml 的 catalog:），若为上游 peerDependencies 硬约束则在 scripts/check-dependency-hygiene.mjs 的 ALLOWED_EXCEPTIONS 登记出处。`,
      )
    }
  }

  const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const playwright = normalizeVersion(rootPkg.devDependencies['@playwright/test'], '@playwright/test', catalog)
  errors.push(...findPlaywrightPackageDrift(playwright, playwrightEntries))
  errors.push(...findPlaywrightPinDrift(playwright, readWorkflows(root)))
  return errors
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errors = checkDependencyHygiene()
  if (errors.length > 0) {
    console.error(`依赖卫生检查失败（${errors.length} 项）：\n`)
    for (const err of errors) console.error(err + '\n')
    process.exit(1)
  }
  console.log('依赖卫生检查通过（工作区核心共享依赖与 CI 的 Playwright 版本一致）')
}
