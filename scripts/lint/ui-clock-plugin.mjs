// SPDX-License-Identifier: AGPL-3.0-only
// 统一界面时钟门禁（#3737 E3，lint 拦截思路参照 stencil-hq/tern，MIT）：
// src/ 非测试代码禁止新增直接读取 Date.now、直接调用 setInterval 或 requestAnimationFrame；
// 已有历史存量按文件登记在 scripts/lint/ui-clock-known.json，只许降不许升，任何新文件或超出存量上限的新增调用立即报错并给出 [FIX] 指引。
import { readFileSync } from 'node:fs'
import { definePlugin, defineRule } from 'vite-plus/lint/plugins'

export const ALLOWLISTED_FILES = new Set(['src/time/ui-clock.ts'])

const GLOBAL_OBJECTS = new Set(['window', 'globalThis', 'self'])

/** @type {Record<string, { dateNow?: number; setInterval?: number; raf?: number }>} */
export const UI_CLOCK_KNOWN = JSON.parse(readFileSync(new URL('./ui-clock-known.json', import.meta.url), 'utf8'))

function toRepoRelPath(filename) {
  const normalized = filename.replaceAll('\\', '/')
  const cwd = process.cwd().replaceAll('\\', '/').replace(/\/+$/, '')
  if (normalized.startsWith(`${cwd}/`)) return normalized.slice(cwd.length + 1)
  const idx = normalized.indexOf('/src/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

function directGlobalCallKind(callee) {
  let name = null
  if (callee.type === 'Identifier') {
    name = callee.name
  } else if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    GLOBAL_OBJECTS.has(callee.object.name) &&
    callee.property.type === 'Identifier'
  ) {
    name = callee.property.name
  }
  if (name === 'setInterval') return 'setInterval'
  if (name === 'requestAnimationFrame') return 'raf'
  return null
}

const noDirectSystemTime = defineRule({
  meta: {
    messages: {
      dateNow:
        '禁止在界面代码中直接读取 Date.now，请改用统一界面时钟。[FIX] 从 src/time/ui-clock 引入 uiNow()（组件定期刷新请用 src/ui/use-now 的 useNow）。',
      setInterval:
        '禁止在界面代码中直接调用 setInterval，请改用统一界面时钟。[FIX] 从 src/time/ui-clock 引入 scheduleInterval(fn, ms)（组件定期刷新请用 src/ui/use-now 的 useNow）。',
      raf: '禁止在界面代码中直接调用 requestAnimationFrame，请改用统一界面时钟。[FIX] 从 src/time/ui-clock 引入 scheduleAnimationFrame(fn)。',
    },
  },
  create(context) {
    const relPath = toRepoRelPath(context.filename ?? '')
    if (!relPath.startsWith('src/') || ALLOWLISTED_FILES.has(relPath)) return {}

    const budget = UI_CLOCK_KNOWN[relPath]
    const seen = { dateNow: 0, setInterval: 0, raf: 0 }

    const record = (node, kind) => {
      seen[kind] += 1
      const limit = budget?.[kind] ?? 0
      if (seen[kind] > limit) {
        context.report({ node, messageId: kind })
      }
    }

    return {
      MemberExpression(node) {
        if (
          !node.computed &&
          node.object.type === 'Identifier' &&
          node.object.name === 'Date' &&
          node.property.type === 'Identifier' &&
          node.property.name === 'now'
        ) {
          record(node, 'dateNow')
        }
      },
      CallExpression(node) {
        const kind = directGlobalCallKind(node.callee)
        if (kind !== null) record(node, kind)
      },
    }
  },
})

export default definePlugin({
  meta: { name: 'katana-clock' },
  rules: { 'no-direct-system-time': noDirectSystemTime },
})
