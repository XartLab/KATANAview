'use client'

// PanelType: 'web'
// PANEL_META 建议: web: { label: '网页', icon: 'public', w: 6, h: 12, minW: 4, minH: 8 }
// COMMAND_PANELS 建议: WEB: 'web'
// 分类: 系统
// 符号无关（symbol-free）—— ATAS 风格的「逃生舱」网页嵌入面板：URL 栏 + 预设下拉 + iframe。
// 跨域页面若设置了 X-Frame-Options / CSP frame-ancestors，浏览器会静默拒绝渲染且无法通过脚本检测到
// （iframe onError 不会触发），因此改为在 URL 栏下方常驻提示文案，而非尝试运行时探测。
// （集成者据此在 dashboard.tsx 注册表接线）

import { useState } from 'react'
import { PanelShell } from '../panel-shell'
import styles from './web-embed.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

type Preset = { label: string; url: string }
type InputChangeEvent = { target: { value: string } }
type InputKeyboardEvent = InputChangeEvent & { key: string }

const PRESETS: Preset[] = [
  { label: 'TradingView 图表', url: 'https://s.tradingview.com/widgetembed/?symbol=NASDAQ%3AAAPL&interval=D&theme=dark' },
  { label: 'Coinglass', url: 'https://www.coinglass.com/' },
  { label: 'OpenBB Hub', url: 'https://hub.openbb.co/' },
]

const DEFAULT_URL = PRESETS[0].url

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === '') return trimmed
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

export function WebEmbedPanel({ onClose }: { onClose?: () => void }) {
  const [inputValue, setInputValue] = useState(DEFAULT_URL)
  const [activeUrl, setActiveUrl] = useState(DEFAULT_URL)
  const [frameKey, setFrameKey] = useState(0)

  function navigate(target: string) {
    const url = normalizeUrl(target)
    if (url === '') return
    setInputValue(url)
    setActiveUrl(url)
    setFrameKey((k: number) => k + 1)
  }

  function reload() {
    setFrameKey((k: number) => k + 1)
  }

  return (
    <PanelShell icon="public" title="网页" hint="WEB" onClose={onClose} bodyClassName={styles.body}>
      <div className={`${styles.toolbar} no-drag`}>
        <div className={styles.urlRow}>
          <md-icon aria-hidden="true" className={styles.urlIcon}>
            language
          </md-icon>
          <input
            className={styles.urlInput}
            type="text"
            value={inputValue}
            onChange={(e: InputChangeEvent) => setInputValue(e.target.value)}
            onKeyDown={(e: InputKeyboardEvent) => {
              if (e.key === 'Enter') navigate(inputValue)
            }}
            placeholder="输入网址，回车访问…"
            aria-label="网页地址"
          />
          <button type="button" className={styles.goBtn} onClick={() => navigate(inputValue)}>
            访问
          </button>
          <button type="button" className={styles.reloadBtn} onClick={reload} aria-label="刷新">
            <md-icon aria-hidden="true">refresh</md-icon>
          </button>
        </div>
        <div className={styles.presetRow}>
          {PRESETS.map((p) => (
            <button
              key={p.url}
              type="button"
              className={`chip-btn md-typescale-label-small ${activeUrl === p.url ? 'chip-active' : ''}`}
              onClick={() => navigate(p.url)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <p className={`${styles.hint} md-typescale-body-small`}>
          部分站点禁止内嵌（X-Frame-Options / CSP），此类页面会显示为空白且无法自动检测——如空白请更换地址或使用预设站点。
        </p>
      </div>
      <div className={styles.frameWrap}>
        {activeUrl === '' ? (
          <div className={styles.empty}>
            <md-icon aria-hidden="true">public_off</md-icon>
            <span className="md-typescale-body-small">输入网址或选择预设开始浏览</span>
          </div>
        ) : (
          <iframe
            key={frameKey}
            src={activeUrl}
            className={styles.iframe}
            sandbox="allow-scripts allow-same-origin allow-popups"
            referrerPolicy="no-referrer"
            title="嵌入网页"
          />
        )}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const WEB_EMBED_SPEC: PanelSpec<'web'> = {
  type: 'web',
  component: WebEmbedPanel,
  meta: {
    label: '网页',
    icon: 'public',
    w: 6,
    h: 12,
    minW: 4,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'local', mode: 'LIVE' },
  },
  commands: ['WEB'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
