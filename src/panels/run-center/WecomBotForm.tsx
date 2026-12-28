// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { MONITOR_POLL_MS, monitorClient, type BotDraft } from '../../connections/service/monitor'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/TextInput'
import { BotChats } from './BotChats'
import { BotStatus } from './BotStatus'
import { SecretInput } from './SecretInput'

// 「设置 › 推送渠道」里加企业微信智能机器人（#3104，TSP M17）。字段照 TSP 的智能机器人设置（frontend/src/pages/settings/Monitoring.tsx 的
// wecom_bot 一节：BotID、Secret、启用开关，tick-stock-panel@2f9c84f，MIT，2026-12-24 读）。TSP 存了就连、状态只在后端日志里；我们是：
// 1. 填 BotID 与 Secret，点「连接」：服务先连一条草稿（不存），状态实时写在下面（凭证不对当场就看到）；
// 2. 在企业微信里给机器人发一句话、或把它拉进群里 @ 它，会话出现在列表里，勾上收提醒的；
// 3. 「保存并发测试消息」：先给勾的会话各发一条测试消息，都发到了才存；没发到不存、表单不动，原因写在按钮下。
// Secret 只经一次请求交给本机服务、存进保险箱，界面以后只看得到 BotID。

type Phase = 'idle' | 'connecting' | 'draft'

