// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { SavedView } from '@katanaview/market/catalog'
import { Activity, Building2, Check, Landmark, Layers, LayoutGrid, type LucideIcon } from 'lucide-react'
import { useId } from 'react'
import { translateText } from '../../i18n/translate-message'

const VIEW_ICONS: Record<string, LucideIcon> = {
  all: LayoutGrid,
  hyperliquid: Activity,
  cme: Layers,
  us: Landmark,
  hk: Building2,
  ashare: Building2,
}

/**
 * 品种搜索左栏「已保存视图」里的一项。
 * 没有数据源的视图（backed 为假）选不了（#1654）：点进去只会是一张空列表，用户会以为搜索坏了。
 * 单选钮禁用，下面一行写缺什么连接（读屏经 aria-describedby 读到原因），右边「去连接」（#1652）打开添加连接表单。
 * 按钮里不能再套按钮，所以「去连接」是单选钮的兄弟。
 */
export function SavedViewOption({
  view,
  backed,
  directoryState,
  selected,
  onSelect,
  onConnect,
}: {
  view: SavedView
  backed: boolean
  directoryState?: 'loading' | 'error' | 'empty'
  selected: boolean
  onSelect: () => void
  onConnect: () => void
}) {
  const { t } = useLingui()
  const needId = useId()
  const Icon = VIEW_ICONS[view.id] ?? LayoutGrid
  const name = translateText(view.name)
  const radio = (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={!backed}
      aria-describedby={backed ? undefined : needId}
      onClick={onSelect}
    >
      <Icon />
      <span>{name}</span>
      {selected && <Check className="kc-ss-check" />}
    </button>
  )
  if (backed) return radio
  return (
    <div className="kc-ss-view" role="none">
      {radio}
      <div className="kc-ss-need" role="none">
        <span id={needId}>
          {directoryState === 'loading' ? (
            <Skeleton shape="inline" label={t`正在取品种目录`} />
          ) : directoryState === 'error' ? (
            t`品种目录没取到`
          ) : directoryState === 'empty' ? (
            t`没有可用的品种`
          ) : (
            t`缺 ${name} 连接`
          )}
        </span>
        {(!directoryState || directoryState === 'empty') && (
          <button type="button" className="kc-ss-hint" aria-label={t`去连接：${name}`} onClick={onConnect}>
            {t`去连接`}
          </button>
        )}
      </div>
    </div>
  )
}
