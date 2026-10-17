import { useSelector } from '@tanstack/react-store'
import { THEMES, isTheme } from '../styles/appearance'
import { Button } from '../ui/Button'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import { Segmented } from '../ui/Segmented'
import { Toggle } from '../ui/Toggle'
import type { ConsoleController } from '../workspace/store'

// 「菜单 › 外观」（#370）：主题与减少透明度。入口放在左上角的「菜单」里、跟「声音」同一层：
// TradingView 的网页版把 Light / Dark 开关放在左上角按钮的下拉菜单里（2026-10-17 读自
// https://in.tradingview.com/support/solutions/43000478062 ）；手机版放在菜单页的设置 › Theme（同日读自 .../43000506669）。
// OpenMarket 的界面里没有主题入口（2026-10-17 实测）。TradingView 是下拉里一个滑块，我们多一个「减少透明度」，所以开一个小对话框。
// 跟账户走，所有工作区和标签页共用；切换只换根节点上的 data-theme，不重排、不重建画布。

export function AppearanceDialog({
  open,
  onOpenChange,
  controller,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  controller: ConsoleController
}) {
  const appearance = useSelector(controller.store, (state) => state.prefs.appearance)
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title="外观"
      width={520}
      description="主题与透明度，所有工作区和标签页共用。"
      footer={
        <Button variant="primary" onClick={() => onOpenChange(false)}>
          完成
        </Button>
      }
    >
      <div className="k-dlg-body kc-appearance">
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">主题</span>
            <span className="kc-appearance-hint">
              Graphite 是冷灰中性暗色，菜单、对话框、顶栏用毛玻璃；Console 是原来的暖黑。
            </span>
          </div>
          <Segmented
            label="主题"
            value={appearance.theme}
            options={THEMES}
            onValue={(theme) => {
              if (isTheme(theme)) controller.setAppearance({ theme })
            }}
          />
        </div>
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">减少透明度</span>
            <span className="kc-appearance-hint">
              毛玻璃变成实色。系统开了「降低透明度」时不管这里怎么设都是实色；Console 本来就没有玻璃。
            </span>
          </div>
          <Toggle
            checked={appearance.reduceTransparency}
            label="减少透明度"
            onChange={(reduceTransparency) => controller.setAppearance({ reduceTransparency })}
          />
        </div>
      </div>
    </ConsoleDialog>
  )
}
