// SPDX-License-Identifier: AGPL-3.0-only
import { SignalMotion } from '@katana-ui/react'
import {
  DataGrid,
  type GridColumn,
  type GridColumnLayout,
  type GridMenuEntry,
  type SortSpec,
} from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { ChevronDown, ChevronRight, Plus, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { guessTitle } from '../../analysis/pine/declaration'
import { EXAMPLE_SCRIPTS, PINE_STRATEGY_EXAMPLES } from '../../analysis/script/examples'
import { parseScript } from '../../analysis/script/definition'
import { inputValues, scriptStudy } from '../../analysis/script/study'
import { resolveInputs } from '@katanaview/chart'
import { openSourceIds } from '../../connections/connect/connection'
import { research, type ScanOutputMeta, type ScanRow } from '../../connections/sources/research'
import { SERVICE_PREFIX } from '../../connections/sources/service-sources'
import { liveSourceFor } from '../../connections/sources/sources'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { NumberInput } from '../../ui/NumberInput'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { Tooltip } from '../../ui/Tooltip'
import { downloadText } from '../kit/download'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { HeadHints } from './HeadHints'
import { useCnSnapshot } from '../kit/table/use-cn-columns'
import { scriptStarters } from '../kit/script-starters'
import { watchlistName } from '../kit/symbol/watchlist-name'
import {
  activeRanges,
  alertOf,
  applyRanges,
  BASIC_FIELDS,
  beijingClock,
  clockOf,
  beijingDay,
  chunk,
  expiredHits,
  ledgerKeyOf,
  MAX_TOP,
  mergeHits,
  NO_SCORE,
  rankHits,
  readTop,
  SCAN_INTERVALS,
  scoreDigits,
  scanDay,
  settleScan,
  rowCell,
  scoreOutput,
  filterScan,
  formatCnAmount,
  AMOUNT_UNIT,
  groupFailures,
  parseRanges,
  parseScanConditions,
  readAsOf,
  readAsset,
  readScope,
  SCAN_ASSETS,
  SCAN_BATCH,
  SCAN_OPS,
  SCAN_SCOPES,
  sharesOf,
  FIELD_GROUPS,
  GROUP_OF,
  UNIT_OF,
  type BasicField,
  type Cell,
  type FieldGroup,
  type FieldUnit,
  type MissingReason,
  type ShareData,
  type RangeColumn,
  type RangeFilter,
  type ScanAsset,
  type ScanCondition,
  type ScanHit,
  type ScanOp,
  type ScanScope,
  type HitLedger,
  type PendingScan,
} from './scan-model'
import { probePineOutputs } from './pine-outputs'
import { hitOf, liftColumn, resultRows, rowKey, type ResultRow } from './result-rows'
import '../../styles/script-screener.css'

// 脚本扫描（M3，#1993；照 TradingView Pine Screener，主会话 2026-11-15 实测，见 #1993 评论）：选品种集（自选列表）、脚本与周期，
// 脚本的每个输出一列（数值用那个输出在图上的颜色，没值写「—」），每个输出可以加条件（高于 / 低于 / 上穿 / 下穿，比数值或另一个输出），
// 点「扫描」才算（不实时）：本机服务按品种取 K 线、跑同一份 WASM 运行时（决策记录 2026-11-15「脚本策略接口」）。
// 结果行右键：加自选、在图上打开（同一联动组换品种）、对这个条件挂告警（按价位，脚本条件本身挂告警等 #1991）。
// 设置（品种集、脚本、周期、条件）走 ctx.dispatch 存在面板上；结果是这一次扫描的，不存档。
// 结果表（#3068，TSP S07）：没点表头时按用户选的评分列降序，可只看前 N 只（截了写出来）；同一交易日、同一份扫描里前面命中、
// 这次不命中的票灰字接在表尾，按从哪一次起落空分节。键盘 ↑↓ 换行跟点行一样联动换品种。口径与出处见 scan-model.ts。

/** 周期：同图表的周期写法（M1 一分钟、H1 一小时、D 日线）。 */

type ScriptChoice = { id: string; title: string; script: string; language: 'legacy' | 'pine' }

type Result = {
  rows: ScanRow[]
  source: string
  outputs: readonly ScanOutputMeta[]
  /** 实际看的交易日（只有日线有；服务按存档或 K 线定下来的）。 */
  asOf: string | null
  scope: ScanScope
  /** 名单一共多少个品种（扫到哪了写在进度里）。 */
  total: number
  /** 没扫完（取消）：已扫了多少。 */
  stoppedAt: number | null
  note: string | null
}

type Progress = { done: number; total: number }

/** 表里最多逐个列出多少个没算出来的品种（其余写「另有 N 个」，不悄悄丢）。 */
const FAILED_LISTED = 12

export function ScriptScreenerBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const saved = useSelector(host.store, (state) => state.prefs.scripts)
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState<Progress | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [sort, setSort] = useState<SortSpec | null>(null)
  const [layoutOf, setLayoutOf] = useState<{ key: string; layout: GridColumnLayout[] } | null>(null)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const [addTo, setAddTo] = useState<string | null>(null)
  // 数值范围十一项占地方：窄面板里可以收起来，只留命中数与「清空」。
  const [rangesOpen, setRangesOpen] = useState(true)
  // 今天这份扫描的命中累计（失效行从这里来）：只在面板开着期间记，跟结果一样不存档。最近一次扫描先挂在 pending 上，
  // 等全市场快照有了着落再按它判命中、冻结读数（#3074 评审：首次扫描时快照还没取到）；下一次扫描开始时落定进 ledger。
  const [track, setTrack] = useState<{ ledger: HitLedger | null; pending: PendingScan | null }>({
    ledger: null,
    pending: null,
  })
  const [pineProbe, setPineProbe] = useState<{
    script: string
    outputs: ScanOutputMeta[]
    error: string | null
  } | null>(null)
  const running = useRef<AbortController | null>(null)
  // 最后一次因为点行或键盘换行发出去的品种：点行时 onOpen 与所在行变了各报一次，只发一次。
  const sent = useRef<string | null>(null)

  const pineStarters: ScriptChoice[] = scriptStarters()
    .filter((starter) => starter.kind === 'strategy' && starter.id !== 'strategy')
    .map((starter) => ({
      id: `pine-starter:${starter.id}`,
      title: starter.name,
      script: starter.code,
      language: 'pine' as const,
    }))
  const scripts: ScriptChoice[] = [
    ...EXAMPLE_SCRIPTS.map((example) => ({
      id: `example:${example.id}`,
      title: titleOf(example.script),
      script: example.script,
      language: 'legacy' as const,
    })),
    ...pineStarters,
    ...PINE_STRATEGY_EXAMPLES.map((example) => ({
      id: `pine:${example.id}`,
      title: guessTitle(example.script) ?? example.id,
      script: example.script,
      language: 'pine' as const,
    })),
    ...saved.map((entry) => ({
      id: `saved:${entry.id}`,
      title: entry.name,
      script: entry.script,
      language: entry.language === 'pine' ? ('pine' as const) : ('legacy' as const),
    })),
  ]
  const settings = ctx.settings
  const list = lists.find((entry) => entry.id === settings.list) ?? lists[0] ?? null
  const choice = scripts.find((entry) => entry.id === settings.script) ?? scripts[0]!
  const isPine = choice.language === 'pine'
  const check = isPine ? null : parseScript(choice.script)
  const definition = check?.ok ? check.definition : null
  const sourceKey = isPine ? choice.script : (definition?.source ?? null)
  const canScan = isPine ? choice.script.trim().length > 0 : definition !== null

  useEffect(() => {
    if (!isPine) return
    let cancelled = false
    void probePineOutputs(choice.script).then((probed) => {
      if (cancelled) return
      setPineProbe(
        probed.ok
          ? { script: choice.script, outputs: probed.outputs, error: null }
          : { script: choice.script, outputs: [], error: probed.error },
      )
    })
    return () => {
      cancelled = true
    }
  }, [isPine, choice.script])

  const shown = result && result.source === sourceKey ? result : null
  const probed = isPine && pineProbe?.script === choice.script ? pineProbe : null
  const availableOutputs: readonly ScanOutputMeta[] = isPine
    ? (shown?.outputs ?? probed?.outputs ?? [])
    : (definition?.outputs.map((output) => ({ title: output.title, color: output.color })) ?? [])
  const scope = readScope(settings.scope)
  const assetSetting = readAsset(settings.asset)
  // 涨停池的数据集里只有股票：设置里留着 ETF 时按股票扫并说明，不拿 ETF 去要一个只有股票的池子。
  const asset: ScanAsset = scope === 'limitUp' ? 'stock' : assetSetting
  // 涨停池与全市场只有日线（存档与涨停池都是按日的）；自选列表可以选分钟周期。
  const interval = scope !== 'list' ? 'D' : typeof settings.interval === 'string' ? settings.interval : 'D'
  const asOfInput = readAsOf(settings.asOf)
  const conditions = parseScanConditions(settings.conditions).filter(
    (condition) => condition.output < availableOutputs.length,
  )
  const ranges = parseRanges(settings.ranges)
  const top = readTop(settings.top)
  const currentKey = sourceKey
    ? ledgerKeyOf({
        source: sourceKey,
        scope,
        members: scope === 'list' ? (list?.id ?? '') : asset,
        interval,
        conditions,
        ranges,
      })
    : ''
  const set = (key: string, value: string) => ctx.dispatch({ type: 'set', key, value })
  const setConditions = (next: readonly ScanCondition[]) => set('conditions', JSON.stringify(next))
  const setRange = (column: RangeColumn, edge: 'min' | 'max', value: number | null) => {
    const current = ranges.find((range) => range.column === column) ?? { column, min: null, max: null }
    const next: RangeFilter = { ...current, [edge]: value }
    set('ranges', JSON.stringify([...ranges.filter((range) => range.column !== column), next]))
  }
  const clearRanges = () => set('ranges', '[]')
  const symbols = (list?.items ?? []).flatMap((item) => (item.type === 'symbol' ? [item.ref] : []))
  const target =
    lists.find((entry) => entry.id === addTo) ?? lists.find((entry) => entry.id !== list?.id) ?? lists[0] ?? null

  const { hits: matched, failed } = shown ? filterScan(shown.rows, conditions) : { hits: [], failed: [] }
  // 换手率、市值要股本：有结果了才取全市场快照（五千多行，跟自选、品种详情共用一份取数）。
  const snapshot = useCnSnapshot(shown !== null)
  const snapshotRows = snapshot.status === 'ready' ? snapshot.rows : null
  const byRef = useMemo(() => (snapshotRows ? sharesOf(snapshotRows) : null), [snapshotRows])
  const shares: ShareData =
    snapshot.status === 'unavailable'
      ? { status: 'missing', reason: snapshot.reason }
      : snapshot.status === 'ready' && byRef
        ? { status: 'ready', byRef, day: beijingDay(snapshot.asOf) }
        : { status: 'pending' }
  const hits = applyRanges(matched, ranges, shares)
  // 累计的现状：挂着的那次扫描在快照有了着落后才并进来（快照还在取时先不判）。
  const ledger = useMemo(() => {
    const settled = track.pending ? settleScan(track.pending, shares) : null
    return settled ? mergeHits(track.ledger, settled) : track.ledger
    // shares 每次渲染都是新对象，按它的状态与内容（byRef、快照日）算。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [track, shares.status, byRef])

  const stop = () => running.current?.abort()

  const scan = async () => {
    if (!canScan || !sourceKey) return
    if (!asOfInput.ok) {
      setProblem(t`交易日的写法不对，要写成 2026-11-20 这样的日期；留空就是最新`)
      return
    }
    const asOf = interval === 'D' ? asOfInput.asOf : null
    const ledgerKey = currentKey
    // 开扫时的条件与范围：命中按这一刻的口径记（扫描中途改条件不影响这一次）。上一次扫描若还挂着，按现在的快照落定。
    const scanConditions = conditions
    const scanRanges = ranges
    const committed = track.pending ? mergeHits(track.ledger, settleScan(track.pending, shares, true)!) : track.ledger
    const controller = new AbortController()
    running.current = controller
    setProblem(null)
    setNote(null)
    setChecked(new Set())
    setResult(null)
    const def = !isPine ? scriptStudy(choice.script) : null
    const inputs = !isPine && definition && def ? [...inputValues(definition, resolveInputs(def, {}))] : []
    let scanOutputs: readonly ScanOutputMeta[] = availableOutputs
    const fail = (message: string) => {
      setProblem(message)
      setBusy(null)
    }
    // 名单：自选列表用列表里的品种（各自的数据源）；涨停池与全市场由服务按数据源给。
    let members: { source: string; symbol: string; name: string | null; asset?: ScanAsset }[] = []
    let reportedAsOf: string | null = asOf
    let universeNote: string | null = null
    const missing: ScanRow[] = []
    setBusy({ done: 0, total: 0 })
    if (scope === 'list') {
      for (const symbol of symbols) {
        const source = liveSourceFor(symbol, connections)
        if (source && source.id.startsWith(SERVICE_PREFIX))
          members.push({ source: source.id.slice(SERVICE_PREFIX.length), symbol, name: null })
        else missing.push({ symbol, name: null, error: 'no_source' })
      }
    } else {
      // A 股的数据源：照一只沪市品种找连着的那个服务数据源。
      const source = liveSourceFor('600000.XSHG', connections)
      if (!source || !source.id.startsWith(SERVICE_PREFIX))
        return fail(t`没有连接 A 股数据源，涨停池和全市场要从 A 股数据源取名单`)
      const dataSource = source.id.slice(SERVICE_PREFIX.length)
      const reply = await research.universe(
        { dataSource, universe: { kind: scope, asset }, ...(asOf ? { asOf } : {}) },
        controller.signal,
      )
      if (controller.signal.aborted) return fail(t`已取消。`)
      if (!reply.ok) return fail(reply.reason === 'absent' ? t`没连上本机服务：扫描在本机服务里跑。` : reply.message)
      if (!reply.value.ok) return fail(reply.value.message || reply.value.error)
      // 名单锁在它自己返回的交易日：涨停池的快照可能已经到今天，而输入框还空着（= 最新）。
      reportedAsOf = reply.value.asOf ?? asOf
      universeNote = reply.value.note ?? null
      members = reply.value.members.map((member) => ({ source: dataSource, ...member }))
    }
    const total = members.length + missing.length
    if (members.length === 0 && missing.length === 0)
      return fail(scope === 'limitUp' ? t`这一天的涨停池里没有品种。` : t`名单是空的，没有可扫的品种。`)
    const rows: ScanRow[] = []
    let stoppedAt: number | null = null
    let done = missing.length
    setBusy({ done, total })
    for (const batch of chunk(members, SCAN_BATCH)) {
      const reply = isPine
        ? await research.scanPine(
            { source: choice.script, interval, ...(asOf ? { asOf } : {}), symbols: batch },
            controller.signal,
          )
        : await research.scan(
            {
              source: definition!.source,
              slots: definition!.outputs.length,
              inputs,
              interval,
              ...(asOf ? { asOf } : {}),
              symbols: batch,
            },
            controller.signal,
          )
      if (controller.signal.aborted) {
        stoppedAt = done
        break
      }
      if (!reply.ok) {
        // 脚本编译不过、超时或服务回了错：整次停（已扫到的留着，写明停在哪）。
        setProblem(
          reply.reason === 'absent'
            ? t`没连上本机服务：扫描在本机服务里跑。`
            : reply.reason === 'script'
              ? t`脚本没跑成：${reply.message}`
              : t`扫描没成：${reply.message}`,
        )
        stoppedAt = done
        break
      }
      if (Array.isArray(reply.value)) {
        rows.push(...reply.value)
      } else {
        rows.push(...reply.value.rows)
        if (reply.value.outputs.length > 0) scanOutputs = reply.value.outputs
      }
      done += batch.length
      setBusy({ done, total })
      setResult({
        rows: [...rows, ...missing],
        source: sourceKey,
        outputs: scanOutputs,
        asOf: reportedAsOf,
        scope,
        total,
        stoppedAt: done < total ? done : null,
        note: universeNote,
      })
    }
    running.current = null
    setBusy(null)
    // 这一次扫描挂起来：命中 = 满足条件与数值范围，扫到了（算出了值）却没命中的才算落空；判命中要等快照（settleScan）。
    const at = Date.now()
    setTrack({
      ledger: committed,
      pending: {
        key: ledgerKey,
        day: scanDay(reportedAsOf, at),
        at,
        rows: rows.filter((row): row is ScanHit => !('error' in row)),
        conditions: scanConditions,
        ranges: scanRanges,
      },
    })
    if (rows.length === 0 && stoppedAt === null && missing.length === 0) return
    setResult({
      rows: [...rows, ...missing],
      source: sourceKey,
      outputs: scanOutputs,
      asOf: reportedAsOf,
      scope,
      total,
      stoppedAt,
      note: universeNote,
    })
  }

  const rangeCount = activeRanges(ranges).length
  const headHints = Object.fromEntries(BASIC_FIELDS.map((field) => [field, basisText(field)]))
  const outputs = shown?.outputs ?? []
  const outputKey = outputs.map((output) => output.title).join('|')
  // 评分列（按这份脚本的输出认）与默认次序；截断只截命中的行，失效行另算、不占前 N 只。
  const titles = availableOutputs.map((output) => output.title)
  const score = scoreOutput(settings.score, titles)
  const scoreTitle = score === null ? null : titles[score]
  const ranked = rankHits(hits, score, top)
  // 失效行只对同一套口径：改了条件或数值范围、还没重扫时不出（下一次扫描从头记）。
  const expired = shown && ledger?.key === currentKey ? expiredHits(ledger, new Set(hits.map((row) => row.symbol))) : []
  const rows = resultRows(ranked.rows, expired)
  const frozenOf = new Map(expired.map((record) => [record.last.symbol, record.frozen]))
  // 失效行写「几点那次」：同一分钟里有两次扫描时写到秒。
  const clock = clockOf(expired.flatMap((record) => [record.missedAt, record.lastHitAt]))
  const digits =
    score === null
      ? null
      : scoreDigits([...hits, ...expired.map((record) => record.last)].map((row) => row.values[score]))
  const rowById = new Map(rows.map((row) => [rowKey(row), row]))

  const columns = useMemo((): GridColumn<ResultRow>[] => {
    const basicColumn = (field: BasicField): GridColumn<ScanHit> => {
      // 失效行的换手率、市值写记命中时冻结的读数（快照之后刷新了也不变）；失效行与命中的行不会是同一只票。
      const cellOf = (row: ScanHit): Cell => rowCell(row, field, shares, frozenOf.get(row.symbol))
      const title = (row: ScanHit) => {
        const cell = cellOf(row)
        return cell.value === null ? whyText(cell.why) : undefined
      }
      const csv = (row: ScanHit) => {
        const value = cellOf(row).value
        return value === null ? '' : String(Number(value.toPrecision(10)))
      }
      const unit = unitText(UNIT_OF[field])
      const csvHeader = () => (unit ? `${fieldName(field)}(${unit})` : fieldName(field))
      // 涨跌幅与 N 日涨幅按方向着色（涨红跌绿，跟着全局的涨跌配色走）。
      if (field === 'change' || field === 'momentum5' || field === 'momentum20')
        return { id: field, type: 'change', value: (row) => cellOf(row).value, title, csv, csvHeader }
      return {
        id: field,
        type: 'number',
        text: (row) => cellText(field, cellOf(row)),
        sort: (row) => cellOf(row).value ?? undefined,
        title,
        csv,
        csvHeader,
      }
    }
    const own: GridColumn<ScanHit>[] = [
      {
        id: 'pick',
        type: 'custom',
        text: () => '',
        cell: (row) => (
          <Checkbox
            checked={checked.has(row.symbol)}
            label={t`勾选 ${row.symbol}`}
            onChange={(on) =>
              setChecked((current) => {
                const next = new Set(current)
                if (on) next.add(row.symbol)
                else next.delete(row.symbol)
                return next
              })
            }
          />
        ),
      },
      { id: 'symbol', rowHeader: true, text: (row) => row.symbol, csv: (row) => row.symbol },
      { id: 'name', text: (row) => row.name ?? '—' },
      ...BASIC_FIELDS.map((field) => basicColumn(field)),
      ...outputs.map((output, index): GridColumn<ScanHit> => {
        // 评分列整列同一个小数位（按小数点对齐，一眼比大小）；别的输出照原样写。复制、导出仍是原值。
        const text = (row: ScanHit) =>
          index === score && digits !== null
            ? fixedText(row.values[index] ?? null, digits)
            : valueText(row.values[index] ?? null)
        return {
          id: `out${index}`,
          type: 'number',
          text,
          sort: (row) => row.values[index] ?? undefined,
          csv: (row) =>
            row.values[index] === null || row.values[index] === undefined ? '' : String(row.values[index]),
          // 输出的颜色走变量：失效行在样式表里统一换成次要灰（行内 color 盖不过样式表）。
          render: (row) => (
            <span data-output={index} className="kc-sscan-out" style={{ '--kc-out': output.color } as CSSProperties}>
              {text(row)}
            </span>
          ),
        }
      }),
    ]
    // 导出时分节标题行在代码列写「HH:MM:SS 那次起不再命中」（导出写到秒），CSV 里看得出下面几行是失效行。
    return own.map((column) =>
      column.id === 'symbol'
        ? liftColumn(column, (row) => t`${beijingClock(row.missedAt, true)} 那次起不再命中`)
        : liftColumn(column),
    )
    // checked 变了要重画勾选列；shares 变了（快照取到）要重画股本列；语言变了表头由 layout 的 label 重算，列本身只带 title 与 csvHeader 的文案。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [outputKey, checked, t, shares, score, digits, frozenOf])
  const defaultLayout = useMemo((): GridColumnLayout[] => {
    // 评分列的表头第二行写「评分」：哪一列是评分一眼看得到（表上方的统计行再写一遍口径）。
    const outputColumns = outputs.map((output, index) => ({
      id: `out${index}`,
      label: output.title,
      width: 110,
      visible: true,
      ...(index === score && { sub: t`评分` }),
    }))
    // 评分列默认紧跟名称：表是按它排的，窄面板里横向放不下时也先看得到它（不用滚到最右边）。
    const scored = outputColumns.filter((_, index) => index === score)
    return [
      { id: 'pick', label: '', width: 36, visible: true },
      { id: 'symbol', label: t`代码`, width: 110, visible: true },
      { id: 'name', label: t`名称`, width: 110, visible: true },
      ...scored,
      ...BASIC_FIELDS.map((field) => ({
        id: field,
        label: fieldName(field),
        sub: fieldSub(field),
        width: FIELD_WIDTH[field],
        visible: true,
      })),
      ...outputColumns.filter((_, index) => index !== score),
    ]
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [outputKey, t, score])
  // 用户调过的列（宽度、次序、显隐）留着，评分列换了只换表头第二行的「评分」。
  const layout =
    layoutOf?.key === outputKey
      ? layoutOf.layout.map((entry) => {
          const fresh = defaultLayout.find((item) => item.id === entry.id)
          return entry.id.startsWith('out') ? { ...entry, sub: fresh?.sub } : entry
        })
      : defaultLayout

  const alertable = conditions.map(alertOf).find((entry) => entry !== null) ?? null
  const addTargets = (refs: string[], listId: string) => {
    const entry = lists.find((item) => item.id === listId)
    if (!entry || refs.length === 0) return
    const reply = host.watchlistAction({ type: 'add', list: listId, symbols: refs })
    setNote(reply.ok ? t`${refs.length} 个品种送进了「${watchlistName(entry)}」` : reply.message)
  }
  const menu = (picked: ResultRow[]): GridMenuEntry[] => {
    const refs = picked.flatMap((row) => (row.kind === 'section' ? [] : [row.hit.symbol]))
    return [
      {
        type: 'submenu',
        label: t`加自选`,
        entries: lists.map((entry) => ({
          type: 'item',
          label: watchlistName(entry),
          onSelect: () => addTargets(refs, entry.id),
        })),
      },
      {
        type: 'item',
        label: t`在图上打开`,
        hint: t`同一联动组的图换到这个品种`,
        disabled: refs.length !== 1,
        onSelect: () => ctx.dispatch({ type: 'symbol', symbol: refs[0] }),
      },
      {
        type: 'item',
        label: t`对这个条件挂告警…`,
        hint: alertable ? t`按价位挂（脚本条件本身挂告警还没做）` : t`条件要跟一个数值比，才挂得成价位告警`,
        disabled: refs.length !== 1 || alertable === null,
        onSelect: () =>
          alertable &&
          ctx.openDialog({ type: 'alert', symbol: refs[0], price: alertable.price, condition: alertable.condition }),
      },
    ]
  }
  const listed = rows.flatMap((row) => hitOf(row) ?? [])
  const pickedRefs = listed.filter((row) => checked.has(row.symbol)).map((row) => row.symbol)
  // 「勾选全部」只勾现在命中、显示着的行（失效行要加自选就单独勾）。
  const allPicked = ranked.rows.length > 0 && ranked.rows.every((row) => checked.has(row.symbol))
  const openSymbol = (symbol: string) => {
    sent.current = symbol
    ctx.dispatch({ type: 'symbol', symbol })
  }
  const groups = groupFailures(failed)
  const failedCount = failed.length
  const gapped = shown ? shown.rows.filter((row) => 'gaps' in row && (row.gaps ?? 0) > 0).length : 0

  if (lists.length === 0)
    return (
      <PanelState title={t`没有自选列表`}>
        <p>{t`脚本扫描按自选列表扫：先建一张自选列表、放几个品种。`}</p>
      </PanelState>
    )

  return (
    <div className="kc-sscan">
      <div className="kc-sscan-bar" role="toolbar" aria-label={t`扫描设置`}>
        <Select
          label={t`范围`}
          value={scope}
          options={SCAN_SCOPES.map((value) => [value, scopeName(value)] as const)}
          onValue={(value) => set('scope', value)}
        />
        {scope === 'list' ? (
          <Select
            label={t`品种集`}
            value={list?.id ?? null}
            options={lists.map((entry) => [entry.id, watchlistName(entry)] as const)}
            onValue={(value) => set('list', value)}
          />
        ) : (
          <Select
            label={t`品种类型`}
            value={asset}
            options={SCAN_ASSETS.map((value) => [value, assetName(value)] as const)}
            onValue={(value) => set('asset', value as ScanAsset)}
          />
        )}
        <Select
          label={t`脚本`}
          value={choice.id}
          options={scripts.map((entry) => [entry.id, entry.title] as const)}
          onValue={(value) => {
            set('script', value)
            setConditions([])
            set('score', '')
          }}
        />
        <Select
          label={t`周期`}
          value={interval}
          disabled={scope !== 'list'}
          options={SCAN_INTERVALS.map((value) => [value, value] as const)}
          onValue={(value) => set('interval', value)}
        />
        <TextInput
          size="sm"
          aria-label={t`交易日`}
          aria-invalid={!asOfInput.ok}
          placeholder={t`交易日 YYYY-MM-DD（空是最新）`}
          disabled={interval !== 'D'}
          maxLength={10}
          value={typeof settings.asOf === 'string' ? settings.asOf : ''}
          onChange={(event) => set('asOf', event.target.value)}
          style={{ width: 200 }}
        />
        {busy ? (
          <Button onClick={stop}>{t`取消`}</Button>
        ) : (
          <Button onClick={() => void scan()} disabled={!canScan || (scope === 'list' && symbols.length === 0)}>
            {t({ message: '扫描', context: 'button' })}
          </Button>
        )}
        <span className="kc-sscan-count" role="status">
          {busy
            ? t`扫描中 ${busy.done} / ${busy.total}`
            : shown
              ? shown.asOf
                ? t`${hits.length} / ${shown.rows.length} 个品种满足（交易日 ${shown.asOf}）`
                : t`${hits.length} / ${shown.rows.length} 个品种满足`
              : scope === 'list'
                ? t`${symbols.length} 个品种，点「扫描」才算`
                : t`${scopeName(scope)}，点「扫描」才算`}
        </span>
      </div>
      {availableOutputs.length > 0 && (
        <div className="kc-sscan-filters" role="group" aria-label={t`条件`}>
          {availableOutputs.map((output, index) => (
            <OutputFilter
              key={`${choice.id}:${index}`}
              index={index}
              title={output.title}
              color={output.color}
              outputs={availableOutputs.map((entry) => entry.title)}
              conditions={conditions}
              onChange={setConditions}
            />
          ))}
        </div>
      )}
      <div className="kc-sscan-ranges" role="group" aria-label={t`数值范围`}>
        <div className="kc-sscan-ranges-head">
          <button
            type="button"
            className="kc-sscan-ranges-title"
            aria-expanded={rangesOpen}
            onClick={() => setRangesOpen((open) => !open)}
          >
            {rangesOpen ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
            {t`数值范围`}
          </button>
          <span className="kc-sscan-count" role="status" aria-label={t`范围过滤后的命中数`}>
            {shown
              ? rangeCount > 0
                ? t`${rangeCount} 项范围，留下 ${hits.length} / ${matched.length}`
                : t`没设范围，${matched.length} 个都留`
              : rangeCount > 0
                ? t`已设 ${rangeCount} 项范围`
                : t`没设范围`}
          </span>
          <Button size="sm" disabled={rangeCount === 0} onClick={clearRanges}>
            {t`清空范围`}
          </Button>
        </div>
        {rangesOpen &&
          FIELD_GROUPS.map((group) => (
            <div key={group} className="kc-sscan-range-group" role="group" aria-label={groupName(group)}>
              <span className="kc-sscan-range-group-name">{groupName(group)}</span>
              <div className="kc-sscan-range-fields">
                {BASIC_FIELDS.filter((field) => GROUP_OF[field] === group).map((field) => (
                  <RangeBox
                    key={field}
                    column={field}
                    label={fieldName(field)}
                    unit={unitText(UNIT_OF[field])}
                    basis={basisText(field)}
                    ranges={ranges}
                    onRange={setRange}
                  />
                ))}
              </div>
            </div>
          ))}
      </div>
      {check && !check.ok && <p className="kc-sscan-note is-bad">{check.problems.join(' · ')}</p>}
      {probed?.error && <p className="kc-sscan-note is-bad">{probed.error}</p>}
      {!asOfInput.ok && <p className="kc-sscan-note is-bad">{t`交易日的写法不对：要写成 2026-11-20 这样的日期。`}</p>}
      {problem && <p className="kc-sscan-note is-bad">{problem}</p>}
      {note && <p className="kc-sscan-note">{note}</p>}
      {shown?.note && <p className="kc-sscan-note">{shown.note}</p>}
      {shown?.stoppedAt != null && (
        <p className="kc-sscan-note is-bad">
          {t`没扫完：停在 ${shown.stoppedAt} / ${shown.total}，下面只有已扫到的品种。`}
        </p>
      )}
      {shown ? (
        <>
          <div className="kc-sscan-bar" role="toolbar" aria-label={t`结果操作`}>
            <Checkbox
              checked={allPicked}
              label={t`勾选全部结果`}
              onChange={(on) => setChecked(on ? new Set(ranked.rows.map((row) => row.symbol)) : new Set())}
            />
            <Select
              label={t`加到自选`}
              value={target?.id ?? null}
              options={lists.map((entry) => [entry.id, watchlistName(entry)] as const)}
              onValue={setAddTo}
            />
            <Button
              disabled={pickedRefs.length === 0 || target === null}
              onClick={() => target && addTargets(pickedRefs, target.id)}
            >
              {t`加入自选（${pickedRefs.length}）`}
            </Button>
            <span className="kc-sscan-sep" aria-hidden="true" />
            <span className="kc-sscan-top" aria-hidden="true">
              {t`评分列`}
            </span>
            <Select
              label={t`评分列`}
              value={score === null ? NO_SCORE : `out${score}`}
              options={[
                ...titles.map((title, index) => [`out${index}`, title] as const),
                [NO_SCORE, t`不评分`] as const,
              ]}
              onValue={(value) => set('score', value === NO_SCORE ? NO_SCORE : (titles[Number(value.slice(3))] ?? ''))}
            />
            <span className="kc-sscan-top">
              <span>{t`只看前`}</span>
              <NumberInput
                size="sm"
                width={64}
                label={t`只看前几只`}
                value={top ?? 0}
                autoValue={0}
                autoText={t`全部`}
                min={0}
                max={MAX_TOP}
                step={10}
                unit={top === null ? undefined : t`只`}
                disabled={score === null}
                onValueChange={(value) => set('top', value >= 1 ? String(Math.round(value)) : '')}
              />
            </span>
            <span className="kc-sscan-count" role="status" aria-label={t`结果的次序`}>
              {orderText()}
            </span>
          </div>
          <HeadHints hints={headHints}>
            <DataGrid
              columns={columns}
              layout={layout}
              rows={rows}
              rowId={rowKey}
              label={t`扫描结果`}
              menu={menu}
              // 有失效行才分节：分节让 DataGrid 按 treegrid 读（标题行带 aria-expanded），没有失效行时仍是普通的 grid。
              rowSection={
                expired.length > 0
                  ? (row) => (row.kind === 'section' ? t`${clock(row.missedAt)} 那次起不再命中` : null)
                  : undefined
              }
              sectionSummary={expired.length > 0 ? () => t`灰字是最后一次命中时的读数` : undefined}
              rowProps={(row) =>
                row.kind === 'expired'
                  ? {
                      className: 'is-expired',
                      'data-expired': clock(row.missedAt),
                      title: t`${clock(row.missedAt)} 那次扫描起不再命中；这一行是 ${clock(row.lastHitAt)} 最后一次命中时的读数`,
                    }
                  : undefined
              }
              extrasFirst
              sort={sort}
              onSortChange={setSort}
              onLayoutChange={(next) => setLayoutOf({ key: outputKey, layout: next })}
              onResize={(id, width) =>
                setLayoutOf({
                  key: outputKey,
                  layout: layout.map((entry) => (entry.id === id ? { ...entry, width } : entry)),
                })
              }
              onResetColumns={() => {
                setLayoutOf(null)
                setSort(null)
              }}
              onOpen={(row) => row.kind !== 'section' && openSymbol(row.hit.symbol)}
              // 键盘 ↑↓ 换行跟点行一样联动换品种（点行时 onOpen 已经发过，这里不再发第二次）。
              onCursorChange={(id) => {
                const row = id === null ? undefined : rowById.get(id)
                if (row && row.kind !== 'section' && row.hit.symbol !== sent.current) openSymbol(row.hit.symbol)
              }}
              exportName={t`脚本扫描`}
              onExport={(csv, name) => downloadText(csv, `${name}.csv`)}
              collapseColumns={false}
            />
          </HeadHints>
          {gapped > 0 && (
            <p className="kc-sscan-note">
              {t`${gapped} 个品种缺几天日线（没存档、停牌或未上市），缺的天不补不插值，相关输出可能是「—」`}
            </p>
          )}
          {failedCount > 0 && (
            <div className="kc-sscan-note" data-scan-failed={failedCount}>
              <p>{t`没算出来 ${failedCount} 个：`}</p>
              {groups.map((group) => (
                <p key={group.code}>
                  {t`${failureText(group.code, group.message)}（${group.items.length}）：${group.items.slice(0, FAILED_LISTED).join('、')}`}
                  {group.items.length > FAILED_LISTED && t`，另有 ${group.items.length - FAILED_LISTED} 个`}
                </p>
              ))}
            </div>
          )}
        </>
      ) : busy ? (
        <PanelState title={t`扫描中`}>
          <div className="kc-sscan-signal">
            <SignalMotion variant="scanner" />
          </div>
          <p>{t`正在取名单与 K 线：${busy.done} / ${busy.total}。可以随时点「取消」。`}</p>
        </PanelState>
      ) : (
        <PanelState title={t`还没扫描`}>
          <p>{t`选范围（自选、涨停池或全市场）、脚本和周期，点扫描：本机按品种取 K 线跑脚本，每输出一列`}</p>
        </PanelState>
      )}
    </div>
  )

  /** 统计行：按什么排、截了多少、今天失效了几只（不再加横幅，都写在这一行）。 */
  function orderText() {
    const total = ranked.total
    const by = sort ? t`点了表头，按那一列排；` : ''
    const head =
      scoreTitle === null
        ? settings.score === NO_SCORE
          ? t`不评分，按代码排，${total} 只命中`
          : t`没有评分列，按代码排，${total} 只命中`
        : ranked.cut
          ? t`按 ${scoreTitle} 评分显示前 ${ranked.rows.length} 只，共 ${total} 只命中`
          : t`按 ${scoreTitle} 评分，${total} 只命中`
    const gone = expired.length > 0 ? t`；今天另有 ${expired.length} 只不再命中，在表尾` : ''
    return `${by}${head}${gone}`
  }
  function scopeName(value: ScanScope) {
    return value === 'list' ? t`自选列表` : value === 'limitUp' ? t`涨停池` : t`全市场`
  }
  function assetName(value: ScanAsset) {
    return value === 'stock' ? t`股票` : t`ETF`
  }
  function groupName(group: FieldGroup) {
    return group === 'quote' ? t`行情` : group === 'size' ? t`成交与规模` : t`指标`
  }
  function fieldName(field: BasicField) {
    const names: Record<BasicField, string> = {
      close: t`收盘`,
      change: t`涨跌幅`,
      momentum5: t`5日涨幅`,
      momentum20: t`20日涨幅`,
      limitStreak: t`连板数`,
      amount: t`成交额`,
      turnover: t`换手率`,
      volumeRatio: t`量比`,
      marketCap: t`总市值`,
      floatCap: t`流通市值`,
      rsi14: t`RSI14`,
    }
    return names[field]
  }
  function unitText(unit: FieldUnit) {
    return unit === 'yuan' ? t`元` : unit === 'percent' ? '%' : unit === 'yi' ? t`亿` : unit === 'boards' ? t`板` : ''
  }
  /** 表头第二行的小字：单位；金额类格子里自带万 / 亿，不再写；量比与 RSI 没有单位，写最短的口径。 */
  function fieldSub(field: BasicField) {
    if (field === 'volumeRatio') return t`比前5日`
    if (field === 'rsi14') return t`Wilder`
    if (UNIT_OF[field] === 'yi') return undefined
    return unitText(UNIT_OF[field])
  }
  /** 每个字段的口径（悬停表头文字或范围框的字段名时看，带虚线下划线的就有）：复权与否、分母含不含当天、缺数据怎么办。 */
  function basisText(field: BasicField) {
    switch (field) {
      case 'close':
        return t`收盘价，不复权。`
      case 'change':
        return t`收盘 ÷ 交易所前收 − 1。`
      case 'momentum5':
        return t`最近 5 个交易日的累计涨幅，除权日不算大跌；窗口里停牌或缺日是空`
      case 'momentum20':
        return t`最近 20 个交易日的累计涨幅，口径同 5 日涨幅。`
      case 'limitStreak':
        return t`到这一天为止连续收在涨停价的天数；不是 A 股是空，0 是这天没涨停`
      case 'amount':
        return t`这一天的成交额，范围按亿元填。`
      case 'turnover':
        return t`取全市场快照的换手率，只对快照那一天有。`
      case 'volumeRatio':
        return t`当天成交量 ÷ 前 5 个交易日的平均成交量（不含当天）。`
      case 'marketCap':
        return t`收盘价乘以总股本；股本取自全市场快照，历史交易日按现在的股本算`
      case 'floatCap':
        return t`收盘 × 流通股本，口径同总市值。`
      case 'rsi14':
        return t`14 日 RSI（Wilder 平滑），不足 15 根日线，或中间缺日，是空`
    }
  }
  function whyText(reason: MissingReason) {
    switch (reason) {
      case 'notDaily':
        return t`只在日线周期算（换成日线再扫）`
      case 'short':
        return t`日线不够长，或窗口里停牌、缺日`
      case 'notAshare':
        return t`不是 A 股，没有涨跌停规则`
      case 'noEngine':
        return t`本机服务没有数据引擎（原生模块没编）`
      case 'noPrevClose':
        return t`数据源没给前收盘价，算不出涨跌幅`
      case 'noAmount':
        return t`数据源没给成交额`
      case 'snapshotPending':
        return t`正在取全市场快照（股本、换手率）`
      case 'snapshotMissing':
        return shares.status === 'missing' ? t`全市场快照取不到：${shares.reason}` : t`全市场快照取不到`
      case 'notInSnapshot':
        return t`全市场快照里没有这只票或这一项（ETF、指数、停牌）`
      case 'otherDay':
        return shares.status === 'ready'
          ? t`全市场快照是 ${shares.day} 的，换手率只对那一天`
          : t`全市场快照不是这一天的`
    }
  }
  function failureText(code: string, message?: string) {
    if (message) return message
    return code === 'no_source'
      ? t`没有连接提供这个品种`
      : code === 'no_bars'
        ? t`没有 K 线`
        : code === 'no_bar_on_date'
          ? t`这个交易日没有日线（停牌或还没上市）`
          : t`取 K 线失败`
  }
}

/** 一个数值列的范围过滤：最小、最大两个框（空是不限）；写不成数的字不当范围。 */
function RangeBox({
  column,
  label,
  unit,
  basis,
  ranges,
  onRange,
}: {
  column: RangeColumn
  label: string
  /** 范围框里填的单位（元、%、亿、板），没有是空串。 */
  unit: string
  basis: string
  ranges: readonly RangeFilter[]
  onRange: (column: RangeColumn, edge: 'min' | 'max', value: number | null) => void
}) {
  const { t } = useLingui()
  const range = ranges.find((entry) => entry.column === column)
  const set = range !== undefined && (range.min !== null || range.max !== null)
  return (
    <span
      className={set ? 'kc-sscan-chip kc-sscan-range is-set' : 'kc-sscan-chip kc-sscan-range'}
      role="group"
      aria-label={t`${label} 的范围`}
    >
      <Tooltip label={basis} side="top">
        <span className="kc-sscan-chip-name" tabIndex={0} role="note">
          {label}
          {unit && <span className="kc-sscan-chip-unit">{unit}</span>}
        </span>
      </Tooltip>
      {(['min', 'max'] as const).map((edge) => (
        <RangeEdge
          key={edge}
          label={edge === 'min' ? t`${label} 最小` : t`${label} 最大`}
          mark={edge === 'min' ? '≥' : '≤'}
          value={range?.[edge] ?? null}
          onValue={(value) => onRange(column, edge, value)}
        />
      ))}
    </span>
  )
}

function RangeEdge({
  label,
  mark,
  value,
  onValue,
}: {
  label: string
  mark: string
  value: number | null
  onValue: (value: number | null) => void
}) {
  // 输入中的字（「1.」「-」）先留在框里（draft），写得成数了才交出去；框清空是不限；离开框后以存着的值为准。
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <TextInput
      size="sm"
      inputMode="decimal"
      aria-label={label}
      placeholder={mark}
      value={draft ?? (value === null ? '' : String(value))}
      style={{ width: '100%', minWidth: 0 }}
      onBlur={() => setDraft(null)}
      onChange={(event) => {
        setDraft(event.target.value)
        const trimmed = event.target.value.trim()
        if (trimmed === '') onValue(null)
        else if (Number.isFinite(Number(trimmed))) onValue(Number(trimmed))
      }}
    />
  )
}

function titleOf(script: string): string {
  const check = parseScript(script)
  return check.ok ? check.definition.title : script.slice(0, 24)
}

const valueText = (value: number | null) => (value === null ? '—' : String(Number(value.toPrecision(8))))
const fixedText = (value: number | null, digits: number) => (value === null ? '—' : value.toFixed(digits))

/** 列宽（像素）：放得下表头两行与最长的读数（「12345.67亿」「-12.34%」）。 */
const FIELD_WIDTH: Record<BasicField, number> = {
  close: 84,
  change: 84,
  momentum5: 84,
  momentum20: 88,
  limitStreak: 64,
  amount: 96,
  turnover: 76,
  volumeRatio: 72,
  marketCap: 100,
  floatCap: 100,
  rsi14: 68,
}

/** 一格的字：价格去掉多余的零，金额写成万 / 亿，比例两位小数，连板是整数；没有值是「—」。 */
function cellText(field: BasicField, cell: Cell): string {
  if (cell.value === null) return '—'
  const value = cell.value
  switch (field) {
    case 'close':
      return String(Number(value.toPrecision(8)))
    case 'amount':
    case 'marketCap':
    case 'floatCap':
      return formatCnAmount(value * AMOUNT_UNIT)
    case 'limitStreak':
      return String(value)
    default:
      return value.toFixed(2)
  }
}

/** 一个输出的过滤胶囊（照 Pine Screener）：名字 + 运算符 + 比较对象（数值或另一个输出）；没条件时是「+ 名字」。 */
function OutputFilter({
  index,
  title,
  color,
  outputs,
  conditions,
  onChange,
}: {
  index: number
  title: string
  color: string
  outputs: readonly string[]
  conditions: readonly ScanCondition[]
  onChange: (next: ScanCondition[]) => void
}) {
  const { t } = useLingui()
  // 脚本自己定的颜色原样当字色常常看不清：掺一点正文色，色相还认得出。
  const ink = `color-mix(in srgb, ${color} 65%, var(--ink-100))`
  const at = conditions.findIndex((condition) => condition.output === index)
  const condition = at >= 0 ? conditions[at] : null
  const opNames: Record<ScanOp, string> = {
    above: t`高于`,
    below: t`低于`,
    crossUp: t`上穿`,
    crossDown: t`下穿`,
  }
  const replace = (next: ScanCondition | null) =>
    onChange(
      next === null
        ? conditions.filter((_, position) => position !== at)
        : at >= 0
          ? conditions.map((entry, position) => (position === at ? next : entry))
          : [...conditions, next],
    )
  if (!condition)
    return (
      <Button size="sm" onClick={() => replace({ output: index, op: 'above', target: { kind: 'value', value: 0 } })}>
        <Plus size={12} aria-hidden="true" />
        <span style={{ color: ink }}>{title}</span>
      </Button>
    )
  const target = condition.target
  return (
    <span className="kc-sscan-chip" role="group" aria-label={t`${title} 的条件`}>
      <span className="kc-sscan-chip-name" style={{ color: ink }}>
        {title}
      </span>
      <Select
        label={t`运算符`}
        value={condition.op}
        options={SCAN_OPS.map((op) => [op, opNames[op]] as const)}
        onValue={(op) => replace({ ...condition, op: op as ScanOp })}
      />
      <Select
        label={t`跟什么比`}
        value={target.kind === 'value' ? 'value' : `out${target.index}`}
        options={[
          ['value', t`数值`],
          ...outputs.flatMap((name, other) => (other === index ? [] : [[`out${other}`, name] as const])),
        ]}
        onValue={(value) =>
          replace({
            ...condition,
            target: value === 'value' ? { kind: 'value', value: 0 } : { kind: 'output', index: Number(value.slice(3)) },
          })
        }
      />
      {target.kind === 'value' && (
        <NumberInput
          size="sm"
          width={90}
          label={t`${title} 比的数值`}
          value={target.value}
          onValue={(value) => replace({ ...condition, target: { kind: 'value', value } })}
          expression
        />
      )}
      <button
        type="button"
        className="kc-sscan-chip-x"
        aria-label={t`删掉 ${title} 的条件`}
        onClick={() => replace(null)}
      >
        <X size={12} aria-hidden="true" />
      </button>
    </span>
  )
}
