// SPDX-License-Identifier: AGPL-3.0-only
// 板块异动 cn.boardChanges（#2423，标准定义在 market wire/cn/board-changes.ts）：个股异动（cn.changes）按板块成分按分钟聚合。
// 为什么自己聚合：东方财富有板块异动页（quote.eastmoney.com/changes/boards/…），页面显示「板块当日异动」，但逐分钟的时间线接口没有公开文档，
// 沙箱连不上东方财富，也没法抓包核对（待核对）；我印象里 akshare 的 stock_board_change_em 用的 push2ex 的 getAllBKChanges 给的是按板块的当日汇总
// （异动次数、最频繁的个股），没有时刻——这一条同样没核对。没有时间线，图上就没法标在哪一分钟，所以由我们自己聚合。
// 口径（都是我们自定的，不是上游的）：
// - 参与的板块：新浪概念板块（cn.fundFlow 的 concept 表，和 cn.boardMembers 同一家）里，当天任一采样分钟进过涨幅前 BOARD_TOP 或跌幅前 BOARD_TOP 的板块的并集
//   （两头各取，领跌的板块也能出现）。每个交易分钟的涨跌榜前 BOARD_TOP 名从板块盘中快照现排（board-ranks.ts，见下），收盘后聚合用的是这一天所有采样分钟的并集，不是收盘那一刻的榜，
//   所以早盘领涨、后来回落出榜的板块，它早盘的异动收盘后和次日回看都还在（#2430 审查；#2423 要的是完整回看）。成分要一个板块一个板块地取
//   （新浪限频，每页隔 5 秒，见 board-members.ts），全部几百个板块取不起，并集的大小没在真上游量过（待测，见 #2426）。
// - 取成分慢（冷启动时光榜上 20 个板块就要两分钟），看表的人不等它取齐（#3479）：名单一天只变一次，按交易日记（内存加日序列存档），
//   没记着的后台一个一个取；先给已取到的板块并写明还差几个，一行也给不出时回「首次准备中 n/m」，界面自己隔几秒再问。
//   日序列存档要的是整张（后台请求），它等取齐。看表返回时还没开始取的板块排后台，不和前台、分钟采样抢；已经在取的不中途改。
// - 名单是哪个交易日的只看它自己的 asOf：不是当下这个交易日的不记、不用（09:15–09:25 之间拿不到当天的，保持待补）。翻页时名单在动、
//   没取齐的那份先用着、不记存档，后台再取一次（还不齐的，看表的十分钟后、日序列存档要时再取），表上一直写着。
//   东方财富异动取不到时直接报错（不等板块清单），不接着取成分。
// - 涨跌榜的记录：main 的板块盘中快照（board-intraday.ts）交易日 09:30–11:30、13:00–15:00 每分钟存一份新浪概念板块涨跌幅，这里按那份快照排榜。
//   服务没开着、或那一分钟没存上快照的分钟没有记录，补不回来；收盘后查询时来源里写记了几分钟（共 242 分钟），没记到的分钟里才进榜的板块没参与聚合。
// - 一个板块在一分钟里「异动」：这一分钟里它至少有 MIN_STOCKS 只成分股出现个股异动。一只票在几个板块里就算在几个板块里。
// - 方向：这些异动里偏多类（CN_CHANGE_TYPES 里 side 为 up 的）与偏空类（side 为 down 的）的条数比，多的一方；相等是 mixed。
// 待定（测量票 #2426）：BOARD_TOP 与 MIN_STOCKS 没有实测依据，是按「一屏图上标得下」估的；定了以后只改这里。
// 取不到成分的板块不参与，数量写进表的 source.incomplete，不悄悄少；全部板块都取不到成分时不回成功的空表，报错（下一次照常重取）。

