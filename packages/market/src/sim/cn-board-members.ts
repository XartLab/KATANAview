// SPDX-License-Identifier: AGPL-3.0-only
import { SIM_INSTRUMENTS, simQuote } from './sim-market'
import {
  cnBoardLeader,
  cnBoardMember,
  cnBoardSummary,
  compareCnMembers,
  type CnLimitUpPool,
  type CnMemberQuote,
} from '../cn-board-members'
import type { CnBoardType } from '../wire/cn/boards'
import type { DatasetRow } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟板块的成分（cn.boardMembers，#2692）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。
// 成分是模拟品种目录里的那几只（点开有图），再补一批只在这张表里的票（点开没有图），让一个板块有几十到几百只，压得出排版的问题：
// 带 *ST 的超长简称、停牌、没有行情、ST 与北交所的涨停（不知道几板）、几亿到几万亿的市值。数由板块代码与序号算出来，取两次逐项相等。
// 状态、龙头、排行跟真实源是同一套函数（cn-board-members.ts）。

type SimBoard = {
  code: string
  name: string
  type: CnBoardType
  /** 除目录里那几只，再补几只。 */
  extra: number
  /** 补的票里 100 只有几只在涨。 */
  rising: number
}
// 行业板块名与模拟涨停池里的「行业」列用同一批名字（机器人、半导体），点板块筛涨停梯队才对得上。
/* oxlint-disable katana-i18n/no-cjk-literal -- 板块、行业、品种名是行情数据（模拟源写中文名，同模拟品种名），不是界面文案 */
export const SIM_BOARDS: readonly SimBoard[] = [
  { code: 'BK9001', name: '模拟概念 A', type: 'concept', extra: 46, rising: 70 },
  { code: 'BK9002', name: '模拟概念 B', type: 'concept', extra: 21, rising: 35 },
  { code: 'BK9003', name: '模拟概念 C', type: 'concept', extra: 9, rising: 50 },
  // 名单类：成分几百只。
  { code: 'BK9004', name: '融资融券', type: 'concept', extra: 640, rising: 42 },
  { code: 'BK9005', name: '低空经济与商业航天卫星互联网概念', type: 'concept', extra: 118, rising: 64 },
  // 没有一只在涨：不标龙头。
  { code: 'BK9006', name: '全跌概念', type: 'concept', extra: 14, rising: 0 },
  // 点开没有成分：真实源里只有它是这样（成分全是 B 股）。
  { code: 'BK9007', name: 'B股', type: 'concept', extra: 0, rising: 0 },
  { code: 'BK9101', name: '机器人', type: 'industry', extra: 58, rising: 80 },
  { code: 'BK9102', name: '半导体', type: 'industry', extra: 33, rising: 25 },
  { code: 'BK9103', name: '模拟行业 C', type: 'industry', extra: 12, rising: 60 },
]
const B_SHARES = 'BK9007'
const NAMES = [
  '航天精工',
  '蓝海微电',
  '中岳智能',
  '北辰材料',
  '*ST模拟超长简称退市整理',
  '长风动力',
  '海星Ａ',
  '万象数科',
]
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 补的票按这几段轮着来：沪主板、创业板、科创板、北交所，涨跌幅限制 10%、20%、20%、30%；ST 是 5%。 */
const VENUES = [
  { prefix: '603', venue: 'XSHG', limit: 10 },
  { prefix: '307', venue: 'XSHE', limit: 20 },
  { prefix: '688', venue: 'XSHG', limit: 20 },
  { prefix: '920', venue: 'BJSE', limit: 30 },
] as const

const round2 = (value: number) => Math.round(value * 100) / 100
/** 由种子出一个 0–1 的固定值（mulberry32 的一步）。 */
function rand(seed: number): number {
  let x = (seed + 0x6d2b79f5) | 0
  x = Math.imul(x ^ (x >>> 15), x | 1)
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
  return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32
}

type SimMember = CnMemberQuote & {
  name: string
  streak: number | null
  turnoverRate: number
  volumeRatio: number
  cap: number
}

/** 目录里的那几只按板块代码末位分：奇数的放前半、偶数的放后半（排名每天转，按代码分才稳）；now 不给就不取最新价（只数家数用）。 */
function listed(board: SimBoard, now: number | null): SimMember[] {
  const all = SIM_INSTRUMENTS.filter((instrument) => instrument.quote === 'CNY' && instrument.board)
  const half = Math.ceil(all.length / 2)
  return (Number(board.code.at(-1)) % 2 === 1 ? all.slice(0, half) : all.slice(half)).map((instrument) => {
    const { seed, price } = instrument.sim
    const last = (now === null ? null : simQuote(instrument, now)?.last) ?? price
    const changePercent = board.rising === 0 ? -round2((seed * 7) % 9) - 0.5 : round2(((seed * 7) % 2100) / 100 - 5)
    return {
      symbol: instrument.ref,
      name: instrument.name ?? instrument.code,
      last,
      changePercent,
      amount: (seed % 50) * 1e8 + 1e9,
      volume: 1e7,
      limitPrice: changePercent >= 9.9 ? last : null,
      streak: 1,
      turnoverRate: round2(1 + (seed % 97) / 10),
      volumeRatio: 1.2,
      cap: Math.round(last * 1e9),
    }
  })
}

