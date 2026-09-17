// docs/ai-navigation.test.ts —— 让 AI 导航图不能烂掉。
//
// docs/AI_NAVIGATION.md 是 agent 的入口地图（看懂 → 调用 → 组合 → 修改）。地图最大的失效模式
// 不是写错，是**悄悄过期**：文件改名/删除后地图还指着旧路径，下一个 agent 按图索骥扑空。
// 本测试把地图里出现的每个仓内路径当断言：路径不存在就红。
//
// 刻意不校验行号——行号会正常漂移，它在地图里只是锚点不是契约。

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const mapPath = join(repoRoot, 'docs', 'AI_NAVIGATION.md')

/** 从 markdown 里抽出所有反引号包裹、看起来像仓内相对路径的 token。 */
function repoPathsIn(markdown: string): string[] {
  const hits = markdown.match(/`[^`\n]+`/g) ?? []
  const paths = new Set<string>()
  for (const raw of hits) {
    let token = raw.slice(1, -1).trim()
    // 去掉行号锚点后缀，如 `lib/kd-feed.ts:27` 与 `:1265`
    token = token.replace(/:\d+(-\d+)?$/, '')
    if (token.startsWith(':') || token.includes(' ')) continue
    if (!/^[\w.@-]+(\/[\w.@*-]+)+$/.test(token)) continue // 必须含至少一个 /
    if (!/\.(ts|tsx|md|json|toml)$/.test(token)) continue // 只校验具体文件
    if (token.includes('*')) continue // glob 不校验
    paths.add(token)
  }
  return [...paths]
}

describe('docs/AI_NAVIGATION.md', () => {
  const markdown = readFileSync(mapPath, 'utf8')
  const paths = repoPathsIn(markdown)

  it('extracts a meaningful set of repo paths to check', () => {
    // 低于这个数说明抽取正则失效了（或地图被掏空），本测试就变成了空转
    expect(paths.length).toBeGreaterThanOrEqual(12)
  })

  it.each(paths.map((p) => [p]))('references an existing file: %s', (relative) => {
    expect(existsSync(join(repoRoot, relative)), `${relative} 不存在（AI_NAVIGATION.md 过期）`).toBe(true)
  })

  it('states that crates/ is a frozen archive (ADR-0001)', () => {
    expect(markdown).toContain('冻结档案')
    expect(markdown).toMatch(/ADR-0001|0001-freeze-rust-gpui-kernel/)
  })

  it('never lists crates/ as a subsystem entry point', () => {
    // §3 是「子系统 → 唯一入口」表；冻结档案不是任何子系统的入口，出现在这里就是误导
    const start = markdown.indexOf('## 3. 子系统')
    const end = markdown.indexOf('## 4. ')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    expect(markdown.slice(start, end)).not.toContain('crates/')
  })

  it('keeps the structural gate wired into pnpm lint', () => {
    // 地图第 1 节承诺 `pnpm lint` 会跑结构闸；承诺与 package.json 必须一致
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>
    }
    expect(pkg.scripts['lint:structure']).toContain('sentrux')
    expect(pkg.scripts.lint).toContain('lint:structure')
  })
})
