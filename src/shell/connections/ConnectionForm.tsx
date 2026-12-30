// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Fragment, useEffect, useId, useState, type ClipboardEvent, type FormEvent } from 'react'
import { connectionChoices } from '../../connections/connect/account-names'
import { newConnectionId } from '../../connections/connect/connection-actions'
import {
  bitKeys,
  connectionName,
  defaultAutoConnect,
  defaultName,
  hasAccount,
  needsSecrets,
  needsSecretsFor,
  accountIdFor,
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
import { Check, ClipboardPaste, Eye, EyeOff } from 'lucide-react'
import { parseOkxApiPaste } from '../../connections/connect/okx-api-paste'
import { Button } from '../../ui/Button'
import { iconButtonClass } from '../../ui/IconButton'
import { Checkbox } from '../../ui/Checkbox'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import type { TestResult } from './ConnectionRow'
import type { ConsoleController } from '../../workspace/store'

// 填 Key 与改设置的表单，放在窄窗（ConnectWindow）里，所有提供方同一个形状：输入框照提供方声明画（connection.ts 的 fields）。
// 第一眼只有必填的框、「这是模拟账户的 Key」一个勾和一个整宽按钮；名称、可选项、说明都在「更多选项」里（2026-12-30 用户定）。
// 点按钮时本机服务先向交易所验一次，验不过什么都不存，错误写在出错的框下面（留着输入让人改）；存好以后清空：密钥只活在这个表单的输入框里，
// 不进偏好、不进日志、不进地址，也没有读回来的接口。OKX 建好 API 后显示的那段文字可以点「粘贴自动填」或整段贴进任一输入框（#1610），自动拆开填好，原文不留。

// 完整说明在用户文档里（docs/user/getting-started.md 的「在 OKX 建 API」）；表单里只放展开的几步，不跳走、不丢已填的内容。
const OKX_GUIDE_URL = 'https://github.com/XartLab/KATANAview/blob/main/docs/user/getting-started.md'

/** 成功的勾停多久再关窗：够看清一眼（待定，按手感调）。 */
const DONE_MS = 600

type FormError = { field: FailureField | null; text: string; raw?: string }

export type FormMode =
  | { kind: 'add'; provider: string; env?: ConnectionEnv; matching?: 'sandbox'; prefill?: Record<string, string> }
  | { kind: 'edit'; connection: Connection }

export function ConnectionForm({
  mode,
  providers,
  vault,
  rows,
  controller,
  onDone,
  onPaper,
  test = null,
  testing = false,
  onTest,
}: {
  mode: FormMode
  providers: readonly ProviderChoice[]
  /** 本机服务的保险箱现状；null 是没问到（没有服务）。 */
  vault: VaultState | null
  /** 服务报的各连接的 uid，下拉里同名的账户靠它分清；没问到是空的。 */
  rows: readonly { id: string; uid?: string }[]
  controller: ConsoleController
  /** 存好了：新连接的 id 和服务给的提醒（比如密钥带交易权限）。 */
  onDone: (id: string, warnings: string[]) => void
  /** 引擎起不了时的另一条路：改开本机模拟账户，不用引擎。 */
  onPaper?: () => void
  /** 改设置时的「测试连接」和上一次的结果。 */
  test?: TestResult | null
  testing?: boolean
  onTest?: () => void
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
  const fields = bit ? bitKeys(bit.bitApi) : info.fields
  // 服务端连接列表中的普通字段最多 200 字符（connection.ts 的 decodeFields）。
  const tooLong = bit && bit.symbols.length > 200
  const unchanged = !bit || (bitApi === savedApi && bit.symbols === (editing?.fields.symbols ?? ''))
  const [envPick, setEnvPick] = useState<ConnectionEnv | null>(mode.kind === 'add' ? (mode.env ?? null) : null)
  // 有真账户和模拟账户两种的，默认是真账户，勾了才是模拟：没勾就按真钱对待，不会把真单当成模拟的。
  const env: ConnectionEnv = editing?.env ?? envPick ?? (info.envs.includes('live') ? 'live' : info.envs[0])
  // 引擎存着的成交方式（改设置时显示现在选的是哪个）。
  const [savedMatching, setSavedMatching] = useState('config')
  const [name, setName] = useState(editing && !editing.autoName ? editing.name : '')
  const [autoPick, setAutoPick] = useState<boolean | null>(editing?.autoConnect ?? null)
  const autoConnect = autoPick ?? defaultAutoConnect(provider, env)
  // 从空态的「本机模拟试跑」来的：成交方式已经选好。
  const [secrets, setSecrets] = useState(() =>
    mode.kind === 'add'
      ? { ...EMPTY_DRAFT, ...mode.prefill, ...(mode.matching ? { matching: mode.matching } : {}) }
      : EMPTY_DRAFT,
  )
  // 整段粘贴填好以后的提醒（带提现权限要提醒关掉；没有交易权限只能看、不能下单）。
  const [pasteResult, setPasteResult] = useState<{ canWithdraw: boolean; canTrade: boolean | null } | null>(null)
  // 「粘贴自动填」没成的原因：读不到剪贴板，或认不出那段文字。
  const [pasteMiss, setPasteMiss] = useState<'denied' | 'unknown' | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<FormError | null>(null)
  // 改引擎的设置多半就是改文件夹：直接摊开。
  const [advanced, setAdvanced] = useState(false)
  const [rekey, setRekey] = useState(false)
  const [guide, setGuide] = useState(false)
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

  const hasFields = info.fields.length > 0
  // 现在只认得 OKX 建好 API 后显示的那段文字（okx-api-paste.ts）。
  const canPaste = provider === 'okx'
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
  const canSubmit = !tooLong && !busy && !cannotStore && vaultDown === null && (!needsKeys || keysReady) && pathReady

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
    if (!canSubmit || done) return
    setError(null)
    setValidated(false)
    const original: Connection =
      editing ??
      newConnection({
        id: accountIdFor(provider, newConnectionId()),
        provider,
        env,
        // 认识的提供方用自动名（跟着语言走），服务报的别的数据源用它自己的名字。
        name: name.trim() || (hasFields ? undefined : label),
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
        if (editing) setRekey(true)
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
    // 让人看见「已绑定」再关窗。
    setDone(true)
    setTimeout(() => onDone(base.id, warnings), DONE_MS)
  }

  // 整段粘贴：贴进任一输入框，认得出就拆开填好（原文不进输入框）；认不出就当普通粘贴。
  const absorbPaste = (event: ClipboardEvent) => {
    if (canPaste && fillFrom(event.clipboardData.getData('text'))) event.preventDefault()
  }
  // 「粘贴自动填」：读剪贴板拆开填好。浏览器不给读，或认不出，就在按钮下面说怎么办。
  const pasteFromClipboard = async () => {
    setPasteMiss(null)
    let text: string
    try {
      text = await navigator.clipboard.readText()
    } catch {
      return setPasteMiss('denied')
    }
    if (!fillFrom(text)) setPasteMiss('unknown')
  }
  const fillFrom = (text: string): boolean => {
    const parsed = parseOkxApiPaste(text)
    if (!parsed) return false
    setPasteMiss(null)
    setSecrets((current) => ({ ...current, apiKey: parsed.apiKey, apiSecret: parsed.apiSecret }))
    if (parsed.remark && name.trim() === '') setName(parsed.remark.slice(0, 60))
    setPasteResult({ canWithdraw: parsed.canWithdraw, canTrade: parsed.canTrade })
    // 口令 OKX 不显示，接着让人打。
    document.getElementById(`${formId}-passphrase`)?.focus()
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
    error?.field === field ? <ErrorNote id={`${formId}-error`} error={error} /> : null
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
        {field.note && <p className="k-help">{field.note()}</p>}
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
            ...connectionChoices(
              connections.filter((item) => item.provider === field.pick && needsSecretsFor(item)),
              rows,
            ),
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
          filled={pasteResult !== null && (field.key === 'apiKey' || field.key === 'apiSecret')}
          onPaste={absorbPaste}
          placeholder={optionalKeys && !localPath ? t`不填就不更换` : field.placeholder?.()}
          invalid={invalid(field.key)}
          describedBy={invalid(field.key) ? `${formId}-error` : undefined}
          onChange={set(field.key)}
        />
        {fieldError(field.key)}
      </>
    )

  const optional = fields.filter((field) => !field.required && !field.top)
  const required = fields.filter((field) => field.required || field.top)
  // 改设置：密钥平时不露出来，点「更换密钥」才有输入框；不保密的（路径、命令）直接能改。
  const hidden = editing !== null && !rekey && fields.some((field) => field.secret) && unchanged
  const canDemo = !editing && info.envs.length > 1
  const nameField = !localPath && (
    <>
      <label htmlFor={`${formId}-name`}>{t({ message: '名称', context: '连接名称' })}</label>
      <TextInput
        id={`${formId}-name`}
        value={name}
        placeholder={defaultName(provider, env, hasFields ? undefined : label)}
        maxLength={60}
        onChange={(event) => setName(event.target.value)}
      />
    </>
  )
  const guideSteps =
    provider === 'okx'
      ? [
          t`登录 OKX，打开「API 管理」，新建一把。练手就先切到「模拟交易」再建。`,
          t`权限勾「读取」；要下单再勾「交易」。提现不用勾。`,
          t`自己设一个 Passphrase 并记下来，OKX 不会再显示。`,
          t`把建好后显示的那段整段复制，回来点「粘贴自动填」。`,
        ]
      : provider === 'binance'
        ? [
            t`登录币安，打开「API 管理」，新建一把，类型选「系统生成（HMAC）」。练手就先切到「模拟交易」再建。`,
            t`「读取」默认就勾着；要下单再勾「现货」和「合约」。提现不用勾。`,
            t`Secret Key 只显示这一次：把 API Key 和 Secret Key 分别复制过来。`,
          ]
        : null
  const help = info.help && <p className="k-help">{info.help()}</p>
  const submitText = editing ? t`保存` : hasAccount(provider) ? t`绑定` : t({ message: '连接', context: '连接按钮' })

  return (
    <form
      className="kc-conn-bind"
      aria-label={editing ? t`设置 ${connectionName(editing)}` : t`添加连接`}
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault()
        void submit(event)
      }}
    >
      {!editing && fields.some((field) => field.secret) && <p className="kc-conn-bind-lead">{t`Key 只存在这台电脑`}</p>}
      {editing && nameField}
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
          <p className="k-help">
            {bitApi === 'securities'
              ? t`美股实时行情。账户、持仓和订单只读，不可下单。`
              : t`账户、持仓和订单只读，不可下单。行情需另接数据源，可单独配置 Alpaca。`}
          </p>
        </>
      )}
      {canPaste && !hidden && (
        <div className="kc-conn-paste">
          <Button
            type="button"
            disabled={busy || cannotStore || vaultDown !== null}
            onClick={() => void pasteFromClipboard()}
          >
            <ClipboardPaste aria-hidden="true" />
            {t`粘贴自动填`}
          </Button>
          {pasteMiss !== null && (
            <p className="kc-okx-note is-warn" role="alert">
              {pasteMiss === 'denied'
                ? t`读不到剪贴板：点一下「API Key」框，按 Ctrl+V 贴进去，会自动拆开。`
                : t`剪贴板里没认出 Key：到 OKX 把建好后显示的那段（apikey、secretkey）整段复制再点。`}
            </p>
          )}
          {pasteResult !== null && (
            <p className="kc-okx-note is-ok" role="status">
              {t`填好了 API Key 和 Secret，还差 Passphrase。`}
            </p>
          )}
        </div>
      )}
      {!hidden &&
        required.map((field) => (
          <Fragment key={bit ? `${bitApi}-${field.key}` : field.key}>{fieldInput(field)}</Fragment>
        ))}
      {hidden && (
        <Button type="button" variant="link" className="kc-conn-bind-link" onClick={() => setRekey(true)}>
          {t`更换密钥…`}
        </Button>
      )}
      {pasteResult?.canWithdraw && (
        <p className="kc-okx-note is-warn" role="alert">
          {t`这把密钥带提现权限，泄露后能把钱转走：到 OKX 把提现关掉。`}
        </p>
      )}
      {pasteResult?.canTrade === false && (
        <p className="kc-okx-note" role="status">
          {t`只能看，不能下单：要下单请给这把密钥加「交易」权限。`}
        </p>
      )}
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
            <p role="alert" id={`${formId}-error`} className="kc-okx-note is-error">{t`跟踪列表最多 200 个字符。`}</p>
          ) : (
            fieldError('symbols')
          )}
          {editing && !unchanged && <p className="k-help">{t`修改接口或跟踪列表后，请重新填写密钥。`}</p>}
          {validated && <p role="status" className="kc-okx-note is-ok">{t`服务验证通过，尚未保存。`}</p>}
        </>
      )}
      {canDemo && (
        <Checkbox checked={env === 'demo'} disabled={busy} onChange={(next) => setEnvPick(next ? 'demo' : 'live')}>
          {info.envRequired ? t`登录的是模拟账户` : t`这是模拟账户的 Key`}
        </Checkbox>
      )}
      {canDemo && info.envRequired && env === 'demo' && (
        <p className="kc-okx-note is-warn">{t`只有 QMT 里登着模拟账户才勾：登着真账户却勾了，会下真单。`}</p>
      )}
      {fieldError('env')}
      {editing && !localPath && (
        <Checkbox checked={autoConnect} onChange={setAutoPick}>
          {t`启动时自动连接`}
        </Checkbox>
      )}
      {duplicate && (
        <p className="kc-okx-note is-error" role="alert">
          {t`已经有一个本地通达信连接了：在它的「设置」里改路径就行。`}
        </p>
      )}
      {cannotStore && (
        <p className="kc-okx-note is-error" role="alert">
          {t`网页版存不了 API Key：密钥要交给本机服务加密保存。请用桌面版打开 KATANA。`}
        </p>
      )}
      {vaultDown !== null && (
        <p className="kc-okx-note is-error" role="alert">
          {vaultDownText(vaultDown)}
        </p>
      )}
      {error && (error.field === null || error.field === 'network') && (
        <ErrorNote id={`${formId}-error`} error={error} />
      )}
      {error && info.process && onPaper && (
        <div className="kc-conn-line">
          <p className="kc-conn-note">{t`只想练手不用引擎：开一个本机模拟账户，马上能下单。`}</p>
          <Button type="button" size="sm" onClick={onPaper}>{t`改开本机模拟`}</Button>
        </div>
      )}
      {test && (
        <p className={`kc-okx-note ${test.ok ? 'is-ok' : 'is-error'}`} role={test.ok ? 'status' : 'alert'}>
          {test.text}
        </p>
      )}
      <Button
        type="submit"
        variant="primary"
        className="kc-conn-bind-go"
        pending={busy}
        disabled={!canSubmit && !busy && !done}
      >
        {done ? (
          <>
            <Check aria-hidden="true" />
            {editing ? t`已保存` : t`已连上`}
          </>
        ) : (
          submitText
        )}
      </Button>
      <div className="kc-conn-bind-foot">
        {guideSteps && (
          <Button type="button" variant="link" aria-expanded={guide} onClick={() => setGuide(!guide)}>
            {t`怎么建 Key？`}
          </Button>
        )}
        {editing && onTest && (
          <Button type="button" variant="link" disabled={testing || busy} onClick={onTest}>
            {testing ? t`正在测试…` : t`测试连接`}
          </Button>
        )}
        {bit && !editing && (
          <Button
            type="button"
            variant="link"
            disabled={!canSubmit || !draftComplete(fields, secrets)}
            onClick={() => void testBit()}
          >{t`测试连接`}</Button>
        )}
      </div>
      {guide && (
        <div className="kc-conn-guide">
          <ol>
            {guideSteps?.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {provider === 'okx' && (
            <a href={OKX_GUIDE_URL} target="_blank" rel="noreferrer noopener">
              {t`完整说明`}
            </a>
          )}
        </div>
      )}
      {(optional.length > 0 || help || (!editing && nameField)) && (
        <details className="kc-conn-extra" open={advanced} onToggle={(event) => setAdvanced(event.currentTarget.open)}>
          <summary>{t`更多选项`}</summary>
          <div className="kc-conn-bind">
            {!editing && nameField}
            {optional.map((field) => (
              <Fragment key={field.key}>{fieldInput(field)}</Fragment>
            ))}
            {help}
          </div>
        </details>
      )}
    </form>
  )
}

/** 错误说明：一句话；码不认得时交易所的原话折叠在下面。 */
function ErrorNote({ id, error }: { id: string; error: FormError }) {
  const { t } = useLingui()
  return (
    <div id={id} className="kc-okx-note is-error" role="alert">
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
  filled = false,
  onChange,
  onPaste,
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
  /** 刚自动填上的：边上亮一下绿。 */
  filled?: boolean
  onChange: (event: { target: { value: string } }) => void
  onPaste?: (event: ClipboardEvent) => void
}) {
  const { t } = useLingui()
  const [seen, setSeen] = useState(false)
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <span className="kc-conn-key" data-filled={filled || undefined}>
        <TextInput
          id={id}
          type={plain || seen ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={onChange}
          onPaste={onPaste}
        />
        {!plain && value !== '' && (
          <button
            type="button"
            className={iconButtonClass()}
            aria-label={seen ? t`隐藏 ${label}` : t`显示 ${label}`}
            onClick={() => setSeen(!seen)}
          >
            {seen ? <EyeOff /> : <Eye />}
          </button>
        )}
      </span>
    </>
  )
}
