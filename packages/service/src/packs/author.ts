// SPDX-License-Identifier: AGPL-3.0-only
// 扩展作者的命令行逻辑（#2060，决策记录 0052 起）：从模板起一个包（create）、按清单 schema 校验并试取一次数据集（check）、
// 打成 tarball（pack，带前端部件的先打成单文件）。命令的形状与「先试取再装」照 DeepSeek Harness 的 `dsh plugin` 与 `dsh doctor`
// （deepseek-ai/deepseek-harness，MIT，2026-11-15 读 docs/architecture.md）：只做这一版要用的几条。
import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Plugin } from 'vite'
import { createRunnerHost } from '../runners/host.ts'
import { standardOf } from '../exchanges/custom/config.ts'
import { providerFor, queryCustom } from '../exchanges/custom/query.ts'
import type { DatasetItemData } from './categories/datasets.ts'
import {
  DATASETS_PATH,
  datasetCatalog,
  datasetCatalogSchema,
  renderDatasetTypes,
  type DatasetCatalog,
} from './dataset-catalog.ts'
import { createDefaultPackRegistry } from './index.ts'
import { PackError } from './types.ts'

const run = promisify(execFile)

export const TEMPLATE_ENV = 'KATANA_PACK_TEMPLATE'
const ID_PATTERN = /^[a-z][a-z0-9-]{1,63}$/

function here(): string {
  return dirname(fileURLToPath(import.meta.url))
}

/** 模板目录：环境变量优先；否则从源码往上找 templates/katana-pack（模板现在随本仓库，以后会搬到独立仓库，那时用环境变量指过去）。 */
export async function templateDir(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const given = env[TEMPLATE_ENV]?.trim()
  if (given) return given
  let dir = here()
  for (let depth = 0; depth < 8; depth += 1) {
    const candidate = join(dir, 'templates', 'katana-pack')
    if (
      await stat(join(candidate, 'package.json')).then(
        () => true,
        () => false,
      )
    )
      return candidate
    dir = dirname(dir)
  }
  throw new PackError(`找不到模板目录；用环境变量 ${TEMPLATE_ENV} 指到模板（含 package.json 的目录）`)
}

/** 目录名 → 包 id：去掉 katana-pack- 前缀，非字母数字换成短横线。 */
export function idFromDir(dir: string): string {
  return basename(resolve(dir))
    .toLowerCase()
    .replace(/^katana-pack-/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export type CreateOptions = { id?: string; name?: string; author?: string; now?: () => Date; template?: string }

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* walk(path)
    else if (entry.isFile()) yield path
  }
}

/** 从模板起一个包：目标目录要不存在或是空的；{{id}}、{{name}}、{{year}}、{{author}} 换成实际的值。返回包 id 与写了哪些文件。 */
export async function createPack(
  target: string,
  options: CreateOptions = {},
): Promise<{ id: string; dir: string; files: string[] }> {
  const dir = resolve(target)
  const id = options.id ?? idFromDir(dir)
  if (!ID_PATTERN.test(id))
    throw new PackError(`包 id「${id}」不合格：要小写字母开头，字母、数字、短横线，2 到 64 个字符（用 --id 指定）`)
  const existing = await readdir(dir).catch(() => null)
  if (existing && existing.length > 0) throw new PackError(`${dir} 不是空目录，不覆盖`)
  const source = options.template ?? (await templateDir())
  await mkdir(dir, { recursive: true })
  const values: Record<string, string> = {
    id,
    name: options.name ?? id,
    year: String((options.now?.() ?? new Date()).getFullYear()),
    author: options.author ?? 'The pack authors',
  }
  const files: string[] = []
  for await (const path of walk(source)) {
    const relative = path.slice(source.length + 1)
    const out = join(dir, relative)
    await mkdir(dirname(out), { recursive: true })
    const text = await readFile(path, 'utf8')
    await writeFile(
      out,
      text.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => values[key] ?? whole),
    )
    files.push(relative)
  }
  // 模板里的示例部件要用数据集类型：它们跟当前的目录生成，不随模板存一份会过期的拷贝（`katana-pack types` 可以随时再生成）。
  const typesFile = join('optional', 'widget', 'src', 'katana-datasets.d.ts')
  await writeDatasetTypes(dir, { out: typesFile })
  files.push(typesFile)
  return { id, dir, files: files.sort() }
}

