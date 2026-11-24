// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源 v2（#2258 第 1 步）：配置的校验（records、venue、instruments、partition、模板、准入窗口）、
// 精确的数值与时间转换、上游一行 → 0044 记录、全部标准表格数据集都能映射、代码的新写法。不连外网。
import { describe, expect, it } from 'vite-plus/test'
import { parseConfig } from './config.ts'
import { STANDARD_DATASETS } from './datasets.ts'
import { DEMO_YAML } from './exchange-fixture.ts'
import { buildRequest, mapRows, readSymbol, writeSymbol } from './mapping.ts'
import { mapRecordRows } from './records.ts'
import { decimalToInt, timeToNs, toFixedValue, writeTime } from './values.ts'

const problemsOf = (text: string, venues: string[] = ['DEMOEX']) => {
  const parsed = parseConfig(text, { venues })
  return parsed.ok ? [] : parsed.problems
}
const codes = (text: string) => problemsOf(text).map((problem) => `${problem.path.join('.')}:${problem.code}`)

describe('v2 配置', () => {
  it('合法的 records 配置加载，没写的有默认值', () => {
    const parsed = parseConfig(DEMO_YAML, { venues: ['DEMOEX'] })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.config.venue).toBe('DEMOEX')
    expect(parsed.config.records['ohlcv-1m'].history?.method).toBe('GET')
    expect(parsed.config.records['ohlcv-1m'].history?.partition.format).toBe('template:{base}-{quote}')
    expect(parsed.config.records['ohlcv-1m'].probe.min_records).toBe(5)
  })

  it('映射漏掉必填的 close：报哪个字段，不会存', () => {
    const text = DEMO_YAML.replace(" '4': close,", '')
    expect(problemsOf(text)).toContainEqual({
      path: ['records', 'ohlcv-1m', 'history', 'field_map'],
      code: 'missing_field',
      detail: 'close',
    })
  })

  it('时间字段不写上游的写法：报 missing_format；写了认不得的：bad_format', () => {
    expect(problemsOf(DEMO_YAML.replace('formats: { ts_event: epoch_ms }', 'formats: {}'))).toContainEqual({
      path: ['records', 'ohlcv-1m', 'history', 'formats'],
      code: 'missing_format',
      detail: 'ts_event',
    })
    expect(codes(DEMO_YAML.replace('formats: { ts_event: epoch_ms }', 'formats: { ts_event: seconds }'))).toContain(
      'records.ohlcv-1m.history.formats.ts_event:bad_format',
    )
  })

  it('这一版不能按配置接的 schema（mbp-10）报 unsupported_schema', () => {
    const text = DEMO_YAML.replace(
      '  ohlcv-1m:',
      "  mbp-10:\n    history:\n      url: https://x.test/a\n      partition: { param: s }\n      field_map: {}\n    probe: { instrument: BTCUSDT, start: '2026-10-06T09:10:00Z', end: '2026-10-06T09:20:00Z' }\n  ohlcv-1m:",
    )
    expect(
      problemsOf(text).some((problem) => problem.code === 'unsupported_schema' && problem.detail === 'mbp-10'),
    ).toBe(true)
  })

  it('records 要 venue 与 instruments；场所不在内置也没登记报 unknown_venue，登记了就认', () => {
    expect(codes(DEMO_YAML.replace('venue: DEMOEX\n', ''))).toContain('venue:missing_venue')
    expect(codes(DEMO_YAML)).toEqual([])
    const unknown = DEMO_YAML.replace('venue: DEMOEX', 'venue: NOPE')
    expect(codes(unknown)).toContain('venue:unknown_venue')
    expect(problemsOf(unknown, ['NOPE'])).toEqual([])
    expect(codes(DEMO_YAML.replace(/instruments:\n.*\n/, 'instruments: []\n'))).toContain(
      'instruments:missing_instruments',
    )
  })

  it('品种分片：没有参数也没有 url 的 {symbol} 报 missing_partition；模板占位认不得报 bad_template', () => {
    expect(
      codes(DEMO_YAML.replace("partition: { param: symbol, format: 'template:{base}-{quote}' }", 'partition: {}')),
    ).toContain('records.ohlcv-1m.history.partition:missing_partition')
    expect(
      problemsOf(
        DEMO_YAML.replace(
          "partition: { param: symbol, format: 'template:{base}-{quote}' }",
          "partition: { param: symbol, format: 'template:{foo}' }",
        ),
      ),
    ).toContainEqual({
      path: ['records', 'ohlcv-1m', 'history', 'partition', 'format'],
      code: 'bad_template',
      detail: 'template:{foo}',
    })
    // url 里写 {symbol} 就不必有 param
    const inUrl = DEMO_YAML.replace('/v1/klines', '/v1/klines/{symbol}').replace(
      "partition: { param: symbol, format: 'template:{base}-{quote}' }",
      'partition: {}',
    )
    expect(codes(inUrl)).toEqual([])
  })

  it('准入窗口里的品种要在 instruments 里，时间要读得了', () => {
    expect(codes(DEMO_YAML.replace('probe: { instrument: BTCUSDT', 'probe: { instrument: ETHUSDT'))).toContain(
      'records.ohlcv-1m.probe.instrument:unknown_instrument',
    )
    expect(codes(DEMO_YAML.replace("end: '2026-10-06T09:20:00Z'", "end: 'tomorrow'"))).toContain(
      'records.ohlcv-1m.probe:bad_probe',
    )
  })

  it('页码、偏移、按时间翻页必须写 page_size（一页多少条没有默认）', () => {
    expect(codes(DEMO_YAML.replace('paginator: { type: time, page_size: 3 }', 'paginator: { type: time }'))).toContain(
      'records.ohlcv-1m.history.paginator.page_size:schema',
    )
  })

  it('K 线的 single_page.max_records 至少 3：取数每页少要两根留余量，小于 3 一根也取不出来，保存时报错并写明最小值', () => {
    const single = DEMO_YAML.replace('      paginator: { type: time, page_size: 3 }\n', '').replace(
      '      rpm: 6000',
      '      single_page: { max_records: 3 }\n      rpm: 6000',
    )
    expect(codes(single)).toEqual([])
    for (const small of ['2', '1'])
      expect(problemsOf(single.replace('max_records: 3', `max_records: ${small}`))).toEqual([
        {
          path: ['records', 'ohlcv-1m', 'history', 'single_page', 'max_records'],
          code: 'single_page_too_small',
          detail: '3',
        },
      ])
  })

  it('history 二选一：paginator 或 single_page；两样都没有、两样都有、limit_order 配了翻页，保存时报错并写明原因', () => {
    const noPaging = DEMO_YAML.replace('      paginator: { type: time, page_size: 3 }\n', '')
    const history = ['records', 'ohlcv-1m', 'history']
    expect(problemsOf(noPaging)).toEqual([{ path: history, code: 'missing_paging' }])
    const single = noPaging.replace('      rpm: 6000', '      single_page: { max_records: 500 }\n      rpm: 6000')
    expect(codes(single)).toEqual([])
    expect(codes(single.replace('single_page: { max_records: 500 }', 'single_page: { max_records: 0 }'))).toContain(
      'records.ohlcv-1m.history.single_page.max_records:schema',
    )
    const both = DEMO_YAML.replace('      rpm: 6000', '      single_page: { max_records: 500 }\n      rpm: 6000')
    expect(problemsOf(both)).toEqual([{ path: history, code: 'paging_conflict' }])
    expect(codes(single.replace('single_page:', 'limit_order: latest\n      single_page:'))).toEqual([])
    expect(codes(DEMO_YAML.replace('      rpm: 6000', '      limit_order: latest\n      rpm: 6000'))).toEqual([
      'records.ohlcv-1m.history.limit_order:bad_limit_order',
    ])
  })

  it('poll.interval 不能短于 history 限频的最小间隔（ceil(60000 / rpm) 毫秒）：0.001 秒保存时报错并写明下限（#2262 审查）', () => {
    const interval = ['records', 'ohlcv-1m', 'poll', 'interval']
    // DEMO_YAML 的 rpm 是 6000：最小间隔 10 毫秒
    expect(problemsOf(DEMO_YAML.replace('interval: 5,', 'interval: 0.001,'))).toEqual([
      { path: interval, code: 'poll_too_fast', detail: '0.01' },
    ])
    expect(codes(DEMO_YAML.replace('interval: 5,', 'interval: 0.01,'))).toEqual([])
    // rpm 不写是 60：最小 1 秒
    const slow = DEMO_YAML.replace('      rpm: 6000\n    poll', '    poll')
    expect(problemsOf(slow.replace('interval: 5,', 'interval: 0.5,'))).toEqual([
      { path: interval, code: 'poll_too_fast', detail: '1' },
    ])
    expect(codes(slow.replace('interval: 5,', 'interval: 1,'))).toEqual([])
    // rpm 7：ceil(60000 / 7) = 8572 毫秒，报的下限照它取，填这个数就过
    const odd = DEMO_YAML.replace('      rpm: 6000\n    poll', '      rpm: 7\n    poll')
    expect(problemsOf(odd)).toEqual([{ path: interval, code: 'poll_too_fast', detail: '8.572' }])
    expect(codes(odd.replace('interval: 5,', 'interval: 8.572,'))).toEqual([])
  })

  it('url 不许指向链路本地与云主机元数据地址（各种写法都认），回环与内网照常可以（#2262 审查）', () => {
    const history = (url: string) => DEMO_YAML.replace('url: https://api.demo-ex.test/v1/klines', `url: '${url}'`)
    const dataset = (url: string) =>
      DEMO_YAML.replace('url: https://api.demo-ex.test/v1/open-interest', `url: '${url}'`)
    for (const url of [
      'http://169.254.169.254/latest/meta-data/',
      'http://169.254.169.254./latest',
      'http://0xA9FEA9FE/',
      'http://2852039166/',
      'http://0251.0376.0251.0376/',
      'http://169.254.1.2:8080/x',
      'http://[fe80::1]/',
      'http://[::ffff:169.254.169.254]/',
      'http://[fd00:ec2::254]/',
      'http://100.100.100.200/latest/meta-data/',
      'http://[64:ff9b::a9fe:a9fe]/',
    ]) {
      expect(codes(history(url)), url).toEqual(['records.ohlcv-1m.history.url:unsafe_url'])
      expect(codes(dataset(url)), url).toEqual(['datasets.crypto.openInterest.url:unsafe_url'])
    }
    for (const url of ['http://127.0.0.1:9911/k', 'http://localhost:8080/k', 'http://192.168.1.10/k', 'http://[::1]/k'])
      expect(codes(history(url)), url).toEqual([])
  })

  it('symbol 字段用 as_is 或模板写法时必须给 venue（只拼出代码，场所得有）', () => {
    const text = `
id: a-share-ish
name: x
datasets:
  cn.indices:
    url: https://x.test/i
    field_map: { code: symbol }
    formats: { symbol: as_is }
`
    expect(codes(text)).toContain('datasets.cn.indices.formats.symbol:missing_venue')
  })
})

