'use client'

import { useEffect, useRef, useState } from 'react'
import { ThemeSelector } from '@/components/theme-selector'
import { PANEL_META, type PanelType } from './dashboard'

export function CommandBar({
  onCommand,
  onAddPanel,
  onReset,
}: {
  onCommand: (cmd: string) => void
  onAddPanel: (type: PanelType) => void
  onReset: () => void
}) {
  const [value, setValue] = useState('')
  const [clock, setClock] = useState('--:--:--')
  const [menuOpen, setMenuOpen] = useState(false)
  const anchorId = useRef(`add-panel-anchor`)

  useEffect(() => {
    const update = () => {
      const now = new Date()
      setClock(
        [now.getHours(), now.getMinutes(), now.getSeconds()]
          .map((n) => String(n).padStart(2, '0'))
          .join(':'),
      )
    }
    update()
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [])

  function submit() {
    if (!value.trim()) return
    onCommand(value)
    setValue('')
  }

  const panelTypes = Object.keys(PANEL_META) as PanelType[]

  return (
    <header className="command-bar">
      <div className="brand" aria-label="MKT 终端">
        <span className="brand-block md-typescale-title-medium">MKT</span>
        <span className="brand-text md-typescale-label-large">终端 PRO</span>
      </div>
      <div className="command-field-wrap">
        <md-outlined-text-field
          class="command-field"
          aria-label="命令行"
          placeholder="输入命令，如 NVDA GO / SCR / AI / HELP"
          value={value}
          oninput={(e: Event) =>
            setValue((e.target as HTMLInputElement).value)
          }
          onkeydown={(e: KeyboardEvent) => {
            if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
              submit()
            }
          }}
        >
          <md-icon slot="leading-icon">terminal</md-icon>
        </md-outlined-text-field>
        <md-icon-button aria-label="执行命令" onClick={submit}>
          <md-icon>keyboard_return</md-icon>
        </md-icon-button>
      </div>
      <div className="command-bar-right">
        <div className="add-panel-wrap">
          <md-filled-tonal-button
            id={anchorId.current}
            class="add-panel-btn"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <md-icon slot="icon">add</md-icon>
            面板
          </md-filled-tonal-button>
          <md-menu
            anchor={anchorId.current}
            open={menuOpen || undefined}
            onclosed={() => setMenuOpen(false)}
            positioning="fixed"
          >
            {panelTypes.map((t) => (
              <md-menu-item
                key={t}
                onclick={() => {
                  onAddPanel(t)
                  setMenuOpen(false)
                }}
              >
                <md-icon slot="start">{PANEL_META[t].icon}</md-icon>
                <div slot="headline">{PANEL_META[t].label}</div>
              </md-menu-item>
            ))}
          </md-menu>
        </div>
        <a className="lab-link" href="/lab" aria-label="打开回测实验室" title="回测实验室">
          <md-icon>science</md-icon>
          <span className="lab-link-text md-typescale-label-large">回测实验室</span>
        </a>
        <md-icon-button
          aria-label="重置布局"
          title="重置布局"
          onClick={onReset}
        >
          <md-icon>restart_alt</md-icon>
        </md-icon-button>
        <time className="clock md-typescale-label-large" aria-label="当前时间">
          {clock}
        </time>
        <ThemeSelector />
      </div>
    </header>
  )
}
