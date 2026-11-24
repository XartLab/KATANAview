// SPDX-License-Identifier: MIT
// UZI-Skill 的缓存文件 → 四张数据集表（纯函数，不碰文件与进程；测试用夹具喂它）。
// 上游：2233admin/UZI-Skill（MIT），文件形状见它的 skills/deep-analysis/assets/data-contracts.md（提交 3a295334e8ec175b7642a7b2ffd3746bfe8d4f1f，2026-11-17 读）：
// raw_data.json（任务 1）、panel.json（任务 3）。契约里没写的字段（龙虎榜记录的列名、评委 abstain 的写法）取自上游源码
// fetch_lhb.py 与 lib/investor_evaluator.py 的 _skip_result（signal 为 "skip"），读不到样例的标「待核对」。
// 评委投票只是研究注解：这里只出数据集，不出任何告警、纪律规则或下单的东西。

/** 九个流派（上游 lib/investor_evaluator.py 的 SCHOOL_LABELS，2026-11-17 读）。 */
export const SCHOOLS = {
  A: '价值派',
  B: '成长派',
  C: '宏观派',
  D: '技术派',
  E: '中国价投',
  F: 'A 股游资',
  G: '量化',
  H: '科技领袖派',
  I: 'AI 卡位/瓶颈猎手',
}

const text = (name, label, role = 'label') => ({ name, label, type: 'text', role })
const num = (name, label, role = 'value', unit) => ({ name, label, type: 'number', role, ...(unit ? { unit } : {}) })

export const FIELDS = {
  consensus: [
    text('school', 'School', 'key'),
    text('label', 'School name'),
    num('judges', 'Judges'),
    num('bullish', 'Bullish'),
    num('neutral', 'Neutral'),
    num('bearish', 'Bearish'),
    num('abstain', 'Abstained'),
    text('state', 'State', 'category'),
    num('avgScore', 'Average score'),
  ],
  valuation: [
    text('symbol', 'Symbol', 'key'),
    num('price', 'Current price', 'value', 'CNY'),
    num('dcfIntrinsic', 'DCF intrinsic value per share', 'value', 'CNY'),
    num('safetyMarginPct', 'DCF safety margin', 'percent', '%'),
    text('dcfVerdict', 'DCF verdict', 'category'),
    num('lboIrrPct', 'LBO IRR', 'percent', '%'),
    text('compsVerdict', 'Comps verdict', 'category'),
    text('rating', 'Initiating rating', 'category'),
    num('targetPrice', 'Target price', 'value', 'CNY'),
  ],
  catalysts: [
    text('date', 'Date', 'key'),
    text('event', 'Event'),
    text('category', 'Category', 'category'),
    text('impact', 'Impact', 'category'),
  ],
  lhb: [
    text('date', 'Date', 'key'),
    text('seat', 'Seat'),
    text('kind', 'Seat kind', 'category'),
    text('youzi', 'Known trader', 'category'),
    num('buy', 'Buy', 'value', 'CNY'),
    num('sell', 'Sell', 'value', 'CNY'),
    num('net', 'Net buy', 'value', 'CNY'),
  ],
}

const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const str = (value) => (typeof value === 'string' && value.trim() !== '' ? value : null)
const dimension = (raw, key) => {
  const entry = raw?.dimensions?.[key]
  return entry && typeof entry === 'object' ? entry : null
}

/** 评委共识按流派：一派一行。全员弃权（或没有评委）写「不可用」，均分与多空数都是空，不当中性。 */
export function consensusRows(panel) {
  const investors = Array.isArray(panel?.investors) ? panel.investors : []
  const groups = new Map()
  for (const investor of investors) {
    const group = typeof investor?.group === 'string' && investor.group in SCHOOLS ? investor.group : null
    if (!group) continue
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(investor)
  }
  return Object.keys(SCHOOLS)
    .filter((group) => groups.has(group))
    .map((group) => {
      const members = groups.get(group)
      const voting = members.filter((one) => ['bullish', 'neutral', 'bearish'].includes(one.signal))
      const count = (signal) => voting.filter((one) => one.signal === signal).length
      const scores = voting.map((one) => finite(one.score)).filter((one) => one !== null && one >= 0)
      const available = voting.length > 0
      return {
        school: group,
        label: SCHOOLS[group],
        judges: members.length,
        bullish: available ? count('bullish') : null,
        neutral: available ? count('neutral') : null,
        bearish: available ? count('bearish') : null,
        abstain: members.length - voting.length,
        state: available ? 'available' : 'unavailable',
        avgScore:
          available && scores.length > 0
            ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10
            : null,
      }
    })
}

