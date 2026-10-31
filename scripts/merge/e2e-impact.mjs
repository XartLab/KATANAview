// SPDX-License-Identifier: AGPL-3.0-only
// 按改动路径挑要跑的 e2e（#1555）。e2e 起的是整个应用，不靠 import 图，所以用 `e2e/impact.json` 里一张显式的表，
// 做法同 monorepo 工具的 affected 测试（Nx affected、Turborepo filter）。纯函数：不读文件系统，调用方传改动路径与现有 spec 清单。
//
// 表的形状：{ "<路径 glob>": ["<e2e glob>", ...] }。glob 支持 `*`（不跨目录）、`**`（跨目录）与占位符 `{panel}`
// （匹配路径里的一段，值里的同名占位符换成这一段，所以 `src/panels/{panel}/**` → `e2e/{panel}*.spec.ts` 一条管所有面板）。
// 值写 `"*smoke*"` 表示冒烟集；键 `"*smoke*"` 本身是冒烟集的清单。
const SMOKE_KEY = '*smoke*'
/** 映射命中的 e2e 超过这个数就退到「PR 改的 spec + 冒烟集」。 */
export const E2E_LIMIT = 25
const PLACEHOLDER = '{panel}'

/** 把 glob 变成正则；`{panel}` 变成命名捕获组。 */
function globToRegex(glob) {
  let re = ''
  for (let i = 0; i < glob.length;) {
    if (glob.startsWith(PLACEHOLDER, i)) {
      re += '(?<panel>[^/]+)'
      i += PLACEHOLDER.length
    } else if (glob.startsWith('**/', i)) {
      re += '(?:.*/)?'
      i += 3
    } else if (glob.startsWith('**', i)) {
      re += '.*'
      i += 2
    } else if (glob[i] === '*') {
      re += '[^/]*'
      i += 1
    } else {
      re += glob[i].replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      i += 1
    }
  }
  return new RegExp(`^${re}$`)
}

const isSpec = (f) => /^e2e\/.+\.spec\.ts$/.test(f)
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * @param {object} o
 * @param {string[]} o.changed 这批改动的文件路径（相对仓库根）
 * @param {Record<string, string[]>} o.table `e2e/impact.json` 的内容
 * @param {string[]} o.specs 仓库里现有的 e2e spec 路径；表里挑出的不在其中的一律丢掉
 * @param {number} [o.limit]
 * @returns {{ own: string[], mapped: string[], smoke: string[], files: string[], truncated: boolean }}
 *   own：改动里自己带的 spec（已过滤掉不存在的）；mapped：表里命中的（不含 own）；files：最终要跑的
 */
export function selectE2e({ changed, table, specs, limit = E2E_LIMIT }) {
  const exists = new Set(specs)
  const own = [...new Set(changed.filter((f) => isSpec(f) && exists.has(f)))].sort(byName)
  const smokeSet = (table[SMOKE_KEY] ?? []).filter((f) => exists.has(f))
  const hits = new Set()
  for (const [pathGlob, targets] of Object.entries(table)) {
    if (pathGlob === SMOKE_KEY) continue
    const re = globToRegex(pathGlob)
    for (const file of changed) {
      const m = re.exec(file)
      if (!m) continue
      for (const target of targets) {
        if (target === SMOKE_KEY) {
          for (const s of smokeSet) hits.add(s)
          continue
        }
        const resolved = target.replaceAll(PLACEHOLDER, m.groups?.panel ?? '')
        const tre = globToRegex(resolved)
        for (const s of specs) if (tre.test(s)) hits.add(s)
      }
    }
  }
  const mapped = [...hits].filter((f) => !own.includes(f)).sort(byName)
  if (mapped.length > limit) {
    const smoke = smokeSet.filter((f) => !own.includes(f)).sort(byName)
    return { own, mapped: smoke, smoke, files: [...own, ...smoke], truncated: true }
  }
  return { own, mapped, smoke: smokeSet, files: [...own, ...mapped], truncated: false }
}
