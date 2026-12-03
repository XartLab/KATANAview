// SPDX-License-Identifier: AGPL-3.0-only
import { selfHosted, type LogoProvider as LogoSource } from '@katana-ui/logos'
import { LogoProvider } from '@katana-ui/logos/react'
import { web3icons } from '@katana-ui/logos/web3icons'
import { useEffect, useState, type ReactNode } from 'react'

/** 自托管徽标的目录：`pnpm logos:sync` 把图下到 `public/logos/`，图归使用者自己，不进仓库。 */
const LOGO_BASE = '/logos'

const COINS: readonly LogoSource[] = [web3icons()]
const WITH_HOSTED: readonly LogoSource[] = [...COINS, selfHosted({ baseUrl: LOGO_BASE })]

/**
 * 品种徽标的来源（#2479，KatanaUI 的 @katana-ui/logos）：加密币走 web3icons（随包带，MIT）；股票走自托管目录。
 * 目录里有 `manifest.json`（`katana-logos sync / fetch` 写的）才把自托管接上：没下过图时不为每只票去要一张不存在的图。
 * 取不到徽标的品种，SymbolMark 自己退回字母圆标。
 */
export function LogoSources({ children }: { children: ReactNode }) {
  const [hosted, setHosted] = useState(false)
  useEffect(() => {
    const stop = new AbortController()
    fetch(`${LOGO_BASE}/manifest.json`, { signal: stop.signal })
      .then(async (response) => {
        // 开发服务器对不存在的路径回首页（200 的 HTML），所以要真能解析成清单才算有。
        const body = response.ok ? ((await response.json()) as { entries?: unknown }) : undefined
        if (Array.isArray(body?.entries) && body.entries.length > 0) setHosted(true)
      })
      .catch(() => undefined)
    return () => stop.abort()
  }, [])
  return <LogoProvider providers={hosted ? WITH_HOSTED : COINS}>{children}</LogoProvider>
}
