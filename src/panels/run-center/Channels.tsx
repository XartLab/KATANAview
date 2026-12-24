// SPDX-License-Identifier: AGPL-3.0-only
import '../../styles/run-center.css'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { monitorClient, type Destination, type MonitorView } from '../../connections/service/monitor'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MenuItemLabel,
} from '@katana-ui/react'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { detectChannel } from './channel-detect'
import { ChannelMark } from '../../ui/ChannelMark'
import { Toggle } from '../../ui/Toggle'
import { BotChats } from './BotChats'
import { BotStatus } from './BotStatus'
import { EmailChannelForm } from './EmailChannelForm'
import { SecretInput } from './SecretInput'
import { WecomBotForm } from './WecomBotForm'

// 「设置 › 通知渠道」的内容：渠道（Webhook：飞书、企业微信、钉钉、Slack、Discord、Telegram、通用 JSON；邮件 SMTP，#3089；
// 企业微信智能机器人长连接，#3104）和最近的推送。
// 渠道只管「发到哪」：开着的渠道会自动收到所有要处理的告警（价格、监控、断线、急停），不用再逐条配；
// 价格提醒、监控规则、静默在运行中心的「告警规则」里（AlertRouting.tsx）。渠道的地址是秘密：只存进服务的保险箱，
// 保险箱用不了（不是桌面版）就不能保存渠道，界面写明，不退回明文。

type Run = (call: Promise<{ ok: boolean; error?: string }>, success?: string) => Promise<void>

export function Channels({
  view,
  refresh,
  show = () => true,
}: {
  view: MonitorView
  refresh: () => void
  /** 设置搜索只留命中的项（项 id：list、deliveries）。 */
  show?: (itemId: string) => boolean
}) {
  useDisplayZone()
  const { t } = useLingui()
  const [note, setNote] = useState<string | null>(null)
  const run: Run = async (call, success) => {
    const result = await call
    setNote(
      result.ok
        ? (success ?? null)
        : (result as { error: string }).error === 'vault_unavailable'
          ? t`这台机器的保险箱用不了（只有桌面版能保存密钥），渠道地址存不下来`
          : t`没有成功：${(result as { error: string }).error}`,
    )
    refresh()
  }
  return (
    <section className="kc-mon-alerts" aria-label={t`渠道与推送记录`}>
      {note && (
        <p className="kc-mon-note" role="status">
          {note}
        </p>
      )}
      {show('list') && (
        <>
          <p className="kc-mon-note">{t`开着的渠道会自动收到所有要处理的告警（价格、监控、断线、急停），不用逐条再配。`}</p>
          <Destinations view={view} run={run} />
        </>
      )}
      {show('deliveries') && <Deliveries view={view} />}
    </section>
  )
}

