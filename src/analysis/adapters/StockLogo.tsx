// SPDX-License-Identifier: AGPL-3.0-only
import { useLogo } from '@katana-ui/logos/react'
import type { ReactNode } from 'react'

/** 一只股票的公司 logo；没下过图、没有这家的图时画 children（题材图标，或不画）。装饰性的，名字在旁边。 */
export function StockLogo({ symbol, size = 15, children }: { symbol: string; size?: number; children?: ReactNode }) {
  const { src, onError, onLoad } = useLogo(symbol ? { symbol } : undefined)
  if (!src) return children ?? null
  return (
    <img
      className="kc-an-logo"
      src={src}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      loading="lazy"
      onError={onError}
      onLoad={onLoad}
    />
  )
}
