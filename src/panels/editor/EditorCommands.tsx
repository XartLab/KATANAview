// SPDX-License-Identifier: AGPL-3.0-only
import {
  CommandPalette,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Fragment, type ReactNode } from 'react'
import { scheduleAnimationFrame } from '../../time/ui-clock'

/** 编辑器的一条命令：F1 的命令面板列全部，右键菜单只列写了 menu 的（数字相同的排一组）。 */
export type EditorCommand = {
  id: string
  label: string
  group: string
  run: () => void
  keys?: string
  menu?: number
  disabled?: boolean
}

/** 等菜单或命令面板关完、焦点还回来再执行：不然命令刚打开的输入框会被抢走焦点。 */
function afterOverlay(run: () => void, tries = 60) {
  scheduleAnimationFrame(() => {
    if (tries > 0 && document.activeElement?.closest('[role="menu"], [role="dialog"] [cmdk-root]'))
      afterOverlay(run, tries - 1)
    else scheduleAnimationFrame(run)
  })
}

export function EditorCommands({
  commands,
  open,
  onOpenChange,
  onMenuClose,
  children,
}: {
  commands: EditorCommand[]
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 菜单关掉以后把光标还给代码。 */
  onMenuClose: () => void
  children: ReactNode
}) {
  const { t } = useLingui()
  const menu = commands.filter((c) => c.menu !== undefined).sort((a, b) => a.menu! - b.menu!)
  return (
    <>
      <ContextMenu modal={false}>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent
          aria-label={t`脚本菜单`}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            onMenuClose()
          }}
        >
          {menu.map((command, i) => (
            <Fragment key={command.id}>
              {i > 0 && menu[i - 1].menu !== command.menu && <ContextMenuSeparator />}
              <ContextMenuItem disabled={command.disabled} onSelect={() => afterOverlay(command.run)}>
                {command.label}
                {command.keys && <ContextMenuShortcut>{command.keys}</ContextMenuShortcut>}
              </ContextMenuItem>
            </Fragment>
          ))}
        </ContextMenuContent>
      </ContextMenu>
      <CommandPalette
        open={open}
        onOpenChange={onOpenChange}
        recentKey="katana.editor.commands"
        labels={{
          title: t`脚本命令`,
          description: t`搜一条命令，回车执行`,
          placeholder: t`搜命令`,
          empty: t`没有这条命令`,
          recent: t`最近用过`,
        }}
        commands={commands.map((command) => ({
          id: command.id,
          label: command.label,
          group: command.group,
          shortcut: command.keys,
          disabled: command.disabled,
          onSelect: () => afterOverlay(command.run),
        }))}
      />
    </>
  )
}
