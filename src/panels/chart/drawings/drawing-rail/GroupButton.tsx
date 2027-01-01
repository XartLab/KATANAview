// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  MenuItemHint,
  MenuItemLabel,
  useHoverOpen,
  Button,
} from '@katana-ui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronRight, Star } from 'lucide-react'
import { Fragment, useRef } from 'react'
import { Keys } from '../../../../ui/Keys'
import { Tooltip } from '../../../../ui/Tooltip'
import { GLYPH_TOOLS, type DrawingGroup } from '../drawings'
import { ToolIcon } from '../ToolIcon'
import type { Armed } from './rail-contract'

/**
 * 组按钮照 OpenMarket：悬停展开、单击用这一组上次用的工具、双击常驻；展开菜单每行显示快捷键和收藏星。
 * 有子菜单的组平时只在右下角留一个小三角；鼠标移到这一格上，按钮右边淡入一个展开箭头（TradingView 左栏的做法，用户 2026-10-17 描述；
 * TradingView 帮助中心「Drawing tools available on TradingView」2026-10-17 读过，没写这个细节：待核对），点它直接展开菜单，不必等悬停。
 */
export function GroupButton({
  group,
  favorites,
  onFavorites,
  armed,
  onArm,
  lastUsed,
  onLastUsed,
}: {
  group: DrawingGroup
  favorites: readonly string[]
  onFavorites: (favorites: string[]) => void
  armed: Armed
  onArm: (armed: Armed) => void
  lastUsed: string
  onLastUsed: (tool: string) => void
}) {
  const { t } = useLingui()
  const current = group.tools.find((tool) => tool.id === lastUsed) ?? group.tools[0]
  const active = armed !== null && group.tools.some((tool) => tool.id === armed.tool)
  // 悬停 250ms 展开组菜单，离开立刻收（#1832：0 关）。触发件到菜单之间 4px 的空隙由 panel.css 里 .kc-rail-tool[aria-expanded] 的透明桥盖住：
  // 指针穿过空隙时仍在触发件上，进了菜单就取消待收的计时，不靠延时。
  const { open, onOpenChange, onCloseAutoFocus, hover } = useHoverOpen({ openDelay: 250, closeDelay: 0 })
  // 字形工具一点就开选字形的面板；悬停的延时还没到时展开的菜单会盖在面板上，所以点过之后到鼠标移开前不再悬停展开。
  const pickedByClick = useRef(false)
  return (
    <div className="kc-rail-group">
      <DropdownMenu
        modal={false}
        open={open}
        onOpenChange={(next) => {
          if (next && pickedByClick.current) return
          onOpenChange(next)
        }}
      >
        {/* 提示（#720）：当前工具的名字与快捷键；悬停先展开的组菜单（每行也有名字与键）开着时不出，键盘移到这里时出 */}
        <Tooltip side="right" label={current.name} hotkey={current.action} disabled={open}>
          <DropdownMenuTrigger
            className={`kc-rail-tool${active ? ' is-on' : ''}${active && armed?.sticky ? ' is-sticky' : ''}`}
            aria-label={t`${group.title()}：${current.name}`}
            // 点击和 Enter / 空格是「选这个工具」，不是开关菜单：Radix 的触发器在按下时就切换菜单、Enter / 空格也切换，这里都拦下。
            onPointerDown={(event) => {
              if (event.button === 0) event.preventDefault()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                event.currentTarget.click()
              }
            }}
            onKeyUp={(event) => {
              if (event.key === ' ') event.preventDefault()
            }}
            onPointerEnter={(event) => {
              if (!pickedByClick.current) hover.onPointerEnter(event)
            }}
            onPointerLeave={(event) => {
              pickedByClick.current = false
              hover.onPointerLeave(event)
            }}
            onClick={() => {
              if (current.id in GLYPH_TOOLS) {
                pickedByClick.current = true
                onOpenChange(false)
              }
              onArm(active && !armed?.sticky ? null : { tool: current.id, sticky: false })
            }}
            onDoubleClick={() => onArm({ tool: current.id, sticky: true })}
          >
            <ToolIcon id={current.id} />
            {group.tools.length > 1 && <span className="kc-rail-corner" aria-hidden="true" />}
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent
          side="right"
          align="start"
          sideOffset={4}
          aria-label={group.title()}
          {...hover}
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <DropdownMenuLabel>{group.title()}</DropdownMenuLabel>
          {group.tools.map((tool, at) => {
            const starred = favorites.includes(tool.id)
            const heading = tool.section && tool.section !== group.tools[at - 1]?.section ? tool.section : null
            return (
              <Fragment key={tool.id}>
                {heading && group.tools.some((item) => item.section !== tool.section) && (
                  <DropdownMenuLabel>{heading()}</DropdownMenuLabel>
                )}
                <div className="kc-tool-menu-row">
                  <DropdownMenuItem
                    onSelect={() => {
                      onLastUsed(tool.id)
                      onArm({ tool: tool.id, sticky: false })
                    }}
                  >
                    <MenuItemLabel>
                      <ToolIcon id={tool.id} />
                      {tool.name}
                    </MenuItemLabel>
                    {!tool.kind && !tool.overlay && (
                      <MenuItemHint>
                        <Trans>未实装</Trans>
                      </MenuItemHint>
                    )}
                    {tool.hotkey && <Keys combo={tool.hotkey} />}
                  </DropdownMenuItem>
                  <DropdownMenuCheckboxItem
                    bare
                    className="kc-pin-item"
                    checked={starred}
                    onSelect={(event) => event.preventDefault()}
                    aria-label={starred ? t`取消收藏：${tool.name}` : t`收藏：${tool.name}`}
                    onCheckedChange={() =>
                      onFavorites(starred ? favorites.filter((id) => id !== tool.id) : [...favorites, tool.id])
                    }
                  >
                    <Star />
                  </DropdownMenuCheckboxItem>
                </div>
              </Fragment>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {group.tools.length > 1 && (
        <Tooltip side="right" label={t`展开${group.title()}`} disabled={open}>
          <Button
            variant="icon"
            size="icon"
            className="kc-rail-expand"
            aria-label={t`展开${group.title()}`}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => onOpenChange(true)}
          >
            <ChevronRight />
          </Button>
        </Tooltip>
      )}
    </div>
  )
}
