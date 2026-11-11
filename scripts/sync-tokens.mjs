// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

// design/tokens.json + src/styles/motion.tokens.json → src/styles/tokens.css
// token 名与组件卡、原型（prototypes/chart-engine/tokens.css）完全一致，卡里的 CSS 可以原样搬进来。
// 主题：:root 是 Console（默认）；其余已实装的主题各出一块 :root[data-theme='…']，只写与 Console 不同的值（引用型 token 随被引用的值走，不用重写）。
// 有 reduced 的 token（玻璃）在「减少透明度」时另出一块 :root[data-theme='…'][data-transparency='reduced']。Paper 这一版没有实装，不出。

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tokens = JSON.parse(readFileSync(resolve(root, 'design/tokens.json'), 'utf8'))
const motion = JSON.parse(readFileSync(resolve(root, 'src/styles/motion.tokens.json'), 'utf8'))
const target = resolve(root, 'src/styles/tokens.css')

const cssValue = (value) => String(value).replace(/\{([^}]+)\}/g, (_, name) => `var(--${name})`)

/** 弹簧 → CSS linear() 缓动 + 时长（与 motion.ts 里 motion/react 用的是同一组参数）。 */
function springEasing({ stiffness, damping, mass }) {
  const dt = 1 / 600
  const points = []
  let x = 0
  let v = 0
  let t = 0
  while (t < 2) {
    const a = (-stiffness * (x - 1) - damping * v) / mass
    v += a * dt
    x += v * dt
    t += dt
    points.push([t, x])
    if (t > 0.1 && Math.abs(x - 1) < 0.001 && Math.abs(v) < 0.01) break
  }
  const total = points[points.length - 1][0]
  const samples = Array.from({ length: 25 }, (_, i) => {
    if (i === 0) return 0
    const at = (total * i) / 24
    const nearest = points.reduce((best, point) => (Math.abs(point[0] - at) < Math.abs(best[0] - at) ? point : best))
    return Math.round(nearest[1] * 1000) / 1000
  })
  return { easing: `linear(${samples.join(', ')})`, ms: Math.round(total * 1000) }
}

/** 已实装、要出样式块的主题（Console 在 :root，不在这里）。 */
const THEMES = ['graphite']

/**
 * 「红涨绿跌」（#456、决策记录 0019）：data-updown="cn" 时互换的 token 对。每个主题各出一块（-100/-200 档是写死的色值，两个主题不一样），
 * 内容是把一对的值对调；引用型的（pnl-up → signal-green）对调后仍是引用，Graphite 的绿红跟着 Graphite 走。
 * 表示错误、危险的 signal-red 不在里面。
 */
const UPDOWN_SWAPS = [
  ['pnl-up', 'pnl-down'],
  ['pnl-up-area', 'pnl-down-area'],
  ['div-neg-100', 'div-pos-100'],
  ['div-neg-200', 'div-pos-200'],
]

const groups = [tokens.color, tokens.spacing, tokens.radius, tokens.shadow, tokens.border]
const lines = []
const themed = Object.fromEntries(THEMES.map((theme) => [theme, { values: [], reduced: [] }]))
for (const group of groups) {
  for (const token of group.tokens) {
    const themedValue = token.value && typeof token.value === 'object'
    const value = themedValue ? token.value.console : token.value
    if (value !== undefined) lines.push(`  --${token.name}: ${cssValue(value)};`)
    if (!themedValue) continue
    for (const theme of THEMES) {
      const other = token.value[theme]
      if (other === undefined) throw new Error(`design/tokens.json：${token.name} 缺少 ${theme} 的值`)
      if (cssValue(other) !== cssValue(value)) themed[theme].values.push(`  --${token.name}: ${cssValue(other)};`)
      const reduced = token.reduced?.[theme]
      if (reduced !== undefined) themed[theme].reduced.push(`  --${token.name}: ${cssValue(reduced)};`)
    }
  }
}
const colorValue = (name, theme) => {
  const token = tokens.color.tokens.find((item) => item.name === name)
  if (!token) throw new Error(`design/tokens.json：UPDOWN_SWAPS 里的 ${name} 不存在`)
  return cssValue(token.value[theme])
}
const updown = Object.fromEntries(['console', ...THEMES].map((theme) => [theme, []]))
for (const theme of Object.keys(updown)) {
  for (const [a, b] of UPDOWN_SWAPS) {
    const [va, vb] = [colorValue(a, theme), colorValue(b, theme)]
    if (va === vb) continue
    updown[theme].push(`  --${a}: ${vb};`, `  --${b}: ${va};`)
  }
}
// 文字样式表：--text-<档> 是 font 简写的前三项（字重 字号/行高），组件写 font: var(--text-档) var(--font-角色)；
// --text-<档>-size 给只要字号的地方（继承字重与行高的小件、画布取字号）；有字距的档另出 --text-<档>-tracking。
for (const { name, weight, size, line, tracking } of tokens.type.scale.tokens) {
  lines.push(`  --text-${name}: ${weight} ${size}/${line};`, `  --text-${name}-size: ${size};`)
  if (tracking) lines.push(`  --text-${name}-tracking: ${tracking};`)
}
for (const [name, family] of Object.entries(tokens.type.families)) lines.push(`  --font-${name}: ${family.value};`)
for (const name of ['snappy', 'gentle', 'settle']) {
  const { easing, ms } = springEasing(motion[name])
  lines.push(`  --ease-${name}: ${easing};`, `  --dur-${name}: ${ms}ms;`)
}
// 按角色分的曲线（不带时长，时长由用的地方按距离定）：入场与退场都用 out（退场更短）、点了就到位的小件 out-strong、
// 原地位移与指示条 in-out、64px 以内的勾选与角标 overshoot；松手归位用上面的弹簧，持续转动与进度用 linear。
// 没有 ease-in：起步慢，正好慢在人盯着的那一下（用户 2026-11-11 定：退场照 Emil Kowalski 的做法，不照枯白 011 的「退场用 ease-in」）。
// 分法出自枯白啃设计《999 个小技巧》011（2026-11-11 读自用户转贴的整理稿）；out 与 in-out 的数值出自 Emil Kowalski 的设计工程准则
// （本机 emil-design-eng 技能，2026-11-11 读）：内置的 ease-out / ease-in-out 太软。out-strong 是 easings.net 的 easeOutQuint，overshoot 是 easeOutBack。
for (const [name, curve] of Object.entries(motion.curves)) lines.push(`  --ease-${name}: ${curve};`)

const blocks = [`:root {\n${lines.join('\n')}\n}`]
for (const theme of THEMES) {
  blocks.push(`:root[data-theme='${theme}'] {\n${themed[theme].values.join('\n')}\n}`)
  if (themed[theme].reduced.length)
    blocks.push(`:root[data-theme='${theme}'][data-transparency='reduced'] {\n${themed[theme].reduced.join('\n')}\n}`)
}
// 涨跌约定块放在主题块之后：选择器的权重相同，后写的赢。
blocks.push(`:root[data-updown='cn'] {\n${updown.console.join('\n')}\n}`)
for (const theme of THEMES)
  blocks.push(`:root[data-theme='${theme}'][data-updown='cn'] {\n${updown[theme].join('\n')}\n}`)
const generated = `/* Generated from design/tokens.json + src/styles/motion.tokens.json by scripts/sync-tokens.mjs. Do not edit. */\n${blocks.join('\n')}\n`
let current = ''
try {
  current = readFileSync(target, 'utf8')
} catch {
  /* first run */
}
if (current !== generated) writeFileSync(target, generated)
