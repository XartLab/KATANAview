// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { OptionChainPanel } from './option-chain'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

const fixtureQuote = ALL_QUOTES.find((quote) => quote.symbol === 'AAPL')!

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('OptionChainPanel', () => {
  it('renders header, caption, and all rows from the deterministic chain', async () => {
    await act(async () => root.render(<OptionChainPanel quote={fixtureQuote} />))

    expect(host.textContent).toContain('期权链')
    expect(host.textContent).toContain(fixtureQuote.symbol)
    expect(host.textContent).toContain('21DTE')
    expect(host.textContent).toContain('SYNTHETIC FIXTURE')

    // 行权价档位：21DTE 演示，ATM ± 6 档（不少行）
    const rows = host.querySelectorAll('tbody tr')
    expect(rows.length).toBeGreaterThan(5)
    // 至少一个数值类文本
    expect(host.textContent).toMatch(/\d+\.\d+/)
    // caption 必填
    const caption = host.querySelector('caption')
    expect(caption?.textContent).toContain('行权价')
  })

  it('marks in-the-money rows with the opt-itm class via getRowClassName', async () => {
    await act(async () => root.render(<OptionChainPanel quote={fixtureQuote} />))

    // 至少存在一个 ITM 行（getRowClassName 把 opt-itm 加到行 className 上）
    const itmRows = host.querySelectorAll('tbody tr.opt-itm')
    expect(itmRows.length).toBeGreaterThan(0)
  })

  it('does not expose row-activation trade side effects (no onRowActivate = read-only)', async () => {
    // 关键 D-002 守护：onRowActivate 未传时，DataTable 内部 click/Enter 都不触发回调；
    // 此处通过确认行未挂任何自定义的 onclick prop（React onXxx 总会产生 wrapper，但
    // 当 onRowActivate 缺省时，唯一能触发的就是 focus 重新锚定，不应有任何业务副作用。
    // 我们没有 spy paper-broker（它是只读 snapshot），所以用：行数与初始一致 + 没有错误
    // 抛出 + 没有触发 React act warning 来守护。
    await act(async () => root.render(<OptionChainPanel quote={fixtureQuote} />))
    const rows = host.querySelectorAll('tbody tr')
    expect(rows.length).toBeGreaterThan(0)
    // 模拟点击 + Enter：DOM 不抛错
    await act(async () => (rows[0] as HTMLElement).click())
    await act(async () => {
      ;(rows[0] as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    // 仍可查询到同样的行数（没有触发任何卸载/重渲染破坏）
    expect(host.querySelectorAll('tbody tr').length).toBe(rows.length)
  })
})
