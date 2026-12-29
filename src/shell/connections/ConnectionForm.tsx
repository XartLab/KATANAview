// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Fragment, useEffect, useId, useState, type FormEvent } from 'react'
import { newConnectionId } from '../../connections/connect/connection-actions'
import {
  bitKeys,
  connectionName,
  defaultAutoConnect,
  defaultName,
  connectionEnvName,
  connectionEnvTone,
  isOkxPublic,
  needsSecrets,
  needsSecretsFor,
  newConnection,
  providerInfo,
  type BitOptions,
  type Connection,
  type ConnectionEnv,
  type ProviderField,
} from '../../connections/connect/connection'
import { draftComplete, draftEmpty, EMPTY_DRAFT, type ProviderChoice } from '../../connections/connect/connection-list'
import {
  createConnectionVault,
  saveConnection,
  type FailureField,
  type VaultFailure,
  type VaultState,
} from '../../connections/connect/connection-vault'
import { failureHint } from '../../connections/service/exchange-errors'
import { localService } from '../../connections/service/local-service'
import { callTdxLocal } from '../../connections/sources/tdx-local'
import { parseOkxApiPaste } from '../../connections/connect/okx-api-paste'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { inputClass } from '../../ui/TextInput'
import { TextInput } from '../../ui/TextInput'
import type { ConsoleController } from '../../workspace/store'

// 连接窗里的「添加」和「设置」表单，所有提供方同一个形状：输入框照提供方声明画（connection.ts 的 fields），必填的在前、可选的收在「高级」里，
// 一个「连接」按钮 = 交给本机服务验证并存 + 连上；OKX 另有一个粘贴框（#1671）；
// 提供方在上一屏的卡片里选好了（ProviderCards），名称自动取「提供方 + 环境」、环境只有模拟盘、启动时自动连接按默认开，要改去这一行的设置。
// 设置表单保留名称、环境、启动时自动连接、可选的新密钥，按钮仍叫「保存」。
// 点「连接」（设置里是「保存」）时本机服务先向交易所验一次，验不过什么都不存，错误写在出错的字段旁（留着输入让人改）；存好以后清空输入框：密钥只活在这个表单的输入框里，
// 不进偏好、不进日志、不进地址，也没有读回来的接口。添加 OKX 时有一个粘贴框（#1610）：把 OKX 建好 API 后显示的那段文字整段贴进来，
// 解析出 Key、Secret 填进输入框、备注名填进名称，贴进来的原文立刻清掉、不留存；口令 OKX 不显示，仍要手打；参照 ATAS X 的连接管理器（help.atas.net，2026-10-30 读）：Add → 选提供方 → 填 Key / Secret → 完成 → 在列表里点 Connect；我们比它少一步，保存即连接。

// 完整说明在用户文档里（docs/user/getting-started.md 的「在 OKX 建 API」）；表单里只放展开的几步，不跳走、不丢已填的内容。
const OKX_GUIDE_URL = 'https://github.com/XartLab/KATANAview/blob/main/docs/user/getting-started.md'

type FormError = { field: FailureField | null; text: string; raw?: string }

export type FormMode =
  | { kind: 'add'; provider: string; env?: ConnectionEnv; matching?: 'sandbox' }
  | { kind: 'edit'; connection: Connection }