/** 本机服务的地址、token，与它允许的 Origin（服务不收没有 Origin 的请求，决策记录 0020，所以要写明，命令行才能替人出示一个）。 */
export type ServiceTarget = { url: string; token: string; origin: string }

/** 部件源码里放数据集类型声明的默认位置（相对包目录）；`create` 与 `types` 都写它。 */
export const DATASET_TYPES_FILE = 'widgets-src/katana-datasets.d.ts'

/**
 * 取数据集目录：给了本机服务的地址与 token 就问它的 `GET /datasets`（所见即服务现在认的）；不给就用命令行自带的那一份
 * （同一个函数，随这份代码走，不用起服务）。
 */
export async function loadCatalog(service?: ServiceTarget): Promise<DatasetCatalog> {
  if (!service) return datasetCatalog()
  const reply = await fetch(new URL(DATASETS_PATH, service.url), {
    headers: { authorization: `Bearer ${service.token}`, origin: service.origin },
    signal: AbortSignal.timeout(10_000),
  })
  if (!reply.ok)
    throw new PackError(
      `本机服务的 ${DATASETS_PATH} 回了 ${reply.status}：地址、token 或 --origin 不对，或服务版本太旧`,
    )
  return datasetCatalogSchema.parse(await reply.json())
}

/** 生成数据集类型声明写到 out（默认包目录下的 DATASET_TYPES_FILE），返回写在哪与收了几个数据集。 */
export async function writeDatasetTypes(
  dir: string,
  options: { out?: string; service?: ServiceTarget } = {},
): Promise<{ file: string; count: number }> {
  const catalog = await loadCatalog(options.service)
  const file = resolve(dir, options.out ?? DATASET_TYPES_FILE)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, renderDatasetTypes(catalog))
  return { file, count: catalog.datasets.length }
}

export type CheckReport = {
  /** 包过了装载层的全部校验。 */
  ok: boolean
  id: string | null
  /** 不过的原因（装载层的话原样）。 */
  errors: string[]
  /** 试取数据集的结果，一项一行：成功写行数，失败写原因；没联网或没试的写明白。 */
  trials: string[]
  /** 不致命的提醒。 */
  warnings: string[]
}

export type CheckOptions = {
  /** 不联网：只校验，不试取。 */
  offline?: boolean
  /** 试取的每项最多等多久（毫秒）。 */
  trialTimeoutMs?: number
  /** 试取要用的参数（数据集编号 → 参数）；不给就用空参数。 */
  params?: Record<string, Record<string, unknown>>
}

/**
 * 校验一个包并试取一次每个数据集。校验就是装载层自己的那一遍（清单外壳、每类 schema、文件是否存在与不越界、权限覆盖）：
 * 装在一个只给这次用的登记表里，人确认权限这一步由作者自己负责（这就是他的包）。
 * 试取：按配置接的数据源用它的配置发一次请求（要 token 的跳过并写明）；运行器真起一次进程，问它每个数据集要一张表。
 */
