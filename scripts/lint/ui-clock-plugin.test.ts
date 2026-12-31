// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { RuleTester } from 'vite-plus/lint/plugins-dev'
import { describe, expect, it } from 'vite-plus/test'
import plugin, { ALLOWLISTED_FILES, UI_CLOCK_KNOWN } from './ui-clock-plugin.mjs'

RuleTester.describe = describe
RuleTester.it = it

const rule = plugin.rules['no-direct-system-time']
const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'tsx' } } })
const fresh = `${process.cwd()}/src/panels/example/new-widget.tsx`
const clockImpl = `${process.cwd()}/src/time/ui-clock.ts`
const legacyOneDateNow = `${process.cwd()}/src/agent/ops.ts`
const nonSrcFile = `${process.cwd()}/packages/service/src/example.ts`

tester.run('katana-clock/no-direct-system-time', rule, {
  valid: [
    {
      filename: fresh,
      code: "import { scheduleAnimationFrame, scheduleInterval, uiNow } from '../../time/ui-clock'\nconst t = uiNow()\nscheduleInterval(() => {}, 1000)\nscheduleAnimationFrame(() => {})",
    },
    {
      filename: fresh,
      code: 'layer.current?.setInterval(tf); type T = ReturnType<typeof setInterval>; const ok = typeof self.requestAnimationFrame === "function"',
    },
    {
      filename: clockImpl,
      code: 'const t = Date.now(); const a = globalThis.setInterval(() => {}, 10); const b = globalThis.requestAnimationFrame(() => {})',
    },
    {
      filename: legacyOneDateNow,
      code: 'const existing = Date.now()',
    },
    {
      filename: nonSrcFile,
      code: 'const t = Date.now(); setInterval(() => {}, 1000)',
    },
  ],
  invalid: [
    {
      filename: fresh,
      code: 'const t = Date.now()',
      errors: [{ messageId: 'dateNow' }],
    },
    {
      filename: fresh,
      code: 'export function useClock(read = Date.now) { return read() }',
      errors: [{ messageId: 'dateNow' }],
    },
    {
      filename: fresh,
      code: 'const id = setInterval(() => {}, 1000)',
      errors: [{ messageId: 'setInterval' }],
    },
    {
      filename: fresh,
      code: 'const id = window.setInterval(() => {}, 1000)',
      errors: [{ messageId: 'setInterval' }],
    },
    {
      filename: fresh,
      code: 'const id = globalThis.setInterval(() => {}, 1000)',
      errors: [{ messageId: 'setInterval' }],
    },
    {
      filename: fresh,
      code: 'const id = requestAnimationFrame(() => {})',
      errors: [{ messageId: 'raf' }],
    },
    {
      filename: fresh,
      code: 'const id = window.requestAnimationFrame(() => {})',
      errors: [{ messageId: 'raf' }],
    },
    {
      filename: legacyOneDateNow,
      code: 'const existing = Date.now(); const added = Date.now()',
      errors: [{ messageId: 'dateNow' }],
    },
    {
      filename: legacyOneDateNow,
      code: 'const id = setInterval(() => {}, 1000)',
      errors: [{ messageId: 'setInterval' }],
    },
  ],
})

describe('统一界面时钟基线清单（scripts/lint/ui-clock-known.json）', () => {
  it('报错文案包含可执行 [FIX] 修复提示并指向统一时钟入口', () => {
    const messages = rule.meta?.messages ?? {}
    for (const key of ['dateNow', 'setInterval', 'raf'] as const) {
      expect(messages[key]).toContain('[FIX]')
      expect(messages[key]).toContain('src/time/ui-clock')
    }
  })

  it('基线路径均存在、按字典序排列、不含已迁移入口与白名单文件', () => {
    const keys = Object.keys(UI_CLOCK_KNOWN)
    const sorted = [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    expect(keys).toEqual(sorted)

    for (const rel of keys) {
      expect(rel.startsWith('src/')).toBe(true)
      expect(ALLOWLISTED_FILES.has(rel)).toBe(false)
      expect(existsSync(join(process.cwd(), rel)), rel).toBe(true)
      const entry = UI_CLOCK_KNOWN[rel]
      const total = (entry.dateNow ?? 0) + (entry.setInterval ?? 0) + (entry.raf ?? 0)
      expect(total, rel).toBeGreaterThan(0)
    }

    for (const migrated of [
      'src/connections/clock.ts',
      'src/ui/use-now.ts',
      'src/time/format.ts',
      'src/time/zone.ts',
      'src/panels/kit/settings/SettingsRail.tsx',
    ]) {
      expect(UI_CLOCK_KNOWN[migrated], migrated).toBeUndefined()
    }
  })
})