/** 估值摘要：一行。20_valuation_models 没数据（缺维度或标了 fallback）就是空表。 */
export function valuationRows(raw, symbol) {
  const valuation = dimension(raw, '20_valuation_models')
  const data = valuation?.data
  if (!data || valuation.fallback === true) return []
  const dcf = data.dcf ?? {}
  const headline = dimension(raw, '21_research_workflow')?.data?.initiating_coverage?.headline ?? {}
  return [
    {
      symbol,
      price: finite(dcf.current_price) ?? finite(headline.current_price),
      dcfIntrinsic: finite(data.summary?.dcf_intrinsic) ?? finite(dcf.intrinsic_per_share),
      safetyMarginPct: finite(data.summary?.dcf_safety_margin_pct) ?? finite(dcf.safety_margin_pct),
      dcfVerdict: str(dcf.verdict),
      lboIrrPct: finite(data.summary?.lbo_irr_pct) ?? finite(data.lbo?.irr_pct),
      compsVerdict: str(data.summary?.comps_verdict) ?? str(data.comps?.valuation_verdict),
      rating: str(headline.rating),
      targetPrice: finite(headline.target_price),
    },
  ]
}

/** 催化剂日历：契约里 events 的每一项（date、event、category past|forward|risk、impact），按日期从早到晚。 */
export function catalystRows(raw) {
  const events = dimension(raw, '21_research_workflow')?.data?.catalyst_calendar?.events
  if (!Array.isArray(events)) return []
  return events
    .map((event) => ({
      date: str(event?.date),
      event: str(event?.event),
      category: str(event?.category),
      impact: str(event?.impact),
    }))
    .filter((row) => row.date !== null && row.event !== null)
    .sort((a, b) => a.date.localeCompare(b.date))
}

const DATE_KEYS = ['交易日期', '上榜日', '日期', 'date']
const SEAT_KEYS = ['营业部名称', '交易营业部', '席位']
const BUY_KEYS = ['买入金额', '买入额']
const SELL_KEYS = ['卖出金额', '卖出额']
const pick = (record, keys) => keys.map((key) => record?.[key]).find((value) => value !== undefined && value !== null)
const money = (value) => {
  const number = typeof value === 'string' ? Number(value) : value
  return finite(number)
}
/** 机构席位的判断同上游 fetch_lhb.py 的 _is_institutional。 */
const isInstitution = (seat) => seat.includes('机构专用') || (seat.includes('机构') && !seat.includes('证券'))

/**
 * 龙虎榜：dimension 16_lhb 的 lhb_records，一条记录一行。上游没核实到数据（verified 不是 true）就是空表，不冒充「没人上榜」。
 * 席位是否是知名游资用上游已匹配好的 matched_youzi_detail（昵称 → 命中的记录）反查；日期列名上游没写死，按几个常见名取，取不到是空（待核对）。
 */
export function lhbRows(raw) {
  const lhb = dimension(raw, '16_lhb')
  const data = lhb?.data
  if (!data || data.verified !== true || !Array.isArray(data.lhb_records)) return []
  const nicknames = new Map()
  for (const [nickname, hits] of Object.entries(data.matched_youzi_detail ?? {}))
    for (const hit of Array.isArray(hits) ? hits : []) nicknames.set(String(pick(hit, SEAT_KEYS) ?? ''), nickname)
  return data.lhb_records
    .map((record) => {
      const seat = String(pick(record, SEAT_KEYS) ?? '')
      const buy = money(pick(record, BUY_KEYS))
      const sell = money(pick(record, SELL_KEYS))
      return {
        date: str(String(pick(record, DATE_KEYS) ?? '')),
        seat,
        kind: isInstitution(seat) ? 'institution' : 'seat',
        youzi: nicknames.get(seat) ?? null,
        buy,
        sell,
        net: buy !== null && sell !== null ? buy - sell : null,
      }
    })
    .filter((row) => row.seat !== '')
}

/** 全部来源时点：raw_data.json 的 fetched_at（ISO，带时区），读不出就是 null。 */
export function fetchedAt(raw) {
  const time = Date.parse(raw?.fetched_at ?? '')
  return Number.isFinite(time) ? time : null
}

export const BUILDERS = {
  consensus: (_raw, panel) => consensusRows(panel),
  valuation: (raw, _panel, symbol) => valuationRows(raw, symbol),
  catalysts: (raw) => catalystRows(raw),
  lhb: (raw) => lhbRows(raw),
}
