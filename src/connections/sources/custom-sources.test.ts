// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源在界面一侧（#450 第 4 步）：管理接口的请求（地址、方法、token、请求体）、回答的校验、状态码对上失败的种类、
// 问题翻成一句话、试取参数与预览表的格子。不连网络：fetch 是假的。
import { CN_ADJUST_FACTORS, CN_INDICES } from '@katanaview/market/wire/cn/market'
import { CN_DATASETS } from '@katanaview/market/wire/cn/datasets'
import { CN_POOLS } from '@katanaview/market/wire/cn/pools'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import {
  columnLabel,
  configuredDatasets,
  customSourcesClient,
  datasetParamKeys,
  describeProblem,
  formatCell,
  hasDatasetSection,
  previewParams,
} from './custom-sources'

beforeAll(() => activateLocale('zh-CN'))

const ENDPOINT = { url: 'http://127.0.0.1:4100', token: 'ui-token' }
const SUMMARY = { id: 'my', name: 'Mine', text: 'id: my', datasets: ['cn.indices'], auth: 'bearer', tokenStored: false }
/** 服务没给 v2 的字段时界面补的默认值。 */
const PARSED = { ...SUMMARY, venue: null, schemas: [], admission: null }

function fake(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(body === undefined ? 'not json' : JSON.stringify(body), { status })
  }) as unknown as typeof fetch
  return { calls, client: customSourcesClient(ENDPOINT, fetchImpl) }
}

describe('按配置接的数据源：管理接口', () => {
  it('新加：POST /data-sources 带 {text} 和界面的 token；回答校验过才算', async () => {
    const { calls, client } = fake(200, SUMMARY)
    expect(await client.create('id: my')).toEqual({ ok: true, value: PARSED })
    expect(calls[0].url).toBe('http://127.0.0.1:4100/data-sources')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.body).toBe(JSON.stringify({ text: 'id: my' }))
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer ui-token')
    expect(await fake(200, { ...SUMMARY, auth: 'magic' }).client.create('x')).toMatchObject({
      ok: false,
      error: 'other',
    })
  })

  it('列表、改、删、存与清 token 走各自的路径；id 编码进路径', async () => {
    const listed = fake(200, [SUMMARY])
    expect(await listed.client.list()).toEqual({ ok: true, value: [PARSED] })
    const done = fake(200, { removed: 'a b' })
    await done.client.update('a b', 'id: a')
    await done.client.remove('a b')
    await done.client.saveToken('a b', 'secret')
    await done.client.clearToken('a b')
    expect(done.calls.map((call) => `${call.init.method} ${call.url.slice(ENDPOINT.url.length)}`)).toEqual([
      'PUT /data-sources/a%20b',
      'DELETE /data-sources/a%20b',
      'PUT /credentials/a%20b',
      'DELETE /credentials/a%20b',
    ])
    expect(done.calls[2].init.body).toBe(JSON.stringify({ token: 'secret' }))
    expect(await done.client.remove('x')).toEqual({ ok: true, value: null })
  })

  it('状态码对上失败的种类：422 带问题清单、502 上游没取到、409 已有、401 不认、连不上', async () => {
    const problems = [{ path: ['datasets', 'cn.indices'], code: 'missing_field', detail: 'symbol' }]
    expect(await fake(422, { error: 'invalid_config', problems }).client.create('x')).toEqual({
      ok: false,
      error: 'invalid_config',
      problems,
    })
    expect(
      await fake(502, { message: 'timeout' }).client.preview({ text: 'x', dataset: 'cn.indices', params: {} }),
    ).toEqual({ ok: false, error: 'source_error', message: 'timeout' })
    expect(await fake(409, { message: 'my already exists' }).client.create('x')).toMatchObject({ error: 'exists' })
    expect(await fake(401, undefined).client.list()).toMatchObject({ error: 'unauthorized' })
    const broken = customSourcesClient(ENDPOINT, (async () => {
      throw new TypeError('failed')
    }) as unknown as typeof fetch)
    expect(await broken.list()).toMatchObject({ ok: false, error: 'network' })
  })

  it('试取一次：回标准列和行；形状不对算失败', async () => {
    const preview = { columns: CN_INDICES.fields, rows: [{ symbol: '000001.XSHG', changePercent: 0.5 }], total: 9 }
    const { calls, client } = fake(200, preview)
    const input = { text: 'x', dataset: 'cn.indices', params: { date: '2026-10-23' }, token: 't' }
    expect(await client.preview(input)).toEqual({ ok: true, value: preview })
    expect(calls[0].url).toBe('http://127.0.0.1:4100/data-sources/preview')
    expect(JSON.parse(calls[0].init.body as string)).toEqual(input)
    expect(await fake(200, { columns: [{}], rows: [], total: 0 }).client.preview(input)).toMatchObject({ ok: false })
  })
})

