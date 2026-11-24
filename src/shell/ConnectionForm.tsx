// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Fragment, useEffect, useId, useState, type FormEvent } from 'react'
import { newConnectionId } from '../connections/connection-actions'
import {
  connectionName,
  defaultAutoConnect,
  defaultName,
  connectionEnvName,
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
  type FailureField,
  type VaultFailure,
  type VaultState,
} from '../connections/connection-vault'
import { failureHint } from '../connections/exchange-errors'
import { localService } from '../connections/local-service'
import { callTdxLocal } from '../connections/tdx-local'
import { parseOkxApiPaste } from '../connections/okx-api-paste'
import { Button } from '../ui/Button'
import { Checkbox } from '../ui/Checkbox'
import { inputClass } from '../ui/TextInput'
import { TextInput } from '../ui/TextInput'
import type { ConsoleController } from '../workspace/store'

// 连接窗里的「添加」和「设置」表单。添加只有三样（#1671）：粘贴框、Key / Secret、Passphrase，一个「连接」按钮 = 存密钥 + 服务端验证 + 连上；
// 提供方在上一屏的卡片里选好了（ProviderCards），名称自动取「提供方 + 环境」、环境只有模拟盘、启动时自动连接按默认开，要改去这一行的设置。
// 设置表单保留名称、环境、启动时自动连接、可选的新密钥，按钮仍叫「保存」。
// 点「连接」（设置里是「保存」）时本机服务先向交易所验一次，验不过什么都不存，错误写在出错的字段旁（留着输入让人改）；存好以后清空输入框：密钥只活在这个表单的输入框里，
// 不进偏好、不进日志、不进地址，也没有读回来的接口。添加 OKX 时有一个粘贴框（#1610）：把 OKX 建好 API 后显示的那段文字整段贴进来，
// 解析出 Key、Secret 填进输入框、备注名填进名称，贴进来的原文立刻清掉、不留存；口令 OKX 不显示，仍要手打；参照 ATAS X 的连接管理器（help.atas.net，2026-10-30 读）：Add → 选提供方 → 填 Key / Secret → 完成 → 在列表里点 Connect；我们比它少一步，保存即连接。

// 完整说明在用户文档里（docs/user/getting-started.md 的「在 OKX 建 API」）；表单里只放展开的几步，不跳走、不丢已填的内容。
const OKX_GUIDE_URL = 'https://github.com/XartLab/KATANAview/blob/main/docs/user/getting-started.md'

type FormError = { field: FailureField | null; text: string; raw?: string }

