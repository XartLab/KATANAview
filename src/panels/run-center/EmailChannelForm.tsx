// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { monitorClient, type EmailSecurity } from '../../connections/service/monitor'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import { Toggle } from '../../ui/Toggle'
import { DEFAULT_PORT, EMAIL_PRESETS, looksLikeMailbox, presetOf, splitRecipients } from './email-presets'
import { SecretInput } from './SecretInput'

// 「设置 › 推送渠道」里加邮件渠道（#3089，TSP M18）。字段照 TSP 的 SMTP 设置（frontend/src/pages/settings/Monitoring.tsx 的邮件一节，
// tick-stock-panel@2f9c84f，MIT，2026-12-24 读）：服务器、端口、加密方式、用户名、授权码、发件人、收件人。我们多了：
// 常见邮箱预设（选了就填好服务器、端口、加密，授权码一栏写这家去哪生成）；登录用户名默认就是发件邮箱；
// 保存时先发一封测试邮件，没发出去就不留这个渠道、表单不清空，原因写在按钮下（TSP 是先存再测，失败只说「详情见后端日志」）。
// 授权码只经一次请求交给本机服务、存进保险箱，界面以后只看得到「已设置」。
// 内网或本机的邮件服务器常常不要登录（TSP 的 send_email 也是用户名为空就不 login）：选「其他邮箱」时可以打开「不需要登录」，
// 用户名与授权码两栏收起、都不发；公共邮箱的预设都要登录，不给这个开关（#3093 评审）。

const CUSTOM = 'custom'

