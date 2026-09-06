// TSP 监控告警推送的契约测试：上游帧解码、记录解析、四类归类与重连去重。
// 上游 payload 取自活跃 TSP 实例（Tick Stock Panel 0.2.1）的 `strategy_alert` 事件与 `: ping` 心跳形状。
import { describe, expect, it } from 'vitest'
import {
  classifyTspAlert,
  decodeSseFrames,
  encodeSseFrame,
  groupTspAlerts,
  isTspAlertResult,
  mergeTspAlerts,
  parseTspAlertBatch,
  TSP_ALERT_SOURCE,
  type TspMonitorAlert,
} from './tsp-monitor-alerts'
import { makeTspResult } from './tsp-envelope'

const priceAlert = {
  ts: 1_757_000_000_000,
  source: 'price',
  rule_name: '涨跌幅监控 · 600000.SH 涨跌幅监控',
  symbol: '600000.SH',
  name: '浦发银行',
  price: 10.25,
  change_pct: 0.031,
  severity: 'info',
  message: 'change_pct >= 2.5',
}
const signalAlert = { ts: 1_757_000_001_000, source: 'signal', rule_name: 'MA 金叉', symbol: '000001.SZ', signals: ['signal_ma_golden_5_20'] }
const strategyAlert = { ts: 1_757_000_002_000, source: 'strategy', rule_name: '布林突破策略', symbol: '002115.SZ' }
const marketAlert = { ts: 1_757_000_003_000, source: 'market', rule_name: '全市场涨停家数', message: '涨停 39 家' }

describe('TSP 告警归类', () => {
  it('上游六个规则类型全部落进四类监控', () => {
    expect(classifyTspAlert('strategy')).toBe('strategy')
    expect(classifyTspAlert('signal')).toBe('signal')
    expect(classifyTspAlert('price')).toBe('price')
    expect(classifyTspAlert('market')).toBe('market')
    // 板块监控与异动监控都是市场层面的异动。
    expect(classifyTspAlert('sector')).toBe('market')
    expect(classifyTspAlert('abnormal')).toBe('market')
  })

  it('上游新增或缺失类型落进显式未归类，不冒充某一类', () => {
    expect(classifyTspAlert('futures_basis')).toBe('other')
    expect(classifyTspAlert(undefined)).toBe('other')
    expect(classifyTspAlert(7)).toBe('other')
  })

  it('按四类固定顺序分组，空类不占位', () => {
    const batch = parseTspAlertBatch({ alerts: [marketAlert, priceAlert, strategyAlert] })!
    const groups = groupTspAlerts(batch.records)

    expect(groups.map((group) => group.category)).toEqual(['strategy', 'price', 'market'])
    expect(groups.map((group) => group.label)).toEqual(['策略', '价格波动', '市场异动'])
    expect(groups[1]?.alerts[0]?.symbol).toBe('600000.SS')
  })
})

describe('TSP 告警批次解析', () => {
  it('解析上游批次并把交易品种代码归一到项目内代码', () => {
    const batch = parseTspAlertBatch({ alerts: [priceAlert] })

    expect(batch).toEqual({
      records: [
        {
          key: '1757000000000|price|600000.SS|涨跌幅监控 · 600000.SH 涨跌幅监控',
          ts: 1_757_000_000_000,
          category: 'price',
          source: 'price',
          rule: '涨跌幅监控 · 600000.SH 涨跌幅监控',
          message: 'change_pct >= 2.5',
          severity: 'info',
          symbol: '600000.SS',
          name: '浦发银行',
          price: 10.25,
          changePct: 0.031,
        },
      ],
      dropped: 0,
    })
  })

  it('市场级告警没有交易品种也是有效记录', () => {
    const batch = parseTspAlertBatch({ alerts: [marketAlert] })!

    expect(batch.dropped).toBe(0)
    expect(batch.records[0]?.symbol).toBeUndefined()
    expect(batch.records[0]?.rule).toBe('全市场涨停家数')
  })

  it('缺少上游主键、类型或带非 A 股交易品种的记录被丢弃并计数', () => {
    const batch = parseTspAlertBatch({
      alerts: [
        priceAlert,
        { source: 'price', rule_name: '缺少时间戳' },
        { ts: 1_757_000_000_001, rule_name: '缺少类型' },
        { ts: 1_757_000_000_002, source: 'price', symbol: '00700.HK', rule_name: '港股' },
        'not-a-record',
      ],
    })!

    expect(batch.records).toHaveLength(1)
    expect(batch.dropped).toBe(4)
  })

  it('空批次是有效的空结果，非集合形状才是错误态', () => {
    expect(parseTspAlertBatch({ alerts: [] })).toEqual({ records: [], dropped: 0 })
    expect(parseTspAlertBatch([])).toEqual({ records: [], dropped: 0 })
    expect(parseTspAlertBatch({ detail: 'Field required' })).toBeNull()
    expect(parseTspAlertBatch(null)).toBeNull()
  })

  it('丢弃计数进入信封的 partial 状态与警告文案', () => {
    const batch = parseTspAlertBatch({ alerts: [priceAlert, { source: 'price' }] })!
    const result = makeTspResult(batch, TSP_ALERT_SOURCE, '监控告警', 1_757_000_010_000)

    expect(result.status).toBe('partial')
    expect(result.dropped).toBe(1)
    expect(result.warning).toBe('已丢弃 1 条非法监控告警记录')
  })
})

