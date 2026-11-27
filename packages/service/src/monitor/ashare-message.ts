// SPDX-License-Identifier: AGPL-3.0-only AND MIT
/* oxlint-disable katana-i18n/no-cjk-literal -- 推送正文这一版只有中文（同 alerts/webhook.ts 的说明：服务端还没有界面语言的偏好可读） */
// A 股监控规则命中后的消息正文（#2169）。
// 移植自 TSP（shy3130/tick-stock-panel，MIT，commit e9dd27d，2026-11-27 读）backend/app/strategy/monitor.py 的 _default_message（命中的信号开头、
// 「且」「或」连接条件、尾部「现价 · 涨跌幅」）、_format_conditions_text、_evaluate_volume_delta（「放量 · 单轮增量 … · 共 N 只」）、
// _evaluate_ladder（「炸板预警 · 封单 … ≤ …」）、板块异动的话（「涨幅上穿」「快速拉升」「当前」「领涨」）、日期提醒的「N天后到期」；Python 译成 TypeScript。
// MIT 全文见 packages/alerts/src/ashare-rules.ts 的文件头。
// 不一样：封单用封单额（元，写成「万」或「亿」）；百分比是 3.66 表示 3.66%，不是小数；异动类的名字照东方财富盘口异动页（同 src/analysis/ashare-tools.ts）。

import type { AshareAbnormalEvent, AshareCondition, AshareHit, AshareRule } from '@katanaview/alerts'

const FIELD_LABELS = {
  last: '现价',
  changePercent: '涨跌幅',
  amount: '成交额',
  volume: '成交量',
  turnoverRate: '换手率',
  volumeRatio: '量比',
  marketCap: '总市值',
  floatMarketCap: '流通市值',
  sealAmount: '封单额',
  limitUp: '涨停',
  broken: '炸板',
  limitDown: '跌停',
} as const

const OPS = { '>': '>', '>=': '≥', '<': '<', '<=': '≤', '==': '=', '!=': '≠' } as const

/** 异动类型的叫法：照东方财富「盘口异动」页（stock-sdk 2.4.6 的 StockChangeType 注释，ISC，2026-10-26 读，同 src/analysis/ashare-tools.ts），再加派生的回封。 */
export const ABNORMAL_LABELS: Readonly<Record<AshareAbnormalEvent, string>> = {
  rocket_launch: '火箭发射',
  quick_rebound: '快速反弹',
  large_buy: '大笔买入',
  limit_up_seal: '封涨停板',
  limit_down_open: '打开跌停板',
  big_buy_order: '有大买盘',
  auction_up: '竞价上涨',
  high_open_5d: '高开 5 日线',
  gap_up: '向上缺口',
  high_60d: '60 日新高',
  surge_60d: '60 日大幅上涨',
  accelerate_down: '加速下跌',
  high_dive: '高台跳水',
  large_sell: '大笔卖出',
  limit_down_seal: '封跌停板',
  limit_up_open: '打开涨停板',
  big_sell_order: '有大卖盘',
  auction_down: '竞价下跌',
  low_open_5d: '低开 5 日线',
  gap_down: '向下缺口',
  low_60d: '60 日新低',
  drop_60d: '60 日大幅下跌',
  resealed: '回封',
}

/** 金额（元）写成万或亿。 */
export function moneyText(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1e8) return `${(value / 1e8).toFixed(2)} 亿元`
  if (abs >= 1e4) return `${(value / 1e4).toLocaleString('en-US', { maximumFractionDigits: 0 })} 万元`
  return `${value} 元`
}

