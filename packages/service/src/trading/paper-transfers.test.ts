import { afterEach, expect, it } from 'vite-plus/test'
import type { PaperTransferResult, TradingOpParams } from '@katanaview/market/wire/trading'
import { cid, cleanup, lane, snapshot, start } from './test-support.ts'

afterEach(cleanup)

async function setup() {
  const { ui } = await lane((await start()).port)
  const open = async (name: string) => {
    const result = (await ui.request('account.paper.open', {
      cid: cid(),
      input: { name, market: 'ashare', initialCash: '1000' },
    })) as { ok: boolean; id: string }
    expect(result).toMatchObject({ ok: true })
    return result.id
  }
  const from = await open('甲'),
    to = await open('乙')
  const send = (step: TradingOpParams<'account.paper.transfer'>['step'], target = to, currency = 'CNY') =>
    ui.request('account.paper.transfer', {
      cid: cid(),
      from,
      to: target,
      currency,
      step,
    }) as Promise<PaperTransferResult>
  const check = async (amount: string, target = to) => {
    const result = await send({ kind: 'check', amount }, target)
    if (!result.ok || !result.checked) throw new Error(JSON.stringify(result))
    return result.checked.id
  }
  const postings = async () =>
    ((await snapshot(ui)).cashflows ?? [])
      .filter((row) => String(row.note).startsWith('SIM '))
      .map((r) => [r.accountId, r.amount])
  return { ui, from, to, open, send, check, postings }
}

it('预检后重新校验交易权限，在途保护账户，跨命令号重复回报只记一笔，冲正对平双方余额', async () => {
  const { ui, from, to, send, check, postings } = await setup()
  const stale = await check('20')
  const id = await check('125.25')
  expect(await send({ kind: 'submit', id: stale })).toMatchObject({ ok: false })
  await ui.request('lock.set', { cid: cid(), locked: true })
  expect(await send({ kind: 'submit', id })).toMatchObject({ ok: false, code: 'locked' })
  expect(await postings()).toEqual([])
  await ui.request('lock.set', { cid: cid(), locked: false })
  expect(await send({ kind: 'submit', id })).toMatchObject({
    ok: true,
    records: [{ phase: 'pending', fromBalance: '874.75', transit: '125.25', toBalance: '1000' }],
  })
  expect(await send({ kind: 'submit', id })).toMatchObject({ ok: true, duplicate: true })
  expect(await ui.request('account.paper.reset', { cid: cid(), account: to })).toMatchObject({ ok: false })
  expect(await send({ kind: 'settle', id })).toMatchObject({
    ok: true,
    records: [{ phase: 'pending' }, { phase: 'settled', transit: '0', toBalance: '1125.25' }],
  })
  expect(await send({ kind: 'settle', id })).toMatchObject({ ok: true, duplicate: true })
  expect(await send({ kind: 'reverse', id })).toMatchObject({ ok: true })
  expect(await send({ kind: 'settle', id })).toMatchObject({ ok: false })
  expect(await send({ kind: 'reverse', id })).toMatchObject({ ok: true, duplicate: true })
  expect(await send({ kind: 'history' })).toMatchObject({
    ok: true,
    records: [
      { phase: 'pending' },
      { phase: 'settled' },
      { phase: 'reversed', fromBalance: '1000', toBalance: '1000' },
    ],
  })
  const rows = await postings()
  expect(rows).toHaveLength(4)
  expect(rows).toEqual(
    expect.arrayContaining([
      [from, '-125.25'],
      [to, '125.25'],
      [to, '-125.25'],
      [from, '125.25'],
    ]),
  )
})

it('竞争转出按提交时可用额拒绝透支，撤回在途只退还转出方', async () => {
  const { from, to, open, send, check, postings } = await setup()
  const other = await open('丙')
  const previous = await check('800')
  const id = await check('300', other)
  expect(await send({ kind: 'submit', id }, other)).toMatchObject({ ok: true })
  expect(await send({ kind: 'submit', id: previous })).toMatchObject({ ok: false, code: 'margin' })
  expect(await send({ kind: 'reverse', id })).toMatchObject({ ok: false })
  expect(await send({ kind: 'reverse', id }, other)).toMatchObject({ ok: true })
  expect(await send({ kind: 'check', amount: '1' }, to, 'USD')).toMatchObject({ ok: false })
  expect(await send({ kind: 'check', amount: '1' }, from)).toMatchObject({ ok: false })
  expect(await postings()).toEqual([
    [from, '-300'],
    [from, '300'],
  ])
})
