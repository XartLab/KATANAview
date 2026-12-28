// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import {
  credentialsClient,
  newSlug,
  type CredentialInput,
  type CredentialList,
  type CredentialRow,
  type Preset,
  type Wire,
} from '../../connections/connect/builtin-credentials'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'

// 自带助手的模型凭据（#1915）：「连接 → Agent」里自带助手那一行下面的凭据列表与添加 / 编辑表单。
// 界面结构照 OpenAlice 的 AI Provider 页与 CredentialModal（TraderAlice/OpenAlice 89f6eed，AGPL-3.0，2026-11-14 读取）：选预设 → 选线协议 → 填模型与 key。
// 用我们自己的件重写（OpenAlice 是 Tailwind + 自带 shadcn）。key 只经表单写一次，列表里只有末四位；编辑时 key 留空就沿用已存的。

type Draft = { slug: string | null; input: CredentialInput; keyKept: boolean }

const emptyDraft = (preset: Preset): CredentialInput => ({
  preset: preset.id,
  label: preset.label,
  model: preset.models[0]?.id ?? '',
  wire: Object.keys(preset.wires)[0] as Wire,
  endpoint: preset.id === 'custom' ? '' : (Object.values(preset.wires)[0] ?? ''),
  apiKey: '',
})

export function BuiltinCredentials({
  open,
  selected,
  onSelect,
}: {
  open: boolean
  /** 选中的凭据 slug；null 是服务环境变量那条。 */
  selected: string | null
  onSelect: (slug: string | null) => void
}) {
  const { t } = useLingui()
  const [list, setList] = useState<CredentialList | null>(null)
  const [presets, setPresets] = useState<readonly Preset[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let live = true
    void Promise.all([credentialsClient.list(), credentialsClient.presets()]).then(([rows, catalog]) => {
      if (!live) return
      setList(rows)
      setPresets(catalog)
    })
    return () => {
      live = false
    }
  }, [open])

  if (!list) return <p className="kc-cred-note">{t`读不到本机服务的模型凭据（服务没连上，或不是这一版）。`}</p>

  const preset = presets.find((item) => item.id === draft?.input.preset)
  const taken = list.credentials.map((row) => row.slug)

  const startAdd = () => {
    const first = presets[0]
    if (first) setDraft({ slug: null, input: emptyDraft(first), keyKept: false })
    setProblem(null)
  }
  const startEdit = (row: Extract<CredentialRow, { state: 'ok' }>) => {
    const found = presets.find((item) => item.id === row.preset)
    setDraft({
      slug: row.slug,
      keyKept: row.configured && found?.key !== 'none',
      input: {
        preset: row.preset,
        label: row.label,
        model: row.model,
        wire: row.wire,
        endpoint: '',
        apiKey: '',
      },
    })
    setProblem(null)
  }
  const patch = (next: Partial<CredentialInput>) => draft && setDraft({ ...draft, input: { ...draft.input, ...next } })
  const pickPreset = (id: string) => {
    const next = presets.find((item) => item.id === id)
    if (next) setDraft({ slug: draft?.slug ?? null, input: { ...emptyDraft(next), apiKey: '' }, keyKept: false })
  }

  const fieldName = (field?: string) =>
    field === 'apiKey'
      ? t`API key`
      : field === 'model'
        ? t`模型`
        : field === 'endpoint'
          ? t`地址`
          : field === 'wire'
            ? t`线协议`
            : t`表单`

  const save = async () => {
    if (!draft) return
    const slug = draft.slug ?? newSlug(draft.input.preset, taken)
    const result = await credentialsClient.save(slug, {
      ...draft.input,
      ...(draft.input.apiKey ? {} : { apiKey: undefined }),
    })
    if (result.ok) {
      setList(result.list)
      setDraft(null)
      setProblem(null)
      if (draft.slug === null && selected === null && !list.env) onSelect(slug)
      return
    }
    setProblem(
      result.reason === 'vault'
        ? t`保险箱现在用不了（没拿到主密钥），存不了 key。`
        : result.reason === 'invalid'
          ? t`${fieldName(result.field)}填得不对。`
          : t`本机服务没有答复。`,
    )
  }

  const remove = async (slug: string) => {
    const next = await credentialsClient.remove(slug)
    if (next) setList(next)
    if (selected === slug) onSelect(null)
  }

  const wires = preset ? (Object.keys(preset.wires) as Wire[]) : []
  const keyLabel = preset?.key === 'optional' ? t`API key（可不填）` : t`API key`
  const endpointEditable = preset?.id === 'custom' || preset?.id === 'ollama'

  return (
    <div className="kc-cred" role="group" aria-label={t`自带助手的模型凭据`}>
      <ul className="kc-cred-list">
        {list.env && (
          <li className="kc-cred-row">
            <label>
              <input
                type="radio"
                name="builtin-credential"
                checked={selected === null}
                onChange={() => onSelect(null)}
              />
              <span className="kc-cred-name">
                <b>{t`服务环境变量`}</b>
                <small>
                  {list.env.provider}/{list.env.model}
                </small>
              </span>
            </label>
          </li>
        )}
        {list.credentials.map((row) => (
          <li key={row.slug} className="kc-cred-row">
            {row.state === 'ok' ? (
              <>
                <label>
                  <input
                    type="radio"
                    name="builtin-credential"
                    checked={selected === row.slug}
                    onChange={() => onSelect(row.slug)}
                  />
                  <span className="kc-cred-name">
                    <b>{row.label}</b>
                    <small>
                      {row.preset} · {row.model}
                      {row.endpointHost ? ` · ${row.endpointHost}` : ''}
                      {row.last4 ? ` · ••••${row.last4}` : ''}
                    </small>
                  </span>
                </label>
                <Button size="sm" aria-label={t`编辑 ${row.label}`} onClick={() => startEdit(row)}>
                  {t`编辑`}
                </Button>
                <Button size="sm" aria-label={t`删除 ${row.label}`} onClick={() => void remove(row.slug)}>
                  {t`删除`}
                </Button>
              </>
            ) : (
              <>
                <span className="kc-cred-name">
                  <b>{row.slug}</b>
                  <small>{t`读不出来（主密钥换了或格式不对）：删掉重填`}</small>
                </span>
                <Button size="sm" aria-label={t`删除 ${row.slug}`} onClick={() => void remove(row.slug)}>
                  {t`删除`}
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      {list.vault === 'unavailable' && <p className="kc-cred-note">{t`保险箱现在用不了：存不了新的 key。`}</p>}
      {!draft && presets.length > 0 && (
        <Button size="sm" onClick={startAdd}>
          {t`添加模型凭据`}
        </Button>
      )}
      {draft && preset && (
        <form
          className="kc-cred-form"
          aria-label={draft.slug ? t`编辑模型凭据` : t`添加模型凭据`}
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <label>
            <span>{t`供应商`}</span>
            <Select
              label={t`供应商`}
              value={draft.input.preset}
              options={presets.map((item) => [item.id, item.label] as const)}
              onValue={pickPreset}
              disabled={draft.slug !== null}
            />
          </label>
          <label>
            <span>{t`名称`}</span>
            <TextInput
              size="sm"
              aria-label={t`名称`}
              value={draft.input.label}
              onChange={(e) => patch({ label: e.target.value })}
            />
          </label>
          {wires.length > 1 && (
            <div className="kc-cred-field">
              <span>{t`线协议`}</span>
              <Segmented
                label={t`线协议`}
                size="sm"
                value={draft.input.wire}
                options={wires.map((wire) => [wire, wire] as const)}
                onValue={(wire) =>
                  patch({
                    wire: wire as Wire,
                    ...(preset.id === 'custom' ? {} : { endpoint: preset.wires[wire as Wire] ?? '' }),
                  })
                }
              />
            </div>
          )}
          <label>
            <span>{t`模型`}</span>
            <TextInput
              size="sm"
              aria-label={t`模型`}
              list="kc-cred-models"
              spellCheck={false}
              value={draft.input.model}
              onChange={(e) => patch({ model: e.target.value })}
            />
            <datalist id="kc-cred-models">
              {preset.models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.label}
                </option>
              ))}
            </datalist>
          </label>
          {endpointEditable && (
            <label>
              <span>{t`地址`}</span>
              <TextInput
                size="sm"
                aria-label={t`地址`}
                spellCheck={false}
                placeholder={
                  draft.slug
                    ? t`留空沿用已存的`
                    : preset.id === 'ollama'
                      ? (preset.wires.ollama ?? '')
                      : 'http://127.0.0.1:1234/v1'
                }
                value={draft.input.endpoint}
                onChange={(e) => patch({ endpoint: e.target.value })}
              />
            </label>
          )}
          {preset.key !== 'none' && (
            <label>
              <span>{keyLabel}</span>
              <TextInput
                size="sm"
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label={keyLabel}
                placeholder={draft.keyKept ? t`留空沿用已存的` : ''}
                value={draft.input.apiKey ?? ''}
                onChange={(e) => patch({ apiKey: e.target.value })}
              />
            </label>
          )}
          {problem && (
            <p className="kc-cred-note" role="alert">
              {problem}
            </p>
          )}
          <div className="kc-cred-actions">
            <Button size="sm" type="submit">
              {t`保存`}
            </Button>
            <Button size="sm" type="button" onClick={() => setDraft(null)}>
              {t`取消`}
            </Button>
          </div>
          <p className="kc-cred-note">{t`key 只存进本机服务的保险箱：存了以后页面读不回来，列表里只看得到末四位。`}</p>
        </form>
      )}
    </div>
  )
}
