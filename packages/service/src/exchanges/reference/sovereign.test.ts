// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { cnBonds, usBonds } from './sovereign.ts'

afterEach(() => vi.unstubAllGlobals())

it('美债仅取最新月报中仍有余额且未到期的真实 CUSIP，不收汇总行', async () => {
  const current = {
    record_date: '2026-11-30',
    issue_date: '2020-05-15',
    maturity_date: '2099-05-15',
    security_class2_desc: '912828ZQ6',
    outstanding_amt: '100',
  }
  const data = [
    current,
    { ...current, outstanding_amt: '0' },
    { ...current, maturity_date: '2020-06-01' },
    { ...current, security_class2_desc: 'null' },
    { ...current, record_date: '2026-10-31' },
  ]
  vi.stubGlobal('fetch', async () => Response.json({ data }))
  const bonds = await usBonds(new AbortController().signal)
  expect(bonds).toMatchObject([
    { ref: '912828ZQ6.UST', category: 'bonds', quote: 'USD', name: '美国国债 912828ZQ6 2099-05-15' },
  ])
})

it('中国国债逐只核对代码与实际到期日，不以发行结束日代替到期日', async () => {
  const row = { bondCode: '269981', bondDefinedCode: 'a', bondTypeCode: '100001', issueStartDate: '2020-01-01' }
  const resultList = [
    row,
    { ...row, bondCode: '269982', bondDefinedCode: 'b' },
    { ...row, issueStartDate: '2099-01-01' },
  ]
  const request = vi.fn(async (url: string) => {
    if (url.includes('BondMarketInfoListEN')) return Response.json({ data: { resultList } })
    const first = url.endsWith('=a')
    const bondBaseInfo = {
      ...resultList[first ? 0 : 1],
      issueDate: '2020-01-01',
      lstngDate: '2020-01-05',
      mrtyDate: first ? '2099-02-18' : '2020-02-01',
      dlstngDate: '---',
      bondCcy: '---',
    }
    return Response.json({ data: { bondBaseInfo } })
  })
  vi.stubGlobal('fetch', request)
  const bonds = await cnBonds(new AbortController().signal)
  expect(bonds).toMatchObject([{ ref: '269981.CGB', quote: 'CNY', name: '中国国债 269981 2099-02-18' }])
  expect(request).toHaveBeenCalledTimes(3)
})
