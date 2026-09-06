'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useForm } from '@tanstack/react-form'
import { VbtClientError, type VbtFactor, type VbtStrategy } from '@/lib/vbt-client'
import {
  type EditableFactor,
  type EditableStrategy,
  useArchiveVbtFactorMutation,
  useArchiveVbtStrategyMutation,
  useSaveVbtFactorMutation,
  useSaveVbtStrategyMutation,
  useVbtFactorsQuery,
  useVbtStrategiesQuery,
} from './use-vbt-registry'

type Mode = 'factors' | 'strategies'

function describeError(error: unknown): string {
  if (error instanceof VbtClientError) {
    switch (error.cause_kind) {
      case 'timeout':
        return 'registry 服务响应超时'
      case 'network':
        return 'registry 服务不可达（网络错误）'
      case 'http':
        return `registry 服务返回错误（HTTP ${error.status ?? '未知'}）`
      case 'parse':
        return 'registry 服务响应解析失败'
    }
  }
  return error instanceof Error ? error.message : 'registry 服务不可用'
}

function tryParseJsonArray(text: string): { ok: true; value: unknown[] } | { ok: false; error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'JSON 解析失败' }
  }
  if (!Array.isArray(parsed)) return { ok: false, error: '必须是 JSON 数组' }
  return { ok: true, value: parsed }
}

function tryParseJsonObject(text: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'JSON 解析失败' }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: '必须是 JSON 对象' }
  }
  return { ok: true, value: parsed as Record<string, unknown> }
}

function validateJsonArrayField(value: string): string | undefined {
  const result = tryParseJsonArray(value)
  return result.ok ? undefined : `JSON 无效：${result.error}`
}

function validateJsonObjectField(value: string): string | undefined {
  const result = tryParseJsonObject(value)
  return result.ok ? undefined : `JSON 无效：${result.error}`
}

function requiredField(label: string) {
  return (value: string) => (value.trim() ? undefined : `${label}不能为空`)
}

function FieldError({ errors }: { errors: unknown[] }) {
  if (errors.length === 0) return null
  return <em className="registry-field-error" role="alert">{errors.join('，')}</em>
}

function SourceBadge({ item }: { item: VbtFactor | VbtStrategy }) {
  return (
    <span className="registry-source">
      {item.provenance} · v{item.version} · {item.status}
    </span>
  )
}

type FactorFormValues = {
  id: string
  name: string
  category: string
  description: string
  expression: string
  inputsText: string
  direction: EditableFactor['direction']
  normalization: string
  status: EditableFactor['status']
  provenance: EditableFactor['provenance']
  paramsText: string
}

function factorToFormValues(factor: EditableFactor): FactorFormValues {
  return {
    id: factor.id,
    name: factor.name,
    category: factor.category,
    description: factor.description ?? '',
    expression: factor.expression,
    inputsText: factor.inputs.join(', '),
    direction: factor.direction,
    normalization: factor.normalization,
    status: factor.status,
    provenance: factor.provenance,
    paramsText: JSON.stringify(factor.params, null, 2),
  }
}

const emptyFactorValues: FactorFormValues = factorToFormValues({
  id: '',
  name: '',
  category: 'trend',
  description: '',
  expression: 'sma(close, window)',
  inputs: ['close'],
  params: [{ name: 'window', type: 'int', default: 20, min: 2, max: 500 }],
  direction: 'higher_is_better',
  normalization: 'none',
  status: 'draft',
  provenance: 'user',
})

