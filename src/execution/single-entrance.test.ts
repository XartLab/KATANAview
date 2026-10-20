import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 唯一入口的结构检查（决策记录 0006、0016）：除了 Execution Gateway，没有代码能写台账里回放（以及以后实盘）账户的订单与成交。
// 运行期的保证在台账里（适配器来源的写入口 claimAdapter 每个名字只能占一次，ledger.action 不收 adapter 来源）；
// 这里再把「谁在占」钉死，加一条「谁能引入场所」的依赖规则（.dependency-cruiser.cjs 的 execution-venues-only-via-gateway）。

const SRC = fileURLToPath(new URL('../', import.meta.url))

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}
const productFiles = walk(SRC)
  .filter((path) => /\.tsx?$/.test(path) && !/\.(test|spec)\.tsx?$/.test(path))
  .map((path) => ({ file: relative(SRC, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))

const filesWith = (pattern: RegExp) => productFiles.filter(({ text }) => pattern.test(text)).map(({ file }) => file)

describe('下单的唯一入口', () => {
  it('只有 execution/gateway.ts 占台账的适配器写入口（定义在 ledger-store.ts）', () => {
    expect(filesWith(/\.claimAdapter\(/)).toEqual(['execution/gateway.ts'])
    expect(filesWith(/function claimAdapter\(/)).toEqual(['ledger/ledger-store.ts'])
  })

  it('适配器来源（adapter:…）只出现在台账本身和 Gateway 里，别处不拼它', () => {
    const allowed = new Set(['ledger/types.ts', 'ledger/actions.ts', 'ledger/ledger-store.ts', 'execution/gateway.ts'])
    expect(filesWith(/adapter:/).filter((file) => !allowed.has(file))).toEqual([])
  })

  it('改委托的动作 order.update 只有 Gateway 发', () => {
    expect(
      filesWith(/type: 'order\.update'/).filter(
        (file) => file !== 'execution/gateway.ts' && file !== 'ledger/actions.ts',
      ),
    ).toEqual([])
  })

  it('场所只有 gateway.ts 引入（产品代码里）', () => {
    expect(filesWith(/from '\.\/replay-venue'|from '\.\.\/execution\/replay-venue'/)).toEqual(['execution/gateway.ts'])
  })

  it('风险限额与越限状态的写入口只有一个（决策记录 0021）：存储只有 risk-guard 引入，risk-guard 只有 gateway 引入，且只有 risk-guard 建存储', () => {
    expect(
      filesWith(/from '\.\.\/risk\/store'|from '\.\/store'/).filter(
        (file) => file.startsWith('execution/') || file.startsWith('risk/'),
      ),
    ).toEqual(['execution/risk-guard.ts'])
    expect(filesWith(/createRiskStore\(/).filter((file) => file !== 'risk/store.ts')).toEqual([
      'execution/risk-guard.ts',
    ])
    expect(filesWith(/from '\.\/risk-guard'|execution\/risk-guard'/)).toEqual(['execution/gateway.ts'])
  })

  it('保证金模式与杠杆（决策记录 0026）只有 Gateway 写：记设置的 account.update 的 margin 补丁只出现在 gateway.ts，Agent 的操作表里没有改杠杆、改模式的直接调用', () => {
    expect(filesWith(/patch: \{\s*margin:/)).toEqual(['execution/gateway.ts'])
    expect(filesWith(/margin: \{ instrument/).filter((file) => file !== 'ledger/actions.ts')).toEqual([
      'execution/gateway.ts',
    ])
    const ops = productFiles.find(({ file }) => file === 'agent/ops.ts')!.text
    expect(ops).not.toMatch(/setLeverage|setMarginMode|changeMargin/)
  })

  it('控制器改限额只经 Gateway：controller.riskAction 转给 execution.risk.action，Agent 的操作表里没有写限额的调用', () => {
    const ops = productFiles.find(({ file }) => file === 'agent/ops.ts')!.text
    expect(ops).toMatch(/risk: \{\s*status: read\('tradeRead'/)
    expect(ops).not.toMatch(/riskAction/)
  })
})
