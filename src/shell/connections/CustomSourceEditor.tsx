// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useRef, useState, type ChangeEvent } from 'react'
import {
  columnLabel,
  configuredDatasets,
  configuredTables,
  datasetParamKeys,
  describeProblem,
  formatCell,
  isNumericColumn,
  previewParams,
  tableParamKeys,
  type CustomFailure,
  type ImportPreview as Incoming,
  type CustomPreview,
  type CustomSourcesClient,
  type CustomSourceSummary,
} from '../../connections/sources/custom-sources'
import { Button } from '../../ui/Button'
import type { SourceProbeClient } from '../../connections/sources/source-probe'
import { CapabilityTable } from './CapabilityTable'
import { CleaningCard } from './CleaningCard'
import { SourceProbePane } from './SourceProbePane'
import { CustomVenues } from './CustomVenues'
import { ImportPreview } from './ImportPreview'
import { identifyFile } from '../../workspace/backup/import-identify'
import { identifyFailureText } from '../settings/backup-texts'
import { Select } from '../../ui/Select'
import { inputClass } from '../../ui/TextInput'
import { TextInput } from '../../ui/TextInput'

// 按配置接的数据源（#450）的编辑器：粘贴或导入一份 YAML 配置，挑一个标准数据集或自定义扩展表（#3034）「试取一次」看映射出来的前几行，再保存。
// 扩展表的试取另有「清洗了什么」（CleaningCard）：每类原因几行、点开看前几条原样。
// 照 tick-stock-panel 的「数据源配置」页（贴配置 → 测试 → 保存，2026-10-23 读自其 README 与配置示例）；校验在本机服务做，
// 这里只把服务给的问题逐条写出来。token 只在这个输入框里：试取时随请求带过去、保存时经一次 PUT 交给服务，之后不再显示。

type Outcome = { kind: 'preview'; preview: CustomPreview } | { kind: 'failure'; failure: CustomFailure } | null

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/yaml' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

const PARAM_HINTS: Record<string, string> = {
  date: 'YYYY-MM-DD',
  symbol: '600519.XSHG',
  venue: 'XSHG',
  startDate: 'YYYY-MM-DD',
  endDate: 'YYYY-MM-DD',
}

/** 选项的值：标准数据集用编号，扩展表加前缀（表名跟数据集编号不会撞，但分开写清楚）。 */
const TABLE_OPTION = 'table:'

/** 试取的目标：一个标准数据集，或一张扩展表。 */
type Target = { kind: 'dataset'; id: string; keys: string[] } | { kind: 'table'; key: string; keys: string[] }

