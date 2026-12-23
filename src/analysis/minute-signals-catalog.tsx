// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { beijingClock, liveMinute } from '@katanaview/market/cn-minute-rows'
import { useMemo, useState } from 'react'
import { z } from 'zod'
import { MinuteReplayView, type ReplayStatus } from './adapters/MinuteReplayView'
import { MinuteSignalsView, type MinutePage } from './adapters/MinuteSignalsView'
import { download } from './adapters/sheet-io'
import type { AnalysisEnv } from './functions'
import { plainText } from './format'
import {
  ashareOnly,
  minuteDayOf,
  parseCodes,
  replayCsv,
  replayOf,
  replayParamsOf,
  type MinuteRowView,
  type ReplayParams,
  type ReplayTriggerView,
} from './minute-signals-model'
import { tableData } from './table-rows'
import { useNow } from '../ui/use-now'
import { useMinuteReplay } from './use-minute-replay'

// 「分钟信号」件（MinuteSignals，#3043）的目录登记：rows 绑 query('cn.minuteFeatures', { symbol: /symbol })（今天的逐分钟读数，数据集每分钟刷新），
// symbol 绑 /symbol（没选品种、不是 A 股时件自己写空态，不拿报错顶）；watchlist 绑面板跟的自选列表（/watchlist，回放的「自选」）；
// params 绑 /params：page（今天 / 回放）与 replay（条件、标的、区间），改了整个写回去（渲染器给 setParams），存进面板设置。
// 回放不进定义里的 query：点「回放」才取一次（use-minute-replay.ts）。点一条触发或「今天」的一分钟：联动品种、图表跳到那一分钟（env.showRange）。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件只给内置工具用（agent-guide.ts 的 BUILT_IN_ONLY）。

const VALUE = DynamicValueSchema

const MinuteSignalsApi = {
  name: 'MinuteSignals',
  schema: z.object({ rows: VALUE, symbol: VALUE.optional(), watchlist: VALUE.optional(), params: VALUE }).strict(),
} satisfies ComponentApi

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : []

function MinuteSignals({
  env,
  props,
}: {
  env: AnalysisEnv
  props: { rows: unknown; symbol?: unknown; watchlist?: unknown; params: unknown; setParams?: unknown }
}) {
  const params = record(props.params)
  const write = (patch: Record<string, unknown>) => {
    const setParams: unknown = props.setParams
    if (typeof setParams === 'function') (setParams as (next: unknown) => void)({ ...params, ...patch })
  }
  // 「现在」半分钟读一次（盘中算到哪一分钟、默认区间的今天）：渲染里不直接读 Date.now（React 纯度规则）。
  const now = useNow(30_000)
  const today = beijingClock(now).date
  const page: MinutePage = params.page === 'replay' ? 'replay' : 'today'
  const replayParams = replayParamsOf(params.replay, today)
  const symbol = plainText(props.symbol) || null
  const table = tableData(props.rows)
  const loaded = table.reason === null && props.rows !== undefined && props.rows !== null
  const day = useMemo(() => (loaded ? minuteDayOf(table.rows) : null), [loaded, table.rows])
  const live = day !== null && liveMinute(now)?.today === day.date
  const watchlist = useMemo(() => ashareOnly(strings(props.watchlist)), [props.watchlist])
  const manual = useMemo(() => parseCodes(replayParams.codes), [replayParams.codes])
  const { run, start } = useMinuteReplay(env)
  const [notice, setNotice] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)

  const show = (target: string, time: number) => {
    env.link('symbol', target)
    const shown = env.showRange?.(target, time, time + 60_000)
    setNotice(shown && !shown.ok ? shown.message : null)
  }
  const onPickMinute = (row: MinuteRowView) => {
    if (day) show(day.symbol, row.time)
  }
  const onPickTrigger = (trigger: ReplayTriggerView) => {
    setSelected(trigger.key)
    show(trigger.symbol, trigger.time)
  }
  const symbols = replayParams.universe === 'watchlist' ? watchlist : manual.symbols
  const onRun = () =>
    start({
      feature: replayParams.feature,
      op: replayParams.op,
      threshold: replayParams.threshold,
      symbols: [...symbols],
      start: replayParams.start,
      end: replayParams.end,
    })
  const status: ReplayStatus =
    run.status === 'done'
      ? { status: 'done', view: replayOf(run.rows, replayParams) }
      : run.status === 'error'
        ? { status: 'error', message: run.message }
        : run.status === 'running'
          ? { status: 'running' }
          : run.status === 'missing'
            ? { status: 'missing' }
            : { status: 'idle' }
  const onExport = () => {
    if (run.status !== 'done') return
    const { feature, op, start: from, end: to } = run.params
    // CSV 前加 BOM：Excel 打开时中文不乱码（同 panels/kit/download.ts）。
    download(`\uFEFF${replayCsv(run.rows)}`, `minute-replay-${feature}-${op}-${from}-${to}.csv`)
  }

  return (
    <MinuteSignalsView
      page={page}
      onPage={(next) => {
        setNotice(null)
        write({ page: next })
      }}
      symbol={symbol}
      status={table.reason !== null ? 'error' : loaded ? 'ready' : 'loading'}
      reason={table.reason}
      day={day}
      live={live}
      onPick={onPickMinute}
      notice={notice}
      replay={
        <MinuteReplayView
          params={replayParams}
          onParams={(next: ReplayParams) => write({ replay: next })}
          watchlist={watchlist}
          manual={manual}
          today={today}
          run={status}
          onRun={onRun}
          onExport={onExport}
          onPick={onPickTrigger}
          selected={selected}
        />
      }
    />
  )
}

export function createMinuteSignalsComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(MinuteSignalsApi, ({ props }) => (
      <MinuteSignals env={env} props={props as Parameters<typeof MinuteSignals>[0]['props']} />
    )),
  ]
}
