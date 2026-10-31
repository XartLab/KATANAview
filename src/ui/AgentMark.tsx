// SPDX-License-Identifier: AGPL-3.0-only
import { Popover } from '@base-ui/react/popover'
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { formatDateTime } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import { Button } from './Button'
import { Led } from './Led'

// 「Agent · 未核对」（#712）：Agent 做的面板、图层、分析工具上常驻的小药丸，人核对过、点「标为已核对」才消失。
// 皮肤照组件卡 StatusLED（design/katana-console/project/components/StatusLED）：6px 琥珀灯（warn = 需要人处理，不是「正常」），
// 灯旁边写字（灯不单靠颜色）；药丸外形同来源角标（.k-cite）。KATANA 自有件，参照产品里没有这个东西。
// ui 不认识工作区：谁、什么时候由调用方给，「标为已核对」由调用方接到控制器上（只有界面能核对，Agent 的接口里没有）。

export function AgentMark({
  agent,
  at,
  what,
  onVerify,
}: {
  /** Agent 的授权键（kind:name）。 */
  agent: string
  /** 做或最后改的时刻（ISO 字符串）。 */
  at: string
  /** 标的是什么：面板（含它放着的分析工具）还是图表上的一个图层，写进弹层的说明。 */
  what: 'panel' | 'layer'
  onVerify: () => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [open, setOpen] = useState(false)
  const time = Date.parse(at)
  const when = Number.isFinite(time) ? formatDateTime(time, zone) : at
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="k-agent-mark"
        title={t({ message: `${agent} 做的或最后改的（${when}），还没人核对`, context: 'tooltip' })}
      >
        <span aria-hidden="true" className="k-agent-mark-led">
          <Led small state="warn" label={t`未核对`} />
        </span>
        <span>
          <Trans>Agent · 未核对</Trans>
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={4}>
          <Popover.Popup className="k-pop k-agent-mark-pop" aria-label={t`Agent 生成 · 未核对`}>
            <p className="k-agent-mark-text">
              {what === 'panel' ? (
                <Trans>
                  这个面板是 Agent {agent} 在 {when}{' '}
                  做的或最后改的，还没人核对过。看过它的定义与算出来的数、确认没问题再标；Agent 之后再改，会回到未核对。
                </Trans>
              ) : (
                <Trans>
                  这个图层是 Agent {agent} 在 {when}{' '}
                  加的或最后改的，还没人核对过。看过它的参数与画出来的线、确认没问题再标；Agent 之后再改，会回到未核对。
                </Trans>
              )}
            </p>
            <Button
              onClick={() => {
                setOpen(false)
                onVerify()
              }}
            >
              <Trans>标为已核对</Trans>
            </Button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
