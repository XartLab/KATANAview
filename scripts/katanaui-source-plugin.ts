// SPDX-License-Identifier: AGPL-3.0-only
// 本地联调 KatanaUI（只在开发服务器里，apply: 'serve'）：设了 KATANAUI_DIR（指向 KatanaUI 仓库根目录的本机克隆）时，
// 把 `@katana-ui/*` 的导入直接解析到那份克隆的源码（包 exports 里的 source / katana-source 条件），改组件存盘即热更新，
// 不用先在 KatanaUI 合并、打标签、`pnpm bump:katanaui`、重装依赖才看到效果。
// 没设 KATANAUI_DIR 时插件什么都不做，照旧用 package.json 里按标签锁的 git 依赖；打包、CI、e2e 都不受影响（只用标签，见 AGENTS.md「按批升，认标签」）。
// 用法：`KATANAUI_DIR=../KatanaUI pnpm dev`（那份克隆先 `pnpm install`、`pnpm tokens:sync`）。见 docs/contributing/setup.md。

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite-plus'

type ExportTarget = string | { [condition: string]: string | undefined }

/** KatanaUI 里本插件接管的包：包名 → 仓库里的目录。 */
export const KATANAUI_PACKAGES: Record<string, string> = {
  '@katana-ui/react': 'packages/react',
  '@katana-ui/tokens': 'packages/tokens',
  '@katana-ui/logos': 'packages/logos',
}

const SOURCE_CONDITIONS = ['source', 'katana-source']

/** 从一份 exports 的某一项里取源码路径：字符串原样用；对象取 source / katana-source，没有就不接管（交回默认解析）。 */
export function sourceEntry(target: ExportTarget | undefined): string | undefined {
  if (target === undefined) return undefined
  if (typeof target === 'string') return target
  for (const condition of SOURCE_CONDITIONS) {
    const entry = target[condition]
    if (entry !== undefined) return entry
  }
  return undefined
}

/** 把 `@katana-ui/react/quant` 这种导入拆成包名与 exports 的键（`./quant`）；不是接管的包返回 undefined。 */
export function splitSpecifier(id: string): { name: string; subpath: string } | undefined {
  for (const name of Object.keys(KATANAUI_PACKAGES)) {
    if (id === name) return { name, subpath: '.' }
    if (id.startsWith(`${name}/`)) return { name, subpath: `.${id.slice(name.length)}` }
  }
  return undefined
}

/** 建好「导入 → 绝对路径」的解析函数；读不到包的 exports 时报错退出，不悄悄退回 git 依赖（免得以为在用源码其实没有）。 */
export function createSourceResolver(root: string): (id: string) => string | undefined {
  const exportsByName = new Map<string, Record<string, ExportTarget>>()
  for (const [name, dir] of Object.entries(KATANAUI_PACKAGES)) {
    const manifest = join(root, dir, 'package.json')
    if (!existsSync(manifest))
      throw new Error(`KATANAUI_DIR=${root} 下没有 ${dir}/package.json；它应指向 KatanaUI 仓库根目录`)
    exportsByName.set(name, JSON.parse(readFileSync(manifest, 'utf8')).exports ?? {})
  }
  return (id) => {
    const parts = splitSpecifier(id)
    if (parts === undefined) return undefined
    const entry = sourceEntry(exportsByName.get(parts.name)?.[parts.subpath])
    return entry === undefined ? undefined : join(root, KATANAUI_PACKAGES[parts.name], entry)
  }
}

// 新目录随下一批标签进入锁定版。联调时按当前目录声明能力，不让旧标签出现打不开的选项。
export const linkedCatalog = (pkg: string) =>
  JSON.stringify(existsSync(join(pkg, 'src/a2ui/components/katana-linked.tsx')))

export function katanauiSourcePlugin(dir = process.env.KATANAUI_DIR): Plugin | undefined {
  if (!dir) return undefined
  const root = resolve(dir)
  const resolveSource = createSourceResolver(root)
  return {
    name: 'katana:katanaui-source',
    apply: 'serve',
    enforce: 'pre',
    config: () => ({
      // 源码在仓库外面，开发服务器默认不给读；React 只留应用这一份，免得两份 React 让 hooks 报错。
      server: { fs: { allow: [root, process.cwd()] } },
      // React、校验器和 A2UI 的上下文都必须来自同一个实例。
      resolve: { dedupe: ['react', 'react-dom', 'zod', '@a2ui/react', '@a2ui/web_core'] },
      define: { __KATANA_LINKED_A2UI__: linkedCatalog(join(root, 'packages/react')) },
      // 源码不进预构建，否则改了不热更新。
      optimizeDeps: { exclude: Object.keys(KATANAUI_PACKAGES) },
    }),
    configResolved: (config) => config.logger.info(`[katanaui] 用本地源码：${root}`),
    resolveId: (id) => resolveSource(id),
  }
}
