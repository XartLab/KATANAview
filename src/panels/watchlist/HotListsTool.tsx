// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { Flame } from 'lucide-react'
import type { PanelContext } from '../kit/types'
import { HotListsPicker } from './HotListsPicker'

export function HotListsTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const popup = useRef<HTMLDivElement>(null)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className="k-tool k-press-flat"
        aria-label={t`热门榜`}
        title={t({
          message: '热门榜：涨幅、跌幅、成交量、换手、涨停……选一个榜单，在这里显示成只读的列表',
          context: 'tooltip',
        })}
      >
        <Flame aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        ref={popup}
        side="bottom"
        align="start"
        sideOffset={2}
        appearance={{ variant: 'menu' }}
        aria-label={t`热门榜`}
        className="kc-hot-dialog kc-hot-popover"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const active = popup.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
          ;(active ?? popup.current)?.focus()
        }}
      >
        <HotListsPicker ctx={ctx} onClose={() => setOpen(false)}>
          {(body, actions) => (
            <>
              {body}
              <footer className="k-dlg-foot">{actions}</footer>
            </>
          )}
        </HotListsPicker>
      </PopoverContent>
    </Popover>
  )
}