export function EmailChannelForm({
  takenNames,
  updown,
  onStart,
  onSaved,
  onCancel,
}: {
  /** 开始保存：外面把表单钉住（保存后、测试回来前列表会刷新成「有渠道」，不能因此收起表单）。 */
  onStart?: () => void
  takenNames: readonly string[]
  /** 服务记下的涨跌约定（外观设置同步过去的）；旧版服务没有。 */
  updown?: 'intl' | 'cn'
  /** 存好且测试邮件发出去了：外面刷新列表、收起表单。 */
  onSaved: (note: string) => void
  onCancel?: () => void
}) {
  const { t, i18n } = useLingui()
  const [preset, setPreset] = useState<string>(EMAIL_PRESETS[0]!.id)
  const first = EMAIL_PRESETS[0]!
  const [host, setHost] = useState(first.host)
  const [port, setPort] = useState(String(first.port))
  const [security, setSecurity] = useState<EmailSecurity>(first.security)
  const [from, setFrom] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  /** 服务器不要登录（只有「其他邮箱」能开）。 */
  const [noAuth, setNoAuth] = useState(false)
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const picked = EMAIL_PRESETS.find((item) => item.id === preset)
  const withoutLogin = noAuth && picked === undefined
  const recipients = splitRecipients(to)
  const badRecipients = recipients.filter((item) => !looksLikeMailbox(item))
  const portNumber = Number(port)
  const portOk = Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535
  const fromOk = looksLikeMailbox(from.trim())
  const ready =
    host.trim() !== '' &&
    portOk &&
    fromOk &&
    (withoutLogin || password !== '') &&
    recipients.length > 0 &&
    badRecipients.length === 0

  const choose = (id: string) => {
    setPreset(id)
    setFailure(null)
    const next = EMAIL_PRESETS.find((item) => item.id === id)
    if (next) setNoAuth(false)
    if (!next) {
      // 「其他邮箱」：清空服务器让用户自己填，加密与端口留着当前的。
      if (presetOf(host)) setHost('')
      return
    }
    setHost(next.host)
    setPort(String(next.port))
    setSecurity(next.security)
  }
  const changeHost = (value: string) => {
    setHost(value)
    setPreset(presetOf(value)?.id ?? CUSTOM)
  }
  const changeSecurity = (value: string) => {
    const next = value as EmailSecurity
    // 端口还是上一种加密的常用端口，就跟着换成这一种的；用户自己填过别的端口就不动。
    if (Number(port) === DEFAULT_PORT[security]) setPort(String(DEFAULT_PORT[next]))
    setSecurity(next)
  }

  const save = async () => {
    onStart?.()
    setBusy(true)
    setFailure(null)
    // 名字就用发件邮箱：几个邮件渠道并排时一眼分得清（「邮件」「邮件 2」分不清）。服务端名字最多 60 个字符。
    const sender = from.trim()
    const base = sender.slice(0, 56)
    const taken = new Set(takenNames)
    let name = base
    for (let n = 2; taken.has(name); n += 1) name = `${base} ${n}`
    const added = await monitorClient.addEmailDestination({
      name,
      host: host.trim(),
      port: portNumber,
      security,
      from: sender,
      to,
      // 不需要登录：两者都不带（服务端两者都空就不登录）；要登录时用户名不填就用发件邮箱。
      ...(withoutLogin ? {} : { username: username.trim() || sender, password }),
    })
    const id = added.ok ? (added.value as { id?: string } | null)?.id : undefined
    if (!added.ok || !id) {
      setBusy(false)
      setFailure(
        !added.ok && added.error === 'vault_unavailable'
          ? t`这台机器的保险箱用不了（只有桌面版能保存密钥），授权码存不下来`
          : t`没有保存：${added.ok ? t`服务没回渠道号` : added.error}`,
      )
      return
    }
    const tested = await monitorClient.testDestination(id)
    const verdict = tested.ok
      ? (tested.value as { ok?: boolean; reason?: string })
      : { ok: false, reason: tested.error }
    if (verdict.ok === false) {
      // 测试没过：不留这个渠道（留着也发不出去），表单原样，改好再试。
      await monitorClient.removeDestination(id)
      setBusy(false)
      // 服务的原因带着渠道名前缀（「名字：原因」，同 webhook.ts），这里就在这个渠道的表单里，去掉前缀。
      const reason = String(verdict.reason ?? '')
      setFailure(reason.startsWith(name) ? reason.slice(name.length + 1) : reason)
      return
    }
    setBusy(false)
    onSaved(t`已保存，测试邮件已发到 ${recipients.length} 个收件人，去收件箱看看（也看看垃圾邮件）`)
  }

  const presetOptions = [
    ...EMAIL_PRESETS.map((item) => [item.id, i18n._(item.name)] as const),
    [CUSTOM, t`其他邮箱`] as const,
  ]
  return (
    <form
      className="kc-mon-add kc-mail-form"
      aria-label={t`添加邮件渠道`}
      onSubmit={(event) => {
        event.preventDefault()
        if (ready && !busy) void save()
      }}
    >
      <div className="kc-mon-field">
        <span id="kc-mail-preset">{t`邮箱`}</span>
        {/* 预设是一排可点的块（同「地址去哪拿」那一排），一眼看全，不藏在下拉里。 */}
        <div className="kc-mail-picks" role="radiogroup" aria-labelledby="kc-mail-preset">
          {presetOptions.map(([id, text]) => (
            <button
              key={id}
              type="button"
              role="radio"
              className="kc-mail-pick"
              aria-checked={preset === id}
              title={text}
              onClick={() => choose(id)}
            >
              <span className="kc-mail-pick-text">{text}</span>
            </button>
          ))}
        </div>
        {picked?.caveat && <small className="kc-mail-caveat">{i18n._(picked.caveat)}</small>}
      </div>
      <div className="kc-mail-server">
        <label className="kc-mon-field kc-mail-host">
          <span>{t`发信服务器`}</span>
          <TextInput
            value={host}
            spellCheck={false}
            autoComplete="off"
            placeholder="smtp.example.com"
            onChange={(event) => changeHost(event.target.value)}
          />
        </label>
        <label className="kc-mon-field kc-mail-port">
          <span>{t`端口`}</span>
          <TextInput
            value={port}
            inputMode="numeric"
            aria-invalid={!portOk}
            onChange={(event) => setPort(event.target.value.replace(/[^0-9]/g, ''))}
          />
        </label>
      </div>
      <div className="kc-mon-field">
        <span>{t`加密方式`}</span>
        <Segmented
          label={t`加密方式`}
          value={security}
          options={[
            ['ssl', 'SSL'],
            ['starttls', 'STARTTLS'],
            ['none', t`不加密`],
          ]}
          onValue={changeSecurity}
        />
        <small className={security === 'none' ? 'kc-mail-caveat' : undefined}>
          {security === 'ssl'
            ? t`连上就加密，常见端口 465。`
            : security === 'starttls'
              ? t`先连上再升级加密，常见端口 587；服务器不支持就不发，不退回明文。`
              : withoutLogin
                ? t`邮件明文过网络：只给内网或本机的邮件服务器用。`
                : t`授权码和邮件都明文过网络：只给内网或本机的邮件服务器用。`}
        </small>
      </div>
      <label className="kc-mon-field">
        <span>{t`发件邮箱`}</span>
        <TextInput
          type="email"
          value={from}
          spellCheck={false}
          autoComplete="off"
          placeholder="you@qq.com"
          aria-invalid={from.trim() !== '' && !fromOk}
          onChange={(event) => setFrom(event.target.value)}
        />
        {from.trim() !== '' && !fromOk && <small className="kc-mon-bad">{t`这不像一个邮箱地址`}</small>}
      </label>
      {picked === undefined && (
        <div className="kc-mail-noauth">
          <Toggle checked={noAuth} onChange={setNoAuth} label={t`不需要登录（内网或本机邮件服务器）`} />
          <span className="kc-mon-field">
            <span>{t`不需要登录（内网或本机邮件服务器）`}</span>
            <small>{t`服务器不要用户名和授权码时打开；公共邮箱都要登录。`}</small>
          </span>
        </div>
      )}
      {!withoutLogin && (
        <div className="kc-mon-field">
          <span>{t`授权码`}</span>
          <SecretInput
            value={password}
            onValue={setPassword}
            label={t`授权码`}
            placeholder={t`邮箱设置里生成的授权码`}
          />
          <small>
            {picked ? i18n._(picked.secretHint) : t`多数邮箱要在设置里开 SMTP 并生成授权码，不是登录密码。`}
          </small>
          <small>{t`只存在本机保险箱，保存后这里只显示「已设置」。`}</small>
        </div>
      )}
      <label className="kc-mon-field">
        <span>{t`收件人`}</span>
        <TextInput
          value={to}
          spellCheck={false}
          autoComplete="off"
          placeholder={t`多个用逗号或空格分开`}
          aria-invalid={badRecipients.length > 0}
          onChange={(event) => setTo(event.target.value)}
        />
        <small className={badRecipients.length > 0 ? 'kc-mon-bad' : undefined}>
          {badRecipients.length > 0
            ? t`这些不像邮箱地址：${badRecipients.join('、')}`
            : recipients.length > 0
              ? t`发给 ${recipients.length} 个地址`
              : t`可以写自己，也可以写几个人`}
        </small>
      </label>
      {!withoutLogin && (
        <label className="kc-mon-field">
          <span>{t`登录用户名（可选）`}</span>
          <TextInput
            value={username}
            spellCheck={false}
            autoComplete="off"
            placeholder={fromOk ? from.trim() : t`不填就用发件邮箱`}
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>
      )}
      <p className="kc-mon-hint">
        {t`邮件有纯文本和 HTML 两份；HTML 里的涨跌色跟「设置 › 外观」的涨跌颜色走`}
        {updown === 'cn' ? t`（现在是红涨绿跌）` : updown === 'intl' ? t`（现在是绿涨红跌）` : ''}
      </p>
      <div className="kc-mon-actions">
        <Button type="submit" variant="primary" size="sm" disabled={!ready || busy}>
          {busy ? t`保存并发送中…` : t`保存并发测试邮件`}
        </Button>
        {onCancel && (
          <Button type="button" size="sm" onClick={onCancel}>
            {t`取消`}
          </Button>
        )}
      </div>
      {failure !== null && (
        <p className="kc-mail-result" role="alert">
          <strong>{t`测试邮件没发出去，没有保存：`}</strong>
          {failure}
        </p>
      )}
    </form>
  )
}
