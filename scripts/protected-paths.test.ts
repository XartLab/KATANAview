// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

// 合并机器人按 contracts/protected_paths.v1.txt 分「要 AI 审」与「门禁过就合」。匹配写法照机器人那边（k-atana 的
// scripts/validate/protected_paths.py）：以 / 结尾是目录，含 * 是整条路径的通配（* 跨 /），其余是一个文件。
const root = resolve(import.meta.dirname, '..')
const rules = readFileSync(resolve(root, 'contracts/protected_paths.v1.txt'), 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.startsWith('#'))
const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n')
  .filter(Boolean)

const matches = (rule: string, path: string) => {
  if (rule.includes('*'))
    return new RegExp(`^${rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`).test(path)
  return rule.endsWith('/') ? path.startsWith(rule) : path === rule
}
const isProtected = (path: string) => rules.some((rule) => matches(rule, path))

describe('受保护路径清单', () => {
  it('每条规则都还对得上文件：文件搬走了，清单要跟着改', () => {
    expect(rules.filter((rule) => !files.some((path) => matches(rule, path)))).toEqual([])
  })

  it.each([
    'bridges/qmt/katanaqmt/xt_adapter.py',
    'packages/service/src/exchanges/qmt/manager.ts',
    'packages/service/src/exchanges/okx/trade/rest.ts',
    'packages/service/src/exchanges/binance/account/trade.ts',
    'packages/service/src/exchanges/async-venue.ts',
    'packages/service/src/exchanges/direct-engine.ts',
    'packages/execution/src/gateway.ts',
    'packages/ledger/src/ledger-store.ts',
    'packages/desktop/src/master-key.ts',
    'packages/service/src/backup/service.ts',
    'src/panels/dom/use-dom-trading.ts',
    'src/shell/connections/ConnectionForm.tsx',
    'src/workspace/store.ts',
    'src/shell/agents/PendingQueueDialog.tsx',
    'packages/service/src/exchanges/bit/uta.ts',
    'packages/service/src/alerts/webhook.ts',
    'src/shell/settings/ImportCenter.tsx',
    'e2e/app-specs.ts',
    'scripts/lint/i18n-plugin.mjs',
    'scripts/ci/check-dco.mjs',
    'contracts/protected_paths.v1.txt',
  ])('碰下单、资金、密钥、门禁的要审：%s', (path) => {
    expect(files).toContain(path)
    expect(isProtected(path)).toBe(true)
  })

  it('读写密钥的产品代码都在清单里：新写的漏了就红，把它的路径补进清单', () => {
    const source = files.filter(
      (path) => /^(src|packages\/(service|desktop)\/src)\/.*\.tsx?$/.test(path) && !/\.test\.tsx?$|\/dev\//.test(path),
    )
    const keyed = source.filter((path) =>
      /apiKey|apiSecret|passphrase|vault\.(get|set|read|put|remove)|safeStorage/.test(
        readFileSync(resolve(root, path), 'utf8'),
      ),
    )
    expect(keyed.length).toBeGreaterThan(10)
    expect(keyed.filter((path) => !isProtected(path))).toEqual([])
  })

  it('普通功能不拦：新闻、图表指标、A 股看板', () => {
    const plain = files.filter((path) => /^src\/panels\/(news|watchlist)\/|^src\/analysis\//.test(path))
    expect(plain.length).toBeGreaterThan(50)
    expect(plain.filter(isProtected)).toEqual([])
  })
})