describe('全部标准表格数据集都能映射', () => {
  it('cn、crypto、us、macro 的数据集都在注册表里；一个只写必填字段的配置对每个都校验得过', () => {
    const ids = STANDARD_DATASETS.map((definition) => definition.id)
    expect(ids).toEqual(
      expect.arrayContaining([
        'cn.limitUp',
        'crypto.funding',
        'crypto.openInterest',
        'crypto.tickers',
        'us.sessions',
        'macro.calendar',
      ]),
    )
    for (const definition of STANDARD_DATASETS) {
      const fieldMap = definition.fields.filter((field) => field.role === 'key' || field.role === 'time')
      const formats = fieldMap
        .map((field) => {
          if (field.type === 'time') return `${field.name}: epoch_ms`
          if (field.name === 'symbol') return 'symbol: as_is'
          return null
        })
        .filter(Boolean)
      const text = `
id: probe-all
name: x
venue: DEMOEX
datasets:
  ${definition.id}:
    url: https://x.test/${definition.id}
    field_map: { ${fieldMap.map((field) => `u_${field.name}: ${field.name}`).join(', ')} }
    formats: { ${formats.join(', ')} }
`
      expect(problemsOf(text), definition.id).toEqual([])
    }
  })
})

describe('精确的数值与时间', () => {
  it('十进制按位数换成 1e-9 定点，不经浮点：0.1 + 0.2 的字符串、指数写法、负数、超过 2^53 的价格', () => {
    expect(toFixedValue('0.3')).toBe(300_000_000n)
    expect(toFixedValue(0.1 + 0.2)).toBe(300_000_000n) // 最短的十进制表示是 0.30000000000000004，第 10 位起舍入
    expect(toFixedValue('1e-7')).toBe(100n)
    expect(toFixedValue(1.5e-7)).toBe(150n)
    expect(toFixedValue('-2.5')).toBe(-2_500_000_000n)
    expect(toFixedValue('16000000000.123456789')).toBe(16_000_000_000_123_456_789n)
    expect(toFixedValue('abc')).toBeNull()
    expect(toFixedValue('')).toBeNull()
    expect(toFixedValue(null)).toBeNull()
  })

  it('第 10 位小数起四舍六入五成双（同 bars-standard.ts）', () => {
    expect(decimalToInt('0.0000000005', 9)).toBe(0n)
    expect(decimalToInt('0.0000000015', 9)).toBe(2n)
    expect(decimalToInt('0.0000000016', 9)).toBe(2n)
    expect(decimalToInt('0.0000000014', 9)).toBe(1n)
  })

  it('时间：毫秒、秒（带小数）、微秒、纳秒、ISO（带时区）、日期；认不出是 null，不猜', () => {
    expect(timeToNs(1_759_741_200_000, 'epoch_ms')).toBe(1_759_741_200_000_000_000n)
    expect(timeToNs('1759741200.123456789', 'epoch_s')).toBe(1_759_741_200_123_456_789n)
    expect(timeToNs('1759741200123456', 'epoch_us')).toBe(1_759_741_200_123_456_000n)
    expect(timeToNs('1759741200123456789', 'epoch_ns')).toBe(1_759_741_200_123_456_789n)
    expect(timeToNs('2025-10-06T09:00:00.123456789Z', 'iso')).toBe(1_759_741_200_123_456_789n)
    expect(timeToNs('2025-10-06T17:00:00+08:00', 'iso')).toBe(1_759_741_200_000_000_000n)
    expect(timeToNs('2025-10-06T09:00:00', 'iso')).toBeNull() // 没带时区
    expect(timeToNs('2025-02-30T09:00:00Z', 'iso')).toBeNull() // 日期不存在
    expect(timeToNs('2025-10-06 17:00', 'beijing_datetime')).toBe(1_759_741_200_000_000_000n)
    expect(timeToNs('20251006', 'compact_date')).toBe(1_759_708_800_000_000_000n)
    expect(timeToNs('yesterday', 'epoch_ms')).toBeNull()
    expect(timeToNs(1, 'nonsense')).toBeNull()
  })

  it('请求里的时间窗：起点向下取整、终点向上取整，范围只会比要的大', () => {
    const ns = 1_759_741_200_123_456_789n
    expect(writeTime(ns, 'epoch_ms', 'down')).toBe('1759741200123')
    expect(writeTime(ns, 'epoch_ms', 'up')).toBe('1759741200124')
    expect(writeTime(ns, 'epoch_s', 'down')).toBe('1759741200')
    expect(writeTime(ns, 'epoch_s', 'up')).toBe('1759741201')
    expect(writeTime(ns, 'epoch_ns', 'up')).toBe('1759741200123456789')
    expect(writeTime(1_759_741_200_000_000_000n, 'iso', 'down')).toBe('2025-10-06T09:00:00.000Z')
    expect(writeTime(1_759_741_200_000_000_000n, 'date', 'down')).toBe('2025-10-06')
    expect(writeTime(1_759_741_200_000_000_000n, 'compact_date', 'up')).toBe('20251007')
  })
})

