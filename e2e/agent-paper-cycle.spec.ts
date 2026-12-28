// SPDX-License-Identifier: AGPL-3.0-only
import {
  call,
  issueAndConnect,
  closeConnections,
  openPaperAccountAndGrant,
  pendingDialog,
  pendingEntry,
} from './journeys/agent-kit'
import { expect, openApp, test } from './journeys/okx'

// 模拟计划全程走 Agent 接口（#3123）：Agent 经 MCP 提一份「挂买、撤单、市价买、只减仓卖」，人只确认一次，
// 四步的回执与台账都从接口读回来核对。行情来自测试进程里的假 OKX。
test('Agent 提一份模拟计划，人确认一次，四步走完且不留仓位', async ({ page, rig }) => {
  test.setTimeout(120_000)
  await openApp(page)
  const { agent } = await issueAndConnect(page)
  await closeConnections(page)
  await openPaperAccountAndGrant(page)
  const read = async (name: string, ...args: unknown[]) => {
    const answer = await call(agent, name, ...args)
    expect(answer.isError, answer.text).toBe(false)
    return JSON.parse(answer.text) as Record<string, string>[]
  }
  const account = (await read('ledger_read', { kind: 'accounts' })).find((item) => item.name === '练习')!.id
  const plan = [account, 'BTCUSDT.OKX', '0.01', '100'] as const

  const asked = await call(agent, 'execution_requestPaperCycle', ...plan)
  expect(asked.isError, asked.text).toBe(false)
  expect(await read('execution_orders', { account })).toHaveLength(0)

  // 模拟盘按下一笔逐笔成交撮合，假 OKX 自己不出成交，这里每 200 毫秒推一笔
  let id = 5_000_000
  const tape = setInterval(() => {
    const instId = 'BTC-USDT'
    rig.fake.push('trades', instId, {
      data: [{ instId, tradeId: String(++id), px: '60000', sz: '1', side: 'buy', ts: String(Date.now()) }],
    })
  }, 200)
  await pendingEntry(page).click()
  await pendingDialog(page).getByRole('button', { name: '确认并运行' }).click()
  await expect(page.getByText(/④ 已平仓/)).toBeVisible({ timeout: 30_000 })
  clearInterval(tape)

  const orders = await read('execution_orders', { account })
  expect(orders).toHaveLength(3)
  expect(new Set(orders.map((row) => `${row.type} ${row.side} ${row.state}`))).toEqual(
    new Set(['limit buy canceled', 'market buy filled', 'market sell filled']),
  )
  const open = (await read('execution_positions', account)).filter((row) => Number(row.qty) !== 0)
  expect(open).toEqual([])
  await agent.close()
})
