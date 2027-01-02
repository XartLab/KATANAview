// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { localService, type LocalServiceMonitor } from '../connections/service/local-service'
import { useWorkspaceName } from '../panels/kit/use-workspace-name'
import type { ConsoleController } from '../workspace/store'
import { Button } from '../ui/Button'
import { Keys } from '../ui/Keys'
import { Lcd } from '../ui/Lcd'
import { Led } from '../ui/Led'
import { requestOpenPending, takeOpenPending } from './connections/entry-request'
import {
  createEnterGuard,
  describeGate,
  ENTER_KEY,
  gateStage,
  gateWorkspaces,
  moveGateSelection,
  selectedGateWorkspace,
  type GateStage,
} from './gate-model'
import { awayText, type HandoverTarget } from './agents/handover-model'
import { readLastSeen } from './last-seen'
import { useLocalService, useServiceLink } from './connections/LocalServiceStatus'
import { useHandover } from './agents/use-handover'

// 开屏页（#1350，规格 #1328）：全屏的锦鲤池，正中偏上一块面板说本机服务现在怎么样、坏了怎么修，回车进最近的工作区。
// 不是登录表单：网页版的身份由一次性登录链接换会话 cookie 完成（决策记录 0035）。鱼跟连接状态联动（gate-model.ts 的 mood）。
// 面板写 data-koi-avoid：鱼绕开它、游到下面变暗。一屏一组角括号（signature.md），不用扫描线与警示条纹。
// 这一页的背景是会动的，是 motion.md §7「背景永远静止」与 §5 时长上限的例外，只在这一页（用户 2026-10-27 定，docs/decisions.md）。
// 连上本机服务后列出本机的工作区（#1351）：最近用过的在最上，被别的窗口占着的标「在其他窗口」；↑ ↓ 选、回车或点一行进入，
// 默认选中最近一个没被占着的（gate-model.ts）。没连上时不列，回车照旧进最近的。列表是自选的行皮（kc-wl-row）。
// 交班页（#2353，规格 #2351 M-A）：开屏页回答「我不在的时候发生了什么、现在要我处理什么」，三种去向（gate-model.ts 的 gateStage）：
// 服务正常且没事，直接进工作区（这一页只闪一下）；有事，正中面板换成交班清单（handover-model.ts），点一条进工作台并跳到对应面板；
// 服务有问题，仍是原来的连接诊断。

const KoiPond = lazy(() => import('../ui/koi-pond/KoiPond').then((m) => ({ default: m.KoiPond })))

const PANEL_ID = 'kc-gate-panel'
const INTERACTIVE = 'a, button, summary, input, textarea, select, [role="button"], [contenteditable="true"]'
/** 方向键在这些里面是它们自己的（移光标、改值）。 */
const TEXT_FIELD = 'input, textarea, select, [contenteditable="true"]'
const optionId = (workspaceId: string) => `kc-gate-ws-${workspaceId}`

