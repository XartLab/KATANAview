// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

// 换皮不改组件（#1862）：组件只读语义 token，别的项目覆盖 tokens.css 里的变量就能换皮（docs/theming.md）。
// 所以件里出现的每个 var(--x)（含 Tailwind 的 h-(--x) 简写）都得是 tokens.css 里声明过的名字；写了没声明的名字，换皮的人覆盖了也没用。
// 三类不是 token：Radix 在打开的弹层上量好写进来的 --radix-*，动效入场用的 --k-in-*（带 fallback，由调用方覆盖），Tailwind 自己的 --tw-*。
const SRC = new URL('.', import.meta.url).pathname
const RUNTIME = [/^--radix-/, /^--k-in-/, /^--tw-/]

const walk = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir).flatMap((name) => {
        const full = join(dir, name)
        return statSync(full).isDirectory() ? walk(full) : [full]
      })
    : []

const tokens = new Set(
  [...readFileSync(join(SRC, 'tokens/tokens.css'), 'utf8').matchAll(/^\s*(--[\w-]+)\s*:/gm)].map((m) => m[1]),
)

/** 文件里引用的变量名：var(--x、h-(--x) 简写；文件自己声明的（[--x:…] 与 `--x:`）不算引用。 */
function referenced(text: string): string[] {
  const own = new Set([...text.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
  return [...text.matchAll(/(?:var\(|[\w-]\()\s*(--[\w-]+)/g)].map((m) => m[1]).filter((name) => !own.has(name))
}

const files = ['primitives', 'patterns', 'lib', 'quant']
  .flatMap((dir) => walk(join(SRC, dir)))
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))

describe('组件只读 tokens.css 里的变量', () => {
  it('扫到了件（目录没搬走、正则没失效）', () => {
    expect(files.length).toBeGreaterThan(15)
    expect(files.flatMap((f) => referenced(readFileSync(f, 'utf8'))).length).toBeGreaterThan(20)
  })

  it('每个 var(--x) 都是 token，或是运行时变量', () => {
    const bad = files.flatMap((file) =>
      referenced(readFileSync(file, 'utf8'))
        .filter((name) => !tokens.has(name) && !RUNTIME.some((re) => re.test(name)))
        .map((name) => `${file.slice(SRC.length)}：${name}`),
    )
    expect(bad).toEqual([])
  })
})