import { CN_BOARD_CHANGES, type CnBoardChangeDirection } from '@katanaview/market/wire/cn/board-changes'
import { CN_CHANGE_TYPES, type CnChangeSide } from '@katanaview/market/wire/cn/changes'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { isBackground, runInBackground } from '../../priority.ts'
import { BOARD_TOP, shortRanksNote, topBoards, type BoardRanks, type RankedBoard } from './board-ranks.ts'
import { sessionDate } from './changes.ts'
import type { SeriesStore } from './day-series.ts'
import { beijingDate } from './periods.ts'
import { PreparingError, tradeDate } from './pools.ts'
import { createTableCache } from './table-cache.ts'

/** 一分钟里至少几只成分股异动才算板块异动（待定，见文件头）。 */
export const MIN_STOCKS = 3
const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
const REFRESH_SECONDS = 30
/** 看表时最多等成分这么久（毫秒）：取得快的一次给齐，慢的先给已取到的。远小于界面的 10 秒超时（它前面还要取异动和板块清单）。 */
const FIRST_WAIT_MS = 1000
/** 一个板块的成分在日序列存档里的那张。 */
const rosterKey = (code: string) => `cn.boardMembers.${code}`
const symbolsOf = (table: DatasetTable): ReadonlySet<string> => new Set(table.rows.map((row) => String(row.symbol)))
/** 记着的一份名单；partial 是翻页时名单在动、没取齐，at 是记下的时刻。 */
type Roster = { symbols: ReadonlySet<string>; partial: boolean; at: number }
/**
 * 后台再取一次还没取齐的，看表的过这么久才再问：盘中排名一直在动的板块（次新股这类）几乎每次都对不上，跟着每次刷新重取
 * 只是白占新浪的请求口。日序列存档要时照样重取。
 */
const PARTIAL_RETRY_MS = 10 * 60_000

/** 偏多的个股异动类型（按 side 字段取，不按在列表里的位置）。 */
export const upTypesOf = (types: readonly { id: string; side: CnChangeSide }[]): ReadonlySet<string> =>
  new Set(types.filter((type) => type.side === 'up').map((type) => type.id))
const UP_TYPES = upTypesOf(CN_CHANGE_TYPES)

export const boardChangesSpec = (): DatasetSpec =>
  describeDataset(CN_BOARD_CHANGES, {
    refresh: { kind: 'interval', seconds: REFRESH_SECONDS },
    origin: {
      provider: 'eastmoney',
      official: false,
      note: 'Derived: Eastmoney stock changes grouped by Sina concept-sector members, per minute; latest session only',
    },
  })

export { BOARD_TOP }

export type BoardMembership = { code: string; name: string; symbols: ReadonlySet<string> }

const hhmm = (time: number) => new Date(time + BEIJING).toISOString().slice(11, 16)
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 个股异动行 × 板块成分 → 板块异动行（最新的在前）。纯函数。 */
export function aggregateBoardChanges(
  changes: readonly DatasetRow[],
  boards: readonly BoardMembership[],
  minStocks = MIN_STOCKS,
  upTypes: ReadonlySet<string> = UP_TYPES,
): DatasetRow[] {
  const byMinute = new Map<number, DatasetRow[]>()
  for (const row of changes) {
    const time = num(row.time)
    if (time === null) continue
    const minute = Math.floor(time / MINUTE) * MINUTE
    byMinute.set(minute, [...(byMinute.get(minute) ?? []), row])
  }
  const out: DatasetRow[] = []
  for (const [minute, rows] of byMinute)
    for (const board of boards) {
      const inside = rows.filter((row) => board.symbols.has(String(row.symbol)))
      const stocks = new Set(inside.map((row) => String(row.symbol)))
      if (stocks.size < minStocks) continue
      const up = inside.filter((row) => upTypes.has(String(row.type))).length
      const down = inside.length - up
      const direction: CnBoardChangeDirection = up > down ? 'up' : down > up ? 'down' : 'mixed'
      const changes = inside.map((row) => num(row.changePercent)).filter((value) => value !== null)
      const leader = inside.reduce<DatasetRow | null>(
        (best, row) =>
          best === null || Math.abs(num(row.changePercent) ?? 0) > Math.abs(num(best.changePercent) ?? 0) ? row : best,
        null,
      )
      const counts = new Map<string, number>()
      for (const row of inside) counts.set(String(row.type), (counts.get(String(row.type)) ?? 0) + 1)
      const type = [...counts.entries()].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0]
      out.push({
        time: minute,
        clock: hhmm(minute),
        board: board.name,
        boardCode: board.code,
        direction,
        stocks: stocks.size,
        changePercent:
          changes.length > 0
            ? Math.round((changes.reduce((sum, value) => sum + value, 0) / changes.length) * 100) / 100
            : null,
        leaderSymbol: leader ? String(leader.symbol) : null,
        leaderName: leader ? String(leader.name) : null,
        type,
      })
    }
  // 最新的在前；同一分钟里涨跌幅绝对值大的在前（图上标签先标最强的）。
  return out.sort(
    (a, b) =>
      (b.time as number) - (a.time as number) ||
      Math.abs(num(b.changePercent) ?? 0) - Math.abs(num(a.changePercent) ?? 0) ||
      String(a.boardCode).localeCompare(String(b.boardCode)),
  )
}