export type FormMode = { kind: 'add'; provider: string } | { kind: 'edit'; connection: Connection }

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
  // 错误写在出错字段旁边（#1650）：交易所的错误码按排障清单写一句话并指到字段，认不出的码把原话折叠着给；别的错误写在底部的操作栏上方。
  const explain = (failure: VaultFailure): FormError => {
    const hint = failureHint(provider, failure)
    return hint ? { ...hint } : { field: null, text: failureText(failure) }
  }
  const formId = useId()
  const editing = mode.kind === 'edit' ? mode.connection : null
  const provider = editing?.provider ?? (mode.kind === 'add' ? mode.provider : 'okx')
  const info = providerInfo(provider)
  // 环境只有模拟盘一个（实盘还没开放）：添加时不选，设置里只读显示。
  const env: ConnectionEnv = editing && info.envs.includes(editing.env) ? editing.env : info.envs[0]
  const [name, setName] = useState(editing && !editing.autoName ? editing.name : '')
  const [autoPick, setAutoPick] = useState<boolean | null>(editing?.autoConnect ?? null)
  const autoConnect = autoPick ?? defaultAutoConnect(provider, env)
  const [secrets, setSecrets] = useState(EMPTY_SECRETS)
  // 粘贴框的结果：认不出，或填好了（带提现权限要提醒关掉；没有交易权限只能看、不能下单）。
  const [pasteResult, setPasteResult] = useState<'failed' | { canWithdraw: boolean; canTrade: boolean | null } | null>(
    null,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FormError | null>(null)
  // 出错了：滚到错误旁边；错在哪个输入就把焦点给它（读屏也会读到 aria-invalid 与说明）。
  useEffect(() => {
    if (!error) return
    document.getElementById(`${formId}-error`)?.scrollIntoView?.({ block: 'nearest' })
    if (error.field !== null && error.field !== 'env' && error.field !== 'network')
      document.getElementById(`${formId}-${error.field}`)?.focus()
  }, [error, formId])

  // 本地通达信：填的是 vipdoc 文件夹的路径，由本机服务校验并存着；编辑时从服务读现在的路径（偏好里不留一份）。
  const localPath = info.localPath === true
  const [pathText, setPathText] = useState('')
  const editingId = editing?.id ?? null
  const editingProvider = editing?.provider ?? null
  useEffect(() => {
    const endpoint = localService.endpoint()
    if (editingId === null || !endpoint || !providerInfo(editingProvider ?? '').localPath) return
    let current = true
    void callTdxLocal(endpoint, 'GET').then((result) => {
      if (current && result.ok && result.path !== null) setPathText((typed) => (typed === '' ? result.path! : typed))
    })
    return () => {
      current = false
    }
  }, [editingId, editingProvider])
  const connections = useSelector(controller.store, (state) => state.prefs.connections)
  // 本机服务里只有一份通达信路径：已经有这个提供方的连接就不再加第二个（改它的路径就行）。
  const duplicate = editing === null && localPath && connections.some((item) => item.provider === provider)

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
  const pathReady = !localPath || (endpoint !== null && !duplicate && (editing !== null || pathText.trim() !== ''))
  const canSubmit = !busy && !cannotStore && vaultDown === null && (!needsKeys || keysReady) && pathReady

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
    if (localPath && endpoint && pathText.trim() !== '') {
      setBusy(true)
      const saved = await callTdxLocal(endpoint, 'PUT', pathText.trim())
      setBusy(false)
      if (!saved.ok) {
        setError({ field: null, text: saved.message })
        return
      }
    }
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
    // 添加即连接：存好的这一行马上连上，不再要人回列表点一次。
    if (editing === null && result.ok) controller.connectionAction({ type: 'setOn', id: base.id, on: true })
    // 交出去了就不在界面里留着。
    setSecrets(EMPTY_SECRETS)
    if (!result.ok) {
      setError({ field: null, text: result.message ?? t`没有连上` })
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
    setPasteResult({ canWithdraw: parsed.canWithdraw, canTrade: parsed.canTrade })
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
        void submit(event)
      }}
    >
      {editing ? (
        <>
          <label htmlFor={`${formId}-provider`}>{t`提供方`}</label>
          <span id={`${formId}-provider`}>{label ?? provider}</span>
          {!localPath && (
            <>
              <label htmlFor={`${formId}-env`}>{t`环境`}</label>
              <span id={`${formId}-env`} className="kc-conn-env-line">
                <span className="kc-conn-env" data-env={provider === 'sim' ? 'sim' : env}>
                  {connectionEnvName(provider, env)}
                </span>
                {provider === 'okx' && <small className="k-help">{t`实盘账户还没开放。`}</small>}
              </span>
            </>
          )}
        </>
      ) : (
        <b className="kc-conn-form-wide">{defaultName(provider, env, label)}</b>
      )}
      {fieldError('env')}
      {!editing && provider === 'okx' && (
        <>
          <label htmlFor={`${formId}-paste`}>{t`粘贴 API 信息`}</label>
          <textarea
            id={`${formId}-paste`}
            className={inputClass({ multiline: true, className: 'kc-conn-paste' })}
            rows={3}
            value={pasteText}
            spellCheck={false}
            autoComplete="off"
            placeholder={t`整段贴进来（apikey = … secretkey = …），自动填好 Key 和 Secret`}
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
          {pasteResult !== null && pasteResult !== 'failed' && pasteResult.canWithdraw && (
            <p className="kc-okx-note is-warn kc-conn-form-wide" role="alert">
              {t`这把密钥带提现权限，泄露后能把钱转走：到 OKX 把提现关掉。`}
            </p>
          )}
          {pasteResult !== null && pasteResult !== 'failed' && pasteResult.canTrade === false && (
            <p className="kc-okx-note kc-conn-form-wide" role="status">
              {t`只能看，不能下单：要下单请给这把密钥加「交易」权限。`}
            </p>
          )}
        </>
      )}
      {editing && (
        <>
          <label htmlFor={`${formId}-name`}>{t({ message: '名称', context: '连接名称' })}</label>
          <TextInput
            id={`${formId}-name`}
            size="sm"
            value={name}
            placeholder={defaultName(provider, env, label)}
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
          />
        </>
      )}
      {localPath && (
        <>
          <label htmlFor={`${formId}-path`}>{t`vipdoc 路径`}</label>
          <TextInput
            id={`${formId}-path`}
            size="sm"
            autoComplete="off"
            spellCheck={false}
            value={pathText}
            placeholder={t`例：D:/new_tdx/vipdoc`}
            maxLength={1000}
            disabled={busy}
            onChange={(event) => setPathText(event.target.value)}
          />
        </>
      )}
      {info.secrets.map((field) => (
        <Fragment key={field}>
          <KeyField
            id={`${formId}-${field}`}
            label={secretLabel(field, provider)}
            plain={provider === 'qmt' && field === 'apiKey'}
            value={secrets[field]}
            disabled={busy || cannotStore || vaultDown !== null}
            placeholder={
              optionalKeys
                ? t`不填就不更换`
                : field === 'passphrase'
                  ? t`建 API 时自己设的口令（OKX 不显示）`
                  : provider === 'qmt'
                    ? field === 'apiKey'
                      ? t`ws://Windows 机器的地址:8765`
                      : t`桥启动时打印的授权 Token`
                    : undefined
            }
            invalid={invalid(field)}
            describedBy={invalid(field) ? `${formId}-error` : undefined}
            onChange={set(field)}
          />
          {fieldError(field)}
        </Fragment>
      ))}
      {editing && !localPath && (
        <>
          <span />
          <Checkbox checked={autoConnect} onChange={setAutoPick}>
            {t`启动时自动连接`}
          </Checkbox>
        </>
      )}
      {localPath && (
        <p className="k-help kc-conn-help kc-conn-form-wide">
          {t`读本机通达信的行情文件：只读，不会改里面的文件；通达信里要先做一次「盘后数据下载」才有数据，数据新不新取决于最近一次下载。路径由本机服务检查，不对会在这里说明原因。连上以后，到下面的「A 股数据源」里把品种目录、日K、分钟K 指过来才会用它。`}
        </p>
      )}
      {duplicate && (
        <p className="kc-okx-note is-error kc-conn-form-wide" role="alert">
          {t`已经有一个本地通达信连接了：在它的「设置」里改路径就行。`}
        </p>
      )}
      {provider === 'okx' && (
        <p className="k-help kc-conn-help kc-conn-form-wide">{t`模拟交易（Demo Trading）的 API，权限选「读取」，要下单再加「交易」，不要给提现；密钥只存在本机。`}</p>
      )}
      {provider === 'alpaca' && (
        <p className="k-help kc-conn-help kc-conn-form-wide">{t`Alpaca 的 Key ID 与 Secret（模拟盘 paper 的密钥即可，免费账户就有）；只读行情，默认 IEX 数据源，不下单。密钥只存在本机。`}</p>
      )}
      {provider === 'qmt' && (
        <p className="k-help kc-conn-help kc-conn-form-wide">{t`桥在装 miniQMT 的 Windows 电脑上启动；默认锁住、只能看，要下单得在桥那边打开两道开关。Token 只存在本机。`}</p>
      )}
      {provider === 'okx' && !editing && (
        <details className="kc-conn-guide kc-conn-form-wide">
          <summary>{t`怎么在 OKX 建 API`}</summary>
          <ol>
            <li>{t`登录 OKX，切到模拟交易（Demo Trading），在 API 管理里创建 API（菜单名以 OKX 页面为准，待核对）。`}</li>
            <li>{t`权限只勾「读取」；自己设一个 Passphrase 并记下来，OKX 不会再显示。`}</li>
            <li>{t`建好后页面上显示的 apikey = … secretkey = … 整段贴到上面的「粘贴 API 信息」框，再填 Passphrase。`}</li>
          </ol>
          <a href={OKX_GUIDE_URL} target="_blank" rel="noreferrer noopener">
            {t`完整说明`}
          </a>
        </details>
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
          {busy
            ? editing
              ? t`正在验证…`
              : t`正在连接…`
            : editing
              ? t`保存`
              : t({ message: '连接', context: '连接按钮' })}
        </Button>
        <Button size="sm" disabled={busy} onClick={onCancel}>
          {t`取消`}
        </Button>
      </div>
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
  plain,
  invalid,
  describedBy,
  onChange,
}: {
  id: string
  label: string
  value: string
  disabled: boolean
  placeholder: string | undefined
  /** 不是保密的输入（桥地址）：明文显示。 */
  plain: boolean
  invalid: boolean
  describedBy: string | undefined
  onChange: (event: { target: { value: string } }) => void
}) {
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <TextInput
        id={id}
        type={plain ? 'text' : 'password'}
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
