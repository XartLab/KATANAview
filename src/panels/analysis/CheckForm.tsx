// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useEffect, useState } from 'react'
import type { DatasetField } from '@katanaview/market/wire/dataset'
import { checkValueText } from '../../analysis/brief/display'
import type { Compare } from '../../analysis/brief/doc'
import { JUDGEABLE, nextTradingDay } from '../../analysis/brief/judge'
import { datasetName, fieldName } from '../../connections/sources/dataset-names'
import { renderProblem, type Problem } from '../../i18n/problem'
import { Button } from '../../ui/Button'
import { DateTimeInput } from '../../ui/DateTimeInput'
import { NumberInput } from '../../ui/NumberInput'
import { SearchSelect, type SearchOption } from '../../ui/SearchSelect'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'

// 手写一条明日验证（规格 #1802，用户 2026-11-12 定第 5 条：v1 就能从零手写验证条件；#2755 加指数、板块、涨跌分布）。
// 先选判什么：指数（九个主要指数挑一个）、板块（腾讯的概念 / 行业板块，打字搜名字或代码）、涨跌分布（全市场一行）、
// 其他表（涨停四池、梯队、情绪、龙虎榜，照原来的写法：数据集、行、列）。再选字段、比较、阈值、判哪天；
// 底下一行写「将写下」的那句话（阈值按单位写好），写下即生效（人写的不用再接受），同样过「事后」判定、同样计战绩，来源记「手写」。
// 那句话由这里按所选拼出来，阈值的位置留 {n}，由看板按阈值填，跟 Agent 的条件同一种画法。

const OPS: readonly Compare[] = ['>=', '>', '<=', '<', '==', '!=']
const SYMBOLS: Record<Compare, string> = { '>=': '≥', '>': '>', '<=': '≤', '<': '<', '==': '=', '!=': '≠' }

type Kind = 'index' | 'board' | 'breadth' | 'table'

/** 主要指数（cn.indices 的九只，次序照 #2755 的口径）；名字是界面文案，代码是数据集里的键。 */
const INDICES: readonly (readonly [string, MessageDescriptor])[] = [
  ['000001.XSHG', msg`上证指数`],
  ['399001.XSHE', msg`深证成指`],
  ['399006.XSHE', msg`创业板指`],
  ['000688.XSHG', msg`科创 50`],
  ['000300.XSHG', msg`沪深 300`],
  ['000905.XSHG', msg`中证 500`],
  ['000852.XSHG', msg`中证 1000`],
  ['899050.BJSE', msg`北证 50`],
  ['000016.XSHG', msg`上证 50`],
]

/** 每类能判的字段：列名、界面名、阈值的单位字（% 列与金额另算）。 */
const FIELDS: Record<Exclude<Kind, 'table'>, readonly (readonly [string, MessageDescriptor])[]> = {
  index: [
    ['changePercent', msg`收盘涨跌幅`],
    ['last', msg`收盘点位`],
    ['amount', msg`成交额`],
  ],
  board: [
    ['changePercent', msg`涨跌幅`],
    ['rank', msg`涨幅排名`],
    ['price', msg`板块指数`],
    ['rising', msg`上涨家数`],
    ['members', msg`成分股`],
  ],
  breadth: [
    ['rising', msg`上涨家数`],
    ['falling', msg`下跌家数`],
    ['unchanged', msg`平盘家数`],
    ['limitUp', msg`涨停家数`],
    ['limitDown', msg`跌停家数`],
  ],
}
const DATASETS: Record<Exclude<Kind, 'table'>, string> = {
  index: 'cn.indices',
  board: 'cn.boards',
  breadth: 'cn.breadth',
}
/** 「其他表」里列的数据集：能事后核的里面，除了上面三类。 */
const OTHER = [...JUDGEABLE].filter((id) => !Object.values(DATASETS).includes(id))

/** 金额阈值按亿填（一万亿写 10000）：A 股金额写万 / 亿，不出现 M / B。 */
const YI = 1e8

type Board = { id: string; code: string; name: string; type: 'concept' | 'industry' }
type BoardList = { state: 'loading' } | { state: 'failed'; reason: string } | { state: 'ready'; boards: Board[] }