function FactorForm({
  defaultValues,
  isEditing,
  isSaving,
  isArchiving,
  onSubmit,
  onArchive,
}: {
  defaultValues: FactorFormValues
  isEditing: boolean
  isSaving: boolean
  isArchiving: boolean
  onSubmit: (payload: EditableFactor) => void
  onArchive?: () => void
}) {
  const form = useForm({
    defaultValues,
    onSubmit: ({ value }) => {
      const params = tryParseJsonArray(value.paramsText)
      if (!params.ok) return
      onSubmit({
        id: value.id,
        name: value.name,
        category: value.category,
        description: value.description,
        expression: value.expression,
        inputs: value.inputsText.split(',').map((item) => item.trim()).filter(Boolean),
        direction: value.direction,
        normalization: value.normalization,
        status: value.status,
        provenance: value.provenance,
        params: params.value as EditableFactor['params'],
      })
    },
  })

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <div className="registry-fields">
        <form.Field name="id" validators={{ onChange: ({ value }) => requiredField('ID')(value) }}>
          {(field) => (
            <label>
              ID
              <input
                value={field.state.value}
                disabled={isEditing}
                onChange={(event) => field.handleChange(event.target.value)}
                onBlur={field.handleBlur}
              />
              <FieldError errors={field.state.meta.errors} />
            </label>
          )}
        </form.Field>
        <form.Field name="name" validators={{ onChange: ({ value }) => requiredField('名称')(value) }}>
          {(field) => (
            <label>
              名称
              <input value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
              <FieldError errors={field.state.meta.errors} />
            </label>
          )}
        </form.Field>
        <form.Field name="category">
          {(field) => (
            <label>
              分类
              <input value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
            </label>
          )}
        </form.Field>
        <form.Field name="inputsText">
          {(field) => (
            <label>
              输入字段
              <input value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
            </label>
          )}
        </form.Field>
        <form.Field name="description">
          {(field) => (
            <label className="registry-wide">
              说明
              <textarea value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
            </label>
          )}
        </form.Field>
        <form.Field name="expression" validators={{ onChange: ({ value }) => requiredField('安全表达式')(value) }}>
          {(field) => (
            <label className="registry-wide">
              安全表达式
              <textarea value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
              <FieldError errors={field.state.meta.errors} />
            </label>
          )}
        </form.Field>
        <form.Field name="direction">
          {(field) => (
            <label>
              方向
              <select value={field.state.value} onChange={(event) => field.handleChange(event.target.value as FactorFormValues['direction'])}>
                <option value="higher_is_better">越高越好</option>
                <option value="lower_is_better">越低越好</option>
                <option value="neutral">中性</option>
              </select>
            </label>
          )}
        </form.Field>
        <form.Field name="normalization">
          {(field) => (
            <label>
              标准化
              <input value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
            </label>
          )}
        </form.Field>
        <form.Field name="status">
          {(field) => (
            <label>
              状态
              <select value={field.state.value} onChange={(event) => field.handleChange(event.target.value as FactorFormValues['status'])}>
                <option value="draft">草稿</option>
                <option value="active">启用</option>
                <option value="archived">归档</option>
              </select>
            </label>
          )}
        </form.Field>
      </div>
      <form.Field name="paramsText" validators={{ onChange: ({ value }) => validateJsonArrayField(value) }}>
        {(field) => (
          <label className="registry-json">
            参数 JSON
            <textarea value={field.state.value} spellCheck={false} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
            <FieldError errors={field.state.meta.errors} />
          </label>
        )}
      </form.Field>
      <div className="registry-editor-actions">
        <form.Subscribe selector={(state) => state.canSubmit}>
          {(canSubmit) => (
            <button type="submit" className="primary" disabled={!canSubmit || isSaving}>
              {isSaving ? '保存中…' : '保存版本'}
            </button>
          )}
        </form.Subscribe>
        {onArchive && (
          <button type="button" className="danger" onClick={onArchive} disabled={isArchiving}>
            {isArchiving ? '归档中…' : '归档'}
          </button>
        )}
      </div>
      <p className="registry-help">可用 primitive：sma、ema、rsi、roc、atr、zscore、bb_upper、cross_above、cross_below。表达式经过 AST 白名单校验。</p>
    </form>
  )
}

type StrategyFormValues = {
  id: string
  name: string
  description: string
  factorIdsText: string
  entryExpression: string
  exitExpression: string
  status: EditableStrategy['status']
  provenance: EditableStrategy['provenance']
  paramsText: string
  weightsText: string
}

function strategyToFormValues(strategy: EditableStrategy): StrategyFormValues {
  return {
    id: strategy.id,
    name: strategy.name,
    description: strategy.description ?? '',
    factorIdsText: strategy.factor_ids.join(', '),
    entryExpression: strategy.entry_expression,
    exitExpression: strategy.exit_expression,
    status: strategy.status,
    provenance: strategy.provenance,
    paramsText: JSON.stringify(strategy.params, null, 2),
    weightsText: JSON.stringify(strategy.weights ?? {}, null, 2),
  }
}

const emptyStrategyValues: StrategyFormValues = strategyToFormValues({
  id: '',
  name: '',
  description: '',
  factor_ids: [],
  weights: {},
  params: [],
  entry_expression: 'score > 0.5',
  exit_expression: 'score < 0',
  status: 'draft',
  provenance: 'user',
})

