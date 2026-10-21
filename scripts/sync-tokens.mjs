// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

// design/tokens.json + src/styles/motion.tokens.json → src/styles/tokens.css
// token 名与组件卡、原型（prototypes/chart-engine/tokens.css）完全一致，卡里的 CSS 可以原样搬进来。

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

const lines = []
for (const group of [tokens.color, tokens.spacing, tokens.radius, tokens.shadow, tokens.border]) {
  for (const token of group.tokens) {
    const value = token.value && typeof token.value === 'object' ? token.value.console : token.value
    if (value !== undefined) lines.push(`  --${token.name}: ${cssValue(value)};`)
  }
}
for (const [name, value] of Object.entries(tokens.type.families)) lines.push(`  --font-${name}: ${value};`)
for (const name of ['snappy', 'gentle', 'settle']) {
  const { easing, ms } = springEasing(motion[name])
  lines.push(`  --ease-${name}: ${easing};`, `  --dur-${name}: ${ms}ms;`)
}

const generated = `/* Generated from design/tokens.json + src/styles/motion.tokens.json by scripts/sync-tokens.mjs. Do not edit. */\n:root {\n${lines.join('\n')}\n}\n`
let current = ''
try {
  current = readFileSync(target, 'utf8')
} catch {
  /* first run */
}
if (current !== generated) writeFileSync(target, generated)
