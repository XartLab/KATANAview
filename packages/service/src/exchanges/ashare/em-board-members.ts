// SPDX-License-Identifier: AGPL-3.0-only
// 东方财富的板块成分（cn.boardMembers 的一半，#2692）：归属用本机每天存的那份（theme-membership.ts），行情用全市场快照（datasets.ts，跟 cn.snapshot 同一份），
// 几板与在不在池里用涨停池（pools.ts）。盘中就是此刻的，不是日线存档的上一个交易日；一个上游请求都不多发。
// 思路参照 tick-stock-panel（shy3130/tick-stock-panel@2fcd397，MIT，2026-12-22 读）的概念页（frontend/src/custom/concept-analysis/Page.tsx：
// 概念成分接全市场快照）与概念映射（backend/app/services/rps_rotation.py 的 _load_concept_map_df），代码自己写。它的概念成分要先手动拉一次同花顺、行情是盘后的。
// 每只票的状态、龙头的口径在市场包 cn-board-members.ts。

import {
  cnBoardLeader,
  cnBoardMember,
  compareCnMembers,
  type CnBoardMember,
  type CnLimitUpPool,
} from '@katanaview/market/cn-board-members'
import { CN_BOARD_MEMBERS } from '@katanaview/market/wire/cn/history'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError, type ReasonCode } from '@katanaview/market/wire/protocol'
import type { MarketSnapshot } from './datasets.ts'
import { beijingDate } from './periods.ts'
import type { EmBoard, Membership, ThemeMembership } from './theme-membership.ts'

/* oxlint-disable katana-i18n/no-cjk-literal -- 这个文件里的中文是「为什么没有数」的原话（WireError 与 source.incomplete，前端原样显示，同别的连接器），不是界面文案 */

export const EM_BOARD_PROVIDER = 'eastmoney+tencent'
export const EM_BOARD_CODE = /^BK\d{4}$/

const missing = (code: ReasonCode, text: string) => new WireError('source_error', text, { code, text })
const bare = (name: string) => name.replace(/Ⅱ$/, '')

/**
 * 代码或名字 → 板块。同名的概念与行业取概念（2026-12-22 只有「跨境电商」一对：概念 174 只、三级行业 9 只），twin 写出另一个。
 * 行业也认二级名不带「Ⅱ」的写法与「电子-半导体」（membershipOf 写给板块轮动、市场主线的名字，点它们联动过来的就是这个）。
 */
export function findEmBoard(boards: readonly EmBoard[], input: string): { board: EmBoard; twin?: EmBoard } | null {
  if (EM_BOARD_CODE.test(input)) {
    const board = boards.find((item) => item.code === input)
    return board ? { board } : null
  }
  const named = boards.filter((item) => item.name === input)
  const board = named.find((item) => item.kind === 'concept') ?? named[0]
  if (board) return { board, twin: named.find((item) => item !== board) }
  const second = input.split('-').at(-1)!
  const industry = boards.find((item) => item.kind === 'industry' && item.level === 2 && bare(item.name) === second)
  return industry ? { board: industry } : null
}

/**
 * 板块行情的 sectorKey：名字在东方财富的板块里不止一个时换成代码（点行业「跨境电商」联动过来的是 BK1547，不是同名概念 BK1115），
 * 别的照旧写名字（涨停梯队这些工具按名字筛）。归属还没取到时认不出同名，照旧写名字。
 */
export function withSectorKeys(table: DatasetTable, membership: Membership | null): DatasetTable {
  if (!membership) return table
  const counts = new Map<string, number>()
  for (const board of membership.boards) counts.set(board.name, (counts.get(board.name) ?? 0) + 1)
  return {
    ...table,
    rows: table.rows.map((row) => ((counts.get(String(row.name)) ?? 0) > 1 ? { ...row, sectorKey: row.code } : row)),
  }
}

export type EmBoardMembersOptions = {
  membership: Pick<ThemeMembership, 'load' | 'failure'>
  snapshot: () => Promise<MarketSnapshot>
  /** 今天的涨停池：描述的时刻与代码 → 连板数；取不到抛错。 */
  limitUp: () => Promise<{ asOf: number; pool: CnLimitUpPool }>
}

