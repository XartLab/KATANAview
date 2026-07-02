'use client'

import { useEffect, useState } from 'react'
import { ThemeSelector } from '@/components/theme-selector'

export function CommandBar({
  onCommand,
}: {
  onCommand: (cmd: string) => void
}) {
  const [value, setValue] = useState('')
  const [clock, setClock] = useState('--:--:--')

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
          placeholder="输入命令，如 NVDA GO / NEWS / HELP"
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
      <div className="fkeys md-typescale-label-small" aria-hidden="true">
        <span><b>F8</b> 股票</span>
        <span><b>F9</b> 债券</span>
        <span><b>F10</b> 外汇</span>
        <span><b>F11</b> 商品</span>
      </div>
      <div className="command-bar-right">
        <time className="clock md-typescale-label-large" aria-label="当前时间">
          {clock}
        </time>
        <ThemeSelector />
      </div>
    </header>
  )
}
