"use client";

/**
 * UnavailableControl —— 不可用控件的统一表达（tasks.md:38）。
 *
 * 解决的问题：仓内此前把「不可用」一律写成原生 `disabled` + `title`。这有两处硬伤：
 *
 *   1. **原因只在 tooltip 里**。DESIGN.md 明确要求不可用控件给出可见原因；
 *      安全/溯源类信息更是不得 tooltip-only（tooltip 在触屏与键盘路径下不可达）。
 *   2. **原生 `disabled` 从 tab 序列里消失**。读屏用户遇不到这个控件，也就永远
 *      读不到那句原因——「为什么这里点不了」变成一个无法回答的问题。
 *
 * 因此默认走 `aria-disabled` 而非 `disabled`：控件仍可聚焦、可被读屏遍历到，
 * 但点击与键盘激活都不产生副作用。真正需要彻底移出交互序列时（例如表单里
 * 会被提交的字段）才用 `hardDisabled`。
 *
 * 与交易锁的关系（D-002）：交易类控件默认锁定、点击只提示不执行。用本组件表达
 * 锁定态时，`reason` 就是那句「演示模式：交易已锁定」，它必须可见且可被读到，
 * 不能退化成一个灰按钮。
 */

import type { ReactElement, ReactNode } from "react";
import styles from "./unavailable-control.module.css";

export type UnavailableControlProps = {
  /** 控件自身内容（文案 / 图标） */
  children: ReactNode;
  /**
   * 不可用原因。给出即视为不可用；`undefined` 表示可用，控件正常工作。
   * 这段文本会**同时**渲染为可见文字并进入可访问名，不是 tooltip。
   */
  reason?: string;
  /** 可用时的点击回调。不可用时永不触发。 */
  onActivate?: () => void;
  /** 控件可见名（用于组装可访问名，如「Design mode」）。 */
  label: string;
  /**
   * 不可用状态下被点击时的**告知**回调。用于 D-002 所要求的「点击一律触发提示、
   * 不执行任何真实/模拟动作」：提示由调用方给出（通常是写 StatusBar 一行字）。
   * 本组件保证它永远拿不到 `onActivate`，因此不可能成为执行旁路。
   */
  onUnavailableActivate?: (reason: string) => void;
  /**
   * 置 true 时使用原生 `disabled`：控件彻底退出 tab 序列。
   * 仅在控件会参与表单提交、或聚焦本身有害时使用；默认 false。
   */
  hardDisabled?: boolean;
  /** 原因文本的呈现位置：`inline` 跟在控件文字后，`block` 另起一行。 */
  reasonLayout?: "inline" | "block";
  className?: string;
  role?: string;
};

export function UnavailableControl({
  children,
  reason,
  onActivate,
  onUnavailableActivate,
  label,
  hardDisabled = false,
  reasonLayout = "inline",
  className,
  role,
}: UnavailableControlProps): ReactElement {
  const unavailable = reason !== undefined;

  const classes = [styles.control, unavailable ? styles.unavailable : "", className]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type="button"
      role={role}
      className={classes}
      // 默认保留可聚焦性，读屏才能读到原因；hardDisabled 才真正移出 tab 序列
      disabled={unavailable && hardDisabled}
      aria-disabled={unavailable && !hardDisabled ? "true" : undefined}
      aria-label={unavailable ? `${label}（不可用：${reason}）` : undefined}
      onClick={() => {
        if (unavailable) {
          // 只走告知路径；真实动作 onActivate 在不可用态下永远不会被调用
          onUnavailableActivate?.(reason);
          return;
        }
        onActivate?.();
      }}
    >
      <span className={styles.label}>{children}</span>
      {unavailable && (
        <span
          className={reasonLayout === "block" ? styles.reasonBlock : styles.reasonInline}
          // 原因已并入按钮的 aria-label，避免读屏重复播报
          aria-hidden="true"
        >
          {reason}
        </span>
      )}
    </button>
  );
}
