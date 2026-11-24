// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源（#450）：合法配置加载、映射出标准字段；缺必填字段、缺写法、一个标准字段对两个上游字段的配置被拒并写清哪一项；
// 百分比、金额、量、时间、代码的换算；请求怎么造（GET / POST、参数改名与写法、鉴权）；试取一次；token 不出现在错误里。不连外网。
import { describe, expect, it } from 'vite-plus/test'
import { WireError } from '@katanaview/market/wire/protocol'
import { parseConfig, type CustomSourceConfig } from './config.ts'
import { buildRequest, mapRows, readSymbol, writeSymbol } from './mapping.ts'
import { previewCustom, providerFor, queryCustom } from './query.ts'
import { standardOf } from './config.ts'

const VALID = `
id: my-quotes
name: My quotes
auth:
  type: bearer
datasets:
  cn.limitUpReasons:
    url: https://api.example.com/limit-up
    params:
      date: { name: trade_date, format: compact_date }
    query: { market: a }
    response_path: data.list
    field_map:
      ts_code: symbol
      stock_name: name
      pct: changePercent
      reason: reasons
      first_time: firstSealedAt
      last_time: lastSealedAt
      seal: sealAmount
      quote.close: price
    formats:
      symbol: suffix
      changePercent: fraction
      firstSealedAt: beijing_datetime
      lastSealedAt: epoch_s
      sealAmount: 10kCNY
      price: CNY
    rpm: 30
    timeout: 10
`

const config = (): CustomSourceConfig => {
  const parsed = parseConfig(VALID)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems))
  return parsed.config
}

const problemsOf = (text: string) => {
  const parsed = parseConfig(text)
  return parsed.ok ? [] : parsed.problems
}

describe('配置校验', () => {
  it('合法配置能加载，没写的用默认值（GET、每分钟 60 次、30 秒超时）', () => {
    const loaded = config()
    expect(loaded.id).toBe('my-quotes')
    expect(loaded.datasets['cn.limitUpReasons']).toMatchObject({ method: 'GET', rpm: 30, timeout: 10 })
    const minimal = parseConfig(`
id: plain
name: Plain
datasets:
  cn.indices:
    url: http://127.0.0.1:3021/indices
    field_map: { code: symbol }
    formats: { symbol: ref }
`)
    expect(minimal.ok && minimal.config.auth).toEqual({ type: 'none' })
    expect(minimal.ok && minimal.config.datasets['cn.indices']).toMatchObject({ method: 'GET', rpm: 60, timeout: 30 })
  })

  it('缺键与时间字段、带单位的字段没写写法、写法不在可选里：逐项报出是哪个字段', () => {
    const problems = problemsOf(`
id: broken
name: Broken
datasets:
  cn.limitUpReasons:
    url: https://api.example.com/x
    field_map: { code: symbol, pct: changePercent, amount: sealAmount }
    formats: { symbol: code, sealAmount: dollars }
`)
    expect(problems).toEqual(
      expect.arrayContaining([
        { path: ['datasets', 'cn.limitUpReasons', 'field_map'], code: 'missing_field', detail: 'firstSealedAt' },
        { path: ['datasets', 'cn.limitUpReasons', 'field_map'], code: 'missing_field', detail: 'lastSealedAt' },
        { path: ['datasets', 'cn.limitUpReasons', 'formats'], code: 'missing_format', detail: 'changePercent' },
        {
          path: ['datasets', 'cn.limitUpReasons', 'formats', 'sealAmount'],
          code: 'bad_format',
          detail: 'CNY, 10kCNY, 100mCNY',
        },
      ]),
    )
    expect(problems).toHaveLength(4)
  })

  it('两个上游字段对到同一个标准字段、对到没有的字段、没有的数据集与参数：都拒', () => {
    expect(
      problemsOf(`
id: twice
name: Twice
datasets:
  cn.indices:
    url: https://api.example.com/x
    params: { venue: v }
    field_map: { code: symbol, code2: symbol, foo: bar }
    formats: { symbol: ref }
  cn.nothing:
    url: https://api.example.com/y
    field_map: { a: b }
`).map((problem) => [problem.code, problem.detail]),
    ).toEqual([
      ['duplicate_field', 'symbol'],
      ['unknown_field', 'bar'],
      ['unknown_param', 'venue'],
      ['unknown_dataset', 'cn.nothing'],
    ])
  })

  it('YAML 写错、键重复、形状不对（缺 url、id 写法）报 yaml / schema', () => {
    expect(problemsOf('id: [').map((problem) => problem.code)).toContain('yaml')
    expect(problemsOf('id: a1\nid: a2\nname: x\ndatasets: {}').map((problem) => problem.code)).toContain('yaml')
    const shape = problemsOf(`
id: Bad_Id
name: Shape
datasets:
  cn.indices:
    field_map: { code: symbol }
`)
    expect(shape.map((problem) => [problem.code, problem.path.join('.')])).toEqual(
      expect.arrayContaining([
        ['schema', 'id'],
        ['schema', 'datasets.cn.indices.url'],
      ]),
    )
  })
})

