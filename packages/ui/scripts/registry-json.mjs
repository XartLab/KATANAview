// SPDX-License-Identifier: AGPL-3.0-only
// 生成 packages/ui/registry.json（shadcn registry 的清单，shadcn 4.22.2 的 schema；`pnpm --filter @katanaview/ui registry:build` 先跑它再跑 `shadcn build`）。
// 清单由脚本从源码生成，不手写：每个源文件一项（文件名短横线小写就是 item 名），registryDependencies 与 npm dependencies 从 import 扫出来，不会漏。
// 约定（#1862 定）：
//   type：primitives/ → registry:ui；lib/、quant/format/ → registry:lib；katana/、patterns/、quant/ 的件 → registry:component；`style`（token、主题、动效）→ registry:style。
//   命名：`@katana/<文件名>`；同名冲突在源码里就不许有（每层文件名唯一，单测查）。
//   落点：每个文件的 target 保持包内的相对结构（~/src/katana/ui/<层>/<文件>），所以件之间的相对 import 与 theme.css 里的 @source 路径在别的项目里原样有效。
// 用法：node scripts/registry-json.mjs           写 registry.json
//       node scripts/registry-json.mjs --check   与已提交的比对，不一样退出 1
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
const TARGET_ROOT = '~/src/katana/ui'

/** 说明（英文：别的项目的人读）。每个 item 都要有，缺了生成时报错。 */
const DESCRIPTIONS = {
  style:
    'Design tokens (Console and Graphite themes, red-up/green-up switch), Tailwind v4 theme and motion CSS. Import ui.css last.',
  cn: 'clsx + tailwind-merge helper that understands the k-text-* type scale.',
  focus: 'Focus ring class strings shared by the controls.',
  motion: 'Spring parameters (snappy, gentle, settle) for motion/react.',
  'hover-open': 'Hook that opens a popover on hover with a close delay.',
  accordion: 'Collapsible sections with a height spring.',
  button: 'Button: default, primary, danger, ghost, icon and link variants.',
  checkbox: 'Checkbox with indeterminate and invalid states.',
  'context-menu': 'Right-click menu on the shared menu row styles.',
  dialog: 'Dialog that rises from the trigger; close label is passed by the caller.',
  'dropdown-menu': 'Dropdown menu on the shared menu row styles.',
  input: 'Single-line input, default and small sizes.',
  'menu-any': 'Picks the dropdown or context-menu parts for a menu that can be opened either way.',
  'menu-kind': 'Context that tells menu parts which kind of menu they sit in.',
  'menu-parts': 'Shared menu container, row, separator and check-column styles.',
  popover: 'Popover with focus return.',
  select: 'Select dropdown built on Radix Select.',
  slider: 'Single or range slider with spring snap.',
  switch: 'Toggle switch.',
  tabs: 'Tabs with a sliding selection block; default and line variants.',
  'toggle-group': 'Segmented single-choice group; default and compact (sm) variants.',
  tooltip: 'Tooltip.',
  'change-text':
    'Percent change text: signed, coloured by --pnl-up / --pnl-down (follows data-updown), optional arrow.',
  'pnl-text': 'P&L text: caller-formatted children, direction from the value, colours follow data-updown.',
  'tone-text': 'Shared base of ChangeText and PnlText: tone to colour and arrow.',
  format: 'Pure quant formatters: price by precision or tick, signed percent change, tone, compact quantity.',
  badge: 'Superscript badges after a symbol name; hover shows the full name.',
  'date-time-input': 'Date and time fields with a calendar popover; all copy is passed by the caller.',
  'date-time-model': 'Parsing and formatting helpers for DateTimeInput.',
  'dot-matrix': 'SVG dot-matrix pattern for fills and bar textures.',
  kbd: 'Keyboard shortcut blocks, one per key.',
  lcd: 'LCD readout: dot-matrix label, LCD digits, tone colours.',
  led: 'Status LED: five states, four link-group colours, three shapes.',
  loading: 'Loading state machine: nothing under 500 ms, skeleton, slow note, timeout bar with retry.',
  'loading-gate': 'Timing for Loading phases.',
  'loading-view': 'The waiting block of Loading: skeleton, caption, retry bar.',
  'loading-wait': 'Timer wrapper that feeds LoadingView.',
  'number-field-model': 'Parsing, clamping and stepping helpers for NumberInput.',
  'number-input': 'Number field: type, arrow keys or drag to change; Shift coarse, Alt fine.',
  'rolling-text': 'Rolling digits: changed digits roll out and in, flash up or down.',
  skeleton: 'Dot-matrix loading skeleton.',
  'multi-select': 'Multi-select dropdown: popover plus checkmarks; all copy is passed by the caller.',
}

const read = (rel) => readFileSync(join(pkgDir, rel), 'utf8')
const listDir = (rel) => (existsSync(join(pkgDir, rel)) ? readdirSync(join(pkgDir, rel)).sort(compare) : [])
function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