describe('导入预览（#2377）', () => {
  const REPLY = {
    text: 'id: my-2\nname: Mine',
    id: 'my-2',
    name: 'Mine',
    idState: 'free',
    suggestedId: null,
    auth: 'bearer',
    datasets: ['cn.indices'],
    schemas: [{ schema: 'trades', source: 'file', poll: null }],
  }

  it('POST /data-sources/import-preview 带 {text, id?}；回答读成预览，形状不对算失败', async () => {
    const ok = fake(200, REPLY)
    expect(await ok.client.importPreview({ text: 'id: my', id: 'my-2' })).toEqual({ ok: true, value: REPLY })
    expect(ok.calls[0].url).toBe('http://127.0.0.1:4100/data-sources/import-preview')
    expect(ok.calls[0].init.method).toBe('POST')
    expect(JSON.parse(ok.calls[0].init.body as string)).toEqual({ text: 'id: my', id: 'my-2' })
    const bad = fake(200, { ...REPLY, idState: 'maybe' })
    expect(await bad.client.importPreview({ text: 'id: my' })).toMatchObject({ ok: false, error: 'other' })
  })

  it('配置有问题是 422 带问题清单；不能换标识（没有 id 行）是 422 不带清单，算没办成', async () => {
    const invalid = fake(422, { error: 'invalid_config', problems: [{ path: ['id'], code: 'required' }] })
    expect(await invalid.client.importPreview({ text: '' })).toMatchObject({ ok: false, error: 'invalid_config' })
    const rename = fake(422, { error: 'cannot_rename', message: 'no top-level id line to change' })
    expect(await rename.client.importPreview({ text: '{}', id: 'x' })).toMatchObject({
      ok: false,
      error: 'other',
      message: 'no top-level id line to change',
    })
  })
})

describe('按配置接的数据源 v2：记录型 schema、场所、准入', () => {
  it('新加与改可以带 token（登记前的一致性检查用，不存）；不带就不写这个键', async () => {
    const withToken = fake(200, SUMMARY)
    await withToken.client.create('id: my', 'tok')
    await withToken.client.update('my', 'id: my', 'tok')
    expect(JSON.parse(withToken.calls[0].init.body as string)).toEqual({ text: 'id: my', token: 'tok' })
    expect(JSON.parse(withToken.calls[1].init.body as string)).toEqual({ text: 'id: my', token: 'tok' })
  })

  it('列表里的 venue、每个 schema 的来源与轮询、准入结果被读进来；不合格的写规则与行', async () => {
    const admission = {
      ok: false,
      at: 5,
      schemas: [
        { schema: 'ohlcv-1m', mode: 'history', ok: false },
        { schema: 'x', mode: 'weird', ok: true },
      ],
      failures: [{ schema: 'ohlcv-1m', mode: 'history', rule: 'ohlc-order', message: 'bad', index: 2 }],
      notes: ['n', 7],
    }
    const { client } = fake(200, [
      {
        ...SUMMARY,
        venue: 'DEMOEX',
        schemas: [{ schema: 'ohlcv-1m', history: true, file: null, poll: 5 }, { nope: true }],
        admission,
      },
    ])
    const listed = await client.list()
    expect(listed).toMatchObject({
      ok: true,
      value: [
        {
          venue: 'DEMOEX',
          schemas: [{ schema: 'ohlcv-1m', history: true, file: null, poll: 5 }],
          admission: {
            ok: false,
            schemas: [{ schema: 'ohlcv-1m', mode: 'history', ok: false }],
            failures: [{ rule: 'ohlc-order', index: 2 }],
            notes: ['n'],
          },
        },
      ],
    })
  })

  it('场所：列、登记（POST）、删（DELETE，路径编码）；有源在用的删不掉，说出是哪些源', async () => {
    const venue = { code: 'DEMOEX', name: 'Demo' }
    const listed = fake(200, [venue, { code: 1 }])
    expect(await listed.client.venues()).toMatchObject({ ok: false })
    const ok = fake(200, venue)
    expect(await ok.client.saveVenue(venue)).toEqual({ ok: true, value: venue })
    expect(`${ok.calls[0].init.method} ${ok.calls[0].url.slice(ENDPOINT.url.length)}`).toBe('POST /data-sources/venues')
    const gone = fake(200, { removed: 'DEMOEX' })
    await gone.client.removeVenue('DEMOEX')
    expect(`${gone.calls[0].init.method} ${gone.calls[0].url.slice(ENDPOINT.url.length)}`).toBe(
      'DELETE /data-sources/venues/DEMOEX',
    )
    expect(await fake(409, { error: 'in_use', usedBy: ['a', 'b'] }).client.removeVenue('DEMOEX')).toEqual({
      ok: false,
      error: 'exists',
      message: '还有数据源在用它：a, b',
    })
  })

  it('新的问题代码都有一句话；没有 datasets 段的配置没有可试取的数据集', () => {
    expect(describeProblem({ path: ['venue'], code: 'unknown_venue', detail: 'DEMOEX' })).toBe(
      '场所 DEMOEX 还没登记：先在下面登记它',
    )
    expect(describeProblem({ path: ['records', 'ohlcv-1m'], code: 'admission', detail: 'ohlc-order[2]: bad' })).toBe(
      'records › ohlcv-1m：没过一致性检查（ohlc-order[2]: bad）',
    )
    for (const [code, detail, includes] of [
      ['missing_paging', undefined, 'single_page'],
      ['paging_conflict', undefined, '只能写一个'],
      ['bad_limit_order', undefined, 'limit_order'],
      ['single_page_too_small', '3', '不能小于 3'],
      ['unsafe_dir', 'root', '根目录'],
      ['unsafe_dir', 'home', '主目录本身'],
      ['unsafe_dir', 'home_parent', '主目录的上级'],
      ['unsafe_dir', 'relative', '绝对路径'],
      ['unsafe_dir', 'app_data', '应用数据目录'],
      ['unsafe_dir', 'system', '系统目录'],
      ['unsafe_dir', 'hidden', '点开头'],
      ['bad_extension', '.csv, .tsv', '以 .csv, .tsv 结尾'],
      ['unsafe_url', '169.254.169.254', '不能请求 169.254.169.254'],
      ['poll_too_fast', '0.01', '不能短于 0.01 秒'],
    ] as const)
      expect(
        describeProblem({ path: ['records', 'ohlcv-1m', 'history'], code, ...(detail ? { detail } : {}) }),
      ).toContain(includes)
    expect(configuredDatasets('id: x\nrecords:\n  ohlcv-1m:\n    file: {}')).toEqual([])
    expect(hasDatasetSection('id: x\nrecords: {}')).toBe(false)
    expect(hasDatasetSection('id: x\ndatasets:\n  cn.indices: {}')).toBe(true)
  })
})