/* oxlint-disable katana-i18n/no-cjk-literal -- 来源里的原因，给人看，不进界面的翻译 */
const lostText = (lost: readonly string[]) => `${lost.length} 个板块没取到成分，不参与聚合：${lost.join('、')}`
const allLostText = (count: number, reason: string) => `${count} 个板块的成分全都没取到，没法聚合板块异动：${reason}`
const waitingText = (count: number) => `还差 ${count} 个板块的成分在取，下一次刷新补上`
const partialText = (count: number) => `${count} 个板块的成分翻页时在动没取齐，后台再取`
const preparingText = (done: number, total: number) => `板块异动要的成分还在取（${done}/${total} 个板块）`
const beforeOpenText = (total: number) => `板块异动要的今天的成分 09:25 以后才取得到（0/${total} 个板块）`
const NO_RANKS = '这台服务没有板块分钟榜，只按此刻涨跌幅榜上的板块聚合，早先上过榜又掉出去的板块不在里面'
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 成分还没取完、没取齐的半张表返回原因：它过一会儿就变，不存成那天的存档。 */
export const pendingGap = (table: DatasetTable): string | null => {
  const why = table.source.incomplete
  return why && /个板块的成分(在取|翻页时在动)/.test(why) ? why : null
}

/** 这张表缺的东西当天还能补上（板块成分请求失败）时返回原因；分钟没记到、异动翻页不全这类补不回来的是 null。 */
export const retryableGap = (table: DatasetTable): string | null => {
  const why = table.source.incomplete
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 认的是上面 lostText 写的原因
  return why?.includes('个板块没取到成分') ? why : null
}