export async function checkPack(dir: string, options: CheckOptions = {}): Promise<CheckReport> {
  const report: CheckReport = { ok: false, id: null, errors: [], trials: [], warnings: [] }
  const host = createRunnerHost()
  const registry = createDefaultPackRegistry({}, host)
  try {
    const inspection = await registry.inspect(dir)
    report.id = inspection.id
    await registry.load(dir, { confirmed: inspection.permissions })
    report.ok = true
    // 工具与看板只查了外壳：组件名、数的来源、面板种类的深校验在前端（src/analysis、src/workspace），服务包不能依赖它们。
    if ((inspection.contributes.tools ?? 0) + (inspection.contributes.boards ?? 0) > 0)
      report.warnings.push('只查了外壳：工具与看板的深校验在装进应用时做（命令行暂不跑）')
    const missing = await filesMissingFromTarball(dir)
    if (missing.kind === 'error') report.warnings.push(`没能核对打包清单：${missing.message}`)
    else if (missing.files.length > 0) {
      report.ok = false
      report.errors.push(
        `清单引用的文件不在 pnpm pack 的文件清单里（装上去会缺文件；检查 package.json 的 files）：${missing.files.join('、')}`,
      )
      return report
    }
    if (options.offline) {
      report.warnings.push('没有试取数据集（--offline）')
      return report
    }
    const timeout = options.trialTimeoutMs ?? 30_000
    for (const item of registry.items('datasets', inspection.id)) {
      const data = item.data as DatasetItemData
      if (data.kind !== 'source') continue
      for (const id of data.datasets) {
        const label = `${item.id} › ${id}`
        if (data.config.auth.type !== 'none') {
          report.trials.push(`${label}：要 token，没试取（装进工作台后在「数据源」里填）`)
          continue
        }
        const signal = AbortSignal.timeout(timeout)
        try {
          const table = await queryCustom(data.config, id, options.params?.[id] ?? {}, {
            provider: providerFor(data.config, id),
            signal,
          })
          const columns = standardOf(id).fields.length
          report.trials.push(`${label}：取到 ${table.rows.length} 行，${columns} 列`)
        } catch (error) {
          report.trials.push(`${label}：试取失败：${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    for (const { runner } of host.runners()) {
      const failure = runner.failure()
      if (failure) {
        report.trials.push(`运行器 ${runner.id}：起不来：${failure.message}`)
        continue
      }
      for (const spec of runner.datasets()) {
        const label = `运行器 ${runner.id} › ${spec.id}`
        const job = runner.submit(spec.id, options.params?.[spec.id] ?? {})
        const timer = setTimeout(() => job.cancel(true), timeout)
        try {
          const table = await job.result
          report.trials.push(`${label}：取到 ${table.rows.length} 行，${spec.fields.length} 列`)
        } catch (error) {
          report.trials.push(`${label}：试取失败：${error instanceof Error ? error.message : String(error)}`)
        } finally {
          clearTimeout(timer)
        }
      }
    }
    if (report.trials.length === 0) report.warnings.push('这个包没有数据集，没有可试取的')
    return report
  } catch (error) {
    report.ok = false
    report.errors.push(error instanceof Error ? error.message : String(error))
    return report
  } finally {
    await registry.dispose().catch(() => undefined)
    await host.close().catch(() => undefined)
  }
}

/** 清单里引用的文件路径：file、source、declaration、wasm、entry 这些键，加运行器 args 里真有这个文件的。 */
export async function referencedFiles(dir: string): Promise<string[]> {
  const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as {
    katana?: { contributes?: Record<string, unknown> }
  }
  const out = new Set<string>()
  const norm = (path: string) => path.replace(/^\.\//, '')
  const walkValue = async (key: string, value: unknown): Promise<void> => {
    if (Array.isArray(value)) {
      if (key === 'args') {
        for (const item of value)
          if (
            typeof item === 'string' &&
            (await stat(join(dir, item)).then(
              (one) => one.isFile(),
              () => false,
            ))
          )
            out.add(norm(item))
        return
      }
      for (const item of value) await walkValue(key, item)
    } else if (value && typeof value === 'object') {
      for (const [name, item] of Object.entries(value)) await walkValue(name, item)
    } else if (typeof value === 'string' && ['file', 'source', 'declaration', 'wasm', 'entry'].includes(key))
      out.add(norm(value))
  }
  await walkValue('contributes', manifest.katana?.contributes ?? {})
  return [...out].sort()
}

/** 对照 `pnpm pack --dry-run` 的文件清单：清单引用的文件不在里面就是装上去会丢。pnpm 跑不了只返回原因，不当错误。 */
export async function filesMissingFromTarball(
  dir: string,
  list: (cwd: string) => Promise<string[]> = packedFiles,
): Promise<{ kind: 'ok'; files: string[] } | { kind: 'error'; message: string }> {
  try {
    const packed = new Set(await list(dir))
    return { kind: 'ok', files: (await referencedFiles(dir)).filter((path) => !packed.has(path)) }
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message.split('\n')[0]! : String(error) }
  }
}

async function packedFiles(cwd: string): Promise<string[]> {
  const { stdout } = await run('pnpm', ['pack', '--dry-run', '--json'], { cwd, timeout: 60_000 })
  const parsed = JSON.parse(stdout.slice(stdout.indexOf('{'))) as { files: Array<{ path: string }> }
  return parsed.files.map((file) => file.path)
}

/** 一份报告写成人看的文字。 */
export function formatReport(report: CheckReport): string {
  const lines: string[] = []
  if (report.ok) lines.push(`通过：${report.id}`)
  else lines.push(`不通过${report.id ? `：${report.id}` : ''}`, ...report.errors)
  for (const line of report.trials) lines.push(`  试取 ${line}`)
  for (const line of report.warnings) lines.push(`  注意 ${line}`)
  return lines.join('\n')
}

const WIDGET_SOURCES = ['.tsx', '.ts', '.jsx', '.js']

/** 找出清单里要先编译的部件：入口是 dist/<名>.js、源码在 widgets-src/<名>.<后缀> 的。入口文件已经在、又没有源码的不动。 */
export async function widgetBuilds(dir: string): Promise<Array<{ entry: string; source: string }>> {
  const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as {
    katana?: { contributes?: { widgets?: Array<{ entry: string }> } }
  }
  const builds: Array<{ entry: string; source: string }> = []
  for (const { entry } of manifest.katana?.contributes?.widgets ?? []) {
    const name = entry.replace(/^dist\//, '').replace(/\.js$/, '')
    for (const suffix of WIDGET_SOURCES) {
      const source = join(dir, 'widgets-src', `${name}${suffix}`)
      if (
        await stat(source).then(
          () => true,
          () => false,
        )
      ) {
        builds.push({ entry, source })
        break
      }
    }
  }
  return builds
}

/** 仓库根（有 pnpm-workspace.yaml 的那层）；部件的 React 与 SDK 从这里解析（SDK 还没发到 npm）。 */
async function repoRoot(): Promise<string> {
  let dir = here()
  for (let depth = 0; depth < 8; depth += 1) {
    if (
      await stat(join(dir, 'pnpm-workspace.yaml')).then(
        () => true,
        () => false,
      )
    )
      return dir
    dir = dirname(dir)
  }
  throw new PackError('找不到仓库根：部件现在只能在 KatanaConsole 仓库里编译（SDK 还没发布到 npm）')
}

/**
 * 部件页的 CSP 只放行内联脚本与 data: 的字体、图片，没有外链样式（决策记录 0053）：所以部件的 CSS 不能是旁边的 .css 文件，要连同字体一起进入口脚本里，
 * 运行时由脚本往 `<head>` 放一个 `<style>`（样式放行 'unsafe-inline'）。做法同 vite-plugin-css-injected-by-js（MIT，2026-11-21 读它的 README，只取这个做法，没有抄代码）。
 */
function injectCssPlugin(): Plugin {
  return {
    name: 'katana-widget-inject-css',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const css: string[] = []
      for (const [name, asset] of Object.entries(bundle)) {
        if (asset.type === 'asset' && name.endsWith('.css')) {
          css.push(String(asset.source))
          delete bundle[name]
        }
      }
      if (css.length === 0) return
      const chunk = Object.values(bundle).find((item) => item.type === 'chunk' && item.isEntry)
      if (chunk?.type !== 'chunk') throw new PackError('部件的样式没有入口脚本可以放')
      // 放在最前面：入口脚本一跑，样式已经在了，首屏不闪。JSON.stringify 转义引号与换行；`</style` 不会出现在 CSS 里，且这里是脚本里的字符串，不经 HTML 解析。
      chunk.code = `(function(){var s=document.createElement("style");s.textContent=${JSON.stringify(css.join('\n'))};document.head.appendChild(s)})();\n${chunk.code}`
    },
  }
}

/** 部件源码在包目录里，解析不到仓库的依赖（@katana-ui/*）：这些名字改从仓库根解析（React 与 SDK 另有别名，见 buildWidget）。 */
function repoResolvePlugin(root: string): Plugin {
  return {
    name: 'katana-widget-repo-resolve',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!source.startsWith('@katana-ui/') || importer?.startsWith(root)) return null
      return this.resolve(source, join(root, 'package.json'), { ...options, skipSelf: true })
    },
  }
}

/**
 * 把一个部件源码打成单文件脚本（IIFE，React 与 SDK 一起打进去）；照 e2e/fixtures/extensions/build.mjs。
 * 部件用了 CSS（例如 `@katana/widget-sdk/client/katana-ui.css`）时：Tailwind 在这里编译，字体按 data: 内联（assetsInlineLimit 一律内联），样式随脚本注入。
 */
export async function buildWidget(dir: string, build: { entry: string; source: string }): Promise<string> {
  const root = await repoRoot()
  const require = createRequire(join(root, 'package.json'))
  // 动态引入：只有真有部件要编译的时候才加载 vite 与 Tailwind。
  const { build: viteBuild } = await import('vite')
  const { default: tailwindcss } = await import('@tailwindcss/vite')
  // 次序有意义：别名按前缀匹配，更长的写在前面（client/katana-ui.css 不能被 client 吃掉）。
  const alias: Record<string, string> = {
    '@katana/widget-sdk/client/katana-ui.css': join(root, 'packages/widget-sdk/src/client/katana-ui.css'),
    '@katana/widget-sdk/client/react': join(root, 'packages/widget-sdk/src/client/react.ts'),
    '@katana/widget-sdk/client': join(root, 'packages/widget-sdk/src/client/index.ts'),
    '@katana/widget-sdk': join(root, 'packages/widget-sdk/src/index.ts'),
  }
  for (const name of ['react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client', 'react', 'react-dom'])
    alias[name] = require.resolve(name)
  const name = build.entry.replace(/^dist\//, '').replace(/\.js$/, '')
  await viteBuild({
    root: dir,
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    plugins: [repoResolvePlugin(root), tailwindcss(), injectCssPlugin()],
    resolve: { alias, dedupe: ['react', 'react-dom'] },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: true,
      outDir: join(dir, dirname(build.entry)),
      emptyOutDir: false,
      minify: true,
      sourcemap: false,
      // 字体与图片一律按 data: 放进样式（CSP 的 font-src 只认 data:，单独成文件的资源在沙箱里会被拦下且没有提示）。
      assetsInlineLimit: () => true,
      lib: { entry: build.source, name: 'katanaWidget', formats: ['iife'], fileName: () => `${name}.js` },
      // 依赖里的 "use client" 指令（framer-motion 等）对单文件脚本没有意义，每个文件报一条，淹掉真正的警告。
      rollupOptions: {
        onwarn(warning, defaultHandler) {
          if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') defaultHandler(warning)
        },
      },
    },
  })
  return join(dir, build.entry)
}

/** 打包：先校验（不过就不打），再编译部件，最后 pnpm pack 出 tarball。返回 tarball 路径。 */
export async function packPack(
  dir: string,
  out: string,
  log: (line: string) => void,
  options: CheckOptions = { offline: true },
): Promise<string> {
  const absolute = resolve(dir)
  for (const build of await widgetBuilds(absolute)) {
    log(`编译部件 ${build.entry}`)
    await buildWidget(absolute, build)
  }
  const report = await checkPack(absolute, options)
  if (!report.ok) throw new PackError(formatReport(report))
  await mkdir(out, { recursive: true })
  const { stdout } = await run('pnpm', ['pack', '--pack-destination', resolve(out)], { cwd: absolute })
  const tarball = stdout.trim().split('\n').at(-1)?.trim() ?? ''
  if (!tarball) throw new PackError('pnpm pack 没有给出 tarball 路径')
  return resolve(out, basename(tarball))
}