export function CheckForm({ date, onDone }: { date: string; onDone: () => void }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const provided = (id: string) => host.briefs.specOf(id) !== null
  const kinds = (['index', 'board', 'breadth', 'table'] as const).filter((item) =>
    item === 'table' ? OTHER.some(provided) : provided(DATASETS[item]),
  )
  const [chosenKind, setKind] = useState<Kind | null>(null)
  const kind = chosenKind !== null && kinds.includes(chosenKind) ? chosenKind : (kinds[0] ?? null)
  const [indexSymbol, setIndex] = useState(INDICES[0][0])
  const [boardId, setBoard] = useState<string | null>(null)
  const [boards, setBoards] = useState<BoardList>({ state: 'loading' })
  const [chosenField, setField] = useState<string | null>(null)
  const [otherDataset, setOtherDataset] = useState(OTHER.find(provided) ?? '')
  const [key, setKey] = useState('')
  const [op, setOp] = useState<Compare>('>=')
  const [value, setValue] = useState(0)
  const [target, setTarget] = useState(() => nextTradingDay(date))
  const [problems, setProblems] = useState<readonly Problem[]>([])

  // 板块的候选：此刻的概念、行业两张榜（腾讯板块名，cn.boards）。只在选到「板块」时取一次。
  const wantBoards = kind === 'board'
  useEffect(() => {
    if (!wantBoards) return
    const abort = new AbortController()
    const load = async () => {
      const lists = await Promise.all(
        (['concept', 'industry'] as const).map(async (type) => {
          const pending = host.briefs.table('cn.boards', { type }, abort.signal)
          if (!pending) throw new Error(t`没有连接提供板块数据`)
          return (await pending).rows.map((row): Board => ({
            id: `${type}:${String(row.code)}`,
            code: String(row.code),
            name: String(row.name),
            type,
          }))
        }),
      )
      return lists.flat()
    }
    load().then(
      (list) => setBoards({ state: 'ready', boards: list }),
      (error: unknown) => {
        if (!abort.signal.aborted)
          setBoards({ state: 'failed', reason: error instanceof Error ? error.message : String(error) })
      },
    )
    return () => abort.abort()
  }, [wantBoards, host.briefs, t])

  if (kind === null) return <p className="kc-an-text is-note">{t`没有连接提供能事后核的 A 股数据集，写不了条件。`}</p>

  const dataset = kind === 'table' ? otherDataset : DATASETS[kind]
  const spec = host.briefs.specOf(dataset)
  const specField = (name: string) => spec?.fields.find((field) => field.name === name) ?? null
  // 字段：三类按上面的表（数据源没有的列不列）；其他表列数值列。
  const fieldOptions: readonly (readonly [string, string])[] =
    kind === 'table'
      ? (spec?.fields ?? [])
          .filter((field) => field.type === 'number' && field.role !== 'key')
          .map((field) => [field.name, fieldName(i18n, field.name, field.label)] as const)
      : FIELDS[kind].filter(([name]) => specField(name)).map(([name, label]) => [name, i18n._(label)] as const)
  const fieldId = fieldOptions.find(([name]) => name === chosenField)?.[0] ?? fieldOptions[0]?.[0] ?? null
  const field: DatasetField | null = fieldId ? specField(fieldId) : null
  const fieldLabel = fieldOptions.find(([name]) => name === fieldId)?.[1] ?? ''
  const percent = field?.unit === '%'
  const amount = field?.unit === 'CNY'
  const board = boards.state === 'ready' ? (boards.boards.find((item) => item.id === boardId) ?? null) : null
  const typeName = (type: Board['type']) => (type === 'concept' ? t`概念` : t`行业`)
  const indexName = i18n._(INDICES.find(([symbol]) => symbol === indexSymbol)?.[1] ?? INDICES[0][1])
  const words: Record<Compare, string> = {
    '>=': t`不低于`,
    '>': t`高于`,
    '<=': t`不高于`,
    '<': t`低于`,
    '==': t`等于`,
    '!=': t`不等于`,
  }
  const unitWord =
    fieldId === 'rank'
      ? t`名`
      : fieldId === 'last' || fieldId === 'price'
        ? t`点`
        : ['rising', 'members', 'falling', 'unchanged', 'limitUp', 'limitDown'].includes(fieldId ?? '')
          ? t`家`
          : undefined
  /** 存的阈值：金额按亿填、存元；别的照填的存。 */
  const threshold = amount ? value * YI : value

  // 那句话：排名用符号（「涨幅排名 ≤ 10」，「不高于第 10」读着拗口）；别的用比较词。
  const compareText = fieldId === 'rank' ? ` ${SYMBOLS[op]} ` : words[op]
  const slot = '{n}'
  const subjectText =
    kind === 'index'
      ? indexName
      : kind === 'board'
        ? board
          ? t`${board.name}（${typeName(board.type)}）`
          : ''
        : kind === 'breadth'
          ? t`全市场`
          : key.replace(/[{}]/g, '').trim()
            ? t`${datasetName(i18n, dataset, spec?.name)}里 ${key.replace(/[{}]/g, '').trim()} 的`
            : t`${datasetName(i18n, dataset, spec?.name)}的`
  const text = `${subjectText}${fieldLabel}${compareText}${fieldId === 'rank' ? slot : ` ${slot}`}`
  const ready = field !== null && (kind !== 'board' || board !== null)
  const preview = ready
    ? text.replace(slot, checkValueText(threshold, { percent, unit: field?.unit }))
    : kind === 'board'
      ? t`先选一个板块`
      : ''

  const write = () => {
    if (!field || !ready) return
    const row =
      kind === 'index'
        ? indexSymbol
        : kind === 'board'
          ? (board?.code ?? '')
          : kind === 'breadth'
            ? ''
            : key.replace(/[{}]/g, '').trim()
    const result = host.briefs.act({
      type: 'writeCheck',
      writtenOn: date,
      target,
      dataset,
      ...(kind === 'board' && board ? { params: { type: board.type } } : {}),
      key: row || null,
      column: field.name,
      op,
      value: threshold,
      text,
    })
    if (result.ok) onDone()
    else setProblems(result.problems)
  }

  const boardOptions: SearchOption[] =
    boards.state === 'ready'
      ? boards.boards.map((item) => ({
          id: item.id,
          text: item.name,
          // 同名的板块概念、行业各有一个时，收起后也分得清选的是哪一个。
          selectedText: t`${item.name}（${typeName(item.type)}）`,
          description: `${typeName(item.type)} · ${item.code}`,
          keywords: [item.code],
          group: typeName(item.type),
        }))
      : []
  const kindNames: Record<Kind, string> = { index: t`指数`, board: t`板块`, breadth: t`涨跌分布`, table: t`其他表` }

  return (
    <div className="kc-check-form" role="group" aria-label={t`手写一条明日验证`}>
      <Segmented
        size="sm"
        label={t`判什么`}
        value={kind}
        options={kinds.map((item) => [item, kindNames[item]] as const)}
        onValue={(item) => {
          setKind(item as Kind)
          setField(null)
          setProblems([])
        }}
      />
      <div className="kc-check-form-row">
        {kind === 'index' && (
          <Select
            label={t`指数`}
            value={indexSymbol}
            options={INDICES.map(([symbol, name]) => [symbol, i18n._(name)] as const)}
            onValue={setIndex}
          />
        )}
        {kind === 'board' &&
          (boards.state === 'ready' ? (
            <SearchSelect
              label={t`板块`}
              value={boardId}
              options={boardOptions}
              onValue={setBoard}
              placeholder={t`搜板块名或代码`}
              searchPlaceholder={t`板块名或代码，如 半导体、pt01801081`}
              empty={t`没有这个板块`}
              width={200}
            />
          ) : boards.state === 'loading' ? (
            <span className="kc-an-text is-note">{t`在取板块榜…`}</span>
          ) : (
            <span className="kc-an-cite-problem" role="alert">{t`板块榜取不到：${boards.reason}`}</span>
          ))}
        {kind === 'table' && (
          <>
            <Select
              label={t`数据集`}
              value={otherDataset}
              options={OTHER.filter(provided).map(
                (id) => [id, datasetName(i18n, id, host.briefs.specOf(id)?.name)] as const,
              )}
              onValue={(id) => {
                setOtherDataset(id)
                setField(null)
              }}
            />
            <TextInput
              size="sm"
              aria-label={t`行`}
              placeholder={t`行（键）；那天只有一行时不填`}
              value={key}
              onChange={(event) => setKey(event.target.value)}
            />
          </>
        )}
        <Select label={t`字段`} value={fieldId} options={fieldOptions} onValue={setField} />
      </div>
      <div className="kc-check-form-row">
        <Select
          label={t`比较`}
          value={op}
          width={96}
          options={OPS.map((item) => [item, `${SYMBOLS[item]} ${words[item]}`] as const)}
          onValue={(item) => setOp(item as Compare)}
        />
        <NumberInput
          size="sm"
          label={t`阈值`}
          width={112}
          value={value}
          step={percent ? 0.1 : 1}
          unit={percent ? '%' : amount ? t`亿` : unitWord}
          onValue={setValue}
        />
        <span className="kc-check-form-caption">
          <span className="kc-an-text is-note">{t`判哪天`}</span>
          <DateTimeInput size="sm" label={t`目标交易日`} date={target} onDate={setTarget} />
        </span>
      </div>
      <p className="kc-check-form-preview" aria-live="polite">
        {ready ? (
          <>
            <span className="kc-an-text is-note">{t`将写下`}</span>{' '}
            <span className="kc-an-text is-body">{preview}</span>{' '}
            <span className="kc-an-text is-note">{t`· ${target} 收盘定稿（15:05）后判`}</span>
          </>
        ) : (
          <span className="kc-an-text is-note">{preview}</span>
        )}
      </p>
      <div className="kc-check-form-row">
        <Button size="sm" variant="primary" disabled={!ready} onClick={write}>
          {t`写下`}
        </Button>
        <Button size="sm" onClick={onDone}>
          {t`取消`}
        </Button>
        <span className="kc-an-text is-note">{t`写下即生效；开盘（09:15）后才写的照判、不计战绩。`}</span>
      </div>
      {problems.length > 0 && (
        <p className="kc-an-cite-problem" role="alert">
          {problems
            .map((problem) => renderProblem(problem, i18n))
            .join(t({ message: '；', context: '原因之间的分隔符' }))}
        </p>
      )}
    </div>
  )
}
