// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 唯一入口的结构检查（决策记录 0006、0016）：除了 Execution Gateway，没有代码能写台账里回放（以及以后实盘）账户的订单与成交。
// 运行期的保证在台账里（适配器来源的写入口 claimAdapter 每个名字只能占一次，ledger.action 不收 adapter 来源）；
// 这里再把「谁在占」钉死，加一条「谁能引入场所」的依赖规则（.dependency-cruiser.cjs 的 execution-venues-only-via-gateway）。

// 产品代码在三处：应用（src）和两个包（packages/ledger、packages/execution）；文件名按仓库根目录的相对路径记。
const REPO = fileURLToPath(new URL('../../../', import.meta.url))
const ROOTS = ['src', 'packages/ledger/src', 'packages/execution/src'].map((dir) => join(REPO, dir))

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}
const productFiles = ROOTS.flatMap(walk)
  .filter((path) => /\.tsx?$/.test(path) && !/\.(test|spec)\.tsx?$/.test(path))
  .map((path) => ({ file: relative(REPO, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))

const filesWith = (pattern: RegExp) => productFiles.filter(({ text }) => pattern.test(text)).map(({ file }) => file)

describe('下单的唯一入口', () => {
  it('执行包只有规则模块可以给场所参数加校验标记', () => {
    const root = join(REPO, 'packages/execution/src')
    expect(
      walk(root).filter(
        (path) =>
          path !== join(root, 'order-rules.ts') &&
          /\.tsx?$/.test(path) &&
          /\bas\s+Checked\b/.test(readFileSync(path, 'utf8')),
      ),
    ).toEqual([])
  })

  it('只有 execution/gateway.ts 占台账的适配器写入口（定义在 ledger-store.ts）', () => {
    expect(filesWith(/\.claimAdapter\(/)).toEqual(['packages/execution/src/gateway.ts'])
    expect(filesWith(/function claimAdapter\(/)).toEqual(['packages/ledger/src/ledger-store.ts'])
  })

  it('适配器来源（adapter:…）只出现在台账本身和 Gateway 里，别处不拼它', () => {
    const allowed = new Set([
      'packages/ledger/src/types.ts',
      'packages/ledger/src/actions.ts',
      // 台账动作拆出去的两个文件（98ee2ff90），仍是台账本身
      'packages/ledger/src/actions/account-dispatch.ts',
      'packages/ledger/src/actions/helpers.ts',
      'packages/ledger/src/ledger-store.ts',
      'packages/execution/src/gateway.ts',
      // 场所回报写入（#1459）是网关的一部分：只有 gateway.ts 建它（见下一条），经网关占下的写入口写台账。
      'packages/execution/src/venue-reports.ts',
    ])
    expect(filesWith(/adapter:/).filter((file) => !allowed.has(file))).toEqual([])
  })

  it('改委托的动作 order.update 只有 Gateway 发', () => {
    expect(
      filesWith(/type: 'order\.update'/).filter(
        (file) =>
          file !== 'packages/execution/src/gateway.ts' &&
          file !== 'packages/execution/src/venue-reports.ts' &&
          // 交易所账户平仓、反手里要等回报的几步，用的是网关交给它的写入口
          file !== 'packages/execution/src/venue-exits.ts' &&
          file !== 'packages/ledger/src/actions.ts' &&
          // 动作的类型定义（98ee2ff90 从 actions.ts 拆出）
          file !== 'packages/ledger/src/actions/types.ts',
      ),
    ).toEqual([])
  })

  it('场所回报写入（#1459）只有 gateway.ts 建：别处拿不到绕过网关写台账的入口', () => {
    expect(filesWith(/\bcreateVenueReports\(/)).toEqual([
      'packages/execution/src/gateway.ts',
      'packages/execution/src/venue-reports.ts',
    ])
  })

  it('场所只有 gateway.ts 引入（产品代码里）', () => {
    expect(filesWith(/from '\.\/replay-venue(\.ts)?'|from '\.\.\/execution\/replay-venue(\.ts)?'/)).toEqual([
      'packages/execution/src/gateway.ts',
    ])
  })

  it('风险限额与越限状态的写入口只有一个（决策记录 0021）：存储只有 risk-guard 引入，risk-guard 只有 gateway 引入，且只有 risk-guard 建存储', () => {
    expect(
      filesWith(/from '\.\/risk\/store(\.ts)?'|from '\.\/store(\.ts)?'/).filter((file) =>
        file.startsWith('packages/execution/src/'),
      ),
    ).toEqual(['packages/execution/src/risk-guard.ts'])
    expect(filesWith(/createRiskStore\(/).filter((file) => file !== 'packages/execution/src/risk/store.ts')).toEqual([
      'packages/execution/src/risk-guard.ts',
    ])
    expect(filesWith(/from '\.\/risk-guard(\.ts)?'/)).toEqual(['packages/execution/src/gateway.ts'])
  })

  it('保证金模式与杠杆（决策记录 0026）只有 Gateway 写：记设置的 account.update 的 margin 补丁只出现在 gateway.ts，Agent 的操作表里没有改杠杆、改模式的直接调用', () => {
    expect(filesWith(/patch: \{\s*margin:/)).toEqual(['packages/execution/src/gateway.ts'])
    expect(filesWith(/margin: \{ instrument/).filter((file) => file !== 'packages/ledger/src/actions.ts')).toEqual([
      'packages/execution/src/gateway.ts',
    ])
    const ops = productFiles.find(({ file }) => file === 'src/agent/ops.ts')!.text
    expect(ops).not.toMatch(/setLeverage|setMarginMode|changeMargin/)
  })

  it('控制器改限额只经 Gateway：controller.riskAction 转给 execution.risk.action，Agent 的操作表里没有写限额的调用', () => {
    const ops = productFiles.find(({ file }) => file === 'src/agent/ops.ts')!.text
    expect(ops).toMatch(/risk: \{\s*status: read\('tradeRead'/)
    expect(ops).not.toMatch(/riskAction/)
  })

  it('OKX 的写接口（下单、撤单、改单、撤算法单）只在 okx/trade/rest.ts 里出现，只有 OKX 场所（trade/venue.ts）调它，场所只由网关造（#407）', () => {
    const service = join(REPO, 'packages/service/src')
    const files = walk(service)
      .filter(
        (path) =>
          path.endsWith('.ts') && !/\.(test|spec)\.ts$/.test(path) && !path.replaceAll('\\', '/').includes('/src/dev/'),
      )
      .map((path) => ({ file: relative(REPO, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))
    const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
    const withWrite = (pattern: RegExp) => files.filter(({ text }) => pattern.test(code(text))).map(({ file }) => file)
    // okx-api 的写方法与端点
    expect(withWrite(/\.(submitOrder|cancelOrder|amendOrder|cancelAlgoOrder|placeAlgoOrder|amendAlgoOrder)\(/)).toEqual(
      ['packages/service/src/exchanges/okx/trade/rest.ts'],
    )
    // 限速表只列端点的名字，自己不许发请求
    const tables = ['limits.generated.ts', 'rules.ts'].map((name) => `packages/service/src/exchanges/okx/${name}`)
    expect(withWrite(/\/api\/v5\/trade\/(order|cancel|amend)/).sort()).toEqual([
      ...tables,
      'packages/service/src/exchanges/okx/trade/rest.ts',
    ])
    const sending = withWrite(/\b(fetch|request|axios|WebSocket)\b\s*\(|okx-api|node:https?/)
    expect(sending.filter((file) => tables.includes(file))).toEqual([])
    // 写接口的类型 OkxTradeRest 只有场所、账户管理器（交会话）、装配（live.ts）认识
    expect(withWrite(/createOkxTradeRest\(/).sort()).toEqual([
      'packages/service/src/exchanges/okx/live.ts',
      'packages/service/src/exchanges/okx/trade/rest.ts',
    ])
    // 场所对象：createOkxVenue 只在定义处和 live.ts 的装配口里出现；装配口交给网关（GatewayDeps.venues），由网关调用
    expect(withWrite(/createOkxVenue\(/).sort()).toEqual([
      'packages/service/src/exchanges/okx/live.ts',
      'packages/service/src/exchanges/okx/trade/venue.ts',
    ])
    expect(withWrite(/\.venues\b|venues:/).filter((file) => file.includes('trading/'))).toContain(
      'packages/service/src/trading/ops.ts',
    )
    expect(filesWith(/deps\.venues\b/)).toEqual(['packages/execution/src/gateway.ts'])
  })
})