export type BoardChangesOptions = {
  /** 全部 22 类的个股异动（changes.ts 的 query）。 */
  changes: () => Promise<DatasetTable>
  /** 新浪概念板块清单，带涨跌幅（cn.fundFlow concept）。 */
  boards: () => Promise<readonly RankedBoard[]>
  /** 一个板块（新浪代码）的成分（cn.boardMembers）；fresh 是不用缓存里那份。 */
  members: (code: string, options?: { fresh: boolean }) => Promise<DatasetTable>
  /** 每分钟的涨跌榜（board-ranks.ts，读板块盘中快照）；不给就只按此刻的榜选板块（没有快照存取的运行方式，如测试车道）。 */
  ranks?: Pick<BoardRanks, 'boardsOf'>
  /** 成分名单记在日序列存档里，重启后接着用；不给就只记在内存。 */
  rosters?: Pick<SeriesStore, 'get' | 'put'>
  log?: (message: string, error?: unknown) => void
  now?: () => number
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createBoardChanges(options: BoardChangesOptions) {
  const now = options.now ?? Date.now
  const shared = createTableCache(now)
  // 成分名单与取失败的原因，键是「交易日/板块代码」；换了交易日清掉。
  let day = ''
  const rosters = new Map<string, Roster>()
  const failures = new Map<string, string>()
  const inflight = new Map<string, Promise<void>>()
  // 一次只取一个板块：新浪是一个串行的请求口，一次全排进去，别的格子要跟着等几分钟；一个一个排，它们只多等一个请求。
  let chain: Promise<unknown> = Promise.resolve()
  // 最近一次异动没取到：成分取来也用不上，不起新的成分请求。
  let changesDown = false

  /** 问一次成分，按名单自己的交易日记下；不是当下这个交易日的不记不用。返回记下的这份是不是没取齐。 */
  async function readRoster(code: string, fresh: boolean): Promise<boolean> {
    const table = await options.members(code, { fresh })
    const date = beijingDate(table.asOf)
    if (date !== sessionDate(now())) return false
    const partial = table.source.incomplete !== undefined
    rosters.set(`${date}/${code}`, { symbols: symbolsOf(table), partial, at: now() })
    failures.delete(`${date}/${code}`)
    if (partial) return true
    try {
      await options.rosters?.put(date, rosterKey(code), { fetchedAt: now(), table })
    } catch (error) {
      options.log?.(`板块异动：${date} 的 ${code} 成分名单写不进存档，只记在内存里`, error)
    }
    return false
  }

  /** 排一个板块的成分。轮到它时看表请求已经返回（answered），整个排后台（priority.ts）；开取时定，取到一半不改。 */
  function fetchRoster(date: string, code: string, answered: () => boolean): Promise<void> {
    const key = `${date}/${code}`
    let found = inflight.get(key)
    if (found) return found
    const run = async () => {
      if (changesDown) return
      // 手上已经是没取齐的那份：不用缓存里的，重新问一次（正在取的照样共用）。
      if (rosters.get(key)?.partial) await readRoster(code, true)
      // 刚取到的就没取齐：手上这份先用着，后台再取一次。
      else if (await readRoster(code, false)) await runInBackground(() => readRoster(code, true))
    }
    found = chain.then(() => (answered() ? runInBackground(run) : run()))
    inflight.set(key, found)
    chain = found
      .catch((error: unknown) => {
        failures.set(key, messageOf(error))
      })
      .finally(() => inflight.delete(key))
    return found
  }

  /** 没记着、没取齐的成分排上去取。wait 为真等到全部有结果（成败都算），否则最多等 FIRST_WAIT_MS；failed 一拒绝就不等了。 */
  async function gather(
    date: string,
    codes: readonly string[],
    wait: boolean,
    failed: Promise<never>,
    answered: () => boolean,
  ) {
    if (day !== date) {
      day = date
      rosters.clear()
      failures.clear()
    }
    for (const code of codes) {
      if (rosters.has(`${date}/${code}`)) continue
      const kept = await options.rosters?.get(date, rosterKey(code))
      if (kept && beijingDate(kept.table.asOf) === date)
        rosters.set(`${date}/${code}`, { symbols: symbolsOf(kept.table), partial: false, at: now() })
    }
    // 09:15 换交易日，新浪的名单按 09:25 换：中间问到的还是上一天的，不问。
    if (tradeDate(undefined, now()) !== date) return
    const due = (roster?: Roster) => !roster || (roster.partial && (wait || now() - roster.at >= PARTIAL_RETRY_MS))
    const jobs = codes
      .filter((code) => due(rosters.get(`${date}/${code}`)))
      .map((code) => fetchRoster(date, code, answered))
    if (jobs.length === 0) return
    const all = Promise.allSettled(jobs)
    if (wait) {
      await Promise.race([failed, all])
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const enough = new Promise((resolve) => (timer = setTimeout(resolve, FIRST_WAIT_MS)))
    await Promise.race([failed, all, enough]).finally(() => clearTimeout(timer))
  }

  async function load(wait: boolean, answered: () => boolean): Promise<DatasetTable> {
    const date = sessionDate(now())
    // 异动（东方财富要翻几页，约 5 秒）和板块清单、成分（新浪）是两家，并着取。下面提前说「在准备」时异动还没人接，这里先挂上处理，用到时照常报错。
    const changing = options.changes()
    const wasDown = changesDown
    // 异动取不到，成分取来也用不上：它一失败就结束，不等板块清单和成分。取到了这个永远不落定。
    const failed = new Promise<never>((_, reject) => {
      changing.then(
        () => {
          changesDown = false
        },
        (error: unknown) => {
          changesDown = true
          reject(error)
        },
      )
    })
    failed.catch(() => {})
    const listing = async () => {
      // 参与聚合的板块：这一天任一记过的分钟进过涨幅前 BOARD_TOP 或跌幅前 BOARD_TOP 的板块，加上此刻的榜（还没记到的分钟、没有定时记榜时靠它）。
      const recorded = options.ranks ? await options.ranks.boardsOf(date) : null
      const named = new Map<string, string>(recorded?.boards)
      for (const entry of topBoards(await options.boards())) named.set(entry.board.code, entry.board.name)
      const list = [...named].map(([code, name]) => ({ code, name }))
      return { recorded, list }
    }
    const { recorded, list } = await Promise.race([failed, listing()])
    // 上一次异动没取到：这一次取到了才开始取成分。
    if (wasDown) await changing
    await gather(
      date,
      list.map((board) => board.code),
      wait,
      failed,
      answered,
    )
    // 已经知道异动取不到：直接报它。
    if (changesDown) await changing
    const memberships: BoardMembership[] = []
    const lost: string[] = []
    const reasons: string[] = []
    let waiting = 0
    let partial = 0
    for (const board of list) {
      const roster = rosters.get(`${date}/${board.code}`)
      const reason = failures.get(`${date}/${board.code}`)
      if (roster) {
        memberships.push({ ...board, symbols: roster.symbols })
        if (roster.partial) partial++
      } else if (reason !== undefined) {
        lost.push(board.name)
        reasons.push(reason)
      } else waiting++
    }
    const preparing = () => {
      const done = list.length - waiting
      const open = tradeDate(undefined, now()) === date
      const text = open ? preparingText(done, list.length) : beforeOpenText(list.length)
      return new PreparingError(text, { done, total: list.length })
    }
    // 一份名单也没有：不用等异动翻完页。
    if (list.length > 0 && waiting === list.length) throw preparing()
    const changes = await changing
    const rows = aggregateBoardChanges(changes.rows, memberships)
    // 还没取齐、又一行也给不出：说在准备，不回一张看着像「这一天没有板块异动」的空表。
    if (waiting > 0 && rows.length === 0) throw preparing()
    // 全部板块的成分都没取到：不回成功的空表（空表看起来就是「这一天没有板块异动」），报错、不进缓存，下一次照常重取。部分取到的照旧降级，数量写进来源。
    if (list.length > 0 && memberships.length === 0)
      throw new WireError('source_error', allLostText(lost.length, reasons[0] ?? ''), {
        code: 'error',
        text: allLostText(lost.length, reasons[0] ?? ''),
      })
    // 没有分钟榜存取就只剩此刻的榜：同样写进来源，不悄悄缩小范围。
    const short = recorded ? shortRanksNote(date, now(), recorded.minutes) : NO_RANKS
    const incompleteParts = [
      waiting > 0 ? waitingText(waiting) : null,
      partial > 0 ? partialText(partial) : null,
      changes.source.incomplete,
      lost.length > 0 ? lostText(lost) : null,
      short,
    ].filter((part): part is string => !!part)
    return {
      dataset: CN_BOARD_CHANGES.id,
      asOf: changes.asOf,
      availableAt: changes.availableAt,
      source: {
        provider: 'eastmoney',
        fallback: false,
        ...(incompleteParts.length > 0 ? { incomplete: incompleteParts.join('; ') } : {}),
      },
      rows,
    }
  }

  return {
    /** 最近一个交易日的板块异动；往日的由日序列存档（day-series.ts）读，不走这里。 */
    query(): Promise<DatasetTable> {
      // 后台请求是日序列存档在存当天这张：要整张，等取齐；不走看表的缓存，免得看表的人跟着它等。
      if (isBackground()) return load(true, () => false)
      return shared(`${sessionDate(now())}`, REFRESH_SECONDS * 1000, () => {
        let answered = false
        return load(false, () => answered).finally(() => {
          answered = true
        })
      })
    },
  }
}
