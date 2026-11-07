// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Fragment, useEffect, useId, useState, type FormEvent } from 'react'
import { newConnectionId } from '../connections/connection-actions'
import {
  connectionName,
  defaultAutoConnect,
  defaultName,
  connectionEnvName,
  envName,
  newConnection,
  providerInfo,
  type Connection,
  type ConnectionEnv,
} from '../connections/connection'
import {
  CUSTOM_PROVIDER,
  EMPTY_SECRETS,
  secretLabel,
  secretsComplete,
  secretsEmpty,
  type ProviderChoice,
} from '../connections/connection-list'
import {
  createConnectionVault,
  saveConnection,
  type FailureField,
  type VaultFailure,
  type VaultState,
} from '../connections/connection-vault'
import type { CustomSourcesClient, CustomSourceSummary } from '../connections/custom-sources'
import { failureHint } from '../connections/exchange-errors'
import { localService } from '../connections/local-service'
import { parseOkxApiPaste } from '../connections/okx-api-paste'
import { Button } from '../ui/Button'
import { Checkbox } from '../ui/Checkbox'
import { Select } from '../ui/Select'
import { TextInput } from '../ui/TextInput'
import type { ConsoleController } from '../workspace/store'
import { CustomSourceEditor } from './CustomSourceEditor'

// 连接窗里的「添加」和「设置」表单，一屏填完（#1455 决定 3）：提供方、环境、名称、API Key / Secret / Passphrase（只给需要的提供方）、启动时自动连接。
// 点「保存」时本机服务先向交易所验一次，验不过不存，错误写在表单里（留着输入让人改）；存好以后清空输入框：密钥只活在这个表单的输入框里，
// 不进偏好、不进日志、不进地址，也没有读回来的接口。添加 OKX 时有一个粘贴框（#1610）：把 OKX 建好 API 后显示的那段文字整段贴进来，
// 解析出 Key、Secret 填进输入框、备注名填进名称，贴进来的原文立刻清掉、不留存；口令 OKX 不显示，仍要手打；保存与连接的流程不变。参照 ATAS X 的连接管理器（help.atas.net，2026-10-30 读）：Add → 选提供方 → 填 Key / Secret → 完成 → 在列表里点 Connect。

type FormError = { field: FailureField | null; text: string; raw?: string }

export type FormMode = { kind: 'add'; provider?: string } | { kind: 'edit'; connection: Connection }

