// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useId, useState, type FormEvent } from 'react'
import { newConnectionId } from '../connections/connection-actions'
import {
  connectionName,
  defaultAutoConnect,
  defaultName,
  envName,
  newConnection,
  providerInfo,
  type Connection,
  type ConnectionEnv,
} from '../connections/connection'
import {
  EMPTY_SECRETS,
  secretLabel,
  secretsComplete,
  secretsEmpty,
  type ProviderChoice,
} from '../connections/connection-list'
import {
  createConnectionVault,
  saveConnection,
  type VaultFailure,
  type VaultState,
} from '../connections/connection-vault'
import { localService } from '../connections/local-service'
import { parseOkxApiPaste } from '../connections/okx-api-paste'
import { Button } from '../ui/Button'
import { Checkbox } from '../ui/Checkbox'
import { Select } from '../ui/Select'
import { TextInput } from '../ui/TextInput'
import type { ConsoleController } from '../workspace/store'

// 连接窗里的「添加」和「设置」表单，一屏填完（#1455 决定 3）：提供方、环境、名称、API Key / Secret / Passphrase（只给需要的提供方）、启动时自动连接。
// 点「保存」时本机服务先向交易所验一次，验不过不存，错误写在表单里（留着输入让人改）；存好以后清空输入框：密钥只活在这个表单的输入框里，
// 不进偏好、不进日志、不进地址，也没有读回来的接口。添加 OKX 时有一个粘贴框（#1610）：把 OKX 建好 API 后显示的那段文字整段贴进来，
// 解析出 Key、Secret 填进输入框、备注名填进名称，贴进来的原文立刻清掉、不留存；口令 OKX 不显示，仍要手打；保存与连接的流程不变。参照 ATAS X 的连接管理器（help.atas.net，2026-10-30 读）：Add → 选提供方 → 填 Key / Secret → 完成 → 在列表里点 Connect。

export type FormMode = { kind: 'add'; provider?: string } | { kind: 'edit'; connection: Connection }

export function ConnectionForm({
  mode,
  providers,
  vault,
  controller,
  onDone,
  onCancel,
}: {
  mode: FormMode
  providers: readonly ProviderChoice[]
  /** 本机服务的保险箱现状；null 是没问到（没有服务）。 */
  vault: VaultState | null
  controller: ConsoleController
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
  const [error, setError] = useState<string | null>(null)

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
  const canSubmit = !busy && !cannotStore && vaultDown === null && (!needsKeys || keysReady)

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
        setError(failureText(outcome))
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
      setError(result.message ?? t`没有保存成功`)
      return
    }
    onDone(base.id, warnings)
  }

  // 粘贴框一直是空的：任何一次输入进来多于一个字符（粘贴、拖入、自动填充）就当整段解析，解析完不留原文。
  const absorbPaste = (text: string) => {
    if (text.length < 2) return
    const parsed = parseOkxApiPaste(text)
    if (!parsed) {
      setPasteResult('failed')
      return
    }
    setSecrets((current) => ({ ...current, apiKey: parsed.apiKey, apiSecret: parsed.apiSecret }))
    if (parsed.remark && name.trim() === '') setName(parsed.remark.slice(0, 60))
    setPasteResult({ risky: parsed.canTradeOrWithdraw })
    // 口令 OKX 不显示，接着让人打。
    document.getElementById(`${formId}-passphrase`)?.focus()
  }

  const set = (field: keyof typeof secrets) => (event: { target: { value: string } }) =>
    setSecrets({ ...secrets, [field]: event.target.value })

  return (
    <form
      className="kc-conn-form"
      aria-label={editing ? t`设置 ${connectionName(editing)}` : t`添加连接`}
      autoComplete="off"
      onSubmit={(event) => void submit(event)}
    >
      <label htmlFor={`${formId}-provider`}>{t`提供方`}</label>
      {editing ? (
        <span id={`${formId}-provider`}>{label ?? provider}</span>
      ) : (
        <Select
          label={t`提供方`}
          value={provider}
          options={providers.map((item) => [item.id, item.name])}
          onValue={(next) => {
            setProvider(next)
            setEnvPick(null)
            setAutoPick(null)
          }}
        />
      )}
      <label htmlFor={`${formId}-env`}>{t`环境`}</label>
      {editing || info.envs.length === 1 ? (
        <span id={`${formId}-env`}>
          {envName(env)}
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
      {!editing && provider === 'okx' && (
        <>
          <label htmlFor={`${formId}-paste`}>{t`粘贴 API 信息`}</label>
          <textarea
            id={`${formId}-paste`}
            className="k-in kc-conn-paste"
            rows={2}
            value=""
            spellCheck={false}
            autoComplete="off"
            placeholder={t`把 OKX 建好 API 后显示的那段文字整段贴进来（apikey = … secretkey = …），自动填好下面的 Key、Secret 和名称`}
            disabled={busy || cannotStore || vaultDown !== null}
            onChange={(event) => absorbPaste(event.target.value)}
          />
          {pasteResult === 'failed' && (
            <p className="kc-okx-note is-error kc-conn-form-wide" role="alert">
              {t`认不出这段文字：要有 apikey 和 secretkey 两项。请照 OKX 页面上的原样整段贴，或在下面手填。`}
            </p>
          )}
          {pasteResult !== null && pasteResult !== 'failed' && (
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
        <KeyField
          key={field}
          id={`${formId}-${field}`}
          label={secretLabel(field)}
          value={secrets[field]}
          disabled={busy || cannotStore || vaultDown !== null}
          placeholder={optionalKeys ? t`不填就不更换` : undefined}
          onChange={set(field)}
        />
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
      {error && (
        <p className="kc-okx-note is-error kc-conn-form-wide" role="alert">
          {error}
        </p>
      )}
      <div className="kc-okx-actions kc-conn-form-wide">
        <Button type="submit" variant="primary" size="sm" disabled={!canSubmit}>
          {busy ? t`正在验证…` : t`保存`}
        </Button>
        <Button size="sm" disabled={busy} onClick={onCancel}>
          {t`取消`}
        </Button>
      </div>
    </form>
  )
}

function KeyField({
  id,
  label,
  value,
  disabled,
  placeholder,
  onChange,
}: {
  id: string
  label: string
  value: string
  disabled: boolean
  placeholder: string | undefined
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
        onChange={onChange}
      />
    </>
  )
}
