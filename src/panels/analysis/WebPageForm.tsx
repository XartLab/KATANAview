// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useId, useState, type FormEvent } from 'react'
import {
  checkTemplate,
  PLACEHOLDER_EXAMPLES,
  PLACEHOLDERS,
  WEB_PRESETS,
  webTarget,
  type WebEnv,
  type WebParams,
} from '../../analysis/web-page'
import { renderProblem } from '../../i18n/problem'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'

const CUSTOM = 'custom'

/**
 * 网页格的设置（#2746）：选预设或自己填网址，列出能用的占位，按当前联动品种预览要打开的网址。
 * 点「打开」先查（checkTemplate），不对就写出原因、不存；对了交给 onSave（由格子经看板的 params 动作存）。
 */
export function WebPageForm({
  params,
  env,
  symbol,
  canCancel,
  onSave,
  onCancel,
}: {
  params: WebParams
  env: WebEnv
  symbol: string | null
  /** 已经有网址（改网址）才能取消；新加的一格没有可回去的。 */
  canCancel: boolean
  onSave: (params: WebParams) => void
  onCancel: () => void
}) {
  const { t, i18n } = useLingui()
  const [preset, setPreset] = useState<string>(params.preset ?? CUSTOM)
  const [url, setUrl] = useState(params.url)
  const [error, setError] = useState<string | null>(null)
  const errorId = useId()
  const draft: WebParams = { preset: preset === CUSTOM ? null : preset, url, zoom: params.zoom }
  const preview = webTarget(draft, symbol, env)
  const chosen = WEB_PRESETS.find((item) => item.id === preset)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const checked = checkTemplate(draft, env)
    if (!checked.ok) {
      setError(renderProblem(checked.reason, i18n))
      return
    }
    onSave(draft)
  }
  return (
    <form
      className="kc-web-form"
      aria-label={t`网页格的网址`}
      noValidate
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !canCancel) return
        event.stopPropagation()
        onCancel()
      }}
    >
      <p className="kc-web-lede">{t`嵌一个 https 网页，只做参考：告警、纪律规则和 Agent 都不读它。`}</p>
      <div className="kc-web-field">
        <span>{t`来源`}</span>
        <Select
          label={t`来源`}
          value={preset}
          options={[[CUSTOM, t`自己填网址`], ...WEB_PRESETS.map((item) => [item.id, i18n._(item.name)] as const)]}
          onValue={(value) => {
            setPreset(value)
            setError(null)
          }}
        />
      </div>
      {chosen ? (
        <code className="kc-web-template">{chosen.url}</code>
      ) : (
        <label className="kc-web-field">
          <span>{t`网址`}</span>
          <TextInput
            size="sm"
            value={url}
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            placeholder="https://"
            aria-invalid={error !== null}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setUrl(event.target.value)
              setError(null)
            }}
          />
        </label>
      )}
      <p className="kc-web-hint">
        <span>{t`可写联动品种的占位：`}</span>
        {PLACEHOLDERS.map((name) => (
          <span key={name} className="kc-web-chip">
            <code>{`{${name}}`}</code>
            <span>{PLACEHOLDER_EXAMPLES[name]}</span>
          </span>
        ))}
      </p>
      {error ? (
        <p className="kc-web-error" id={errorId} role="alert">
          {error}
        </p>
      ) : preview.state === 'ready' ? (
        <p className="kc-web-preview">
          <span>{t`将打开`}</span>
          <span className="kc-web-preview-url">{preview.url}</span>
        </p>
      ) : null}
      <span className="kc-web-actions">
        <Button type="submit" variant="primary" size="sm">
          {t`打开`}
        </Button>
        {canCancel ? (
          <Button type="button" size="sm" onClick={onCancel}>
            {t`取消`}
          </Button>
        ) : null}
      </span>
    </form>
  )
}
