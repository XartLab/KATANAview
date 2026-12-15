// SPDX-License-Identifier: AGPL-3.0-only
import { boardStat, type BoardStat } from '@katanaview/market/cn-board-strength'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  candidatesOf,
  MEMBER_CONCURRENCY,
  memberInputs,
  needsRound,
  limitedQueue,
  type LimitedQueue,
  streaksOf,
  type BoardType,
  type Candidate,
  type Round,
} from './board-strength-model'
import type { AnalysisEnv } from './functions'

// 「概念强度」的取数（#2856）：资金流向表（cn.fundFlow，定义里的 query 取）定下要取哪几个板块，这里逐个取 cn.boardMembers（限并发），
// 外加一次涨停池（cn.limitUp）拿连板数。取数走跟 query 同一个数据源（env.dataset），不带日期：同「热门板块」「板块成分」，
// 按服务的时钟取当时的数，回放或拨时钟时就是那时的（服务端的事）。取数的量与节奏的依据见 board-strength-model.ts 的文件头。

/** 取不到的原因：没有连接提供这个数据集（界面按语言写），或数据源说的原话。 */
export type FetchReason = { missing: string } | { message: string }

export type BoardEntry =
  | { status: 'loading'; candidate: Candidate }
  | { status: 'ok'; candidate: Candidate; rows: DatasetRow[] }
  | { status: 'error'; candidate: Candidate; reason: FetchReason }

export type StreakState =
  | { status: 'loading' }
  | { status: 'ok'; streaks: Map<string, number> }
  | { status: 'error'; reason: FetchReason }

export type BoardStrengthData = {
  /** 这一轮要取的板块（次序同 candidatesOf）。 */
  candidates: readonly Candidate[]
  entries: readonly BoardEntry[]
  /** 取到成分的板块的统计（次序同 candidates）。 */
  stats: readonly BoardStat[]
  streak: StreakState
}

const reasonOf = (error: unknown): FetchReason => ({ message: error instanceof Error ? error.message : String(error) })

export function useBoardStrength(
  env: AnalysisEnv,
  type: BoardType,
  boards: { rows: readonly Record<string, unknown>[]; asOf: number | null } | null,
  pinned: string | null,
): BoardStrengthData {
  const [round, setRound] = useState<Round | null>(null)
  const [candidates, setCandidates] = useState<readonly Candidate[]>([])
  const [results, setResults] = useState<ReadonlyMap<string, BoardEntry>>(new Map())
  const [streak, setStreak] = useState<StreakState>({ status: 'loading' })
  // 由资金流向表推出的状态在渲染时调整（代码规范：不用 effect 同步）：要开新一轮就换 round 与候选；同一轮里联动组换了板块、
  // 不在候选里的，只把它追加进去（只多取它一个，不整轮重取）。
  if (boards !== null && needsRound(round, type, boards.asOf)) {
    setRound({ id: (round?.id ?? 0) + 1, type, asOf: boards.asOf })
    setCandidates(candidatesOf(boards.rows, pinned))
    setResults(new Map())
    setStreak({ status: 'loading' })
  } else if (boards !== null && pinned && !candidates.some((item) => item.name === pinned || item.code === pinned)) {
    const extra = candidatesOf(boards.rows, pinned).find((item) => item.name === pinned || item.code === pinned)
    if (extra) setCandidates([...candidates, extra])
  }

  /** 这一轮：已经排进队列的板块、这一轮的中止信号、这一轮共用的限并发队列（effect 里读写；新一轮整份换掉）。 */
  const started = useRef<{
    round: number
    codes: Set<string>
    controller: AbortController
    queue: LimitedQueue<Candidate>
  } | null>(null)
  const roundId = round?.id ?? 0

  // 新一轮（结果在渲染时已清空）：中止上一轮没取完的（上一轮队列里还没发出的丢掉），建这一轮的限并发队列，先取涨停池（连板数）。
  useEffect(() => {
    if (roundId === 0) return
    const controller = new AbortController()
    const { signal } = controller
    const put = (entry: BoardEntry) => {
      if (!signal.aborted) setResults((old) => new Map(old).set(entry.candidate.code, entry))
    }
    const provider = env.dataset('cn.boardMembers')
    const queue = limitedQueue<Candidate>(
      MEMBER_CONCURRENCY,
      async (candidate) => {
        if (!provider) return put({ status: 'error', candidate, reason: { missing: 'cn.boardMembers' } })
        try {
          const table = await provider.query('cn.boardMembers', { board: candidate.code }, signal)
          put({ status: 'ok', candidate, rows: table.rows })
        } catch (error) {
          put({ status: 'error', candidate, reason: reasonOf(error) })
        }
      },
      signal,
    )
    started.current = { round: roundId, codes: new Set(), controller, queue }
    const pool = env.dataset('cn.limitUp')
    if (pool)
      pool
        .query('cn.limitUp', {}, controller.signal)
        .then((table) => {
          if (!controller.signal.aborted) setStreak({ status: 'ok', streaks: streaksOf(table.rows) })
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) setStreak({ status: 'error', reason: reasonOf(error) })
        })
    return () => controller.abort()
  }, [env, roundId])

  // 这一轮还没排进队列的板块（新一轮的全部，或同一轮里联动组追加的那一个）排进这一轮的队列：同一轮只有一个队列，最多同时 MEMBER_CONCURRENCY 个。
  useEffect(() => {
    const current = started.current
    if (!current || current.round !== roundId) return
    const todo = candidates.filter((item) => !current.codes.has(item.code))
    if (todo.length === 0) return
    for (const item of todo) current.codes.add(item.code)
    current.queue.push(todo)
  }, [roundId, candidates])

  // 没有连接提供涨停池：不发请求，直接是「取不到」（在渲染时推出来，不在 effect 里设）。
  const pooled = env.dataset('cn.limitUp') !== null
  const streakState: StreakState = pooled ? streak : { status: 'error', reason: { missing: 'cn.limitUp' } }
  const streaks = streakState.status === 'ok' ? streakState.streaks : null
  const entries = useMemo(
    () => candidates.map((candidate) => results.get(candidate.code) ?? { status: 'loading' as const, candidate }),
    [candidates, results],
  )
  const stats = useMemo(
    () =>
      entries.flatMap((entry) =>
        entry.status === 'ok' ? [boardStat(entry.candidate.name, memberInputs(entry.rows, streaks))] : [],
      ),
    [entries, streaks],
  )
  return { candidates, entries, stats, streak: streakState }
}