export function Gate({
  onEnter,
  controller,
  monitor,
}: {
  /** 进工作区：给了 id 进它；没给（没连上、没有可选的）由路由挑最近且没被占着的。 */
  onEnter: (workspaceId?: string) => void | Promise<void>
  controller: ConsoleController
  monitor?: LocalServiceMonitor
}) {
  const { t } = useLingui()
  const service = useLocalService(monitor)
  const link = useServiceLink()
  const source = monitor ?? localService
  const view = describeGate(service, link, source.endpoint()?.url ?? null)
  const [guard] = useState(createEnterGuard)
  const panel = useRef<HTMLElement>(null)
  // 进工作区没成（路由、挑工作区抛错）：退回交班页露出按钮，写明原因，回车可再试。
  const [enterError, setEnterError] = useState<string | null>(null)

  // 交班：打开这一页的时刻与上次离开的时刻（读一次；进了工作台才开始重新记）。
  const [openedAt] = useState(() => Date.now())
  const [leftAt] = useState(() => readLastSeen())
  const { handover, ready } = useHandover(controller, view.kind === 'connected', openedAt)
  const decided = gateStage({
    kind: view.kind,
    ready,
    hasNews: handover.hasNews,
    allKnown: handover.allKnown,
    enterFailed: enterError !== null,
  })
  // 交班清单一旦亮出来就不收回去：人在看的时候别的地方把事处理掉了，也不能把页面换成直接进工作区。
  const [sawHandover, setSawHandover] = useState(false)
  const stage: GateStage = sawHandover && decided === 'enter' ? 'handover' : decided
  if (decided === 'handover' && !sawHandover) setSawHandover(true)

  // 本机的工作区与谁占着哪个：占着的窗口可能刚关，打开这一页时重新问一遍。
  const nameOf = useWorkspaceName()
  const workspace = useSelector(controller.store, (state) => state.workspace)
  const elsewhere = useSyncExternalStore(controller.locks.subscribe, controller.locks.elsewhere)
  useEffect(() => {
    void controller.locks.refresh()
  }, [controller])
  const rows = useMemo(() => gateWorkspaces(workspace, elsewhere), [workspace, elsewhere])
  // 诊断页照旧：连着服务就列出全部工作区；交班页只有不止一个时才列（只有一个没得选）。
  const listed =
    service.status === 'connected' && (stage === 'diagnose' ? rows.length > 0 : stage === 'handover' && rows.length > 1)
  const [picked, setPicked] = useState<string | null>(null)
  const selected = listed ? selectedGateWorkspace(rows, picked) : null

  // start：进入真的开始了才调（被「正在进入」挡掉的那次不该留下请求）。失败不往外抛：记下原因，页面退回有按钮的状态。
  const enter = (workspaceId: string | null = selected, start?: () => void): Promise<boolean> =>
    guard(() => onEnter(workspaceId ?? undefined), start).then((outcome) => {
      if (outcome === null) return false
      if (outcome.ok) {
        setEnterError(null)
        return true
      }
      takeOpenPending()
      setEnterError(outcome.message)
      return false
    })
  // 交班清单里点一条：进工作台，再把对应的面板切到前台（没有就加）。待确认没有面板，请顶栏打开它的对话框。
  // 工作区被别的窗口占着时这个窗口没拿到它，不去动当前工作区的布局。
  const jump = (target: HandoverTarget) => {
    void enter(selected, target.kind === 'pending' ? () => requestOpenPending() : undefined).then((entered) => {
      if (!entered || target.kind !== 'panel') return
      if (controller.locks.held().has(controller.store.state.workspace.activeWorkspaceId))
        controller.showPanel(target.panel)
    })
  }
  const move = useEffectEvent((step: 1 | -1) => {
    if (listed) setPicked(moveGateSelection(rows, selected, step))
  })
  // useEffectEvent 只能在 effect 里调用，不能当 onClick 传给按钮：按钮用上面的普通函数。
  const enterByKey = useEffectEvent(() => {
    if (stage === 'handover' || stage === 'diagnose') void enter()
  })
  // 清单亮出来的时候焦点放到「进入工作台」：回车仍是「进入」，键盘与读屏的人不用先从页面顶上找起；往上 Shift+Tab 是清单的各行。
  // 只在刚亮出来时放一次，清单每 3 秒刷新不抢焦点。
  const focusEnter = useEffectEvent(() => {
    const buttons = panel.current?.querySelectorAll<HTMLElement>('.kc-gate-actions button')
    buttons?.[buttons.length - 1]?.focus()
  })
  useEffect(() => {
    if (stage === 'handover') focusEnter()
  }, [stage])
  // 服务正常、没事：直接进上次的工作区（让路由挑「最近且没被占着」的）。
  const autoEnter = useEffectEvent(() => void enter(null))
  useEffect(() => {
    if (stage === 'enter') autoEnter()
  }, [stage])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !event.defaultPrevented) {
        if (event.target instanceof Element && event.target.closest(TEXT_FIELD)) return
        event.preventDefault()
        move(event.key === 'ArrowDown' ? 1 : -1)
        return
      }
      if (event.key !== ENTER_KEY || event.defaultPrevented || event.isComposing) return
      // 焦点在按钮、链接、输入框上时回车是它们自己的事（按钮的回车就是点击）。
      if (event.target instanceof Element && event.target.closest(INTERACTIVE)) return
      event.preventDefault()
      enterByKey()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const readout = view.readout
  const away = awayText(leftAt, openedAt)
  const waiting = stage === 'wait' || stage === 'enter'
  const title =
    stage === 'handover' ? t`你不在的时候` : waiting && view.kind === 'connected' ? t`正在看你不在时的变化` : view.title
  const led = stage === 'handover' ? 'warn' : waiting ? 'on' : view.led
  const serviceLine =
    readout === null
      ? null
      : [t`本机服务`, readout.address, readout.latencyMs === null ? null : `${Math.round(readout.latencyMs)} ms`]
          .filter((part) => part !== null && part !== '')
          .join(' · ')
  return (
    <main className="kc-gate" aria-labelledby="kc-gate-title">
      <Suspense fallback={null}>
        <KoiPond className="kc-gate-pond" mood={view.mood} anchor={`#${PANEL_ID}`} leaps />
      </Suspense>
      <section ref={panel} id={PANEL_ID} className="kc-gate-panel" data-stage={stage} data-koi-avoid>
        <span className="kc-gate-brackets" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </span>
        <h1 className="kc-gate-mark">KATANA</h1>
        <p className="kc-gate-status" role="status">
          <span aria-hidden="true">
            <Led state={led} label={title} />
          </span>
          <span id="kc-gate-title" data-kind={stage === 'handover' ? 'handover' : view.kind}>
            {title}
          </span>
          {stage === 'handover' && away !== null && <span className="kc-gate-away">{away}</span>}
        </p>
        {enterError !== null && (
          <p className="kc-gate-detail" role="alert">
            {t`没能进入工作台：${enterError}`}
          </p>
        )}
        {stage === 'diagnose' && (
          <>
            {view.detail !== null && <p className="kc-gate-detail">{view.detail}</p>}
            {view.command !== null && (
              <>
                <p className="kc-gate-detail">{t`在终端里运行：`}</p>
                <code className="kc-gate-command">{view.command}</code>
              </>
            )}
            <div className="kc-gate-readout">
              <Lcd label={t`地址`} value={readout && readout.address !== '' ? readout.address : null} />
              <Lcd label={t`延迟`} value={readout?.latencyMs == null ? null : `${Math.round(readout.latencyMs)} ms`} />
            </div>
          </>
        )}
        {stage === 'handover' && (
          // data-koi-ignore：点在清单上不是喂鱼。每一行都是按钮，点了进工作台并跳到对应的面板。
          <div className="kc-handover" data-koi-ignore>
            {handover.groups.length === 0 && <p className="kc-handover-unknown">{t`没有要处理的事`}</p>}
            {handover.groups.map((group) => (
              <section key={group.id} className="kc-handover-group" aria-label={group.title}>
                <h2 className="kc-handover-head">
                  <span>{group.title}</span>
                  {group.count !== null && <span className="kc-handover-count">{group.count}</span>}
                </h2>
                {group.unknown !== null && <p className="kc-handover-unknown">{group.unknown}</p>}
                <ul>
                  {group.rows.map((row) => (
                    <li key={row.id}>
                      <button type="button" className="kc-handover-row" onClick={() => jump(group.target)}>
                        <span className="kc-handover-text">{row.text}</span>
                        {row.detail !== null && <span className="kc-handover-detail">{row.detail}</span>}
                      </button>
                    </li>
                  ))}
                  {group.more > 0 && (
                    <li>
                      <button
                        type="button"
                        className="kc-handover-row is-more"
                        aria-label={t`${group.title}：还有 ${group.more} 条`}
                        onClick={() => jump(group.target)}
                      >
                        {t`还有 ${group.more} 条`}
                      </button>
                    </li>
                  )}
                </ul>
              </section>
            ))}
          </div>
        )}
        {listed && (
          // 点一行就进；方向键在页面上任何地方都能选（焦点不用先进列表）。data-koi-ignore：点在列表上不是喂鱼。
          <div
            role="listbox"
            aria-label={t`工作区`}
            className="kc-wl-grid is-compact kc-gate-workspaces"
            tabIndex={0}
            aria-activedescendant={selected === null ? undefined : optionId(selected)}
            data-koi-ignore
          >
            {rows.map(({ workspace: item, taken }) => (
              <div
                key={item.id}
                id={optionId(item.id)}
                role="option"
                aria-selected={item.id === selected}
                className={item.id === selected ? 'kc-wl-row is-selected is-cursor' : 'kc-wl-row'}
                onClick={() => {
                  setPicked(item.id)
                  void enter(item.id)
                }}
              >
                <span className="kc-wl-col">{nameOf(item)}</span>
                <span className="kc-wl-col is-end">{taken ? t`在其他窗口` : ''}</span>
              </div>
            ))}
          </div>
        )}
        {(stage === 'handover' || stage === 'diagnose') && (
          <div className="kc-gate-actions">
            {stage === 'diagnose' && view.retry && (
              <Button
                onClick={() => {
                  source.refresh()
                }}
              >
                {t`重试`}
              </Button>
            )}
            <Button variant="primary" onClick={() => void enter()}>
              {t`进入工作台`}
              <Keys combo="Enter" />
            </Button>
          </div>
        )}
        {stage === 'handover' && serviceLine !== null && readout !== null && (
          // 地址、延迟、版本收成一行灰字，点开才看细节（规格 #2351 M-A 第 4 条）。
          <details className="kc-gate-service" data-koi-ignore>
            <summary>{serviceLine}</summary>
            <dl>
              <dt>{t`地址`}</dt>
              <dd>{readout.address === '' ? '—' : readout.address}</dd>
              <dt>{t`延迟`}</dt>
              <dd>{readout.latencyMs === null ? '—' : `${Math.round(readout.latencyMs)} ms`}</dd>
              <dt>{t`版本`}</dt>
              <dd>{service.status === 'connected' ? service.version : '—'}</dd>
            </dl>
          </details>
        )}
        {stage !== 'wait' && stage !== 'enter' && <p className="kc-gate-hint">{t`点一下水面，喂鱼`}</p>}
      </section>
    </main>
  )
}
