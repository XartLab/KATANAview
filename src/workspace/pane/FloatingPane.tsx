// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ExternalLink, Minimize2 } from 'lucide-react'
import { createContext, useContext, useLayoutEffect, type ReactNode } from 'react'
import { FloatingWindow, useFloatingWindow } from '@katana-ui/react/blocks'
import { IconButton } from '../../ui/IconButton'

const Floating = createContext<{ detached: boolean; toggle: () => void } | null>(null)

export function FloatButton() {
  const state = useContext(Floating)
  const { t } = useLingui()
  if (!state) return null
  return (
    <IconButton label={state.detached ? t`停靠回工作区` : t`移到浮窗`} onClick={state.toggle}>
      {state.detached ? <Minimize2 /> : <ExternalLink />}
    </IconButton>
  )
}

export function FloatingPane({
  paneId,
  onDetached,
  title,
  children,
}: {
  paneId: string
  /** 移进浮窗、停靠回来（含浮窗被关、格子没了）时告诉画布：浮窗里的面板一直看得见，选联动主面板要算上。 */
  onDetached: (paneId: string, detached: boolean) => void
  title: string
  children: ReactNode
}) {
  const { t } = useLingui()
  const floating = useFloatingWindow()
  useLayoutEffect(() => {
    if (!floating.open) return
    onDetached(paneId, true)
    return () => onDetached(paneId, false)
  }, [floating.open, paneId, onDetached])
  return (
    <Floating.Provider value={{ detached: floating.open, toggle: floating.toggle }}>
      <FloatingWindow
        {...floating.props}
        title={title}
        inPageOnly
        labels={{ close: t`停靠回工作区`, move: t`移动浮窗` }}
        placeholder={
          <IconButton label={t`停靠回工作区`} onClick={floating.toggle}>
            <Minimize2 />
          </IconButton>
        }
      >
        {children}
      </FloatingWindow>
    </Floating.Provider>
  )
}