describe('TSP 告警信封校验', () => {
  const records = parseTspAlertBatch({ alerts: [priceAlert] })!.records

  it('接受规范化后的推送信封', () => {
    expect(isTspAlertResult(makeTspResult({ records, dropped: 0 }, TSP_ALERT_SOURCE, '监控告警', 1))).toBe(true)
  })

  it('拒绝上游原始行与未知形状', () => {
    expect(isTspAlertResult({ records: [priceAlert], fetchedAt: 1, source: TSP_ALERT_SOURCE, status: 'ok', dropped: 0 })).toBe(false)
    expect(isTspAlertResult({ alerts: [priceAlert] })).toBe(false)
    expect(isTspAlertResult(null)).toBe(false)
  })

  it('拒绝归类值不在四类监控与未归类之内的记录', () => {
    const forged = [{ ...records[0], category: 'fixture' }]
    expect(isTspAlertResult({ records: forged, fetchedAt: 1, source: TSP_ALERT_SOURCE, status: 'ok', dropped: 0 })).toBe(false)
  })
})

describe('TSP 告警累积与去重', () => {
  const [first, second] = parseTspAlertBatch({ alerts: [priceAlert, signalAlert] })!.records as [TspMonitorAlert, TspMonitorAlert]

  it('重复推送同一条告警只保留一条，时间倒序', () => {
    const once = mergeTspAlerts([], [first, second])
    const twice = mergeTspAlerts(once, [first, second])

    expect(once.map((alert) => alert.key)).toEqual([second.key, first.key])
    expect(twice).toBe(once)
  })

  it('累积有上限，最新的留下', () => {
    const many = Array.from({ length: 5 }, (_, index) => ({ ...first, key: `k${index}`, ts: first.ts + index }))
    const merged = mergeTspAlerts([], many, 3)

    expect(merged.map((alert) => alert.key)).toEqual(['k4', 'k3', 'k2'])
  })
})

describe('SSE 帧解码', () => {
  it('跨块累积后解出完整帧，未完成的帧留在剩余里', () => {
    const first = decodeSseFrames('event: strategy_alert\ndata: {"alerts":[]}\n\nevent: strategy_')
    expect(first.frames).toEqual([{ event: 'strategy_alert', data: '{"alerts":[]}', comment: null }])
    expect(first.rest).toBe('event: strategy_')

    const second = decodeSseFrames(`${first.rest}alert\ndata: {"alerts":[1]}\n\n`)
    expect(second.frames).toEqual([{ event: 'strategy_alert', data: '{"alerts":[1]}', comment: null }])
    expect(second.rest).toBe('')
  })

  it('识别上游 CRLF 心跳注释帧', () => {
    const { frames } = decodeSseFrames(': ping - 2026-09-06 07:39:18.700104+00:00\r\n\r\n')

    expect(frames).toEqual([{ event: null, data: '', comment: 'ping - 2026-09-06 07:39:18.700104+00:00' }])
  })

  it('多行 data 拼接，未知字段忽略', () => {
    const { frames } = decodeSseFrames('id: 7\nevent: alerts\ndata: {"a":1,\ndata: "b":2}\nretry: 1000\n\n')

    expect(frames[0]).toEqual({ event: 'alerts', data: '{"a":1,\n"b":2}', comment: null })
  })

  it('编码出的帧能被解码回同一事件与载荷', () => {
    const { frames } = decodeSseFrames(encodeSseFrame('heartbeat', { at: 1_757_000_000_000 }))

    expect(frames[0]?.event).toBe('heartbeat')
    expect(JSON.parse(frames[0]!.data)).toEqual({ at: 1_757_000_000_000 })
  })
})
