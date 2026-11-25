// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout, type GridMenuEntry } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { EXAMPLE_SCRIPTS } from '../../analysis/script/examples'
import { parseScript, type ScriptDefinition } from '../../analysis/script/definition'
import { inputValues, scriptStudy } from '../../analysis/script/study'
import { resolveInputs } from '@katanaview/chart'
import { openSourceIds } from '../../connections/connection'
import { research, type ScanRow } from '../../connections/research'
import { SERVICE_PREFIX } from '../../connections/service-sources'
import { liveSourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { watchlistName } from '../kit/watchlist-name'
import {
  alertOf,
  filterScan,
  parseScanConditions,
  SCAN_OPS,
  type ScanCondition,
  type ScanHit,
  type ScanOp,
} from './scan-model'
import '../../styles/script-screener.css'

// 脚本扫描（M3，#1993；照 TradingView Pine Screener，主会话 2026-11-15 实测，见 #1993 评论）：选品种集（自选列表）、脚本与周期，
// 脚本的每个输出一列（数值用那个输出在图上的颜色，没值写「—」），每个输出可以加条件（高于 / 低于 / 上穿 / 下穿，比数值或另一个输出），
// 点「扫描」才算（不实时）：本机服务按品种取 K 线、跑同一份 WASM 运行时（决策记录 2026-11-15「脚本策略接口」）。
// 结果行右键：加自选、在图上打开（同一联动组换品种）、对这个条件挂告警（按价位，脚本条件本身挂告警等 #1991）。
// 设置（品种集、脚本、周期、条件）走 ctx.dispatch 存在面板上；结果是这一次扫描的，不存档。

/** 周期：同图表的周期写法（M1 一分钟、H1 一小时、D 日线）。 */
export const SCAN_INTERVALS = ['M1', 'M5', 'M15', 'H1', 'H4', 'D'] as const

type ScriptChoice = { id: string; title: string; script: string }

type Result = { rows: ScanRow[]; definition: ScriptDefinition }

export function ScriptScreenerBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const saved = useSelector(host.store, (state) => state.prefs.scripts)
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const scripts: ScriptChoice[] = [
    ...EXAMPLE_SCRIPTS.map((example) => ({
      id: `example:${example.id}`,
      title: titleOf(example.script),
      script: example.script,
    })),
    ...saved.map((entry) => ({ id: `saved:${entry.id}`, title: entry.name, script: entry.script })),
  ]
  const settings = ctx.settings
  const list = lists.find((entry) => entry.id === settings.list) ?? lists[0] ?? null
  const choice = scripts.find((entry) => entry.id === settings.script) ?? scripts[0]
  const check = parseScript(choice.script)
  const definition = check.ok ? check.definition : null
  const interval = typeof settings.interval === 'string' ? settings.interval : 'D'
  const conditions = parseScanConditions(settings.conditions).filter(
    (condition) => definition !== null && condition.output < definition.outputs.length,
  )
  const set = (key: string, value: string) => ctx.dispatch({ type: 'set', key, value })
  const setConditions = (next: readonly ScanCondition[]) => set('conditions', JSON.stringify(next))
  const symbols = (list?.items ?? []).flatMap((item) => (item.type === 'symbol' ? [item.ref] : []))

  const scan = async () => {
    if (!definition || !list) return
    setBusy(true)
    setProblem(null)
    const def = scriptStudy(choice.script)
    const inputs = def ? [...inputValues(definition, resolveInputs(def, {}))] : []
    const targets = symbols.flatMap((symbol) => {
      const source = liveSourceFor(symbol, connections)
      return source && source.id.startsWith(SERVICE_PREFIX)
        ? [{ source: source.id.slice(SERVICE_PREFIX.length), symbol }]
        : []
    })
    const missing = symbols.filter((symbol) => !targets.some((target) => target.symbol === symbol))
    const reply = await research.scan({
      source: definition.source,
      slots: definition.outputs.length,
      inputs,
      interval,
      symbols: targets,
    })
    setBusy(false)
    if (!reply.ok) {
      setProblem(
        reply.reason === 'absent'
          ? t`没连上本机服务：扫描在本机服务里跑。`
          : reply.reason === 'script'
            ? t`脚本没跑成：${reply.message}`
            : t`扫描没成：${reply.message}`,
      )
      return
    }
    setResult({
      rows: [...reply.value, ...missing.map((symbol) => ({ symbol, error: 'no_source' }))],
      definition,
    })
  }

  if (lists.length === 0)
    return (
      <PanelState title={t`没有自选列表`}>
        <p>{t`脚本扫描按自选列表扫：先建一张自选列表、放几个品种。`}</p>
      </PanelState>
    )

  const shown = result && result.definition.source === definition?.source ? result : null
  const { hits, failed } = shown ? filterScan(shown.rows, conditions) : { hits: [], failed: [] }
  const outputs = shown?.definition.outputs ?? []
  const columns: GridColumn<ScanHit>[] = [
    { id: 'symbol', rowHeader: true, text: (row) => row.symbol },
    ...outputs.map((output, index): GridColumn<ScanHit> => ({
      id: `out${index}`,
      type: 'number',
      text: (row) => valueText(row.values[index] ?? null),
      render: (row) => (
        <span data-output={index} style={{ color: output.color }}>
          {valueText(row.values[index] ?? null)}
        </span>
      ),
    })),
  ]
  const layout: GridColumnLayout[] = [
    { id: 'symbol', label: t`品种 · ${hits.length}`, width: 200, visible: true },
    ...outputs.map((output, index) => ({ id: `out${index}`, label: output.title, width: 120, visible: true })),
  ]
  const alertable = conditions.map(alertOf).find((entry) => entry !== null) ?? null
  const menu = (picked: ScanHit[]): GridMenuEntry[] => {
    const refs = picked.map((row) => row.symbol)
    return [
      {
        type: 'submenu',
        label: t`加自选`,
        entries: lists.map((entry) => ({
          type: 'item',
          label: watchlistName(entry),
          onSelect: () => {
            const reply = host.watchlistAction({ type: 'add', list: entry.id, symbols: refs })
            setNote(reply.ok ? t`${refs.length} 个品种送进了「${watchlistName(entry)}」` : reply.message)
          },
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

  return (
    <div className="kc-sscan">
      <div className="kc-sscan-bar" role="toolbar" aria-label={t`扫描设置`}>
        <Select
          label={t`品种集`}
          value={list?.id ?? null}
          options={lists.map((entry) => [entry.id, watchlistName(entry)] as const)}
          onValue={(value) => set('list', value)}
        />
        <Select
          label={t`脚本`}
          value={choice.id}
          options={scripts.map((entry) => [entry.id, entry.title] as const)}
          onValue={(value) => {
            set('script', value)
            setConditions([])
          }}
        />
        <Select
          label={t`周期`}
          value={interval}
          options={SCAN_INTERVALS.map((value) => [value, value] as const)}
          onValue={(value) => set('interval', value)}
        />
        <Button onClick={() => void scan()} disabled={busy || !definition || symbols.length === 0}>
          {busy ? t`扫描中…` : t({ message: '扫描', context: 'button' })}
        </Button>
        <span className="kc-sscan-count" role="status">
          {shown ? t`${hits.length} / ${shown.rows.length} 个品种满足` : t`${symbols.length} 个品种，点「扫描」才算`}
        </span>
      </div>
      {definition && (
        <div className="kc-sscan-filters" role="group" aria-label={t`条件`}>
          {definition.outputs.map((output, index) => (
            <OutputFilter
              key={`${choice.id}:${index}`}
              index={index}
              title={output.title}
              color={output.color}
              outputs={definition.outputs.map((entry) => entry.title)}
              conditions={conditions}
              onChange={setConditions}
            />
          ))}
        </div>
      )}
      {!check.ok && <p className="kc-sscan-note is-bad">{check.problems.join(' · ')}</p>}
      {problem && <p className="kc-sscan-note is-bad">{problem}</p>}
      {note && <p className="kc-sscan-note">{note}</p>}
      {shown ? (
        <>
          <DataGrid
            // KatanaUI 0.4.0 起表默认收列（KatanaUI #122）；哪些表收、列怎么排优先级在 #2274 定，先保持原来的横向滚动。
            collapseColumns={false}
            columns={columns}
            layout={layout}
            rows={hits}
            rowId={(row) => row.symbol}
            label={t`扫描结果`}
            menu={menu}
            extrasFirst
            onOpen={(row) => ctx.dispatch({ type: 'symbol', symbol: row.symbol })}
          />
          {failed.length > 0 && (
            <p className="kc-sscan-note">
              {t`没算出来：${failed.map((row) => `${row.symbol}（${failureText(row.error)}）`).join('、')}`}
            </p>
          )}
        </>
      ) : (
        <PanelState title={t`还没扫描`}>
          <p>{t`选好品种集、脚本和周期，点「扫描」：本机服务按品种取 K 线跑这份脚本，表里每个输出一列。`}</p>
        </PanelState>
      )}
    </div>
  )

  function failureText(code: string) {
    return code === 'no_source' ? t`没有连接提供这个品种` : code === 'no_bars' ? t`没有 K 线` : t`取 K 线失败`
  }
}

function titleOf(script: string): string {
  const check = parseScript(script)
  return check.ok ? check.definition.title : script.slice(0, 24)
}

const valueText = (value: number | null) => (value === null ? '—' : String(Number(value.toPrecision(8))))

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
        <span style={{ color }}>{title}</span>
      </Button>
    )
  const target = condition.target
  return (
    <span className="kc-sscan-chip" role="group" aria-label={t`${title} 的条件`}>
      <span className="kc-sscan-chip-name" style={{ color }}>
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