export function ConnectionForm({
  mode,
  providers,
  vault,
  controller,
  onDone,
  onCancel,
  onAddAccount,
  onPaper,
}: {
  mode: FormMode
  providers: readonly ProviderChoice[]
  /** 本机服务的保险箱现状；null 是没问到（没有服务）。 */
  vault: VaultState | null
  controller: ConsoleController
  /** 存好了：新连接的 id 和服务给的提醒（比如密钥带交易权限）。 */
  onDone: (id: string, warnings: string[]) => void
  onCancel: () => void
  /** 公开行情那一条的设置里：要用账户就去新建一条带密钥的连接。 */
  onAddAccount?: () => void
  /** 引擎起不了时的另一条路：改开模拟盘账户，不用引擎。 */
  onPaper?: () => void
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
  const savedApi = editing?.fields.bitApi === 'uta' ? 'uta' : 'securities'
  const [bitApi, setBitApi] = useState<BitOptions['bitApi']>(savedApi)
  const [symbols, setSymbols] = useState(editing?.fields.symbols ?? '')
  const [validated, setValidated] = useState(false)
  const bit: BitOptions | undefined =
    provider === 'bit'
      ? {
          bitApi,
          symbols: symbols
            .split(/[,，]/)
            .map((code) => code.trim().toUpperCase())
            .filter(Boolean)
            .join(','),
        }
      : undefined
  // OKX 公开行情没有账户，不画密钥输入框：填了也没地方存。
  const publicOnly = editing !== null && isOkxPublic(editing)
  const fields = publicOnly ? [] : bit ? bitKeys(bit.bitApi) : info.fields
  // 服务端连接列表中的普通字段最多 200 字符（connection.ts 的 decodeFields）。
  const tooLong = bit && bit.symbols.length > 200
  const unchanged = !bit || (bitApi === savedApi && bit.symbols === (editing?.fields.symbols ?? ''))
  // 环境：添加时有多个就让选（默认第一个），设置里只读显示。
  const [envPick, setEnvPick] = useState<ConnectionEnv | null>(mode.kind === 'add' ? (mode.env ?? null) : null)
  const env: ConnectionEnv =
    editing && info.envs.includes(editing.env)
      ? editing.env
      : envPick && info.envs.includes(envPick)
        ? envPick
        : info.envs[0]
  const envMissing = !editing && info.envRequired === true && envPick === null
  // 引擎存着的成交方式（改设置时显示现在选的是哪个）。
  const [savedMatching, setSavedMatching] = useState('config')
  const [name, setName] = useState(editing && !editing.autoName ? editing.name : '')
  const [autoPick, setAutoPick] = useState<boolean | null>(editing?.autoConnect ?? null)
  const autoConnect = autoPick ?? defaultAutoConnect(provider, env)
  // 从空态的「本机模拟试跑」来的：成交方式已经选好。
  const [secrets, setSecrets] = useState(
    mode.kind === 'add' && mode.matching ? { ...EMPTY_DRAFT, matching: mode.matching } : EMPTY_DRAFT,
  )
  // 粘贴框的结果：认不出，或填好了（带提现权限要提醒关掉；没有交易权限只能看、不能下单）。
  const [pasteResult, setPasteResult] = useState<'failed' | { canWithdraw: boolean; canTrade: boolean | null } | null>(
    null,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FormError | null>(null)
  // 改引擎的设置多半就是改文件夹：直接摊开。
  const [advanced, setAdvanced] = useState(editing !== null && info.process === true)
  // 出错了：滚到错误旁边；错在哪个输入就把焦点给它（读屏也会读到 aria-invalid 与说明）。
  useEffect(() => {
    if (!error) return
    document.getElementById(`${formId}-error`)?.scrollIntoView?.({ block: 'nearest' })
    if (error.field !== null && error.field !== 'env' && error.field !== 'network')
      document.getElementById(`${formId}-${error.field}`)?.focus()
  }, [error, formId])

  // 本地通达信：填的是 vipdoc 文件夹的路径，由本机服务校验并存着；编辑时从服务读现在的路径（偏好里不留一份）。
  const localPath = info.localPath === true
  const pathText = secrets.path ?? ''
  const editingId = editing?.id ?? null
  const editingProvider = editing?.provider ?? null
  useEffect(() => {
    const endpoint = localService.endpoint()
    if (editingId === null || !endpoint || !providerInfo(editingProvider ?? '').localPath) return
    let current = true
    void callTdxLocal(endpoint, 'GET').then((result) => {
      if (current && result.ok && result.path !== null)
        setSecrets((typed) => ((typed.path ?? '') === '' ? { ...typed, path: result.path! } : typed))
    })
    return () => {
      current = false
    }
  }, [editingId, editingProvider])
  useEffect(() => {
    const endpoint = localService.endpoint()
    if (editingId === null || !endpoint || !providerInfo(editingProvider ?? '').process) return
    let current = true
    void createConnectionVault(endpoint)
      .list()
      .then((result) => {
        const row = result.ok ? result.rows.find((item) => item.id === editingId) : undefined
        if (current && row) setSavedMatching(row.matching ?? 'config')
      })
    return () => {
      current = false
    }
  }, [editingId, editingProvider])
  const connections = useSelector(controller.store, (state) => state.prefs.connections)
  // 本机服务里只有一份通达信路径：已经有这个提供方的连接就不再加第二个（改它的路径就行）。
  const duplicate = editing === null && localPath && connections.some((item) => item.provider === provider)

  const label = providers.find((item) => item.id === provider)?.name
  const needsKeys = editing ? needsSecretsFor(editing) : needsSecrets(provider)
  const endpoint = localService.endpoint()
  // 网页版（没有本机服务）存不了：设置与密钥都交给本机服务保存。
  const cannotStore = needsKeys && endpoint === null
  const vaultDown =
    needsKeys && info.fields.some((field) => field.secret) && vault?.state === 'unavailable' ? vault.reason : null
  const optionalKeys = editing !== null && unchanged
  const keysReady = optionalKeys
    ? draftEmpty(secrets) || draftComplete(fields, secrets)
    : draftComplete(fields, secrets)
  const pathReady = !localPath || (endpoint !== null && !duplicate && (editing !== null || pathText.trim() !== ''))
  const canSubmit =
    !envMissing && !tooLong && !busy && !cannotStore && vaultDown === null && (!needsKeys || keysReady) && pathReady

  const testBit = async () => {
    if (!bit || !endpoint || !canSubmit || !draftComplete(fields, secrets)) return
    setBusy(true)
    setError(null)
    setValidated(false)
    const result = await createConnectionVault(endpoint).validate(
      newConnection({ id: 'bit-test', provider, env, fields: bit }),
      secrets,
    )
    setBusy(false)
    if (result.ok) setValidated(true)
    else setError(explain(result))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!canSubmit) return
    setError(null)
    setValidated(false)
    const original: Connection =
      editing ??
      newConnection({
        id: newConnectionId(),
        provider,
        env,
        name: name.trim() || (label ? defaultName(provider, env, label) : undefined),
        autoConnect,
      })
    const base = bit ? { ...original, fields: bit } : original
    const saveKeys = needsKeys && !(optionalKeys && draftEmpty(secrets))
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
        // 没有自带引擎、文件夹不对：要填的框在折叠里，出错时直接摊开。
        if (info.process) setAdvanced(true)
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
            patch: { ...(name.trim() === '' && base.autoName ? {} : { name }), autoConnect, ...(bit ? { bit } : {}) },
          })
    // 添加即连接：存好的这一行马上连上，不再要人回列表点一次。
    if (editing === null && result.ok) controller.connectionAction({ type: 'setOn', id: base.id, on: true })
    // 交出去了就不在界面里留着。
    setSecrets(EMPTY_DRAFT)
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

  const set = (field: string) => (event: { target: { value: string } }) => {
    if (bit) {
      setValidated(false)
      setError(null)
    }
    setSecrets({ ...secrets, [field]: event.target.value })
  }

  // 这一项出错时的说明（紧跟在它下面）；aria-describedby 把它和输入框连起来。
  const fieldError = (field: FailureField) =>
    error?.field === field ? <ErrorNote id={`${formId}-error`} error={error} wide /> : null
  const invalid = (field: FailureField) => error?.field === field

  const fieldInput = (field: ProviderField) =>
    field.choices ? (
      <>
        <label>{field.label()}</label>
        <Select
          label={field.label()}
          value={secrets[field.key] || (field.key === 'matching' ? savedMatching : field.choices()[0]![0])}
          options={field.choices()}
          disabled={busy || cannotStore}
          onValue={(value) => setSecrets((typed) => ({ ...typed, [field.key]: value ?? '' }))}
        />
        {field.note && <p className="k-help kc-conn-form-wide">{field.note()}</p>}
      </>
    ) : field.pick ? (
      <>
        <label>{field.label()}</label>
        <Select
          label={field.label()}
          value={secrets[field.key] || null}
          placeholder={t`只有一个时自动用它`}
          options={[
            ['', t`只有一个时自动用它`],
            ...connections
              .filter((item) => item.provider === field.pick && needsSecretsFor(item))
              .map((item) => [item.id, connectionName(item)] as const),
          ]}
          disabled={busy || cannotStore}
          onValue={(value) => setSecrets((typed) => ({ ...typed, [field.key]: value }))}
        />
      </>
    ) : (
      <>
        <KeyField
          id={`${formId}-${field.key}`}
          label={field.label()}
          plain={!field.secret}
          value={secrets[field.key] ?? ''}
          disabled={busy || cannotStore || vaultDown !== null}
          placeholder={optionalKeys && !localPath ? t`不填就不更换` : field.placeholder?.()}
          invalid={invalid(field.key)}
          describedBy={invalid(field.key) ? `${formId}-error` : undefined}
          onChange={set(field.key)}
        />
        {fieldError(field.key)}
      </>
    )

  return (
    <form
      className={`kc-conn-form${editing ? '' : ' is-page'}`}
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
                <span className="kc-conn-env" data-env={connectionEnvTone(editing)}>
                  {connectionEnvName(provider, env, editing.id)}
                </span>
              </span>
            </>
          )}
        </>
      ) : info.envs.length > 1 ? (
        <>
          <label>{t`环境`}</label>
          <Segmented
            label={t`环境`}
            value={envMissing ? '' : env}
            options={info.envs.map((item) => [item, connectionEnvName(provider, item)] as const)}
            onValue={(value) => value && setEnvPick(value as ConnectionEnv)}
          />
        </>
      ) : null}
      {info.envRequired && !editing && (
        <p className="k-help kc-conn-form-wide">{t`按 QMT 里实际登录的账户选。这个选项改不了 QMT 实际登录的账户：登着实盘却选模拟盘，会下真单。`}</p>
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
            placeholder={
              publicOnly ? connectionName({ ...editing, autoName: true }) : defaultName(provider, env, label)
            }
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
          />
        </>
      )}
      {bit && (
        <>
          <span id={`${formId}-api`}>{t`接口`}</span>
          <div className="kc-bit-api" role="radiogroup" aria-labelledby={`${formId}-api`}>
            {(['securities', 'uta'] as const).map((api) => (
              <label key={api}>
                <input
                  type="radio"
                  name={`${formId}-api`}
                  checked={bitApi === api}
                  disabled={busy}
                  onChange={() => {
                    setSecrets(EMPTY_DRAFT)
                    setError(null)
                    setValidated(false)
                    setBitApi(api)
                  }}
                />
                {api === 'securities' ? t`证券 API` : t`UTA 股票 API`}
              </label>
            ))}
          </div>
          <p className="k-help kc-conn-form-wide">
            {bitApi === 'securities'
              ? t`美股实时行情。账户、持仓和订单只读，不可下单。`
              : t`账户、持仓和订单只读，不可下单。行情需另接数据源，可单独配置 Alpaca。`}
          </p>
        </>
      )}
      {fields
        .filter((field) => field.required || field.top)
        .map((field) => (
          <Fragment key={bit ? `${bitApi}-${field.key}` : field.key}>{fieldInput(field)}</Fragment>
        ))}
      {bit && (
        <>
          <KeyField
            id={`${formId}-symbols`}
            label={t`跟踪美股`}
            plain
            value={symbols}
            placeholder="AAPL.US,MSFT.US"
            disabled={busy || cannotStore || vaultDown !== null}
            invalid={tooLong || invalid('symbols')}
            describedBy={tooLong || invalid('symbols') ? `${formId}-error` : undefined}
            onChange={(event) => {
              setValidated(false)
              setError(null)
              setSymbols(event.target.value)
            }}
          />
          {tooLong ? (
            <p
              role="alert"
              id={`${formId}-error`}
              className="kc-okx-note is-error kc-conn-form-wide"
            >{t`跟踪列表最多 200 个字符。`}</p>
          ) : (
            fieldError('symbols')
          )}
          {editing && !unchanged && (
            <p className="k-help kc-conn-form-wide">{t`修改接口或跟踪列表后，请重新填写密钥。`}</p>
          )}
          {validated && (
            <p role="status" className="kc-okx-note is-ok kc-conn-form-wide">{t`服务验证通过，尚未保存。`}</p>
          )}
        </>
      )}
      {fields.some((field) => !field.required && !field.top) && (
        <details
          className="kc-conn-guide kc-conn-form-wide"
          open={advanced}
          onToggle={(event) => setAdvanced(event.currentTarget.open)}
        >
          <summary>{info.process ? t`用自己的 k-atana` : t`高级`}</summary>
          {info.process && info.help && <p className="k-help">{info.help()}</p>}
          <div className="kc-conn-advanced">
            {fields
              .filter((field) => !field.required && !field.top)
              .map((field) => (
                <Fragment key={field.key}>{fieldInput(field)}</Fragment>
              ))}
          </div>
        </details>
      )}
      {editing && !localPath && (
        <>
          <span />
          <Checkbox checked={autoConnect} onChange={setAutoPick}>
            {t`启动时自动连接`}
          </Checkbox>
        </>
      )}
      {publicOnly && (
        <>
          <p className="k-help kc-conn-help kc-conn-form-wide">
            {t`这一条只给公开行情，不用密钥，也没有账户和下单。要用 OKX 账户，另外新建一条带密钥的连接。`}
          </p>
          {onAddAccount && (
            <div className="kc-conn-form-wide">
              <Button type="button" size="sm" disabled={busy} onClick={onAddAccount}>{t`新建带密钥的连接…`}</Button>
            </div>
          )}
        </>
      )}
      {!publicOnly && !info.process && info.help && (
        <p className="k-help kc-conn-help kc-conn-form-wide">{info.help()}</p>
      )}
      {duplicate && (
        <p className="kc-okx-note is-error kc-conn-form-wide" role="alert">
          {t`已经有一个本地通达信连接了：在它的「设置」里改路径就行。`}
        </p>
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
      {error && info.process && onPaper && (
        <div className="kc-conn-line kc-conn-form-wide">
          <p className="kc-conn-note">{t`只想练手不用引擎：开一个模拟盘账户，马上能下单。`}</p>
          <Button type="button" size="sm" onClick={onPaper}>{t`改开模拟盘账户`}</Button>
        </div>
      )}
      <div className="kc-okx-actions kc-conn-form-wide">
        {bit && (
          <Button
            type="button"
            size="sm"
            disabled={!canSubmit || !draftComplete(fields, secrets)}
            onClick={() => void testBit()}
          >{t`测试连接`}</Button>
        )}
        <Button type="submit" variant="primary" size="sm" disabled={!canSubmit}>
          {busy
            ? editing || bit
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
  /** 不是保密的输入（地址、路径、命令）：明文显示。 */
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