describe('上游一行 → 记录', () => {
  const context = { instrument: 'BTCUSDT.DEMOEX', symbol: 'BTCUSDT', venue: 'DEMOEX' }

  it('K 线：数组行按下标映射，值成 bigint 定点、时间成纳秒；按时间排好', () => {
    const rows = [
      [1_759_741_260_000, '101.5', '102', '100.25', '101', '3.5', 0, '350'],
      [1_759_741_200_000, '100', '101', '99.5', '100.5', '2', 0, '200'],
    ]
    const records = mapRecordRows('ohlcv-1m', context, rows, {
      field_map: {
        '0': 'ts_event',
        '1': 'open',
        '2': 'high',
        '3': 'low',
        '4': 'close',
        '5': 'volume',
        '7': 'x_amount',
      },
      formats: { ts_event: 'epoch_ms' },
      constants: {},
    })
    expect(records.map((record) => record.hd.ts_event)).toEqual([
      1_759_741_200_000_000_000n,
      1_759_741_260_000_000_000n,
    ])
    expect(records[1]).toEqual({
      hd: { rtype: 0x21, ts_event: 1_759_741_260_000_000_000n, instrument: 'BTCUSDT.DEMOEX' },
      open: 101_500_000_000n,
      high: 102_000_000_000n,
      low: 100_250_000_000n,
      close: 101_000_000_000n,
      volume: 3_500_000_000n,
      x_amount: 350_000_000_000n,
    })
  })

  it('认不出的值整批报 format_changed，不丢行也不当 0；必填的空值同样', () => {
    const mapping = {
      field_map: { t: 'ts_event', o: 'open', h: 'high', l: 'low', c: 'close', v: 'volume' },
      formats: { ts_event: 'epoch_ms' },
      constants: {},
    }
    const good = { t: 1_759_741_200_000, o: 1, h: 2, l: 0.5, c: 1.5, v: 1 }
    expect(() => mapRecordRows('ohlcv-1m', context, [good, { ...good, c: 'abc' }], mapping)).toThrow(
      /close 的值 "abc" 认不出/,
    )
    expect(() => mapRecordRows('ohlcv-1m', context, [{ ...good, c: null }], mapping)).toThrow(/必填的 close/)
    expect(() => mapRecordRows('ohlcv-1m', context, [{ ...good, v: -1 }], mapping)).toThrow(/volume/)
  })

  it('成交：方向按声明的写法认；没有 ts_recv 时等于 ts_event 并带 BAD_TS_RECV；没有方向是 N', () => {
    const mapping = {
      field_map: { ts: 'ts_event', px: 'price', qty: 'size', taker: 'side', id: 'x_trade_id' },
      formats: { ts_event: 'epoch_ms', side: 'buy_sell' },
      constants: {},
    }
    const [sell, buy] = mapRecordRows(
      'trades',
      context,
      [
        { ts: 1_759_741_200_000, px: '100', qty: '0.5', taker: 'SELL', id: 'a' },
        { ts: 1_759_741_200_001, px: '101', qty: '0.25', taker: 'buy', id: 'b' },
      ],
      mapping,
    )
    expect(sell).toMatchObject({
      side: 'A',
      action: 'T',
      flags: 8,
      x_trade_id: 'a',
      ts_recv: 1_759_741_200_000_000_000n,
    })
    expect(buy).toMatchObject({ side: 'B', size: 250_000_000n })
    expect(() => mapRecordRows('trades', context, [{ ts: 1, px: 1, qty: 1, taker: 'maybe' }], mapping)).toThrow(/side/)
  })

  it('definition 与 statistics：常量补上游不给的字段；raw_symbol、exchange 从品种 id 来；统计类型认名字', () => {
    const [definition] = mapRecordRows('definition', context, [{ t: 0, tick: '0.01', base: 'BTC' }], {
      field_map: { t: 'ts_event', tick: 'min_price_increment', base: 'asset' },
      formats: { ts_event: 'epoch_ms' },
      constants: { currency: 'USDT', instrument_class: 'X' },
    })
    expect(definition).toMatchObject({
      raw_symbol: 'BTCUSDT',
      exchange: 'DEMOEX',
      currency: 'USDT',
      asset: 'BTC',
      min_price_increment: 10_000_000n,
      security_update_action: '~',
      expiration: 18446744073709551615n,
    })
    const [stat] = mapRecordRows('statistics', context, [{ t: 1_759_741_200_000, oi: '1234.5' }], {
      field_map: { t: 'ts_event', oi: 'quantity' },
      formats: { ts_event: 'epoch_ms' },
      constants: { stat_type: 'OPEN_INTEREST' },
    })
    expect(stat).toMatchObject({ stat_type: 9, quantity: 1_234_500_000_000n, price: 9223372036854775807n })
  })
})

