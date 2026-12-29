// SPDX-License-Identifier: AGPL-3.0-only
// Harness Engineering 契约守卫（`pnpm lint:harness`）：
// 动态扫描 packages/*，检查每个工作区包的 tsconfig 注册、包元信息、pure 包 sideEffects、文档与 Rust MSRV 一致性。
// 每条失败都自带可直接执行的修复提示（[FIX]），让 Agent 与维护者在单轮内自愈，避免隐性漏检。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TSC_FILTER_TARGETS, TSCONFIG_TARGETS } from './run-parallel-gates.mjs'

const REPO = fileURLToPath(new URL('../', import.meta.url))

/** 源码无模块顶层副作用的纯 TypeScript 包（必须声明 "sideEffects": false）。 */
export const PURE_TS_PACKAGES = new Set([
  'alerts',
  'attention',
  'chart',
  'domain-primitives',
  'execution',
  'ledger',
  'market',
  'options',
  'script',
  'widget-sdk',
])

/** 全仓统一的 Rust MSRV（见 docs/contributing/rust-and-gpu.md）。 */
export const EXPECTED_RUST_VERSION = '1.95'

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function findCargoManifest(pkgDir) {
  for (const rel of ['Cargo.toml', join('upstream', 'Cargo.toml')]) {
    const full = join(pkgDir, rel)
    if (existsSync(full)) return { rel, full }
  }
  return null
}