describe('按配置接的数据源：写给人看的', () => {
  it('问题 → 一句话，带上在哪一项', () => {
    expect(
      describeProblem({ path: ['datasets', 'cn.indices', 'formats'], code: 'missing_format', detail: 'changePercent' }),
    ).toBe('datasets › cn.indices › formats：changePercent 要写明上游的写法（单位、时间或代码格式）')
    expect(describeProblem({ path: ['id'], code: 'reserved_id', detail: 'ashare' })).toBe(
      'id ashare 不能用（内置数据源的，或管理接口占了），换一个',
    )
    expect(describeProblem({ path: ['x'], code: 'new_code' })).toBe('x: new_code')
  })

  it('试取的选项：配置里写了的标准数据集；一个都认不出就全部', () => {
    const ids = (text: string) => configuredDatasets(text).map((item) => item.id)
    expect(ids('datasets:\n  cn.indices:\n    url: x\n  "cn.snapshot":\n    url: y')).toEqual([
      'cn.snapshot',
      'cn.indices',
    ])
    expect(ids('id: half-written')).toEqual(CN_DATASETS.map((item) => item.id))
  })

  it('标准数据集的参数名；没填的参数不带', () => {
    expect(datasetParamKeys(CN_POOLS[0])).toEqual(['date'])
    expect(datasetParamKeys(CN_ADJUST_FACTORS)).toEqual(['symbol'])
    // 指数数据集认交易日参数（#2757 / #2755：写了 date 取那天的日 K）。
    expect(datasetParamKeys(CN_INDICES)).toEqual(['date'])
    expect(previewParams({ date: ' 2026-10-23 ', symbol: '' })).toEqual({ date: '2026-10-23' })
  })

  it('列头带单位；格子：时间按北京时间、数值、缺的是横线', () => {
    const change = CN_INDICES.fields.find((field) => field.name === 'changePercent')!
    expect(columnLabel(change)).toBe('Change (%)')
    expect(formatCell(change, 1234.5)).toBe('1,234.5')
    expect(formatCell(change, null)).toBe('—')
    const time = CN_ADJUST_FACTORS.fields[0]
    expect(formatCell(time, Date.UTC(2026, 9, 23, 1, 30))).toBe('2026/10/23 09:30:00')
  })
})
