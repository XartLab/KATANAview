'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  archiveVbtFactor,
  archiveVbtStrategy,
  createVbtFactor,
  createVbtStrategy,
  fetchVbtFactors,
  fetchVbtStrategies,
  updateVbtFactor,
  updateVbtStrategy,
  type VbtFactor,
  type VbtParameterDefinition,
  type VbtStrategy,
} from '@/lib/vbt-client'

type Mode = 'factors' | 'strategies'
type EditableFactor = Omit<VbtFactor, 'version' | 'created_at' | 'updated_at'>
type EditableStrategy = Omit<VbtStrategy, 'version' | 'created_at' | 'updated_at'>

const emptyFactor = (): EditableFactor => ({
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

const emptyStrategy = (): EditableStrategy => ({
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

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

function SourceBadge({ item }: { item: VbtFactor | VbtStrategy }) {
  return (
    <span className="registry-source">
      {item.provenance} · v{item.version} · {item.status}
    </span>
  )
}

export function RegistryManager() {
  const router = useRouter()
  const [mode, setMode] = useState<Mode>('factors')
  const [factors, setFactors] = useState<VbtFactor[]>([])
  const [strategies, setStrategies] = useState<VbtStrategy[]>([])
  const [factor, setFactor] = useState<EditableFactor>(emptyFactor)
  const [strategy, setStrategy] = useState<EditableStrategy>(emptyStrategy)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [paramsText, setParamsText] = useState('[]')
  const [weightsText, setWeightsText] = useState('{}')
  const [factorIdsText, setFactorIdsText] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)

  const items = mode === 'factors' ? factors : strategies
  const activeFactors = useMemo(() => factors.filter((item) => item.status !== 'archived'), [factors])

  async function refresh() {
    setLoading(true)
    try {
      const [nextFactors, nextStrategies] = await Promise.all([fetchVbtFactors(), fetchVbtStrategies()])
      setFactors(nextFactors)
      setStrategies(nextStrategies)
      setMessage('已同步 registry')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'registry 服务不可用')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    queueMicrotask(() => {
      void refresh()
    })
  }, [])

  function selectItem(id: string) {
    setSelectedId(id)
    if (mode === 'factors') {
      const value = factors.find((item) => item.id === id)
      if (value) {
        setFactor(value)
        setParamsText(JSON.stringify(value.params, null, 2))
      }
    } else {
      const value = strategies.find((item) => item.id === id)
      if (value) {
        setStrategy(value)
        setParamsText(JSON.stringify(value.params, null, 2))
        setWeightsText(JSON.stringify(value.weights ?? {}, null, 2))
        setFactorIdsText(value.factor_ids.join(', '))
      }
    }
  }

  function startNew() {
    setSelectedId(null)
    if (mode === 'factors') {
      setFactor(emptyFactor())
      setParamsText(JSON.stringify(emptyFactor().params, null, 2))
    } else {
      setStrategy(emptyStrategy())
      setParamsText('[]')
      setWeightsText('{}')
      setFactorIdsText('')
    }
    setMessage('新建草稿')
  }

  async function save() {
    try {
      if (mode === 'factors') {
        const payload = { ...factor, params: parseJson<VbtParameterDefinition[]>(paramsText, factor.params) }
        const saved = selectedId ? await updateVbtFactor(selectedId, payload) : await createVbtFactor(payload)
        setFactors((current) => selectedId ? current.map((item) => item.id === saved.id ? saved : item) : [...current, saved])
        setSelectedId(saved.id)
        setFactor(saved)
        setParamsText(JSON.stringify(saved.params, null, 2))
      } else {
        const payload = {
          ...strategy,
          factor_ids: factorIdsText.split(',').map((item) => item.trim()).filter(Boolean),
          params: parseJson<VbtParameterDefinition[]>(paramsText, strategy.params),
          weights: parseJson<Record<string, number>>(weightsText, strategy.weights ?? {}),
        }
        const saved = selectedId ? await updateVbtStrategy(selectedId, payload) : await createVbtStrategy(payload)
        setStrategies((current) => selectedId ? current.map((item) => item.id === saved.id ? saved : item) : [...current, saved])
        setSelectedId(saved.id)
        setStrategy(saved)
        setParamsText(JSON.stringify(saved.params, null, 2))
        setWeightsText(JSON.stringify(saved.weights ?? {}, null, 2))
        setFactorIdsText(saved.factor_ids.join(', '))
      }
      setMessage('已保存，新版本已生成')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败，请检查字段和表达式')
    }
  }

  async function archive() {
    if (!selectedId) return
    try {
      if (mode === 'factors') {
        const archived = await archiveVbtFactor(selectedId)
        setFactors((current) => current.map((item) => item.id === archived.id ? archived : item))
      } else {
        const archived = await archiveVbtStrategy(selectedId)
        setStrategies((current) => current.map((item) => item.id === archived.id ? archived : item))
      }
      setMessage('已归档，历史版本仍可追溯')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '归档失败')
    }
  }

  return (
    <main className="registry-page">
      <header className="registry-header">
        <div>
          <p className="registry-kicker">QUANT · REGISTRY</p>
          <h1>因子与策略管理</h1>
          <p>配置是数据，回测消费版本快照；不执行任意 Python。</p>
        </div>
        <div className="registry-actions">
          <button type="button" onClick={() => { void refresh() }}>刷新</button>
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
          {loading ? <p className="registry-muted">加载中…</p> : items.map((item) => (
            <button type="button" className={`registry-item ${selectedId === item.id ? 'selected' : ''}`} key={item.id} onClick={() => selectItem(item.id)}>
              <strong>{item.name}</strong><code>{item.id}</code><SourceBadge item={item} />
            </button>
          ))}
        </section>

        <section className="registry-editor" aria-label="定义编辑器">
          <div className="registry-editor-head"><h2>{selectedId ? `编辑 ${selectedId}` : `新建${mode === 'factors' ? '因子' : '策略'}`}</h2><span>{message}</span></div>
          {mode === 'factors' ? (
            <>
              <div className="registry-fields">
                <label>ID<input value={factor.id} disabled={Boolean(selectedId)} onChange={(event) => setFactor({ ...factor, id: event.target.value })} /></label>
                <label>名称<input value={factor.name} onChange={(event) => setFactor({ ...factor, name: event.target.value })} /></label>
                <label>分类<input value={factor.category} onChange={(event) => setFactor({ ...factor, category: event.target.value })} /></label>
                <label>输入字段<input value={factor.inputs.join(', ')} onChange={(event) => setFactor({ ...factor, inputs: event.target.value.split(',').map((item) => item.trim()).filter(Boolean) })} /></label>
                <label className="registry-wide">说明<textarea value={factor.description ?? ''} onChange={(event) => setFactor({ ...factor, description: event.target.value })} /></label>
                <label className="registry-wide">安全表达式<textarea value={factor.expression} onChange={(event) => setFactor({ ...factor, expression: event.target.value })} /></label>
                <label>方向<select value={factor.direction} onChange={(event) => setFactor({ ...factor, direction: event.target.value as EditableFactor['direction'] })}><option value="higher_is_better">越高越好</option><option value="lower_is_better">越低越好</option><option value="neutral">中性</option></select></label>
                <label>标准化<input value={factor.normalization} onChange={(event) => setFactor({ ...factor, normalization: event.target.value })} /></label>
                <label>状态<select value={factor.status} onChange={(event) => setFactor({ ...factor, status: event.target.value as EditableFactor['status'] })}><option value="draft">草稿</option><option value="active">启用</option><option value="archived">归档</option></select></label>
              </div>
            </>
          ) : (
            <div className="registry-fields">
              <label>ID<input value={strategy.id} disabled={Boolean(selectedId)} onChange={(event) => setStrategy({ ...strategy, id: event.target.value })} /></label>
              <label>名称<input value={strategy.name} onChange={(event) => setStrategy({ ...strategy, name: event.target.value })} /></label>
              <label className="registry-wide">说明<textarea value={strategy.description ?? ''} onChange={(event) => setStrategy({ ...strategy, description: event.target.value })} /></label>
              <label className="registry-wide">因子 IDs<input list="factor-options" value={factorIdsText} placeholder="ema_slope, rsi" onChange={(event) => setFactorIdsText(event.target.value)} /><datalist id="factor-options">{activeFactors.map((item) => <option key={item.id} value={item.id} />)}</datalist></label>
              <label className="registry-wide">入场表达式<textarea value={strategy.entry_expression} onChange={(event) => setStrategy({ ...strategy, entry_expression: event.target.value })} /></label>
              <label className="registry-wide">出场表达式<textarea value={strategy.exit_expression} onChange={(event) => setStrategy({ ...strategy, exit_expression: event.target.value })} /></label>
              <label>状态<select value={strategy.status} onChange={(event) => setStrategy({ ...strategy, status: event.target.value as EditableStrategy['status'] })}><option value="draft">草稿</option><option value="active">启用</option><option value="archived">归档</option></select></label>
            </div>
          )}
          <label className="registry-json">参数 JSON<textarea value={paramsText} onChange={(event) => setParamsText(event.target.value)} spellCheck={false} /></label>
          {mode === 'strategies' && <label className="registry-json">权重 JSON<textarea value={weightsText} onChange={(event) => setWeightsText(event.target.value)} spellCheck={false} /></label>}
          <div className="registry-editor-actions"><button type="button" className="primary" onClick={() => { void save() }}>保存版本</button>{selectedId && <button type="button" className="danger" onClick={() => { void archive() }}>归档</button>}</div>
          <p className="registry-help">可用 primitive：sma、ema、rsi、roc、atr、zscore、bb_upper、cross_above、cross_below。表达式经过 AST 白名单校验。</p>
        </section>
      </div>
    </main>
  )
}
