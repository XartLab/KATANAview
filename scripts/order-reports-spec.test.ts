// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { terminal } from '../packages/execution/src/venue-reports'
import { configs, run } from './check-specs.mjs'

const spec = readFileSync('specs/order-reports/OrderReports.tla', 'utf8')
const types = readFileSync('packages/ledger/src/types.ts', 'utf8')

const quoted = (text: string) => [...text.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]!)
const specStates = quoted(/^States == \{(.*)\}$/m.exec(spec)?.[1] ?? '')
const codeStates = quoted((/export type OrderState = (.*)$/m.exec(types)?.[1] ?? '').replaceAll("'", '"'))

describe('订单回报规格（specs/order-reports）跟代码对得上', () => {
  it('规格里的状态都是代码里的委托状态', () => {
    expect(specStates.length).toBeGreaterThan(2)
    for (const state of specStates) expect(codeStates).toContain(state)
  })

  it('代码里规格没单列的状态（rejected、expired）都是终态，并进规格的终态里', () => {
    for (const state of codeStates.filter((item) => !specStates.includes(item)))
      expect(terminal(state as Parameters<typeof terminal>[0]), state).toBe(true)
  })

  it('规格对终态的看法跟代码一致', () => {
    for (const state of specStates)
      expect(terminal(state as Parameters<typeof terminal>[0]), state).toBe(state !== 'working' && state !== 'partial')
  })

  it('有守卫的配置无错，没有守卫的配置找得到反例（检查器看得见这个坑）', () => {
    const results = configs('specs/order-reports').map((config) => ({ config, ...run('specs/order-reports', config) }))
    expect(results.find(({ config }) => config.expect === 'ok')?.passed).toBe(true)
    expect(results.find(({ config }) => config.expect === 'bad')?.passed).toBe(false)
  })
})
