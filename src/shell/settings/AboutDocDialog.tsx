// SPDX-License-Identifier: AGPL-3.0-only
import { Markdown } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import type { FinalFocus } from '../../ui/focus-return'
import { useMarkdownLabels } from '../../ui/markdown-helpers'

/** 关于页里读长文的窗：许可全文按原样排（等宽，保留换行），第三方声明按 Markdown 画。内容点开才取。 */
export function AboutDocDialog({
  open,
  onOpenChange,
  title,
  description,
  load,
  markdown,
  finalFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  load: () => Promise<string>
  markdown?: boolean
  finalFocus?: FinalFocus
}) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      plain
      width={880}
      height={640}
      description={description}
      finalFocus={finalFocus}
      footer={<Button onClick={() => onOpenChange(false)}>{t`关闭`}</Button>}
    >
      <DocText load={load} markdown={markdown} />
    </ConsoleDialog>
  )
}

const dropRelativeLinks = () => null

function DocText({ load, markdown }: { load: () => Promise<string>; markdown?: boolean }) {
  const { t } = useLingui()
  const labels = useMarkdownLabels()
  const [state, setState] = useState<{ text: string } | { failed: true } | null>(null)
  useEffect(() => {
    let live = true
    load().then(
      (text) => live && setState({ text }),
      () => live && setState({ failed: true }),
    )
    return () => {
      live = false
    }
  }, [load])
  if (state === null) return <p className="k-help k-dlg-body">{t`正在读…`}</p>
  if ('failed' in state) return <p className="k-help k-dlg-body">{t`没读到：刷新页面再试一次。`}</p>
  return (
    <div className="k-dlg-body kc-about-doc" tabIndex={0}>
      {markdown ? (
        <Markdown text={state.text} resolveLink={dropRelativeLinks} labels={labels} />
      ) : (
        <pre>{state.text}</pre>
      )}
    </div>
  )
}