describe('映射', () => {
  it('单位换成标准的：小数制百分比 ×100、万元 ×1 万；时间成毫秒；代码成 ref；嵌套字段按点分路径取；没映射的列是 null', () => {
    const rows = mapRows(standardOf('cn.limitUpReasons'), config().datasets['cn.limitUpReasons'], {
      data: {
        list: [
          {
            ts_code: '600519.SH',
            stock_name: 'Moutai',
            pct: '0.1',
            reason: 'Liquor',
            first_time: '2026-10-22 09:30',
            last_time: 1792636200,
            seal: 1500,
            quote: { close: 1650 },
          },
          { ts_code: '300750.sz', stock_name: 'CATL', pct: '-', reason: '', first_time: '2026-10-22 10:01:05' },
        ],
      },
    })
    expect(rows[0]).toEqual({
      symbol: '600519.XSHG',
      name: 'Moutai',
      price: 1650,
      changePercent: 10,
      reasons: 'Liquor',
      boardType: null,
      streakLabel: null,
      firstSealedAt: Date.parse('2026-10-22T01:30:00Z'),
      lastSealedAt: 1792636200_000,
      opens: null,
      sealAmount: 15_000_000,
      turnoverRate: null,
      sealSuccessRate: null,
    })
    expect(rows[1]).toMatchObject({ symbol: '300750.XSHE', changePercent: null, reasons: null, lastSealedAt: null })
  })

  it('认不出的值、response_path 那里不是数组：整张报 format_changed，不悄悄丢行', () => {
    const dataset = config().datasets['cn.limitUpReasons']
    const failure = (payload: unknown) => {
      try {
        mapRows(standardOf('cn.limitUpReasons'), dataset, payload)
      } catch (error) {
        return (error as { failure?: string }).failure
      }
      return 'ok'
    }
    expect(failure({ data: { list: {} } })).toBe('format_changed')
    expect(failure({ data: { list: [{ ts_code: '600519', first_time: '2026-10-22 09:30' }] } })).toBe('format_changed')
    expect(failure({ data: { list: [{ ts_code: '600519.SH', first_time: 'soon' }] } })).toBe('format_changed')
    expect(failure({ data: { list: [{ ts_code: '600519.SH', first_time: '2026-10-22 09:30', pct: 'x' }] } })).toBe(
      'format_changed',
    )
  })

  it('代码的几种写法来回换；6 位代码只认股票，按板块规则找交易所', () => {
    expect(['ref', 'code', 'suffix', 'prefix'].map((format) => writeSymbol('600519.XSHG', format))).toEqual([
      '600519.XSHG',
      '600519',
      '600519.SH',
      'sh600519',
    ])
    expect(readSymbol('920992', 'code')).toBe('920992.BJSE')
    expect(readSymbol('000001', 'code')).toBe('000001.XSHE')
    expect(readSymbol('399001', 'code')).toBeNull()
    expect(readSymbol('BJ920992', 'prefix')).toBe('920992.BJSE')
  })
})