export function CustomSourceEditor({
  client,
  editing,
  onSaved,
  onChanged,
  onCancel,
  probe,
}: {
  client: CustomSourcesClient
  /** 改哪一个；新加是 null。 */
  editing: CustomSourceSummary | null
  onSaved: (saved: CustomSourceSummary) => void
  /** 改的时候清了 token：清单里这一项变了，编辑器还开着。 */
  onChanged?: (changed: CustomSourceSummary) => void
  onCancel: () => void
  /** 「重新检测」（#2784）的客户端（按配置接的数据源那一族）；不给就不显示检测。 */
  probe?: SourceProbeClient
}) {
  const { t } = useLingui()
  const [text, setText] = useState(editing?.text ?? '')
  const [chosen, setChosen] = useState<string | null>(null)
  const [params, setParams] = useState<Record<string, string>>({})
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome>(null)
  // 新加时选了文件：先预览（#2377），载入前不动文本框。
  const [incoming, setIncoming] = useState<{ text: string; preview: Incoming } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  // 选项跟着配置原文走：选过的还在配置里就用它，不在了（或还没选）用配置里的第一个。标准数据集在前，扩展表在后。
  const datasets = configuredDatasets(text)
  const tables = configuredTables(text)
  const targets: (Target & { value: string; label: string })[] = [
    ...datasets.map((item) => ({
      kind: 'dataset' as const,
      id: item.id,
      keys: datasetParamKeys(item),
      value: item.id,
      label: `${item.id} · ${item.name}`,
    })),
    ...tables.map((item) => ({
      kind: 'table' as const,
      key: item.key,
      keys: tableParamKeys(item),
      value: `${TABLE_OPTION}${item.key}`,
      label: item.name ? t`扩展表 ${item.key} · ${item.name}` : t`扩展表 ${item.key}`,
    })),
  ]
  const target = targets.find((item) => item.value === chosen) ?? targets[0]
  // 只接记录型 schema 的源（没有 datasets、tables 段）没有表格可试取：保存时服务做一致性检查，结果写在下面。
  const previewable = target !== undefined
  const selected = target?.value ?? ''
  const keys = target?.keys ?? []
  const needsToken = editing === null || editing.auth !== 'none'

  /** 试取一次的请求：标准数据集带编号，扩展表带表名。 */
  const previewInput = () => {
    const values = previewParams(Object.fromEntries(keys.map((key) => [key, params[key] ?? ''])))
    const base = { text, params: values, ...(token === '' ? {} : { token }) }
    return target?.kind === 'table' ? { ...base, table: target.key } : { ...base, dataset: target?.id ?? '' }
  }

  const tryOnce = async () => {
    setBusy(true)
    setOutcome(null)
    const result = await client.preview(previewInput())
    setBusy(false)
    setOutcome(result.ok ? { kind: 'preview', preview: result.value } : { kind: 'failure', failure: result })
  }

  // 保存 = 试取一次 + 存 + 连上（#1648，同 #1671 的「保存即连接」）：试取不过就不存，原因写在表单里。
  const save = async () => {
    setBusy(true)
    setOutcome(null)
    if (previewable) {
      const tried = await client.preview(previewInput())
      if (!tried.ok) {
        setBusy(false)
        setOutcome({ kind: 'failure', failure: tried })
        return
      }
    }
    const given = token === '' ? undefined : token
    const saved = editing ? await client.update(editing.id, text, given) : await client.create(text, given)
    if (!saved.ok) {
      setBusy(false)
      setOutcome({ kind: 'failure', failure: saved })
      return
    }
    if (token !== '' && saved.value.auth !== 'none') {
      const stored = await client.saveToken(saved.value.id, token)
      if (!stored.ok) {
        setBusy(false)
        setOutcome({ kind: 'failure', failure: stored })
        return
      }
    }
    setBusy(false)
    onSaved({ ...saved.value, tokenStored: saved.value.tokenStored || (token !== '' && saved.value.auth !== 'none') })
  }

  const clearToken = async (target: CustomSourceSummary) => {
    setBusy(true)
    const result = await client.clearToken(target.id)
    setBusy(false)
    if (result.ok) onChanged?.({ ...target, tokenStored: false })
    else setOutcome({ kind: 'failure', failure: result })
  }

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    // 认文件跟导入中心同一套（#2925）：备份包、工作区文件不当配置读，说清该去哪导。
    const identified = await identifyFile(file.name, new Uint8Array(await file.arrayBuffer()))
    if (!identified.ok || identified.kind !== 'source') {
      const message = !identified.ok
        ? identifyFailureText(identified.reason, identified.version)
        : t`这不是数据源配置，到「设置 › 导入与备份」导入`
      setOutcome({ kind: 'failure', failure: { ok: false, error: 'invalid', message } })
      return
    }
    const content = (identified.categories[0]?.status === 'ok' ? identified.categories[0].items[0] : null) as {
      text: string
    } | null
    if (!content) return
    if (editing !== null) return setText(content.text)
    await previewIncoming(content.text)
  }

  // 预览不过（配置有问题）也把原文放进文本框：用户要的是改，不是被挡在外面。
  const previewIncoming = async (content: string, id?: string) => {
    setBusy(true)
    setOutcome(null)
    const result = await client.importPreview(id === undefined ? { text: content } : { text: content, id })
    setBusy(false)
    if (result.ok) {
      setIncoming({ text: content, preview: result.value })
      return
    }
    if (id === undefined) {
      setIncoming(null)
      setText(content)
    }
    setOutcome({ kind: 'failure', failure: result })
  }

  return (
    <section className="kc-custom-editor" aria-label={editing ? t`改数据源 ${editing.name}` : t`添加自定义数据源`}>
      <div className="kc-custom-editor-head">
        <label htmlFor="custom-source-config">{t`配置（YAML）`}</label>
        <Button size="sm" disabled={busy} onClick={() => fileInput.current?.click()}>
          {t`从文件导入`}
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept=".yaml,.yml,text/yaml"
          hidden
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => void importFile(event)}
        />
      </div>
      <textarea
        id="custom-source-config"
        className={inputClass({ multiline: true, className: 'kc-custom-config' })}
        spellCheck={false}
        value={text}
        placeholder={t`粘贴数据源的配置：id、name、venue、auth，datasets 下每个标准数据集、tables 下每张自定义扩展表、records 下每个行情 schema（history 或 file）的 url、field_map、formats`}
        disabled={busy}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="kc-custom-fields">
        <label htmlFor="custom-source-token">{t`Token（可选）`}</label>
        <TextInput
          id="custom-source-token"
          type="password"
          size="sm"
          autoComplete="off"
          spellCheck={false}
          value={token}
          disabled={busy || !needsToken}
          placeholder={editing?.tokenStored ? t`已保存一份（不再显示），填了就换掉` : ''}
          onChange={(event) => setToken(event.target.value)}
        />
        {previewable && (
          <>
            <span className="kc-custom-label">{t`试取的数据集`}</span>
            <Select
              value={selected}
              label={t`试取的数据集`}
              options={targets.map((item) => [item.value, item.label] as const)}
              onValue={(next) => {
                setChosen(next)
                setOutcome(null)
              }}
            />
          </>
        )}
        {keys.map((key) => (
          <ParamInput
            key={`${selected}.${key}`}
            name={key}
            value={params[key] ?? ''}
            disabled={busy}
            onChange={(value) => setParams((current) => ({ ...current, [key]: value }))}
          />
        ))}
      </div>
      <div className="kc-custom-actions">
        {previewable && (
          <Button size="sm" disabled={busy || text.trim() === ''} onClick={() => void tryOnce()}>
            {t`试取一次`}
          </Button>
        )}
        <Button variant="primary" size="sm" disabled={busy || text.trim() === ''} onClick={() => void save()}>
          {t`保存`}
        </Button>
        <Button size="sm" disabled={busy} onClick={onCancel}>
          {t`取消`}
        </Button>
        {editing && (
          <Button size="sm" disabled={busy} onClick={() => download(`${editing.id}.yaml`, editing.text)}>
            {t`导出配置`}
          </Button>
        )}
        {editing?.tokenStored && (
          <Button size="sm" disabled={busy} onClick={() => void clearToken(editing)}>
            {t`清 token`}
          </Button>
        )}
        {busy && <span className="k-help">{t`正在问本机服务…`}</span>}
      </div>
      {incoming && (
        <ImportPreview
          preview={incoming.preview}
          busy={busy}
          onRename={(id) => void previewIncoming(incoming.text, id)}
          onLoad={() => {
            setText(incoming.preview.text)
            setIncoming(null)
          }}
          onDismiss={() => setIncoming(null)}
        />
      )}
      {outcome?.kind === 'failure' && <FailureNote failure={outcome.failure} />}
      {outcome?.kind === 'preview' && <PreviewTable preview={outcome.preview} />}
      {editing && (editing.schemas?.length ?? 0) > 0 && <CapabilityTable source={editing} />}
      {editing && probe && editing.datasets.length > 0 && <SourceProbePane client={probe} source={editing.id} />}
      <CustomVenues client={client} />
    </section>
  )
}

