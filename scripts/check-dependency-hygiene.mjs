// SPDX-License-Identifier: AGPL-3.0-only
// 依赖卫生守卫（`pnpm lint:harness`）：
// 检查根 package.json、pnpm-workspace.yaml（catalog）与各 packages/*/package.json 中核心共享依赖的版本漂移，
// 避免同一工具链或运行时库在工作区内出现多份版本；所有例外必须显式登记原因。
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
  '@playwright/test',
  '@modelcontextprotocol/sdk',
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
  for (const dep of ALIGNED_PACKAGES) seen.set(dep, [])

  for (const [scope, file] of manifests) {
    const pkg = JSON.parse(readFileSync(file, 'utf8'))
    for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
      const group = pkg[section]
      if (!group) continue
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
  return errors
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errors = checkDependencyHygiene()
  if (errors.length > 0) {
    console.error(`依赖卫生检查失败（${errors.length} 项）：\n`)
    for (const err of errors) console.error(err + '\n')
    process.exit(1)
  }
  console.log('依赖卫生检查通过（工作区核心共享依赖版本一致）')
}
