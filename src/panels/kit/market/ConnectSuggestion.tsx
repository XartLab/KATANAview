// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverContent, PopoverTrigger, StatusIcon } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Info, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { providerName, type Connection } from '../../../connections/connect/connection'
import {
  connectDetected,
  detectedStore,
  dismissSuggestion,
  requestDetected,
  suggestionFor,
  type Suggestion,
} from '../../../connections/sources/detected'
import { localService } from '../../../connections/service/local-service'
import { gentle } from '../../../styles/motion'
import { Button } from '../../../ui/Button'
import { IconButton, iconButtonClass } from '../../../ui/IconButton'
import { Led } from '../../../ui/Led'
import { usePanelHost } from '../host'
import type { PanelContext } from '../types'

// 缺数据的那一格里的一行就地建议（决策记录 0062 第 3 条、0063）：「发现 QMT 账户 880001 · 连接」，点一下就存好、连上；
// 探不到就一行指向这个提供方的连接表单。不弹窗；× 之后这次打开页面期间不再出。ⓘ 点开写为什么出现（哪个信号，0063「提议要可解释」）。
// 动效照 KatanaUI motion.md：出现与收起是高度的 gentle 弹簧加 120ms 线性淡入淡出（§1、§4 的升起，行内只升 4px）；
// 连上以后灯换成对勾、字换成「已连上 …」，停一会儿再收起（数据先到就随空态一起被换掉）。

/** 连上以后「已连上 …」停多久再收：十来个汉字按每秒五六个字读完约 2 秒。起步值，待人工调整。 */
const DONE_HOLD_MS = 2000
const FADE = { duration: 0.12, ease: 'linear' } as const
const ROW = { height: gentle, y: gentle, opacity: FADE }

type Phase = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done' } | { kind: 'failed'; message: string }

