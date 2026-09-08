"use client";

/**
 * StatusBadge — terminal-wide status / source / data-state pill.
 *
 * Layered on top of the canonical TerminalStatus presentation (see
 * components/terminal/terminal-status.tsx): the legacy component stays the
 * source of truth for the LIVE / FIXTURE / STALE / ... enum and aria-label
 * construction. StatusBadge adds three things on top:
 *
 *   - the `tone` prop that maps to the shared role tokens
 *     (`--role-status-fixture | -live | -degraded | -error | -replay`)
 *     instead of an ad-hoc `--md-sys-color-*` literal;
 *   - a `size` switch that supports the 28px container header (compact,
 *     box-height ≤ 16px, zero vertical padding, 14px line-height);
 *   - a discriminated `interactive` prop — only then is a real `<button>`
 *     emitted with a 24px hit area; otherwise it stays a passive `<span>`
 *     with no tabindex.
 *
 * Status is conveyed by colour AND by the always-visible `label` text
 * (DESIGN.md — never colour alone). `tone='fixture'` has no prop that
 * can hide the label, since D-001 requires fixture identity to be
 * permanently visible. Direction colours come from `--role-direction-up
 * | -down` so swapping themes cannot expose red/green hex literals
 * (D-004).
 */
import { type ReactElement } from "react";
import styles from "./status-badge.module.css";

export type StatusTone = "fixture" | "live" | "degraded" | "error" | "replay" | "neutral";

export type StatusBadgeProps = {
  tone: StatusTone;
  /** Visible text. Required, always rendered. */
  label: string;
  /** Secondary detail (e.g. lane id "kd-feed"). Optional. */
  detail?: string;
  /** `compact` targets the 28px container header (≤16px box). */
  size?: "compact" | "default";
  /**
   * When omitted or `false`, renders a `<span>` with no tabindex — the badge
   * is purely decorative. Provide an object to emit a real `<button>` with
   * a 24px hit area that satisfies the design's minimum target.
   */
  interactive?:
    | false
    | {
        onActivate: () => void;
        ariaLabel: string;
      };
  className?: string;
};

export function StatusBadge(props: StatusBadgeProps): ReactElement {
  const { tone, label, detail, size = "default", interactive = false, className } = props;
  const sizeClass = size === "compact" ? styles.compact : styles.defaultSize;
  const toneClass = TONE_CLASS[tone];

  // Interactive + non-interactive paths diverge: only the interactive one
  // emits a button (and thus a tabindex). Non-interactive badges must NOT
  // be focusable — they are pure visual state.
  if (interactive) {
    return (
      <button
        type="button"
        className={[styles.root, sizeClass, toneClass, styles.interactive, className]
          .filter(Boolean)
          .join(" ")}
        onClick={interactive.onActivate}
        aria-label={interactive.ariaLabel}
      >
        <span className={styles.marker} aria-hidden="true" />
        <span className={styles.label}>{label}</span>
        {detail ? <span className={styles.detail}>{detail}</span> : null}
      </button>
    );
  }

  return (
    <span
      className={[styles.root, sizeClass, toneClass, className].filter(Boolean).join(" ")}
      data-status-tone={tone}
    >
      <span className={styles.marker} aria-hidden="true" />
      <span className={styles.label}>{label}</span>
      {detail ? <span className={styles.detail}>{detail}</span> : null}
    </span>
  );
}

const TONE_CLASS: Record<StatusTone, string> = {
  fixture: styles.toneFixture,
  live: styles.toneLive,
  degraded: styles.toneDegraded,
  error: styles.toneError,
  replay: styles.toneReplay,
  neutral: styles.toneNeutral,
};