/** 扫描整个仓库的工作区契约，返回带修复提示的错误列表。 */
export function checkWorkspaceContracts(root = REPO) {
  const errors = []
  const fail = (rule, target, detail, fix) => {
    errors.push(`[${rule}] ${target}: ${detail}\n  [FIX] ${fix}`)
  }

  const rootPkg = readJson(join(root, 'package.json'))
  const tsrsSet = new Set([...(rootPkg.scripts?.typecheck ?? '').matchAll(/tsrs -p (\S+)/g)].map((m) => m[1]))
  const tsrsAliasSet = new Set(
    [...(rootPkg.scripts?.['typecheck:tsrs'] ?? '').matchAll(/tsrs -p (\S+)/g)].map((m) => m[1]),
  )
  const tscFilterSet = new Set(
    [...(rootPkg.scripts?.['typecheck:tsc'] ?? '').matchAll(/pnpm --filter (\S+) typecheck/g)].map((m) => m[1]),
  )
  const parallelTsrsSet = new Set(TSCONFIG_TARGETS.map(([, cfg]) => cfg))
  const parallelTscSet = new Set(TSC_FILTER_TARGETS.map(([, name]) => name))

  const packagesDir = join(root, 'packages')
  const pkgDirs = readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

  for (const dirName of pkgDirs) {
    const pkgDir = join(packagesDir, dirName)
    const pkgJsonPath = join(pkgDir, 'package.json')
    if (!existsSync(pkgJsonPath)) {
      fail('pkg-manifest', `packages/${dirName}`, '缺少 package.json', `新增 packages/${dirName}/package.json。`)
      continue
    }
    const pkg = readJson(pkgJsonPath)
    const pkgName = pkg.name
    const tsconfigRel = `packages/${dirName}/tsconfig.json`

    if (!pkgName) {
      fail('pkg-name', `packages/${dirName}/package.json`, '缺少 name 字段', '补充 @katanaview/<name> 或已约定的包名。')
    }
    if (pkg.type !== 'module') {
      fail(
        'pkg-esm',
        `packages/${dirName}/package.json`,
        `type 为 ${JSON.stringify(pkg.type)}，必须为 "module"`,
        `在 packages/${dirName}/package.json 设置 "type": "module"。`,
      )
    }
    if (!existsSync(join(pkgDir, 'LICENSE'))) {
      fail(
        'pkg-license',
        `packages/${dirName}`,
        '缺少包内 LICENSE 文件',
        `复制对应许可证原文到 packages/${dirName}/LICENSE（见 docs/contributing/packages.md）。`,
      )
    }
    if (!existsSync(join(pkgDir, 'README.md'))) {
      fail(
        'pkg-readme',
        `packages/${dirName}`,
        '缺少 README.md（Agent 与维护者的包级导航入口）',
        `新增 packages/${dirName}/README.md，写清职责、导出入口、命令与关联 ADR。`,
      )
    }
    if (!pkg.scripts?.typecheck) {
      fail(
        'pkg-script-typecheck',
        `packages/${dirName}/package.json`,
        '缺少 scripts.typecheck',
        `在 packages/${dirName}/package.json 的 scripts 中添加 "typecheck": "tsc -p tsconfig.json"。`,
      )
    }
    if (!pkg.scripts?.test) {
      fail(
        'pkg-script-test',
        `packages/${dirName}/package.json`,
        '缺少 scripts.test',
        `在 packages/${dirName}/package.json 的 scripts 中添加 "test": "vp test run"。`,
      )
    }
    if (PURE_TS_PACKAGES.has(dirName) && pkg.sideEffects !== false) {
      fail(
        'pkg-side-effects',
        `packages/${dirName}/package.json`,
        '纯核心包未声明 "sideEffects": false，影响 tree-shaking 与包契约',
        `确认 packages/${dirName}/src 无顶层副作用后添加 "sideEffects": false。`,
      )
    }

    if (existsSync(join(root, tsconfigRel))) {
      const tsconfig = readJson(join(root, tsconfigRel))
      const co = tsconfig.compilerOptions ?? {}
      if (co.erasableSyntaxOnly !== true) {
        fail(
          'ts-erasable',
          tsconfigRel,
          '未开启 compilerOptions.erasableSyntaxOnly: true',
          `移除非可擦除语法（enum / namespace / 构造参数属性）并在 ${tsconfigRel} 开启 "erasableSyntaxOnly": true。`,
        )
      }
      if (co.verbatimModuleSyntax !== true) {
        fail(
          'ts-verbatim-module',
          tsconfigRel,
          '未开启 compilerOptions.verbatimModuleSyntax: true',
          `将纯类型导入改为 import type 并在 ${tsconfigRel} 开启 "verbatimModuleSyntax": true。`,
        )
      }
      if (!tsrsSet.has(tsconfigRel) || !tsrsAliasSet.has(tsconfigRel)) {
        fail(
          'typecheck-tsrs-coverage',
          tsconfigRel,
          '未纳入根 package.json 的 typecheck / typecheck:tsrs 链',
          `在根 package.json 的 scripts.typecheck 与 scripts["typecheck:tsrs"] 中加入 tsrs -p ${tsconfigRel}。`,
        )
      }
      if (pkgName && !tscFilterSet.has(pkgName)) {
        fail(
          'typecheck-tsc-coverage',
          `packages/${dirName}`,
          `${pkgName} 未纳入根 package.json 的 typecheck:tsc 链`,
          `在根 package.json 的 scripts["typecheck:tsc"] 中加入 pnpm --filter ${pkgName} typecheck。`,
        )
      }
      if (!parallelTsrsSet.has(tsconfigRel)) {
        fail(
          'parallel-tsrs-coverage',
          tsconfigRel,
          '未纳入 scripts/run-parallel-gates.mjs 的 TSCONFIG_TARGETS',
          `在 scripts/run-parallel-gates.mjs 的 TSCONFIG_TARGETS 中加入 ['${dirName}', '${tsconfigRel}']。`,
        )
      }
      if (pkgName && !parallelTscSet.has(pkgName)) {
        fail(
          'parallel-tsc-coverage',
          `packages/${dirName}`,
          `${pkgName} 未纳入 scripts/run-parallel-gates.mjs 的 TSC_FILTER_TARGETS`,
          `在 scripts/run-parallel-gates.mjs 的 TSC_FILTER_TARGETS 中加入 ['${dirName}', '${pkgName}']。`,
        )
      }
    }

    const cargo = findCargoManifest(pkgDir)
    if (cargo) {
      const toml = readFileSync(cargo.full, 'utf8')
      const cargoLabel = `packages/${dirName}/${cargo.rel}`
      if (!/edition\s*=\s*"2024"/.test(toml)) {
        fail('rust-edition', cargoLabel, 'edition 不是 "2024"', `在 ${cargoLabel} 的 [package] 设置 edition = "2024"。`)
      }
      if (!/publish\s*=\s*false/.test(toml)) {
        fail(
          'rust-publish',
          cargoLabel,
          '未设置 publish = false',
          `在 ${cargoLabel} 的 [package] 添加 publish = false。`,
        )
      }
      const msrvMatch = toml.match(/rust-version\s*=\s*"([^"]+)"/)
      if (!msrvMatch || msrvMatch[1] !== EXPECTED_RUST_VERSION) {
        fail(
          'rust-msrv',
          cargoLabel,
          `rust-version 为 ${msrvMatch ? msrvMatch[1] : '缺失'}，全仓要求 "${EXPECTED_RUST_VERSION}"`,
          `在 ${cargoLabel} 设置 rust-version = "${EXPECTED_RUST_VERSION}"（见 docs/contributing/rust-and-gpu.md）。`,
        )
      }
      if (!pkg.scripts?.['test:rust']) {
        fail(
          'rust-test-script',
          `packages/${dirName}/package.json`,
          'Rust 包缺少 scripts["test:rust"]',
          `在 packages/${dirName}/package.json 添加 "test:rust" 脚本运行 cargo test。`,
        )
      }
    }
  }

  return errors
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errors = checkWorkspaceContracts()
  if (errors.length > 0) {
    console.error(`工作区契约检查失败（${errors.length} 项）：\n`)
    for (const err of errors) console.error(err + '\n')
    process.exit(1)
  }
  console.log('工作区契约检查通过（全包 tsconfig、元信息、sideEffects、README、Rust MSRV 一致）')
}