export function createEmBoardMembers(options: EmBoardMembersOptions) {
  /** 涨停池；没取到、或是上一个交易日的（09:25 之前）当没有，写原因。 */
  async function poolFor(asOf: number): Promise<{ pool: CnLimitUpPool | null; note?: string }> {
    const unknown = (why: string) => ({ pool: null, note: `涨停池${why}，涨停按涨停价判，连板数空着` })
    try {
      const { asOf: at, pool } = await options.limitUp()
      return beijingDate(at) === beijingDate(asOf) ? { pool } : unknown('还没出今天的')
    } catch (error) {
      return unknown(`没取到（${error instanceof Error ? error.message : String(error)}）`)
    }
  }

  async function tableOf(membership: Membership, board: EmBoard, twin?: EmBoard): Promise<DatasetTable> {
    if (board.members.length === 0) throw missing('source_unsupported', `「${board.name}」里都是 B 股，没有 A 股成分`)
    const { table, limitUp } = await options.snapshot()
    const { pool, note } = await poolFor(table.asOf)
    const quotes = new Map(table.rows.map((row) => [String(row.symbol), row]))
    const open = table.rows.some((row) => Number(row.volume) > 0)
    const members: CnBoardMember[] = []
    let gone = 0
    for (const index of board.members) {
      const symbol = membership.symbols[index]!
      const quote = quotes.get(symbol)
      if (!quote) {
        gone++
        continue
      }
      const number = (value: unknown) => (typeof value === 'number' ? value : null)
      members.push(
        cnBoardMember(
          {
            symbol,
            last: number(quote.last),
            changePercent: number(quote.changePercent),
            amount: number(quote.amount),
            volume: number(quote.volume),
            limitPrice: limitUp.get(symbol) ?? null,
          },
          pool,
          open,
        ),
      )
    }
    members.sort(compareCnMembers)
    const leader = cnBoardLeader(members)?.member.symbol
    const membershipDate = beijingDate(membership.fetchedAt)
    const notes = [
      twin && `东方财富还有一个同名的${twin.kind === 'industry' ? '行业' : '板块'}（${twin.code}），这里列的是概念`,
      gone > 0 && `有 ${gone} 只成分不在今天的行情里，没有列出`,
      note,
    ].filter(Boolean)
    return {
      dataset: CN_BOARD_MEMBERS.id,
      asOf: table.asOf,
      availableAt: table.availableAt,
      source: {
        provider: EM_BOARD_PROVIDER,
        fallback: false,
        ...(notes.length > 0 ? { incomplete: notes.join('；') } : {}),
      },
      rows: members.map((member, index): DatasetRow => {
        const quote = quotes.get(member.symbol)!
        return {
          rank: index + 1,
          symbol: member.symbol,
          name: quote.name ?? null,
          last: quote.last ?? null,
          changePercent: member.changePercent,
          amount: member.amount,
          turnoverRate: member.suspended ? null : (quote.turnoverRate ?? null),
          volumeRatio: member.suspended ? null : (quote.volumeRatio ?? null),
          marketCap: quote.marketCap ?? null,
          floatMarketCap: quote.floatMarketCap ?? null,
          limitUp: member.limitUp,
          streak: member.streak,
          suspended: member.suspended,
          leader: member.symbol === leader,
          boardCode: board.code,
          boardName: board.name,
          boardKind: board.kind,
          membershipDate,
        }
      }),
    }
  }

  return {
    /** 归属还没有时的原因；有了是 null。 */
    async gap(): Promise<WireError | null> {
      if (await options.membership.load()) return null
      const failure = options.membership.failure()
      return missing(
        'not_ready',
        failure === null
          ? '东方财富的板块归属还没取到，后台在取（约两分钟），取到后自动列出'
          : `东方财富的板块归属没取全，后台会再取（${failure}）`,
      )
    },
    /** 这个板块的成分；归属还没有、或东方财富没有这个板块是 null。 */
    async members(input: string): Promise<DatasetTable | null> {
      const membership = await options.membership.load()
      const found = membership && findEmBoard(membership.boards, input)
      return found ? tableOf(membership, found.board, found.twin) : null
    },
  }
}