// 版式照手机 App 的设置页（iOS 设置：带图标方块的分组行，右边开关，次要操作收进菜单）；添加时输入框前的图标随识别结果换成对应品牌（同银行卡输入框认卡组织）。
// 填法照 Apprise：只贴一个地址或 token，类型从地址认出，Telegram 的对话号从机器人收到的消息里找，名称自动取。
function Destinations({ view, run }: { view: MonitorView; run: Run }) {
  const { t } = useLingui()
  const list = view.alerts.destinations
  const [adding, setAdding] = useState(false)
  const [input, setInput] = useState('')
  const [chats, setChats] = useState<readonly { id: string; title: string }[] | null>(null)
  const [chatId, setChatId] = useState('')
  const [finding, setFinding] = useState(false)
  const [lookupNote, setLookupNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [secret, setSecret] = useState('')
  const [help, setHelp] = useState<Exclude<Destination['preset'], 'json' | 'email' | 'wecom-bot'> | null>(null)
  /** 添加哪一类：贴机器人地址、填邮箱（#3089），或连企业微信智能机器人（#3104）。 */
  const [kind, setKind] = useState<'hook' | 'email' | 'bot'>('hook')
  /** 正在改哪个智能机器人渠道的会话勾选。 */
  const [choosing, setChoosing] = useState<string | null>(null)
  const open = adding || list.length === 0
  const names: Record<Destination['preset'], string> = {
    feishu: t`飞书`,
    wecom: t`企业微信`,
    dingtalk: t`钉钉`,
    slack: 'Slack',
    discord: 'Discord',
    telegram: 'Telegram',
    json: t`通用 JSON 地址`,
    email: t`邮件`,
    'wecom-bot': t`企业微信智能机器人`,
  }
  const how = {
    feishu: t`飞书：群设置 → 群机器人 → 添加机器人 → 自定义机器人，复制 Webhook 地址。安全设置里选了「签名校验」的话，把密钥填到下面。`,
    wecom: t`企业微信：在群聊里 添加群机器人 → 新建，复制 Webhook 地址。每个机器人每分钟最多收 20 条。`,
    dingtalk: t`钉钉：群设置 → 机器人 → 添加机器人 → 自定义，安全设置选「加签」，复制 Webhook 地址和以 SEC 开头的密钥。`,
    slack: t`Slack：在 api.slack.com/apps 新建 App → Incoming Webhooks → 开启并添加到频道，复制 Webhook URL。`,
    discord: t`Discord：编辑频道 → 整合 → Webhook → 新建，复制 Webhook URL。`,
    telegram: t`Telegram：在 Telegram 里找 @BotFather，发 /newbot，复制它给的 token。`,
  }
  const found = detectChannel(input)
  const preset = found.preset === 'email' ? null : found.preset
  const needChat = preset === 'telegram'
  const canSign = preset === 'feishu' || preset === 'dingtalk'
  const ready = preset !== null && (!needChat || chatId !== '')
  const reset = () => {
    setInput('')
    setChats(null)
    setChatId('')
    setSecret('')
    setLookupNote(null)
    setAdding(false)
    setKind('hook')
  }
  const change = (value: string) => {
    setInput(value)
    setChats(null)
    setChatId('')
    setSecret('')
    setLookupNote(null)
  }
  const findChats = async () => {
    setFinding(true)
    const result = await monitorClient.telegramChats(found.secret)
    setFinding(false)
    const value = result.ok
      ? (result.value as { ok?: boolean; chats?: { id: string; title: string }[]; reason?: string })
      : null
    if (!value?.ok || !value.chats) {
      setLookupNote(
        value?.reason === 'invalid_token' ? t`这个 token 不对，回 @BotFather 再复制一次` : t`连不上 Telegram，稍后再试`,
      )
      return
    }
    setChats(value.chats)
    if (value.chats.length === 0) setLookupNote(t`机器人还没收到消息：先在 Telegram 里给它发一句话，再点一次`)
    else {
      setLookupNote(null)
      if (value.chats.length === 1) setChatId(value.chats[0]!.id)
    }
  }
  const save = async () => {
    if (!preset) return
    setBusy(true)
    const base = names[preset]
    const taken = new Set(list.map((item) => item.name))
    let name = base
    for (let n = 2; taken.has(name); n += 1) name = `${base} ${n}`
    const added = await monitorClient.addDestination({
      name,
      url: preset === 'telegram' ? `https://api.telegram.org/bot${found.secret}/sendMessage` : found.secret,
      preset,
      ...(preset === 'telegram' ? { chatId } : {}),
      ...(canSign && secret.trim() !== '' ? { secret: secret.trim() } : {}),
    })
    const id = added.ok ? (added.value as { id?: string } | null)?.id : undefined
    if (!added.ok || !id) {
      await run(Promise.resolve(added))
      setBusy(false)
      return
    }
    reset()
    const tested = await monitorClient.testDestination(id)
    const verdict = tested.ok
      ? (tested.value as { ok?: boolean; reason?: string })
      : { ok: false, reason: tested.error }
    await run(
      Promise.resolve({ ok: true }),
      verdict.ok === false
        ? t`已保存，但测试消息没发出去（${String(verdict.reason)}）。检查一下地址对不对`
        : t`已保存，测试消息已发出，去看看有没有收到`,
    )
    setBusy(false)
  }
  return (
    <div className="kc-mon-group" role="group" aria-label={t`通知渠道`}>
      <div className="kc-mon-head">
        <h5>{t`通知渠道`}</h5>
        {!open && (
          <Button size="sm" onClick={() => setAdding(true)}>
            {t`添加渠道`}
          </Button>
        )}
      </div>
      {list.length === 0 && <p className="kc-mon-empty">{t`还没有渠道，要人处理的事现在只进通知中心。`}</p>}
      {list.length > 0 && (
        <ul className="kc-chan-list">
          {list.map((item) => (
            <li key={item.id} className="kc-chan-row" data-preset={item.preset}>
              <ChannelMark preset={item.preset} />
              <span className="kc-chan-text">
                <strong>{item.name}</strong>
                {item.preset === 'wecom-bot' ? (
                  <BotRowDetail item={item} />
                ) : (
                  <small>
                    {item.enabled ? t`已开启` : t`已关闭`} ·{' '}
                    {item.preset === 'email'
                      ? item.mail
                        ? t`${item.mail.host}:${item.mail.port} → ${item.mail.to.length} 个收件人`
                        : t`保险箱里读不出这个邮箱的设置，删掉重新添加`
                      : (item.host ?? t`地址读不出来`)}
                    {item.signed ? ` · ${t`已加签`}` : ''}
                  </small>
                )}
              </span>
              {item.preset === 'wecom-bot' && item.bot && (
                <Button
                  size="sm"
                  aria-expanded={choosing === item.id}
                  onClick={() => setChoosing(choosing === item.id ? null : item.id)}
                >
                  {choosing === item.id ? t`收起会话` : t`选会话`}
                </Button>
              )}
              {item.preset === 'wecom-bot' &&
                item.enabled &&
                (item.botState?.kind === 'kicked' || item.botState?.kind === 'auth') && (
                  <Button size="sm" onClick={() => void run(monitorClient.reconnectBot(item.id), t`正在重新连接…`)}>
                    {t`重新连接`}
                  </Button>
                )}
              <Toggle
                checked={item.enabled}
                label={t`开关：${item.name}`}
                onChange={(next) => void run(monitorClient.setDestinationEnabled(item.id, next))}
              />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" aria-label={t`更多：${item.name}`}>
                    ⋯
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() =>
                      void run(
                        monitorClient
                          .testDestination(item.id)
                          .then((r) =>
                            r.ok && (r.value as { ok?: boolean }).ok === false
                              ? { ok: false, error: String((r.value as { reason?: string }).reason) }
                              : r,
                          ),
                        item.preset === 'email' ? t`测试邮件已发出，去收件箱看看` : t`测试消息已发出`,
                      )
                    }
                  >
                    <MenuItemLabel>{item.preset === 'email' ? t`发测试邮件` : t`发测试消息`}</MenuItemLabel>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void run(monitorClient.removeDestination(item.id))}>
                    <MenuItemLabel>{t`删除`}</MenuItemLabel>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {choosing === item.id && item.bot && (
                <div className="kc-bot-choose">
                  {item.bot.full && (
                    <small className="kc-bot-full">{t`会话表满了，又都勾着：新会话不再记下。取消勾几个，新会话才进得来。`}</small>
                  )}
                  {item.bot.chats.length === 0 ? (
                    <small>{t`还没有会话：在企业微信里给机器人发一句话或把它拉进群，会话会出现在这里。`}</small>
                  ) : (
                    <BotChats
                      chats={item.bot.chats}
                      picked={item.bot.picked}
                      onPick={(next) => void run(monitorClient.setBotChats(item.id, next))}
                    />
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <div className="kc-chan-kind">
          <Segmented
            label={t`添加哪一类渠道`}
            value={kind}
            options={[
              ['hook', t`机器人地址`],
              ['email', t`邮件`],
              ['bot', t`智能机器人`],
            ]}
            onValue={(value) => {
              setKind(value as 'hook' | 'email' | 'bot')
              // 选了类别就算在添加：列表从空变成有（保存后到测试回来之间的一次刷新）时表单不收起、不丢填的内容。
              setAdding(true)
            }}
          />
        </div>
      )}
      {open && kind === 'email' && (
        <EmailChannelForm
          takenNames={list.map((item) => item.name)}
          onStart={() => setAdding(true)}
          {...(view.alerts.updown ? { updown: view.alerts.updown } : {})}
          onSaved={(note) => {
            reset()
            void run(Promise.resolve({ ok: true }), note)
          }}
          {...(list.length > 0 ? { onCancel: reset } : {})}
        />
      )}
      {open && kind === 'bot' && (
        <WecomBotForm
          takenNames={list.map((item) => item.name)}
          onStart={() => setAdding(true)}
          onSaved={(note) => {
            reset()
            void run(Promise.resolve({ ok: true }), note)
          }}
          {...(list.length > 0 ? { onCancel: reset } : {})}
        />
      )}
      {open && kind === 'hook' && (
        <form
          className="kc-mon-add"
          onSubmit={(event) => {
            event.preventDefault()
            if (ready && !busy) void save()
          }}
        >
          <label className="kc-mon-field">
            <span>{t`粘贴机器人地址`}</span>
            <SecretInput
              value={input}
              onValue={change}
              placeholder={t`Webhook 地址，或 Telegram 的 Bot Token`}
              lead={<ChannelMark preset={preset} size={24} />}
            />
            <small>
              {input.trim() === ''
                ? t`地址等于密码，只存在本机保险箱。`
                : preset
                  ? t`识别为：${names[preset]}`
                  : t`认不出这是什么，检查有没有复制完整`}
            </small>
          </label>
          {input.trim() === '' && (
            <div className="kc-chan-how">
              <div className="kc-chan-picks" role="group" aria-label={t`地址去哪拿`}>
                {(['feishu', 'wecom', 'dingtalk', 'slack', 'discord', 'telegram'] as const).map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="kc-chan-pick"
                    aria-pressed={help === id}
                    onClick={() => setHelp(help === id ? null : id)}
                  >
                    <ChannelMark preset={id} size={20} />
                    {names[id]}
                  </button>
                ))}
              </div>
              {help && <small>{how[help]}</small>}
            </div>
          )}
          {canSign && (
            <label className="kc-mon-field">
              <span>{t`签名密钥（可选）`}</span>
              <SecretInput value={secret} onValue={setSecret} placeholder={t`机器人开了签名校验才要填`} />
              <small>
                {preset === 'feishu'
                  ? t`飞书机器人的安全设置里选了「签名校验」，就把那串密钥填在这里；没选就留空。`
                  : t`钉钉机器人的安全设置里选了「加签」，就把以 SEC 开头的密钥填在这里；没选就留空。`}
              </small>
            </label>
          )}
          {needChat && (
            <div className="kc-mon-field">
              <span>{t`发到哪个对话`}</span>
              {chats && chats.length > 1 ? (
                <Segmented
                  label={t`对话`}
                  value={chatId}
                  options={chats.map((chat) => [chat.id, chat.title] as const)}
                  onValue={setChatId}
                />
              ) : chatId ? (
                <small>{chats?.find((chat) => chat.id === chatId)?.title}</small>
              ) : (
                <small>{t`先在 Telegram 里给这个机器人发一句话，再点下面的按钮。`}</small>
              )}
              {!chatId && (
                <Button type="button" size="sm" disabled={finding} onClick={() => void findChats()}>
                  {finding ? t`查找中…` : t`找到对话`}
                </Button>
              )}
              {lookupNote && <small role="status">{lookupNote}</small>}
            </div>
          )}
          <div className="kc-mon-actions">
            <Button type="submit" variant="primary" size="sm" disabled={!ready || busy}>
              {busy ? t`保存并测试中…` : t`保存并发测试消息`}
            </Button>
            {list.length > 0 && (
              <Button type="button" size="sm" onClick={reset}>
                {t`取消`}
              </Button>
            )}
          </div>
        </form>
      )}
    </div>
  )
}

/** 智能机器人渠道那一行的第二行：连接状态，和勾了几个会话。 */
function BotRowDetail({ item }: { item: Destination }) {
  const { t } = useLingui()
  if (!item.bot) return <small>{t`保险箱里读不出这个机器人的 BotID 与 Secret，删掉重新添加`}</small>
  const picked = item.bot.picked.length
  return (
    <small className="kc-bot-row">
      {item.botState && <BotStatus state={item.botState} short />}
      <span>
        {picked === 0 ? t`还没勾会话，提醒发不出去` : t`发给 ${picked} 个会话（共记下 ${item.bot.chats.length} 个）`}
      </span>
    </small>
  )
}

function Deliveries({ view }: { view: MonitorView }) {
  const { t } = useLingui()
  const items = view.alerts.deliveries
  return (
    <div className="kc-mon-group" role="group" aria-label={t`最近的推送`}>
      <h5>{t`最近的推送`}</h5>
      {items.length === 0 ? (
        <p className="kc-mon-empty">{t`还没有推送过`}</p>
      ) : (
        <ul>
          {items.slice(0, 20).map((item, index) => (
            <li key={`${item.at}|${item.destination}|${index}`} data-ok={item.ok}>
              <time>{formatDateTime(item.at)}</time>
              <strong>{item.destination}</strong>
              {item.code === 'task.report' && <span>{t`任务报告`}</span>}
              <span>{item.ok ? t`已发送` : t`失败`}</span>
              {item.reason && <span className="kc-mon-bad">{item.reason}</span>}
              {item.count > 1 && <span>{t`合并了 ${item.count} 条`}</span>}
              {item.escalated && <span>{t`升级`}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