const percentText = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`

/** 一个数值条件里的阈值：金额类写成万或亿，别的原样。 */
const valueText = (field: string, value: number) =>
  field === 'amount' || field === 'marketCap' || field === 'floatMarketCap' || field === 'sealAmount'
    ? moneyText(value)
    : `${value}`

const conditionText = (condition: AshareCondition) =>
  condition.op === 'truth'
    ? FIELD_LABELS[condition.field]
    : `${FIELD_LABELS[condition.field]}${OPS[condition.op]}${valueText(condition.field, condition.value)}`

/** 尾部「现价 10.5 · +3.20%」，两项都可缺。 */
const quote = (price: number | null, changePercent: number | null) =>
  [price === null ? '' : `现价 ${price}`, changePercent === null ? '' : percentText(changePercent)]
    .filter(Boolean)
    .join(' · ')

const who = (hit: AshareHit) => (hit.name && hit.symbol ? `${hit.name}（${hit.symbol}）` : hit.name || hit.symbol)

/** 一条命中的正文：规则自己写了消息就用它，后面接上是哪只、现价。 */
export function hitText(rule: AshareRule, hit: AshareHit): string {
  const own = rule.message === '' ? null : rule.message
  const { detail } = hit
  switch (detail.kind) {
    case 'conditions': {
      // 命中的布尔信号开头；与规则下比较条件也一并写上（TSP：AND 规则的比较条件同样全部满足）；纯比较条件规则用条件摘要。
      const comparisons = rule.conditions.filter((condition) => condition.op !== 'truth')
      const flags = detail.flags.map((flag) => FIELD_LABELS[flag])
      const summary =
        flags.length > 0
          ? `命中 ${flags.join('、')}${rule.logic === 'and' && comparisons.length > 0 ? ` 且 ${comparisons.map(conditionText).join(' 且 ')}` : ''}`
          : rule.conditions.map(conditionText).join(rule.logic === 'and' ? ' 且 ' : ' 或 ')
      const tail = quote(hit.price, hit.changePercent)
      return [own ?? summary, who(hit), tail].filter(Boolean).join(' · ')
    }
    case 'seal': {
      const label = detail.direction === 'up' ? '炸板预警' : '翘板预警'
      return [
        own ?? `${label} · 封单额 ${moneyText(detail.sealAmount)} ≤ ${moneyText(detail.threshold)}`,
        who(hit),
        quote(hit.price, hit.changePercent),
      ]
        .filter(Boolean)
        .join(' · ')
    }
    case 'volume': {
      const amount = detail.metric === 'amount'
      const fmt = (value: number) => (amount ? moneyText(value) : `${Math.round(value).toLocaleString('en-US')} 手`)
      const span = detail.spanSeconds > 0 ? `（间隔 ${Math.round(detail.spanSeconds)}s）` : ''
      return [
        own ?? `放量 · 单轮增量 ${fmt(detail.delta)} ≥ ${fmt(detail.threshold)}${span}`,
        who(hit),
        quote(hit.price, hit.changePercent),
      ]
        .filter(Boolean)
        .join(' · ')
    }
    case 'sector': {
      const up = detail.direction === 'up'
      const head =
        detail.trigger === 'momentum'
          ? `板块「${hit.name}」${detail.windowMinutes} 分钟${up ? '快速拉升' : '快速下跌'} ${percentText(detail.value)}`
          : `板块「${hit.name}」${up ? '涨幅上穿' : '跌幅下穿'} ${detail.threshold.toFixed(2)}%`
      const now = hit.changePercent === null ? '' : `当前 ${percentText(hit.changePercent)}`
      const leader = detail.leader ? `领涨 ${detail.leader}` : ''
      return [own ?? head, now, leader].filter(Boolean).join('｜')
    }
    case 'change': {
      const label = ABNORMAL_LABELS[detail.event]
      return [own ?? label, who(hit), quote(hit.price, hit.changePercent)].filter(Boolean).join(' · ')
    }
    case 'date': {
      const left = detail.remainDays <= 0 ? '今日到期' : `${detail.remainDays} 天后到期`
      const shown =
        detail.symbols.length > 1
          ? `${detail.symbols.slice(0, 3).join('、')}${detail.symbols.length > 3 ? '等' : ''}`
          : (detail.symbols[0] ?? '')
      return [own ?? `日期提醒 · ${detail.remindDate}`, left, shown].filter(Boolean).join(' · ')
    }
    case 'batch': {
      const names = detail.names.join('、') + (detail.count > detail.names.length ? '等' : '')
      const what =
        detail.of === 'volume'
          ? `放量 · 单轮增量 ≥ ${detail.metric === 'amount' ? moneyText(detail.threshold ?? 0) : `${(detail.threshold ?? 0).toLocaleString('en-US')} 手`}`
          : detail.of === 'seal'
            ? `封单额 ≤ ${moneyText(detail.threshold ?? 0)}`
            : detail.of === 'change'
              ? rule.events.map((event) => ABNORMAL_LABELS[event]).join('、')
              : rule.conditions.map(conditionText).join(rule.logic === 'and' ? ' 且 ' : ' 或 ')
      return `${own ?? what} · 共 ${detail.count} 只：${names}`
    }
  }
}
