// SPDX-License-Identifier: AGPL-3.0-only
// 按改动路径挑要跑的 e2e（#1555）。e2e 起的是整个应用，不靠 import 图，所以用 `e2e/impact.json` 里一张显式的表，
// 做法同 monorepo 工具的 affected 测试（Nx affected、Turborepo filter）。纯函数：不读文件系统，调用方传改动路径与现有 spec 清单。
//
// 表的形状：{ "<路径 glob>": ["<e2e glob>", ...] }。glob 支持 `*`（不跨目录）、`**`（跨目录）与占位符 `{panel}`
// （匹配路径里的一段，值里的同名占位符换成这一段，所以 `src/panels/{panel}/**` → `e2e/{panel}*.spec.ts` 一条管所有面板）。
// 键前面加 `=` 是独占规则：被它命中的文件不再交给别的规则。
// 值写 `"*smoke*"` 表示冒烟集；键 `"*smoke*"` 本身是冒烟集的清单。
const SMOKE_KEY = '*smoke*'
/** 映射命中的 e2e 超过这个数就退到「PR 改的 spec + 冒烟集」。 */
export const E2E_LIMIT = 25
const PLACEHOLDER = '{panel}'
/** 键以 `=` 开头的规则是「独占」的：它命中的改动文件只交给独占规则，别的规则不再看这个文件（#1320：面板目录下的 locales/*.po 只该触发语言相关的 spec，不该触发那个面板的 spec）。 */
const EXCLUSIVE = '='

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

/** 路径 glob 在第一个通配符之前的长度：越长越具体。 */
const prefixLength = (glob) => (glob.search(/[*{]/) === -1 ? glob.length : glob.search(/[*{]/))

/**
 * @param {object} o
 * @param {string[]} o.changed 这批改动的文件路径（相对仓库根）
 * @param {Record<string, string[]>} o.table `e2e/impact.json` 的内容
 * @param {string[]} o.specs 仓库里现有的 e2e spec 路径；表里挑出的不在其中的一律丢掉
 * @param {number} [o.limit]
 * @returns {{ own: string[], mapped: string[], matched: number, cut: string[], files: string[], truncated: boolean }}
 *   own：改动里自己带的 spec（已过滤掉不存在的，永远全跑）；matched：表里命中的个数（不含 own）；
 *   mapped：最终跑的、不是 own 的；cut：命中了但超出上限被砍掉的；files：最终要跑的。
 *   命中超过上限时，总数填到上限，次序：own → 冒烟集 → 命中的按「规则具体程度」（路径前缀在第一个通配符前的长度，长的先；
 *   一样长的，被不同规则命中次数多的先，再一样的，匹配到 spec 少的 e2e glob 先）。第二级是在协调者给的次序上加的：
 *   只按前缀和 glob 大小排，#1514 里 `language*`（匹配 4 个）会输给只命中一条规则的 `main-menu`，被砍掉的正是 i18n 改动最该跑的 spec。
 */
export function selectE2e({ changed, table, specs, limit = E2E_LIMIT }) {
  const exists = new Set(specs)
  const own = [...new Set(changed.filter((f) => isSpec(f) && exists.has(f)))].sort(byName)
  const smokeSet = (table[SMOKE_KEY] ?? []).filter((f) => exists.has(f))
  // 冒烟集是兜底：它自己超过上限时上限跟着涨，不然「超限就退到冒烟集」会把冒烟集也砍掉（2026-11-25 冒烟集到 26 个，上限 25）。
  limit = Math.max(limit, smokeSet.length)
  /** spec → {prefix, size, rules}：命中它的各规则里最具体的那个，加上命中它的不同规则有几条 */
  const hits = new Map()
  const note = (spec, prefix, size, rule) => {
    const old = hits.get(spec) ?? { prefix: -1, size: Infinity, rules: new Set() }
    old.rules.add(rule)
    if (prefix > old.prefix || (prefix === old.prefix && size < old.size)) {
      old.prefix = prefix
      old.size = size
    }
    hits.set(spec, old)
  }
  const exclusiveRes = Object.keys(table)
    .filter((key) => key.startsWith(EXCLUSIVE))
    .map((key) => globToRegex(key.slice(EXCLUSIVE.length)))
  const taken = new Set(changed.filter((file) => exclusiveRes.some((re) => re.test(file))))
  for (const [key, targets] of Object.entries(table)) {
    if (key === SMOKE_KEY) continue
    const exclusive = key.startsWith(EXCLUSIVE)
    const pathGlob = exclusive ? key.slice(EXCLUSIVE.length) : key
    const re = globToRegex(pathGlob)
    const prefix = prefixLength(pathGlob)
    for (const file of changed) {
      if (!exclusive && taken.has(file)) continue
      const m = re.exec(file)
      if (!m) continue
      for (const target of targets) {
        if (target === SMOKE_KEY) {
          for (const sp of smokeSet) note(sp, prefix, smokeSet.length, pathGlob)
          continue
        }
        const tre = globToRegex(target.replaceAll(PLACEHOLDER, m.groups?.panel ?? ''))
        const matched = specs.filter((sp) => tre.test(sp))
        for (const sp of matched) note(sp, prefix, matched.length, pathGlob)
      }
    }
  }
  const candidates = [...hits.keys()].filter((f) => !own.includes(f))
  const byRank = (a, b) => {
    const x = hits.get(a)
    const y = hits.get(b)
    return y.prefix - x.prefix || y.rules.size - x.rules.size || x.size - y.size || byName(a, b)
  }
  if (candidates.length + own.length <= limit) {
    const mapped = candidates.sort(byName)
    return { own, mapped, matched: mapped.length, cut: [], files: [...own, ...mapped], truncated: false }
  }
  const smoke = smokeSet.filter((f) => !own.includes(f))
  const rest = candidates.filter((f) => !smoke.includes(f)).sort(byRank)
  const room = Math.max(0, limit - own.length)
  const mapped = [...smoke, ...rest].slice(0, room)
  const cut = candidates.filter((f) => !mapped.includes(f)).sort(byName)
  return { own, mapped, matched: candidates.length, cut, files: [...own, ...mapped], truncated: true }
}