function StrategyForm({
  defaultValues,
  isEditing,
  isSaving,
  isArchiving,
  activeFactors,
  onSubmit,
  onArchive,
}: {
  defaultValues: StrategyFormValues
  isEditing: boolean
  isSaving: boolean
  isArchiving: boolean
  activeFactors: VbtFactor[]
  onSubmit: (payload: EditableStrategy) => void
  onArchive?: () => void
}) {
  const form = useForm({
    defaultValues,
    onSubmit: ({ value }) => {
      const params = tryParseJsonArray(value.paramsText)
      const weights = tryParseJsonObject(value.weightsText)
      if (!params.ok || !weights.ok) return
      onSubmit({
        id: value.id,
        name: value.name,
        description: value.description,
        factor_ids: value.factorIdsText.split(',').map((item) => item.trim()).filter(Boolean),
        entry_expression: value.entryExpression,
        exit_expression: value.exitExpression,
        status: value.status,
        provenance: value.provenance,
        params: params.value as EditableStrategy['params'],
        weights: weights.value as EditableStrategy['weights'],
      })
    },
  })

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <div className="registry-fields">
        <form.Field name="id" validators={{ onChange: ({ value }) => requiredField('ID')(value) }}>
          {(field) => (
            <label>
              ID
              <input
                value={field.state.value}
                disabled={isEditing}
                onChange={(event) => field.handleChange(event.target.value)}
                onBlur={field.handleBlur}
              />
              <FieldError errors={field.state.meta.errors} />
            </label>
          )}
        </form.Field>
        <form.Field name="name" validators={{ onChange: ({ value }) => requiredField('名称')(value) }}>
          {(field) => (
            <label>
              名称
              <input value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
              <FieldError errors={field.state.meta.errors} />
            </label>
          )}
        </form.Field>
        <form.Field name="description">
          {(field) => (
            <label className="registry-wide">
              说明
              <textarea value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
            </label>
          )}
        </form.Field>
        <form.Field name="factorIdsText">
          {(field) => (
            <label className="registry-wide">
              因子 IDs
              <input
                list="factor-options"
                value={field.state.value}
                placeholder="ema_slope, rsi"
                onChange={(event) => field.handleChange(event.target.value)}
                onBlur={field.handleBlur}
              />
              <datalist id="factor-options">
                {activeFactors.map((item) => (
                  <option key={item.id} value={item.id} />
                ))}
              </datalist>
            </label>
          )}
        </form.Field>
        <form.Field name="entryExpression" validators={{ onChange: ({ value }) => requiredField('入场表达式')(value) }}>
          {(field) => (
            <label className="registry-wide">
              入场表达式
              <textarea value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
              <FieldError errors={field.state.meta.errors} />
            </label>
          )}
        </form.Field>
        <form.Field name="exitExpression" validators={{ onChange: ({ value }) => requiredField('出场表达式')(value) }}>
          {(field) => (
            <label className="registry-wide">
              出场表达式
              <textarea value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
              <FieldError errors={field.state.meta.errors} />
            </label>
          )}
        </form.Field>
        <form.Field name="status">
          {(field) => (
            <label>
              状态
              <select value={field.state.value} onChange={(event) => field.handleChange(event.target.value as StrategyFormValues['status'])}>
                <option value="draft">草稿</option>
                <option value="active">启用</option>
                <option value="archived">归档</option>
              </select>
            </label>
          )}
        </form.Field>
      </div>
      <form.Field name="paramsText" validators={{ onChange: ({ value }) => validateJsonArrayField(value) }}>
        {(field) => (
          <label className="registry-json">
            参数 JSON
            <textarea value={field.state.value} spellCheck={false} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
            <FieldError errors={field.state.meta.errors} />
          </label>
        )}
      </form.Field>
      <form.Field name="weightsText" validators={{ onChange: ({ value }) => validateJsonObjectField(value) }}>
        {(field) => (
          <label className="registry-json">
            权重 JSON
            <textarea value={field.state.value} spellCheck={false} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
            <FieldError errors={field.state.meta.errors} />
          </label>
        )}
      </form.Field>
      <div className="registry-editor-actions">
        <form.Subscribe selector={(state) => state.canSubmit}>
          {(canSubmit) => (
            <button type="submit" className="primary" disabled={!canSubmit || isSaving}>
              {isSaving ? '保存中…' : '保存版本'}
            </button>
          )}
        </form.Subscribe>
        {onArchive && (
          <button type="button" className="danger" onClick={onArchive} disabled={isArchiving}>
            {isArchiving ? '归档中…' : '归档'}
          </button>
        )}
      </div>
      <p className="registry-help">可用 primitive：sma、ema、rsi、roc、atr、zscore、bb_upper、cross_above、cross_below。表达式经过 AST 白名单校验。</p>
    </form>
  )
}

