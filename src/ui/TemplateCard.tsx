// SPDX-License-Identifier: AGPL-3.0-only
import { Star, X } from 'lucide-react'
import { useId, type ReactNode, type Ref } from 'react'

// 模板卡片（#2723 模板库）：缩略图、名字、一句说明、标签与工具数三级；收藏的星在名字那一行的右端（自己能 Tab 到，Enter / Space 切换）。
// 卡片的「照它新建」是名字那个按钮，用撑满整卡的透明层接住整张卡的点击（常见的卡片写法）：按钮里不套按钮，星与删除钮是它的兄弟，叠在透明层上面。
// 星不压在缩略图上：试过放在缩略图右上角，会盖住那一格里写的面板名（第一轮截图里「自选」被盖住）。
// 卡片之间用方向键移动由外面的列表管（roving tabindex：只有当前那张的名字按钮与星 tabIndex 0）。
// 通用件：应搬到 KatanaUI（PR 里列着）。

export function TemplateCard({
  name,
  description,
  hint,
  tags,
  count,
  thumb,
  compact,
  starred,
  starLabel,
  onToggleStar,
  removeLabel,
  onRemove,
  onOpen,
  active,
  current,
  mainRef,
  navKey,
}: {
  name: string
  description: string
  /** 搜索命中在名字与说明以外时的一行说明（「含 龙虎榜席位榜」）：说明收成一行，它占第二行。 */
  hint?: string
  tags: readonly string[]
  /** 右下角的数（「7 个工具」）。 */
  count: string
  thumb: ReactNode
  /** 窄卡（精选一排）：只有缩略图、名字与数，说明与标签不写（说明仍是读屏的描述）。 */
  compact?: boolean
  starred: boolean
  starLabel: string
  onToggleStar: () => void
  removeLabel?: string
  onRemove?: () => void
  onOpen: () => void
  /** 键盘焦点所在的那张：名字按钮与星 tabIndex 0，别的 -1。 */
  active: boolean
  /** 当前高亮（键盘移过来、或鼠标点过）。 */
  current?: boolean
  mainRef?: Ref<HTMLButtonElement>
  /** 方向键导航认的键（外面的列表按它找卡片）。 */
  navKey: string
}) {
  const id = useId()
  const tab = active ? 0 : -1
  return (
    <div
      className={`kc-tcard${compact ? ' is-compact' : ''}${current ? ' is-current' : ''}${starred ? ' is-starred' : ''}`}
      role="listitem"
    >
      <span className="kc-tcard-thumb">{thumb}</span>
      <span className="kc-tcard-head">
        <button
          ref={mainRef}
          type="button"
          className="kc-tcard-main"
          tabIndex={tab}
          data-nav={navKey}
          aria-describedby={`${id}-desc`}
          title={name}
          onClick={onOpen}
        >
          {name}
        </button>
        <span className="kc-tcard-actions">
          {onRemove && removeLabel ? (
            <button
              type="button"
              className="kc-tcard-icon kc-tcard-remove"
              tabIndex={tab}
              aria-label={removeLabel}
              title={removeLabel}
              onClick={onRemove}
            >
              <X />
            </button>
          ) : null}
          <button
            type="button"
            className="kc-tcard-icon kc-tcard-star"
            tabIndex={tab}
            aria-pressed={starred}
            aria-label={starLabel}
            title={starLabel}
            onClick={onToggleStar}
          >
            <Star />
          </button>
        </span>
      </span>
      <span className={`kc-tcard-desc${hint ? ' has-hint' : ''}`} id={`${id}-desc`}>
        <span className="kc-tcard-desc-text">{description}</span>
        {hint ? <span className="kc-tcard-hint">{hint}</span> : null}
      </span>
      <span className="kc-tcard-foot">
        <span className="kc-tcard-tags">
          {tags.map((tag) => (
            <span key={tag} className="kc-tcard-tag">
              {tag}
            </span>
          ))}
        </span>
        <span className="kc-tcard-count">{count}</span>
      </span>
    </div>
  )
}
