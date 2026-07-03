/**
 * TT internal-injection helpers.
 *
 * The vendored Trading Terminal ships features whose triggers live on its
 * PRIVATE chart objects — NOT the public `IChartingLibraryWidget` (`charting_library.d.ts`).
 * We reach them via `widget.activeChart()._chartWidget.model()` and inject UI
 * through the public `createButton`. This is a private surface: fragile across TT
 * bundle updates, so every access is guarded (returns null / no-ops on mismatch).
 *
 * Discovered surface (TT v31.2.0, dumped at runtime): chartWidget ~167 methods,
 * model ~196 — almost none in the public d.ts. High-value injectable groups:
 *   replay       requestSelectPoint(SelectPointMode.Replay) / setReplayStatus / switchToReplay
 *   context-bus  syncCrosshair / crossHairSyncEnabled / symbolWV / onSymbolIntervalChanged / chartSession
 *   object-tree  showObjectsTreeDialog / showObjectsTreePanelOrDialog
 *   templates    applyStudyTemplate / applyLineToolTemplate / applyLineToolsTemplate
 *   tracking     startTrackingMode / exitTrackingMode
 *   undo-macro   beginUndoMacro / createUndoCheckpoint / undoToCheckpoint
 *   drawing      createLineTool / pasteImageAsLineTool / moveSelectedTools{Left,Up,Right,Down} / cloneLineTools
 *   price-scale  togglePriceScale{Log,Percentage,IndexedTo100,Auto,Lock}ScaleMode / invertPriceScale
 *
 * See memory `tt-hidden-feature-injection` for the discovery method.
 */

import type { TvWidget } from '../types';

/** `SelectPointMode.Replay` — verified empirically against the TT v31 runtime. */
export const SELECT_POINT_MODE_REPLAY = 1;

/** Minimal shapes of TT's private chart model / widget (only what we call). */
export interface TtModel {
  replayStatus(): { value(): number };
  isInReplay(): { value(): boolean };
  setReplayStatus(status: number): void;
  switchToReplay(): void;
}
export interface TtChartWidget {
  model(): TtModel;
  requestSelectPoint(opts: { selectPointMode: number }): Promise<unknown>;
  cancelRequestSelectPoint(): void;
}

/**
 * Reach TT's private chart widget from the public widget handle.
 * Returns `null` when the internal path is absent (TT update / not ready).
 */
export function getInternalChart(w: TvWidget): TtChartWidget | null {
  try {
    const cw = (w.activeChart?.() as unknown as { _chartWidget?: TtChartWidget } | undefined)?._chartWidget;
    return cw ?? null;
  } catch {
    return null;
  }
}

/** Left-pointing replay triangle — matches TV's icon-only Bar Replay button. */
const REPLAY_ICON =
  '<svg width="17" height="17" viewBox="0 0 24 24" style="display:block"><path d="M15.5 5 L7 12 L15.5 19 Z" fill="currentColor"/></svg>';

/**
 * Inject TV's hidden **Bar Replay (K线回放)** as an icon-only header button.
 * TT ships the engine but exposes no featureset / public API; this drives the
 * exact internal path the native button uses: `requestSelectPoint({selectPointMode:1})`
 * (arms select-point) → user clicks a bar → `switchToReplay()` (start). Click the
 * button again to exit. No-ops safely if the private surface is unavailable.
 */
export function injectReplayButton(
  w: TvWidget,
  opts: { align?: 'left' | 'right'; title?: string } = {},
): void {
  w.headerReady()
    .then(() => {
      const b = w.createButton({ align: opts.align ?? 'left' });
      b.innerHTML = REPLAY_ICON;
      b.setAttribute('title', opts.title ?? 'K线回放 — 点击进入选点 → 点 K 线起播,再点退出');
      b.style.cursor = 'pointer';
      // TT marks custom header buttons aria-disabled — its capture-phase handler
      // then swallows real mouse clicks. Re-enable so the button is interactive.
      b.setAttribute('aria-disabled', 'false');
      b.removeAttribute('tabindex');
      b.addEventListener('click', () => {
        const cw = getInternalChart(w);
        if (!cw) return;
        try {
          const m = cw.model();
          const armed = m.replayStatus().value() !== 0 || m.isInReplay().value();
          if (armed) {
            cw.cancelRequestSelectPoint();
            m.setReplayStatus(0);
          } else {
            cw
              // = native replay button: arm select-point; TT's internal handler
              // starts playback when the user clicks a bar. Do NOT chain
              // switchToReplay here — it toggles replay back off after it starts.
              .requestSelectPoint({ selectPointMode: SELECT_POINT_MODE_REPLAY })
              .catch(() => {});
          }
        } catch { /* private surface — guarded */ }
      });
    })
    .catch(() => {});
}