export function RegistryManager() {
  const router = useRouter()
  const [mode, setMode] = useState<Mode>('factors')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [message, setMessage] = useState('')

  const factorsQuery = useVbtFactorsQuery()
  const strategiesQuery = useVbtStrategiesQuery()
  const saveFactor = useSaveVbtFactorMutation()
  const saveStrategy = useSaveVbtStrategyMutation()
  const archiveFactor = useArchiveVbtFactorMutation()
  const archiveStrategy = useArchiveVbtStrategyMutation()

  const factors = useMemo(() => factorsQuery.data ?? [], [factorsQuery.data])
  const strategies = useMemo(() => strategiesQuery.data ?? [], [strategiesQuery.data])
  const activeFactors = useMemo(() => factors.filter((item) => item.status !== 'archived'), [factors])
  const items = mode === 'factors' ? factors : strategies

  const activeQuery = mode === 'factors' ? factorsQuery : strategiesQuery
  const isFetching = factorsQuery.isFetching || strategiesQuery.isFetching

  function refresh() {
    void factorsQuery.refetch()
    void strategiesQuery.refetch()
  }

  function selectItem(id: string) {
    setSelectedId(id)
    setMessage('')
  }

  function startNew() {
    setSelectedId(null)
    setMessage('新建草稿')
  }

  const selectedFactor = mode === 'factors' ? factors.find((item) => item.id === selectedId) ?? null : null
  const selectedStrategy = mode === 'strategies' ? strategies.find((item) => item.id === selectedId) ?? null : null
  const formKey = `${mode}-${selectedId ?? 'new'}`

  return (
    <main className="registry-page">
      <header className="registry-header">
        <div>
          <p className="registry-kicker">QUANT · REGISTRY</p>
          <h1>因子与策略管理</h1>
          <p>配置是数据，回测消费版本快照；不执行任意 Python。</p>
        </div>
        <div className="registry-actions">
          <button type="button" onClick={refresh} disabled={isFetching}>
            {isFetching ? '刷新中…' : '刷新'}
          </button>
          <button type="button" onClick={() => router.push('/lab')}>返回回测</button>
        </div>
      </header>

      <div className="registry-tabs" role="tablist" aria-label="registry 类型">
        <button type="button" role="tab" aria-selected={mode === 'factors'} onClick={() => { setMode('factors'); startNew() }}>因子库 · {activeFactors.length}</button>
        <button type="button" role="tab" aria-selected={mode === 'strategies'} onClick={() => { setMode('strategies'); startNew() }}>策略库 · {strategies.length}</button>
      </div>

      <div className="registry-layout">
        <section className="registry-list" aria-label="定义列表">
          <div className="registry-list-head"><strong>{mode === 'factors' ? 'Factors' : 'Strategies'}</strong><button type="button" onClick={startNew}>新建</button></div>
          {activeQuery.isPending ? (
            <p className="registry-muted">加载中…</p>
          ) : activeQuery.isError ? (
            <p className="registry-muted" role="alert">{describeError(activeQuery.error)}</p>
          ) : (
            items.map((item) => (
              <button type="button" className={`registry-item ${selectedId === item.id ? 'selected' : ''}`} key={item.id} onClick={() => selectItem(item.id)}>
                <strong>{item.name}</strong><code>{item.id}</code><SourceBadge item={item} />
              </button>
            ))
          )}
        </section>

        <section className="registry-editor" aria-label="定义编辑器">
          <div className="registry-editor-head"><h2>{selectedId ? `编辑 ${selectedId}` : `新建${mode === 'factors' ? '因子' : '策略'}`}</h2><span>{message}</span></div>
          {mode === 'factors' ? (
            <FactorForm
              key={formKey}
              defaultValues={selectedFactor ? factorToFormValues(selectedFactor) : emptyFactorValues}
              isEditing={Boolean(selectedId)}
              isSaving={saveFactor.isPending}
              isArchiving={archiveFactor.isPending}
              onSubmit={(payload) => {
                saveFactor.mutate(
                  { id: selectedId, payload },
                  {
                    onSuccess: (saved) => {
                      setSelectedId(saved.id)
                      setMessage('已保存，新版本已生成')
                    },
                    onError: (error) => setMessage(describeError(error)),
                  },
                )
              }}
              onArchive={selectedId ? () => {
                archiveFactor.mutate(selectedId, {
                  onSuccess: () => setMessage('已归档，历史版本仍可追溯'),
                  onError: (error) => setMessage(describeError(error)),
                })
              } : undefined}
            />
          ) : (
            <StrategyForm
              key={formKey}
              defaultValues={selectedStrategy ? strategyToFormValues(selectedStrategy) : emptyStrategyValues}
              isEditing={Boolean(selectedId)}
              isSaving={saveStrategy.isPending}
              isArchiving={archiveStrategy.isPending}
              activeFactors={activeFactors}
              onSubmit={(payload) => {
                saveStrategy.mutate(
                  { id: selectedId, payload },
                  {
                    onSuccess: (saved) => {
                      setSelectedId(saved.id)
                      setMessage('已保存，新版本已生成')
                    },
                    onError: (error) => setMessage(describeError(error)),
                  },
                )
              }}
              onArchive={selectedId ? () => {
                archiveStrategy.mutate(selectedId, {
                  onSuccess: () => setMessage('已归档，历史版本仍可追溯'),
                  onError: (error) => setMessage(describeError(error)),
                })
              } : undefined}
            />
          )}
        </section>
      </div>
    </main>
  )
}