export function ConnectSuggestion({ provider, ctx }: { provider: string; ctx: Pick<PanelContext, 'openDialog'> }) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const { detected, dismissed } = useSyncExternalStore(detectedStore.subscribe, detectedStore.get, detectedStore.get)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [held, setHeld] = useState<Suggestion | null>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  // 页面刚打开时服务的地址还没拿到：等它连上（或确定没有）再问，免得先报「没发现」。
  const serviceStatus = () => localService.get().status
  const service = useSyncExternalStore(localService.subscribe, serviceStatus, serviceStatus)
  useEffect(() => {
    if (service !== 'checking') void requestDetected(localService.endpoint())
  }, [service])
  useEffect(() => {
    if (phase.kind !== 'done') return
    const timer = setTimeout(() => setPhase({ kind: 'idle' }), DONE_HOLD_MS)
    return () => clearTimeout(timer)
  }, [phase.kind])

  const live = suggestionFor(provider, { detected, connections, dismissed })
  // 点了以后连接已经加进列表（live 变成 null）：连着、连上的那一会儿仍画点的那一行
  const suggestion = dismissed.has(provider) ? null : phase.kind === 'idle' ? live : (live ?? held)

  const run = async (item: Suggestion) => {
    setHeld(item)
    setPhase({ kind: 'busy' })
    const done = await attempt(item)
    setPhase(done.ok ? { kind: 'done' } : { kind: 'failed', message: done.message })
  }
  const attempt = async (item: Suggestion): Promise<{ ok: true } | { ok: false; message: string }> => {
    if (item.kind === 'reconnect') {
      const result = host.connectionAction({ type: 'setOn', id: item.id, on: true })
      return result.ok ? { ok: true } : { ok: false, message: result.message ?? '' }
    }
    const endpoint = localService.endpoint()
    if (!endpoint || item.kind !== 'detected') return { ok: false, message: '' }
    return connectDetected(endpoint, item, host.connectionAction)
  }
  const dismiss = () => {
    // 焦点在这一行里（点了 ×）：交给同一格里下一个能聚焦的，不掉回页面开头
    const row = rowRef.current
    if (row?.contains(document.activeElement)) nextFocusable(row)?.focus()
    dismissSuggestion(provider)
  }

  return (
    <AnimatePresence initial={false}>
      {suggestion && (
        <motion.div
          key="row"
          ref={rowRef}
          className="kc-suggest"
          data-provider={provider}
          data-phase={phase.kind}
          initial={{ height: 0, opacity: 0, y: 4 }}
          animate={{ height: 'auto', opacity: 1, y: 0 }}
          exit={{ height: 0, opacity: 0, y: 0 }}
          transition={ROW}
        >
          <SuggestionLine
            suggestion={suggestion}
            phase={phase}
            connections={connections}
            onConnect={() => void run(suggestion)}
            onForm={() => ctx.openDialog({ type: 'connections', page: 'connections', add: { provider } })}
            onDismiss={dismiss}
          />
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function SuggestionLine({
  suggestion,
  phase,
  connections,
  onConnect,
  onForm,
  onDismiss,
}: {
  suggestion: Suggestion
  phase: Phase
  connections: readonly Connection[]
  onConnect: () => void
  onForm: () => void
  onDismiss: () => void
}) {
  const { t } = useLingui()
  const { provider } = suggestion
  const name = providerName(provider)
  const found =
    suggestion.kind !== 'detected'
      ? name
      : provider === 'qmt'
        ? t`QMT 账户 ${suggestion.summary}`
        : provider === 'engine'
          ? t`k-atana 引擎`
          : name
  const text =
    phase.kind === 'done'
      ? t`已连上 ${found}`
      : phase.kind === 'failed'
        ? phase.message
          ? t`没连上：${phase.message}`
          : t`没连上 ${found}`
        : suggestion.kind === 'reconnect'
          ? t`${name} 已配置，没连上`
          : suggestion.kind === 'manual'
            ? t`没发现 ${name}`
            : t`发现 ${found}`
  const canConnect = suggestion.kind !== 'manual'
  const verb = t({ message: '连接', context: 'verb' })

  return (
    <div className="kc-suggest-line">
      <span className="kc-suggest-mark" aria-hidden="true">
        <AnimatePresence initial={false}>
          <motion.span
            key={phase.kind === 'done' || phase.kind === 'failed' ? 'result' : 'led'}
            className="kc-suggest-mark-item"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={FADE}
          >
            {phase.kind === 'done' ? (
              <StatusIcon tone="ok" label="" />
            ) : phase.kind === 'failed' ? (
              <StatusIcon tone="danger" label="" />
            ) : (
              <Led
                tone={suggestion.kind === 'detected' ? 'accent' : suggestion.kind === 'reconnect' ? 'warn' : 'off'}
                bare={suggestion.kind === 'manual'}
                small
                label={text}
              />
            )}
          </motion.span>
        </AnimatePresence>
      </span>
      <span className="kc-suggest-text" role="status">
        <AnimatePresence initial={false}>
          <motion.span
            key={text}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={FADE}
          >
            {text}
          </motion.span>
        </AnimatePresence>
      </span>
      {/* 连上以后动作淡出但留着位置：居中的一行不变窄，「已连上」停在原处 */}
      <motion.span
        className="kc-suggest-actions"
        inert={phase.kind === 'done'}
        animate={{ opacity: phase.kind === 'done' ? 0 : 1 }}
        transition={FADE}
      >
        <Why suggestion={suggestion} connections={connections} />
        {phase.kind === 'failed' ? (
          <>
            {canConnect && (
              <Button size="sm" onClick={onConnect}>
                {t`重试`}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={onForm}>
              {t`去连接`}
            </Button>
          </>
        ) : canConnect ? (
          <Button size="sm" pending={phase.kind === 'busy'} onClick={onConnect}>
            {verb}
          </Button>
        ) : (
          <Button size="sm" onClick={onForm}>
            {t`去连接`}
          </Button>
        )}
        <IconButton label={t`不再提示`} className="kc-suggest-close" onClick={onDismiss}>
          <X />
        </IconButton>
      </motion.span>
    </div>
  )
}

/** ⓘ：为什么出现这一行（决策记录 0063「提议要可解释」）：哪个信号，点了会发生什么。 */
function Why({ suggestion, connections }: { suggestion: Suggestion; connections: readonly Connection[] }) {
  const { t } = useLingui()
  const { provider } = suggestion
  const name = providerName(provider)
  const signal =
    suggestion.kind === 'detected'
      ? provider === 'qmt'
        ? t`本机服务在 PATH 上找到 qmtcli，用它读到了资金账号 ${suggestion.summary}。`
        : provider === 'engine'
          ? t`本机服务找到一个含 scripts/katana.py 的 k-atana 文件夹，引擎桥的端口上也没有在跑的引擎。`
          : t`本机服务探到了 ${name}。`
      : suggestion.kind === 'reconnect'
        ? t`连接列表里有「${connections.find((item) => item.id === suggestion.id)?.name ?? name}」，现在没连上。`
        : provider === 'qmt'
          ? t`本机服务在 PATH 上没找到 qmtcli，或它读不到资金账号。`
          : provider === 'engine'
            ? t`本机服务在它的目录附近和家目录下没找到含 scripts/katana.py 的文件夹。`
            : t`本机服务没探到 ${name}。`
  const where =
    suggestion.kind === 'detected'
      ? (suggestion.fields.command ?? suggestion.fields.folder ?? suggestion.summary)
      : null
  return (
    <Popover>
      <PopoverTrigger className={iconButtonClass('kc-suggest-why')} aria-label={t`为什么出现这一行`}>
        <Info />
      </PopoverTrigger>
      <PopoverContent side="bottom" align="center" sideOffset={4} className="kc-suggest-pop">
        <b>{t`为什么出现这一行`}</b>
        <p>{signal}</p>
        {where && <code>{where}</code>}
        <p className="kc-suggest-pop-foot">
          {suggestion.kind === 'detected'
            ? t`点「连接」和在连接窗里保存走同一条路：本机服务先验，验过才存、才连。点 × 这次打开页面期间不再出。`
            : t`点 × 这次打开页面期间不再出。`}
        </p>
      </PopoverContent>
    </Popover>
  )
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'

/** 这一行之后（同一格里）第一个能聚焦的；后面没有就是这一格本身（不落到前面的「关闭」上，免得回车把面板关了）。 */
function nextFocusable(row: HTMLElement): HTMLElement | null {
  const scope = row.closest<HTMLElement>('[role=region], section')
  if (!scope) return null
  const after = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].find(
    (el) => !row.contains(el) && row.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING,
  )
  if (after) return after
  if (!scope.hasAttribute('tabindex')) scope.setAttribute('tabindex', '-1')
  return scope
}