function extras(board: SimBoard): SimMember[] {
  const base = Number(board.code.slice(2)) * 131
  return Array.from({ length: board.extra }, (_, index): SimMember => {
    const r = (salt: number) => rand(base + index * 17 + salt)
    const at = VENUES[index % VENUES.length]!
    const name = NAMES[index % NAMES.length]!
    const limit = name.startsWith('*ST') ? 5 : at.limit
    // 名单越大，一字排开的涨停越少；每个在涨的板块都有几只。
    const sealed = board.rising > 0 && index % 23 === 4
    const up = r(1) * 100 < board.rising
    const size = r(2) ** 3 * limit * 0.96
    const changePercent = sealed ? limit : round2(index % 29 === 7 ? 0 : up ? size : -size)
    const prev = 2 + r(3) ** 4 * 900
    const last = round2(prev * (1 + changePercent / 100))
    // 停牌的有价没有量；没有行情的整行空着（刚摘牌的那种）。
    const halted = index % 31 === 11
    const quoted = index % 97 !== 60
    return {
      symbol: `${at.prefix}${700 + ((Math.floor(index / VENUES.length) + Number(board.code.at(-1)) * 7) % 300)}.${at.venue}`,
      name: `${name}${Math.floor(index / NAMES.length) || ''}`,
      last: quoted ? last : null,
      changePercent: quoted ? changePercent : null,
      amount: quoted ? Math.round(1e7 + r(4) ** 5 * 2.4e10) : null,
      volume: quoted && !halted ? Math.round(1e6 + r(5) * 1e8) : quoted ? 0 : null,
      limitPrice: quoted ? (sealed ? last : round2(prev * (1 + limit / 100) + 0.01)) : null,
      // 涨停池不收 ST 与北交所，不知道几板。
      streak: limit === 5 || limit === 30 ? null : 1 + (index % 5),
      turnoverRate: round2(0.2 + r(6) ** 2 * 28),
      volumeRatio: round2(0.3 + r(7) ** 2 * 6),
      cap: Math.round(6e8 + r(8) ** 8 * 2.1e12),
    }
  })
}

function membersOf(board: SimBoard, now: number | null) {
  const quotes = new Map([...listed(board, now), ...extras(board)].map((quote) => [quote.symbol, quote]))
  const pool: CnLimitUpPool = new Map(
    [...quotes.values()].flatMap((q) =>
      q.streak !== null && q.limitPrice !== null && q.last !== null && q.last >= q.limitPrice && q.volume
        ? [[q.symbol, q.streak]]
        : [],
    ),
  )
  const members = [...quotes.values()].map((quote) => cnBoardMember(quote, pool, true)).sort(compareCnMembers)
  return { quotes, members }
}

/** 板块行情里的上涨、下跌家数：跟点开的成分数出来的一样。 */
export function simBoardCounts(code: string): { rising: number; falling: number } {
  const { rising, falling } = cnBoardSummary(
    membersOf(
      SIM_BOARDS.find((board) => board.code === code)!,
      null,
    ).members,
  )
  return { rising, falling }
}

/** cn.boardMembers 的行：认模拟板块的代码或名字；不认识的板块是请求不对，同真实源（service 的 board-members.ts）。 */
export function simBoardMemberRows(input: string, now: number, date: string): DatasetRow[] {
  const board = SIM_BOARDS.find((item) => item.code === input || item.name === input)
  if (!board) throw new WireError('invalid_request', `模拟行情没有板块 ${input}`)
  if (board.code === B_SHARES) {
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 取不到的原因，同真实源的写法
    const text = `「${board.name}」里都是 B 股，没有 A 股成分`
    throw new WireError('source_error', text, { code: 'source_unsupported', text })
  }
  const { quotes, members } = membersOf(board, now)
  const leader = cnBoardLeader(members)?.member.symbol
  return members.map((member, index): DatasetRow => {
    const quote = quotes.get(member.symbol)!
    const live = quote.last !== null && !member.suspended
    return {
      rank: index + 1,
      symbol: member.symbol,
      name: quote.name,
      last: quote.last,
      changePercent: member.changePercent,
      amount: member.amount,
      turnoverRate: live ? quote.turnoverRate : null,
      volumeRatio: live ? quote.volumeRatio : null,
      marketCap: quote.last === null ? null : quote.cap * 2,
      floatMarketCap: quote.last === null ? null : quote.cap,
      limitUp: member.limitUp,
      streak: member.streak,
      suspended: member.suspended,
      leader: member.symbol === leader,
      boardCode: board.code,
      boardName: board.name,
      boardKind: board.type,
      membershipDate: date,
    }
  })
}