export function ConnectionForm({
  mode,
  providers,
  vault,
  controller,
  custom,
  onDone,
  onCancel,
}: {
  mode: FormMode
  providers: readonly ProviderChoice[]
  /** 本机服务的保险箱现状；null 是没问到（没有服务）。 */
  vault: VaultState | null
  controller: ConsoleController
  /** 有本机服务时给：提供方里多一项「自定义 API…」，选了就在这里写配置、存成按配置接的数据源。添加表单才有。 */
  custom?: { client: CustomSourcesClient; onSaved: (saved: CustomSourceSummary) => void }
  /** 存好了：新连接的 id 和服务给的提醒（比如密钥带交易权限）。 */
  onDone: (id: string, warnings: string[]) => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const vaultDownText = (reason: string) => t`密钥保险箱用不了，不能保存：${reason}`
  const failureText = (failure: VaultFailure): string => {
    switch (failure.error) {
      case 'vault_unavailable':
        return vaultDownText(failure.message)
      case 'unauthorized':
        return t`本机服务不认这个界面（服务重启过？）`
      case 'network':
        return t`连不上本机服务`
      default:
        return failure.message
    }
  }
  // 错误写在出错字段旁边（#1650）：交易所的错误码按排障清单写一句话并指到字段，认不出的码把原话折叠着给；别的错误写在底部的操作栏上方。
  const explain = (failure: VaultFailure): FormError => {
    const hint = failureHint(provider, failure)
    return hint ? { ...hint } : { field: null, text: failureText(failure) }
  }
  const formId = useId()
  const editing = mode.kind === 'edit' ? mode.connection : null
  const [provider, setProvider] = useState(
    editing?.provider ?? (mode.kind === 'add' ? mode.provider : undefined) ?? providers[0]?.id ?? 'okx',
  )
  const info = providerInfo(provider)
  const [envPick, setEnvPick] = useState<ConnectionEnv | null>(editing?.env ?? null)
  const env = envPick && info.envs.includes(envPick) ? envPick : info.envs[0]
  const [name, setName] = useState(editing && !editing.autoName ? editing.name : '')
  const [autoPick, setAutoPick] = useState<boolean | null>(editing?.autoConnect ?? null)
  const autoConnect = autoPick ?? defaultAutoConnect(provider, env)
  const [secrets, setSecrets] = useState(EMPTY_SECRETS)
  // 粘贴框的结果：认不出，或填好了（带交易或提现权限时 risky）。
  const [pasteResult, setPasteResult] = useState<'failed' | { risky: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FormError | null>(null)
  const isCustom = provider === CUSTOM_PROVIDER
  // 出错了：滚到错误旁边；错在哪个输入就把焦点给它（读屏也会读到 aria-invalid 与说明）。
  useEffect(() => {
    if (!error) return
    document.getElementById(`${formId}-error`)?.scrollIntoView?.({ block: 'nearest' })
    if (error.field !== null && error.field !== 'env' && error.field !== 'network')
      document.getElementById(`${formId}-${error.field}`)?.focus()
  }, [error, formId])

  const label = providers.find((item) => item.id === provider)?.name
  const needsKeys = info.secrets.length > 0
  const endpoint = localService.endpoint()
  // 网页版（没有本机服务）存不了密钥：密钥要交给本机服务加密保存。
  const cannotStore = needsKeys && endpoint === null
  const vaultDown = needsKeys && vault?.state === 'unavailable' ? vault.reason : null
  const optionalKeys = editing !== null
  const keysReady = optionalKeys
    ? secretsEmpty(secrets) || secretsComplete(info.secrets, secrets)
    : secretsComplete(info.secrets, secrets)
  const canSubmit = !busy && !isCustom && !cannotStore && vaultDown === null && (!needsKeys || keysReady)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!canSubmit) return
    setError(null)
    const base: Connection =
      editing ??
      newConnection({
        id: newConnectionId(),
        provider,
        env,
        name: name.trim() || (label ? defaultName(provider, env, label) : undefined),
        autoConnect,
      })
    const saveKeys = needsKeys && !(optionalKeys && secretsEmpty(secrets))
    let warnings: string[] = []
    if (saveKeys) {
      if (!endpoint) return
      const outcome = await saveConnection(createConnectionVault(endpoint), base, secrets, setBusy)
      if (!outcome.ok) {
        setError(explain(outcome))
        return
      }
      warnings = outcome.warnings
    }
    const result =
      editing === null
        ? controller.connectionAction({ type: 'add', connection: base })
        : controller.connectionAction({
            type: 'update',
            id: base.id,
            // 自动起名的连接，名字框留空就还是自动名。
            patch: { ...(name.trim() === '' && base.autoName ? {} : { name }), autoConnect },
          })
    // 交出去了就不在界面里留着。
    setSecrets(EMPTY_SECRETS)
    if (!result.ok) {
      setError({ field: null, text: result.message ?? t`没有保存成功` })
      return
    }
    onDone(base.id, warnings)
  }

  // 粘贴框：一次进来多于一个字符（粘贴、拖入、自动填充）就当整段解析；认得出就填好、清掉原文，认不出保留原文让人对着改
  // （改完离开输入框再解析一次）。键盘一个一个敲不算粘贴。
  const [pasteText, setPasteText] = useState('')
  const absorbPaste = (text: string): boolean => {
    if (text.trim().length < 2) return true
    const parsed = parseOkxApiPaste(text)
    if (!parsed) {
      setPasteResult('failed')
      return false
    }
    setPasteText('')
    setSecrets((current) => ({ ...current, apiKey: parsed.apiKey, apiSecret: parsed.apiSecret }))
    if (parsed.remark && name.trim() === '') setName(parsed.remark.slice(0, 60))
    setPasteResult({ risky: parsed.canTradeOrWithdraw })
    // 口令 OKX 不显示，接着让人打。等这次更新画完再给焦点：现在就给，粘贴框失焦时读到的还是没清掉的原文，会再解析一遍、报「认不出」。
    setTimeout(() => document.getElementById(`${formId}-passphrase`)?.focus(), 0)
    return true
  }

  const set = (field: keyof typeof secrets) => (event: { target: { value: string } }) =>
    setSecrets({ ...secrets, [field]: event.target.value })

  // 这一项出错时的说明（紧跟在它下面）；aria-describedby 把它和输入框连起来。
  const fieldError = (field: FailureField) =>
    error?.field === field ? <ErrorNote id={`${formId}-error`} error={error} wide /> : null
  const invalid = (field: FailureField) => error?.field === field

  return (
    <form
      className="kc-conn-form"
      aria-label={editing ? t`设置 ${connectionName(editing)}` : t`添加连接`}
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault()
        if (!isCustom) void submit(event)
      }}
    >
      <label htmlFor={`${formId}-provider`}>{t`提供方`}</label>
      {editing ? (
        <span id={`${formId}-provider`}>{label ?? provider}</span>
      ) : (
        <Select
          label={t`提供方`}
          value={provider}
          options={[
            ...providers.map((item) => [item.id, item.name] as const),
            ...(custom ? [[CUSTOM_PROVIDER, t`自定义 API…`] as const] : []),
          ]}
          onValue={(next) => {
            setProvider(next)
            setEnvPick(null)
            setAutoPick(null)
            setError(null)
          }}
        />
      )}
      {isCustom && custom ? (
        <div className="kc-conn-form-wide">
          <CustomSourceEditor client={custom.client} editing={null} onSaved={custom.onSaved} onCancel={onCancel} />
        </div>
      ) : (
        <>
          <label htmlFor={`${formId}-env`}>{t`环境`}</label>
          {editing || info.envs.length === 1 ? (
            <span id={`${formId}-env`} className="kc-conn-env-line">
              <span className="kc-conn-env" data-env={provider === 'sim' ? 'sim' : env}>
                {connectionEnvName(provider, env)}
              </span>
              {needsKeys && info.envs.length === 1 && env === 'demo' && (
                <small className="k-help">{t`实盘账户还没开放。`}</small>
              )}
            </span>
          ) : (
            <Select
              label={t`环境`}
              value={env}
              options={info.envs.map((item) => [item, envName(item)])}
              onValue={(next) => {
                setEnvPick(next as ConnectionEnv)
                setAutoPick(null)
              }}
            />
          )}
          {fieldError('env')}
          {!editing && provider === 'okx' && (
            <>
              <label htmlFor={`${formId}-paste`}>{t`粘贴 API 信息`}</label>
              <textarea
                id={`${formId}-paste`}
                className="k-in kc-conn-paste"
                rows={3}
                value={pasteText}
                spellCheck={false}
                autoComplete="off"
                placeholder={t`整段贴进来（apikey = … secretkey = …），自动填好 Key、Secret 和名称`}
                disabled={busy || cannotStore || vaultDown !== null}
                onChange={(event) => {
                  const next = event.target.value
                  // 比上一次多进来两个字符以上才是粘贴；只解析新进来的那一段（框里还留着上次认不出的原文时，两段连在一起会认不出）。
                  const pasted = next.length - pasteText.length >= 2
                  setPasteText(next)
                  if (pasted && !absorbPaste(insertedPart(pasteText, next))) absorbPaste(next)
                }}
                onBlur={(event) => absorbPaste(event.target.value)}
              />
              {pasteResult === 'failed' && (
                <p className="kc-okx-note is-error kc-conn-form-wide" role="alert">
                  {t`认不出这段文字：要有 apikey 和 secretkey 两项。请照 OKX 页面上的原样整段贴，或在下面手填。`}
                </p>
              )}
              {pasteResult !== null && pasteResult !== 'failed' && error === null && (
                <p className="kc-okx-note is-ok kc-conn-form-wide" role="status">
                  {t`已填好 Key 和 Secret。Passphrase 是你建 API 时自己设的，OKX 不显示，请手动填。`}
                </p>
              )}
              {pasteResult !== null && pasteResult !== 'failed' && pasteResult.risky && (
                <p className="kc-okx-note is-warn kc-conn-form-wide" role="alert">
                  {t`这把密钥带有交易或提现权限。KATANA 只需要读取：请到 OKX 把这把 API 的权限改成「只读」，或另建一把只读的。`}
                </p>
              )}
            </>
          )}
          <label htmlFor={`${formId}-name`}>{t({ message: '名称', context: '连接名称' })}</label>
          <TextInput
            id={`${formId}-name`}
            size="sm"
            value={name}
            placeholder={defaultName(provider, env, label)}
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
          />
          {info.secrets.map((field) => (
            <Fragment key={field}>
              <KeyField
                id={`${formId}-${field}`}
                label={secretLabel(field)}
                value={secrets[field]}
                disabled={busy || cannotStore || vaultDown !== null}
                placeholder={optionalKeys ? t`不填就不更换` : undefined}
                invalid={invalid(field)}
                describedBy={invalid(field) ? `${formId}-error` : undefined}
                onChange={set(field)}
              />
              {fieldError(field)}
            </Fragment>
          ))}
          <span />
          <Checkbox checked={autoConnect} onChange={setAutoPick}>
            {t`启动时自动连接`}
          </Checkbox>
          {needsKeys && (
            <p className="k-help kc-conn-form-wide">
              {t`只用 OKX 模拟交易（Demo Trading）的 API，权限选「只读」。密钥由本机服务加密保存在这台电脑上，界面不留存、也不会再显示；实盘密钥会被 OKX 拒绝。`}
            </p>
          )}
          {cannotStore && (
            <p className="kc-okx-note is-error kc-conn-form-wide" role="alert">
              {t`网页版存不了 API Key：密钥要交给本机服务加密保存。请用桌面版打开 KATANA。`}
            </p>
          )}
          {vaultDown !== null && (
            <p className="kc-okx-note is-error kc-conn-form-wide" role="alert">
              {vaultDownText(vaultDown)}
            </p>
          )}
          {error && (error.field === null || error.field === 'network') && (
            <ErrorNote id={`${formId}-error`} error={error} wide />
          )}
          <div className="kc-okx-actions kc-conn-form-wide">
            <Button type="submit" variant="primary" size="sm" disabled={!canSubmit}>
              {busy ? t`正在验证…` : t`保存`}
            </Button>
            <Button size="sm" disabled={busy} onClick={onCancel}>
              {t`取消`}
            </Button>
          </div>
        </>
      )}
    </form>
  )
}

/** 新旧两段文字之间多出来的那一段（去掉共同的开头和结尾）。 */
function insertedPart(before: string, after: string): string {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1
  let end = 0
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end += 1
  return after.slice(start, after.length - end)
}

/** 错误说明：一句话；码不认得时交易所的原话折叠在下面。 */
function ErrorNote({ id, error, wide }: { id: string; error: FormError; wide: boolean }) {
  const { t } = useLingui()
  return (
    <div id={id} className={`kc-okx-note is-error${wide ? ' kc-conn-form-wide' : ''}`} role="alert">
      <p>{error.text}</p>
      {error.raw && (
        <details className="kc-conn-raw">
          <summary>{t`交易所原文`}</summary>
          <code>{error.raw}</code>
        </details>
      )}
    </div>
  )
}

function KeyField({
  id,
  label,
  value,
  disabled,
  placeholder,
  invalid,
  describedBy,
  onChange,
}: {
  id: string
  label: string
  value: string
  disabled: boolean
  placeholder: string | undefined
  invalid: boolean
  describedBy: string | undefined
  onChange: (event: { target: { value: string } }) => void
}) {
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <TextInput
        id={id}
        type="password"
        size="sm"
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={onChange}
      />
    </>
  )
}