/** 源文件 → item 的描述（不含依赖）。 */
function collectItems() {
  const items = []
  const add = (name, type, files, extra = {}) => items.push({ name, type, files, ...extra })
  const isCode = (f) => /\.(?:tsx?|json)$/.test(f) && !/\.test\./.test(f)
  const byFile = (dir, type, filter = isCode) =>
    listDir(dir)
      .filter((f) => filter(f) && !f.endsWith('.json'))
      .forEach((f) => add(f.replace(/\.[^.]+$/, ''), type, [`${dir}/${f}`]))

  add(
    'style',
    'registry:style',
    ['src/ui.css', 'src/tokens/tokens.css', ...listDir('src/theme').map((f) => `src/theme/${f}`)],
    { fileType: 'registry:file', extraDependencies: [`tailwindcss@${pkg.dependencies.tailwindcss}`] },
  )
  for (const f of listDir('src/lib').filter((f) => f.endsWith('.ts') && !/\.test\./.test(f))) {
    const name = f.replace(/\.ts$/, '')
    add(name, 'registry:lib', [`src/lib/${f}`, ...(name === 'motion' ? ['src/tokens/motion.tokens.json'] : [])])
  }
  byFile('src/primitives', 'registry:ui')
  byFile('src/katana', 'registry:component')
  byFile('src/patterns', 'registry:component')
  if (existsSync(join(pkgDir, 'src/quant'))) {
    byFile('src/quant', 'registry:component', (f) => isCode(f) && f !== 'index.ts')
    // 格式化函数：src/quant/format/*.ts 合成一项，件依赖它。
    const format = listDir('src/quant/format').filter((f) => f.endsWith('.ts') && !/\.test\./.test(f))
    if (format.length)
      add(
        'quant-format',
        'registry:lib',
        format.map((f) => `src/quant/format/${f}`),
      )
  }
  return items
}

const IMPORT = /(?:from|import)\s+['"]([^'"]+)['"]/g

export function buildRegistry() {
  const items = collectItems()
  const owner = new Map() // 文件 → item 名
  for (const item of items) for (const f of item.files) owner.set(f, item.name)
  const names = items.map((i) => i.name)
  const dup = names.filter((n, i) => names.indexOf(n) !== i)
  if (dup.length) throw new Error(`registry：item 名重复 ${dup.join('、')}（每层文件名要唯一）`)

  const out = items.map((item) => {
    const npm = new Set(item.extraDependencies ?? [])
    const deps = new Set()
    for (const file of item.files) {
      if (!/\.tsx?$/.test(file)) continue
      for (const [, spec] of read(file).matchAll(IMPORT)) {
        if (spec.startsWith('.')) {
          const base = relative(pkgDir, resolve(pkgDir, dirname(file), spec))
            .split('\\')
            .join('/')
          const hit = [base, `${base}.ts`, `${base}.tsx`, `${base}.json`, `${base}/index.ts`].find((c) => owner.has(c))
          if (!hit) throw new Error(`registry：${file} 引入 ${spec}，找不到属于哪个 item`)
          if (owner.get(hit) !== item.name) deps.add(owner.get(hit))
        } else if (!spec.startsWith('node:')) {
          const bare = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
          if (bare === 'react' || bare === 'react-dom') continue
          const version = pkg.dependencies[bare]
          if (!version) throw new Error(`registry：${file} 引入 ${bare}，但 package.json 的 dependencies 里没有`)
          npm.add(`${bare}@${version}`)
        }
      }
    }
    const description = DESCRIPTIONS[item.name] ?? DESCRIPTIONS[item.name.replace(/^quant-/, '')]
    if (!description) throw new Error(`registry：${item.name} 没有说明（scripts/registry-json.mjs 的 DESCRIPTIONS）`)
    return {
      name: item.name,
      type: item.type,
      title: item.name
        .split('-')
        .map((w) => w[0].toUpperCase() + w.slice(1))
        .join(' '),
      description,
      ...(npm.size ? { dependencies: [...npm].sort(compare) } : {}),
      ...(deps.size ? { registryDependencies: [...deps].sort(compare).map((n) => `@katana/${n}`) } : {}),
      files: item.files.map((path) => ({
        path,
        type: item.fileType ?? item.type,
        target: `${TARGET_ROOT}/${path.replace(/^src\//, '')}`,
      })),
    }
  })
  return {
    $schema: 'https://ui.shadcn.com/schema/registry.json',
    name: 'katana',
    homepage: 'https://github.com/XartLab/KATANAview/tree/main/packages/ui',
    items: out,
  }
}

export const registryText = () => `${JSON.stringify(buildRegistry(), null, 2)}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = registryText()
  const file = join(pkgDir, 'registry.json')
  if (process.argv.includes('--check')) {
    if (!existsSync(file) || readFileSync(file, 'utf8') !== text) {
      console.error('registry.json 与源码对不上，跑 pnpm --filter @katanaview/ui registry:build')
      process.exit(1)
    }
    console.log('registry.json 与源码一致')
  } else {
    writeFileSync(file, text)
    console.log(`registry.json 已生成（${JSON.parse(text).items.length} 项）`)
  }
}