function ParamInput({
  name,
  value,
  disabled,
  onChange,
}: {
  name: string
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const id = `custom-source-param-${name}`
  return (
    <>
      <label htmlFor={id}>{name}</label>
      <TextInput
        id={id}
        size="sm"
        spellCheck={false}
        value={value}
        placeholder={PARAM_HINTS[name] ?? ''}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </>
  )
}

function FailureNote({ failure }: { failure: CustomFailure }) {
  const { t } = useLingui()
  if (failure.error === 'invalid_config')
    return (
      <div className="kc-custom-problems" role="alert">
        <b>{t`配置有 ${failure.problems.length} 处要改`}</b>
        <ul>
          {failure.problems.map((problem, index) => (
            <li key={index}>{describeProblem(problem)}</li>
          ))}
        </ul>
      </div>
    )
  const head =
    failure.error === 'source_error'
      ? t`上游没取到`
      : failure.error === 'exists'
        ? t`已经有这个 id 的数据源，要改请在列表里点「改」`
        : failure.error === 'network'
          ? t`连不上本机服务`
          : failure.error === 'unauthorized'
            ? t`本机服务不认这个界面（服务重启过？）`
            : t`没办成`
  return (
    <p className="kc-okx-note is-error" role="alert">
      {t`${head}：${failure.message}`}
    </p>
  )
}

function PreviewTable({ preview }: { preview: CustomPreview }) {
  const { t } = useLingui()
  const table = preview.table
  const dropped = table ? table.cleaning.input - table.cleaning.output : 0
  // 三种结果写清楚：取到了有行；上游回了 0 行；上游有行但清洗后一行也没剩（原因在下面的清洗卡里）。
  const head = table
    ? preview.total === 0
      ? table.cleaning.input === 0
        ? t`${table.name}：上游回了 0 行（接口这时没有数据，或参数不对）`
        : t`${table.name}：上游给了 ${table.cleaning.input} 行，清洗后一行也没剩，原因见下面「清洗了什么」`
      : preview.rows.length === preview.total
        ? t`${table.name}：清洗后 ${preview.total} 行，全在下面`
        : t`${table.name}：清洗后 ${preview.total} 行，下面是前 ${preview.rows.length} 行`
    : preview.total === 0
      ? t`上游回了 0 行（接口这时没有数据，或参数不对）`
      : t`取到 ${preview.total} 行，下面是前 ${preview.rows.length} 行（已换成标准列）`
  return (
    <div className="kc-custom-preview">
      <p className={`kc-okx-note ${preview.total === 0 ? 'is-warn' : 'is-ok'}`} role="status">
        {head}
        {table && <code className="kc-custom-preview-id">{table.dataset}</code>}
      </p>
      {/* 服务的 incomplete 是给 Agent 与分析组件的原话（中文）；这里按清洗统计用界面的语言写，原因在下面的清洗卡里。 */}
      {table?.incomplete && dropped > 0 && (
        <p className="kc-custom-incomplete">{t`这张表不全：清洗时丢了 ${dropped} 行，原因见下面「清洗了什么」`}</p>
      )}
      {preview.rows.length > 0 && (
        <div className="kc-custom-preview-scroll">
          <table aria-label={t`试取结果`}>
            <thead>
              <tr>
                {preview.columns.map((column) => (
                  <th key={column.name} scope="col" className={isNumericColumn(column) ? 'is-num' : undefined}>
                    {columnLabel(column)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((row, index) => (
                <tr key={index}>
                  {preview.columns.map((column) => (
                    <td key={column.name} className={isNumericColumn(column) ? 'is-num' : undefined}>
                      {formatCell(column, row[column.name])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {/* 上游一行都没给时没有可洗的，不出清洗卡（上面那句已经写了 0 行）。 */}
      {table && table.cleaning.input > 0 && <CleaningCard stats={table.cleaning} />}
    </div>
  )
}