describe('代码的新写法', () => {
  it('as_is 取代码、模板用配置里的 base 与 quote；没有这个品种抛错，不猜', () => {
    const catalog = (code: string) => (code === 'BTCUSDT' ? { base: 'BTC', quote: 'USDT' } : undefined)
    expect(writeSymbol('BTCUSDT.DEMOEX', 'as_is')).toBe('BTCUSDT')
    expect(writeSymbol('BTCUSDT.DEMOEX', 'template:{base}_{quote}', catalog)).toBe('BTC_USDT')
    expect(writeSymbol('BTCUSDT.DEMOEX', 'template:{ref}|{venue}', catalog)).toBe('BTCUSDT.DEMOEX|DEMOEX')
    expect(() => writeSymbol('XRPUSDT.DEMOEX', 'template:{base}', catalog)).toThrow(/no base for XRPUSDT/)
  })

  it('读上游的代码：as_is 加 venue；A 股的老写法不变', () => {
    expect(readSymbol('BTCUSDT', 'as_is', 'DEMOEX')).toBe('BTCUSDT.DEMOEX')
    expect(readSymbol('BTCUSDT', 'as_is')).toBeNull()
    expect(readSymbol('600519.SH', 'suffix')).toBe('600519.XSHG')
  })

  it('表格数据集的 symbol 字段：模板拼上游行里的字段，场所用 venue', () => {
    const definition = STANDARD_DATASETS.find((item) => item.id === 'crypto.tickers')!
    const parsed = parseConfig(
      `
id: tick
name: Tick
venue: DEMOEX
datasets:
  crypto.tickers:
    url: https://x.test/t
    response_path: data
    field_map: { pair: symbol, px: last }
    formats: { symbol: 'template:{pair}-PERP', last: USDT }
`,
      { venues: ['DEMOEX'] },
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const rows = mapRows(
      definition,
      parsed.config.datasets['crypto.tickers'],
      { data: [{ pair: 'BTCUSDT', px: '100.5' }] },
      'DEMOEX',
    )
    expect(rows[0]).toMatchObject({ symbol: 'BTCUSDT-PERP.DEMOEX', last: 100.5 })
  })

  it('请求：参数的值映射（period）、时间参数按写法、品种按模板', () => {
    const parsed = parseConfig(DEMO_YAML, { venues: ['DEMOEX'] })
    if (!parsed.ok) throw new Error('bad config')
    const dataset = parsed.config.datasets['crypto.openInterest']
    const request = buildRequest(
      dataset,
      parsed.config.auth,
      { symbol: 'BTCUSDT.DEMOEX', period: 'M5', from: 1_759_741_200_000, to: 1_759_741_500_000 },
      undefined,
      () => ({ base: 'BTC', quote: 'USDT' }),
    )
    const url = new URL(request.url)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      symbol: 'BTC-USDT',
      period: '5m',
      from: '1759741200000',
      to: '1759741500000',
    })
  })
})