describe('请求', () => {
  it('GET：参数按配置改名、日期写成 YYYYMMDD，固定参数也在查询串里；bearer 放 Authorization', () => {
    const loaded = config()
    const request = buildRequest(loaded.datasets['cn.limitUpReasons'], loaded.auth, { date: '2026-10-22' }, 'secret')
    expect(request).toEqual({
      url: 'https://api.example.com/limit-up?market=a&trade_date=20261022',
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: 'Bearer secret' },
    })
  })

  it('POST：参数进 JSON 正文；查询串鉴权的 token 在网址里；自定义请求头鉴权', () => {
    const dataset = { ...config().datasets['cn.limitUpReasons'], method: 'POST' as const, query: {} }
    const post = buildRequest(dataset, { type: 'query', param: 'token' }, { date: '2026-10-22' }, 'secret')
    expect(post.url).toBe('https://api.example.com/limit-up?token=secret')
    expect(JSON.parse(post.body!)).toEqual({ trade_date: '20261022' })
    expect(buildRequest(dataset, { type: 'header', header: 'X-Token' }, {}, 'secret').headers['X-Token']).toBe('secret')
  })
})

describe('取表与试取一次', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  it('试取一次：标准列（带单位）和映射后的前几行；来源写连接的 id', async () => {
    const loaded = config()
    const seen: { url: string; init: RequestInit }[] = []
    const fetch = (async (url: string | URL, init: RequestInit) => {
      seen.push({ url: url.toString(), init })
      return json({
        data: {
          list: Array.from({ length: 8 }, (_, index) => ({
            ts_code: `60051${index}.SH`,
            first_time: '2026-10-22 09:30',
          })),
        },
      })
    }) as typeof globalThis.fetch
    const provider = providerFor(loaded, 'cn.limitUpReasons', { fetch })
    const preview = await previewCustom(
      loaded,
      'cn.limitUpReasons',
      { date: '2026-10-22' },
      { provider, token: 'secret' },
    )
    expect(preview.total).toBe(8)
    expect(preview.rows).toHaveLength(5)
    expect(preview.columns.find((column) => column.name === 'sealAmount')?.unit).toBe('CNY')
    expect((seen[0].init.headers as Record<string, string>).Authorization).toBe('Bearer secret')
    const table = await queryCustom(loaded, 'cn.limitUpReasons', {}, { provider, token: 'secret', now: () => 42 })
    expect(table).toMatchObject({ dataset: 'cn.limitUpReasons', asOf: 42, source: { provider: 'my-quotes' } })
  })

  it('缺 token 是 not_configured，不发请求；参数不对、没配的数据集各自报；上游失败带原因，原因里没有 token', async () => {
    const loaded = config()
    let calls = 0
    const fetch = (async () => (calls++, json({}, 500))) as unknown as typeof globalThis.fetch
    const provider = providerFor(loaded, 'cn.limitUpReasons', { fetch })
    const reason = (promise: Promise<unknown>) =>
      promise.then(
        () => null,
        (error: unknown) => (error instanceof WireError ? (error.reason?.code ?? error.code) : 'other'),
      )
    expect(await reason(queryCustom(loaded, 'cn.limitUpReasons', {}, { provider }))).toBe('not_configured')
    expect(calls).toBe(0)
    expect(await reason(queryCustom(loaded, 'cn.limitUpReasons', { date: 'today' }, { provider, token: 't' }))).toBe(
      'invalid_request',
    )
    expect(await reason(queryCustom(loaded, 'cn.indices', {}, { provider, token: 't' }))).toBe('not_found')
    const error = (await queryCustom(loaded, 'cn.limitUpReasons', {}, { provider, token: 'secret-token' }).then(
      () => null,
      (caught: unknown) => caught,
    )) as WireError
    expect(error.reason).toMatchObject({ code: 'error' })
    expect(JSON.stringify([error.message, error.reason])).not.toContain('secret-token')
  })
})
