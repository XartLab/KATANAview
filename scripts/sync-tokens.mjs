import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tokens = JSON.parse(readFileSync(resolve(root, 'design/tokens.json'), 'utf8'))
const target = resolve(root, 'src/styles/tokens.css')

const cssValue = (value) => String(value).replace(/\{([^}]+)\}/g, (_, name) => `var(--kc-${name})`)

const declarations = (theme) => {
  const values = []
  for (const group of [tokens.color, tokens.spacing, tokens.radius, tokens.shadow]) {
    for (const token of group.tokens) {
      const value = token.value && typeof token.value === 'object' ? token.value[theme] : token.value
      if (value !== undefined) values.push(`  --kc-${token.name}: ${cssValue(value)};`)
    }
  }
  for (const [name, value] of Object.entries(tokens.type.families)) values.push(`  --kc-font-${name}: ${value};`)
  return values.join('\n')
}

const generated = `/* Generated from design/tokens.json by scripts/sync-tokens.mjs. Do not edit. */\n.console-mode {\n${declarations('console')}\n}\n`
let current = ''
try { current = readFileSync(target, 'utf8') } catch { /* first run */ }
if (current !== generated) writeFileSync(target, generated)
