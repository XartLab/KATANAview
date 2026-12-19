// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// Worker 里只引 KatanaUI 不带 React 的 @katana-ui/react/quant/format。引了带组件的出口，开发服务器给组件文件加的
// React 热更新代码要 window（KATANAUI_DIR 用源码、或 KatanaUI 链到仓库外时），整个画图 Worker 起不来：
// 2026-12-18 深度图的画家引了 @katana-ui/react/quant，市场深度、成交带全卡在「正在等订单簿」。
// 依赖规则看得见引用，但分不出 import type（类型链上的 ui/Led.tsx 不进 Worker），所以在这里只沿值引用走。

const REPO = fileURLToPath(new URL('../', import.meta.url))
const WORKERS = ['src/paint-worker.ts', 'src/flow-worker.ts', 'src/script-worker.ts', 'src/pine-worker.ts']
const ALLOWED = new Set(['@katana-ui/react/quant/format'])

/** 值引用（import / export … from，去掉整句 import type / export type）。 */
const valueImports = (text: string): string[] =>
  [...text.matchAll(/^(import|export)(\s+type\b)?[^;'"]*?from\s+'([^']+)'|^import\s+'([^']+)'/gm)]
    .filter((m) => !m[2])
    .map((m) => (m[3] ?? m[4])!)

const resolve = (from: string, spec: string): string | null => {
  const base = join(dirname(from), spec.split('?')[0]!)
  for (const path of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')])
    if (/\.tsx?$/.test(path) && existsSync(join(REPO, path))) return path
  return null
}

function reach(entry: string): Map<string, string[]> {
  const imports = new Map<string, string[]>()
  const queue = [entry]
  while (queue.length) {
    const file = queue.pop()!
    if (imports.has(file)) continue
    const specs = valueImports(readFileSync(join(REPO, file), 'utf8'))
    imports.set(file, specs)
    for (const spec of specs) {
      const next = spec.startsWith('.') ? resolve(file, spec) : null
      if (next) queue.push(next)
    }
  }
  return imports
}

describe('Worker 的值引用不碰 KatanaUI 的 React 出口', () => {
  for (const worker of WORKERS.filter((path) => existsSync(join(REPO, path))))
    it(worker, () => {
      const graph = reach(worker)
      expect(graph.size).toBeGreaterThan(1)
      const bad = [...graph].flatMap(([file, specs]) =>
        specs
          .filter((spec) => spec.startsWith('@katana-ui/react') && !ALLOWED.has(spec))
          .map((spec) => `${relative(REPO, join(REPO, file))} → ${spec}`),
      )
      expect(bad).toEqual([])
    })
})
