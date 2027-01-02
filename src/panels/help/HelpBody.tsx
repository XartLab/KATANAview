// SPDX-License-Identifier: AGPL-3.0-only
import { Markdown } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import '../../styles/help.css'
import { useMarkdownLabels } from '../../ui/markdown-helpers'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { parseHelpAddress, type HelpTarget } from './help-address'
import { postReveal, useReveal } from './help-reveal'
import {
  allHelpDocs,
  helpTitle,
  isHelpDoc,
  loadHelpDoc,
  packHelpDocs,
  resolveHelpLink,
  subscribePackHelp,
} from './help-docs'

// 帮助（#1462）：docs/user/ 的用户文档随应用打包，在这里只读地渲染（中文为主，个别有 en/ 英文版）。状态是 { doc, anchor }（设置里的 doc、anchor），
// 地址写法见 help-address.ts；换文档、跳锚点都走 ctx.dispatch，跟 window.katana 是同一个入口。
// doc 为空是目录页（列出全部文档，标题取各篇第一个 # 标题）。不访问网络：文档是应用自己的静态文件。

type Navigate = (target: HelpTarget) => void

function Directory({ navigate }: { navigate: Navigate }) {
  const { t } = useLingui()
  const [titles, setTitles] = useState<Record<string, string> | null>(null)
  const extra = useSyncExternalStore(subscribePackHelp, packHelpDocs, packHelpDocs)
  const names = allHelpDocs(extra)
  useEffect(() => {
    let live = true
    void Promise.all(names.map((name) => loadHelpDoc(name).then((text) => [name, helpTitle(name, text)] as const)))
      .then((entries) => live && setTitles(Object.fromEntries(entries)))
      .catch(() => live && setTitles({}))
    return () => {
      live = false
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- names 由 extra 算出，extra 变了才重取
  }, [extra])
  return (
    <div className="kc-help-directory">
      <h1>{t`帮助文档`}</h1>
      {titles === null ? (
        <p className="kc-help-note">{t`正在读文档目录…`}</p>
      ) : (
        <ul>
          {names.map((name) => (
            <li key={name}>
              <button type="button" onClick={() => navigate({ doc: name, anchor: '' })}>
                {titles[name] ?? name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Doc({ doc, anchor, reveal, navigate }: { doc: string; anchor: string; reveal: number; navigate: Navigate }) {
  const { i18n } = useLingui()
  const [state, setState] = useState<{ text: string } | { failed: true } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let live = true
    loadHelpDoc(doc, anchor).then(
      (text) => live && setState({ text }),
      () => live && setState({ failed: true }),
    )
    return () => {
      live = false
    }
    // 换语言、换章节要重取：有的文档有英文节选，节选里没有这一节就用中文全文。
  }, [doc, anchor, i18n.locale])
  const labels = useMarkdownLabels()
  const resolve = useCallback((href: string) => resolveHelpLink(doc, href), [doc])
  const open = (address: string) => {
    const target = parseHelpAddress(address)
    if (target) navigate(target)
  }
  const text = state !== null && 'text' in state ? state.text : null
  // 定位：锚点在这篇里就滚到那个标题，找不到（或没给）停在开头。
  useLayoutEffect(() => {
    const scroller = root.current
    if (!scroller || text === null) return
    const heading = anchor
      ? [...scroller.querySelectorAll<HTMLElement>('[data-anchor]')].find((h) => h.dataset.anchor === anchor)
      : null
    scroller.scrollTop = heading ? heading.offsetTop : 0
  }, [text, anchor, reveal])
  if (state !== null && 'failed' in state) return <FailedDoc navigate={navigate} />
  return (
    <div className="kc-help-doc" ref={root}>
      {text !== null && <Markdown text={text} resolveLink={resolve} onOpenLink={open} labels={labels} />}
    </div>
  )
}

function FailedDoc({ navigate }: { navigate: Navigate }) {
  const { t } = useLingui()
  return (
    <PanelState
      title={t`没有这篇文档`}
      actions={
        <button type="button" className="kc-help-link" onClick={() => navigate({ doc: '', anchor: '' })}>
          {t`回到目录`}
        </button>
      }
    >
      <p>{t`这个地址指的文档没有随应用打包。`}</p>
    </PanelState>
  )
}

export function HelpBody({ ctx }: { ctx: PanelContext }) {
  const doc = String(ctx.settings.doc ?? '')
  const anchor = String(ctx.settings.anchor ?? '')
  const reveal = useReveal(ctx.instance.id)
  // 先清锚点再换文档：换文档那一步渲染时锚点已经是新的。
  const navigate: Navigate = (target) => {
    ctx.dispatch({ type: 'set', key: 'anchor', value: target.anchor })
    ctx.dispatch({ type: 'set', key: 'doc', value: target.doc })
    postReveal(ctx.instance.id)
  }
  const body =
    doc === '' ? (
      <Directory navigate={navigate} />
    ) : isHelpDoc(doc) ? (
      <Doc key={doc} doc={doc} anchor={anchor} reveal={reveal} navigate={navigate} />
    ) : (
      <FailedDoc navigate={navigate} />
    )
  return <div className="kc-help">{body}</div>
}