export function WecomBotForm({
  takenNames,
  onStart,
  onSaved,
  onCancel,
}: {
  takenNames: readonly string[]
  /** 开始连接：外面把表单钉住（保存后列表会刷新成「有渠道」，不能因此收起表单）。 */
  onStart?: () => void
  onSaved: (note: string) => void
  onCancel?: () => void
}) {
  const { t } = useLingui()
  const [botId, setBotId] = useState('')
  const [secret, setSecret] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [draftId, setDraftId] = useState<string | null>(null)
  const [draft, setDraft] = useState<BotDraft | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [connectError, setConnectError] = useState<string | null>(null)
  /** 卸载时要关掉的草稿（存好了就不关）。 */
  const open = useRef<string | null>(null)

  useEffect(() => {
    if (!draftId) return
    let live = true
    const read = async () => {
      const next = await monitorClient.wecomBotDraft(draftId)
      if (!live) return
      if (next) {
        setDraft(next)
        // 草稿的会话表满了会丢最旧的会话：勾过、又被丢掉的不留在勾选里（保存时服务只收表里有的）。
        setPicked((current) => current.filter((id) => next.chats.some((chat) => chat.id === id)))
      } else {
        // 草稿没了（服务重启、太久没问被关）：回到没连的样子，让人再点一次「连接」。
        setDraftId(null)
        setDraft(null)
        setPhase('idle')
        open.current = null
      }
    }
    void read()
    const timer = setInterval(() => void read(), MONITOR_POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [draftId])
  useEffect(
    () => () => {
      if (open.current) void monitorClient.cancelWecomBot(open.current)
    },
    [],
  )

  /**
   * BotID 或 Secret 一改，连着的那条草稿就不是表单上写的这个机器人了：作废它、清掉会话与勾选，重新连接才能保存
   * （不然保存的是旧机器人，名字却写着新的）。
   */
  const edit = (set: (value: string) => void) => (value: string) => {
    set(value)
    setConnectError(null)
    if (!draftId) return
    void monitorClient.cancelWecomBot(draftId)
    open.current = null
    setDraftId(null)
    setDraft(null)
    setPicked([])
    setFailure(null)
    setPhase('idle')
  }
  /** 请求在路上时锁住：回来的结果得对得上表单上写的凭证。 */
  const locked = phase === 'connecting' || busy

  const connect = async () => {
    onStart?.()
    setPhase('connecting')
    setConnectError(null)
    setFailure(null)
    const result = await monitorClient.connectWecomBot({ botId: botId.trim(), secret: secret.trim() })
    const id = result.ok ? (result.value as { id?: string } | null)?.id : undefined
    if (!id) {
      setPhase(draftId ? 'draft' : 'idle')
      setConnectError(
        !result.ok && result.error === 'bot_exists'
          ? t`这个机器人已经加过了：一个机器人只能连一处，在上面的列表里管它`
          : t`没连上：${result.ok ? t`服务没回草稿号` : result.error}`,
      )
      return
    }
    open.current = id
    setDraftId(id)
    setDraft(null)
    setPicked([])
    setPhase('draft')
  }

  const save = async () => {
    if (!draftId) return
    setBusy(true)
    setFailure(null)
    const base = `${t`智能机器人`} ${botId.trim().slice(0, 40)}`
    const taken = new Set(takenNames)
    let name = base
    for (let n = 2; taken.has(name); n += 1) name = `${base} ${n}`
    const result = await monitorClient.saveWecomBot(draftId, { name, picked })
    setBusy(false)
    const value = result.ok ? (result.value as { ok?: boolean; reason?: string }) : null
    if (!value?.ok) {
      setFailure(
        value
          ? String(value.reason ?? '')
          : !result.ok && result.error === 'vault_unavailable'
            ? t`这台机器的保险箱用不了（只有桌面版能保存密钥），Secret 存不下来`
            : t`服务没收下：${result.ok ? '' : result.error}`,
      )
      return
    }
    open.current = null
    onSaved(t`已保存，测试消息已发到 ${picked.length} 个会话，去企业微信看看`)
  }

  const cancel = () => {
    if (open.current) void monitorClient.cancelWecomBot(open.current)
    open.current = null
    onCancel?.()
  }

  const online = draft?.state.kind === 'online'
  const chats = draft?.chats ?? []
  const canConnect = botId.trim() !== '' && secret.trim() !== '' && phase !== 'connecting'
  return (
    <form
      className="kc-mon-add kc-bot-form"
      aria-label={t`添加企业微信智能机器人`}
      onSubmit={(event) => {
        event.preventDefault()
        if (canConnect) void connect()
      }}
    >
      <p className="kc-mon-hint">
        {t`企业微信管理后台 › 智能机器人：接收消息方式选「API 模式」并用「长连接」，复制 BotID 与 Secret。一个机器人只能连一处，这里连上后别处的连接会被挤下线。`}
      </p>
      <label className="kc-mon-field">
        <span>{t`BotID`}</span>
        <TextInput
          value={botId}
          spellCheck={false}
          autoComplete="off"
          placeholder={t`智能机器人的 BotID`}
          onChange={(event) => edit(setBotId)(event.target.value)}
          disabled={locked}
        />
      </label>
      <div className="kc-mon-field">
        <span>{t`Secret`}</span>
        <SecretInput
          value={secret}
          onValue={edit(setSecret)}
          label={t`Secret`}
          placeholder={t`智能机器人的 Secret`}
          disabled={locked}
        />
        <small>{t`只存在本机保险箱，保存后这里只显示 BotID。`}</small>
      </div>
      <div className="kc-mon-actions">
        <Button
          type="submit"
          size="sm"
          {...(phase === 'draft' ? {} : { variant: 'primary' })}
          disabled={!canConnect || busy}
        >
          {phase === 'connecting' ? t`连接中…` : phase === 'draft' ? t`重新连接` : t`连接`}
        </Button>
        {onCancel && (
          <Button type="button" size="sm" onClick={cancel}>
            {t`取消`}
          </Button>
        )}
      </div>
      {connectError && <p className="kc-mail-result">{connectError}</p>}
      {phase === 'draft' && (
        <div className="kc-bot-draft" aria-live="polite">
          <div className="kc-mon-field">
            <span>{t`连接状态`}</span>
            {draft ? <BotStatus state={draft.state} /> : <small>{t`连接中…`}</small>}
          </div>
          <div className="kc-mon-field">
            <span>{t`收提醒的会话`}</span>
            {chats.length === 0 ? (
              <small className="kc-bot-wait">
                {online
                  ? t`还没有会话：在企业微信里给这个机器人发一句话，或把它拉进群里 @ 它一下，会话会出现在这里。`
                  : t`连上以后，给机器人发过话的单聊和群会出现在这里。`}
              </small>
            ) : (
              <>
                <BotChats chats={chats} picked={picked} onPick={setPicked} />
                <small>
                  {picked.length === 0 ? t`勾上要收提醒的会话；没勾的不发。` : t`将发给 ${picked.length} 个会话`}
                </small>
              </>
            )}
          </div>
          <div className="kc-mon-actions">
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!online || picked.length === 0 || busy}
              onClick={() => void save()}
            >
              {busy ? t`发送中…` : t`保存并发测试消息`}
            </Button>
          </div>
          {failure !== null && (
            <p className="kc-mail-result" role="alert">
              <strong>{t`测试消息没发出去，没有保存：`}</strong>
              {failure}
            </p>
          )}
        </div>
      )}
    </form>
  )
}
