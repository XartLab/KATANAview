# QA Evidence

## Automated verification

- `pnpm test`: 66 files, 707 tests passed.
- Targeted Replay/source/VBT tests: 37 tests passed.
- `pnpm exec tsc --noEmit`: passed.
- `pnpm build`: passed with the vendor-free assertion; Next 16.2.9 emitted `/`, `/api/connections`, and `/api/vbt/[operation]`.
- `python -m py_compile services/vbt-service/main.py`: passed.
- `openspec validate atas-operator-settings-data-sources --strict`: passed.
- `git diff --check`: passed; only the repository's existing LF→CRLF notices were emitted.

## HTTP smoke (2026-07-15)

- `GET /`: 200, 33,510 bytes.
- `GET /api/connections`: 200. Fixture connected; A-share degraded because TDX Rust is not connected; vectorbt offline.
- `GET /api/vbt/health`: expected 502 while the external service is offline; response is same-origin JSON with `X-Content-Type-Options: nosniff`.
- The Next dev process was restarted and remains available at `http://localhost:3000/`.

## Source-isolation evidence

- Live polling retains connection intent during Replay but does not publish live responses into visible state.
- kd-feed does not read the live Quote provider during Replay.
- Terminal restores A-share fixture quotes and removes live-symbol skips on Replay entry.
- Tape resets its print buffer on source-mode transitions.
- Liquidity Heatmap clears its ring buffer across Fixture/Live/Replay source keys and disables Binance L2 in Replay.
- Heatmap and Screener subscribe to feed status directly, removing their former one-second live-mode polling window.
- VBT rejects bars outside 30–10,000 and sweep work above 400 combinations before upstream fetch; Python repeats the bars limit.

## Live viewport and soak (2026-07-16)

- The KATANAview dev server was restored to `http://localhost:3000/` after identifying an unrelated `opencli-admin` process that had owned the port.
- At 1600×900 the document and workbench widths remained contained (`body 1600/1600`, `main 1590/1590` client/scroll width) with no horizontal page overflow or visible runtime error boundary.
- At 1280×800 the document remained contained (`body 1280/1280`); the dense dashboard kept its bounded internal workbench overflow and the compact command bar measured 54px high.
- The Data Sources dialog exposed truthful Fixture/A-share/vectorbt states. Escape closed it and returned focus to the `设置与数据源` icon button.
- A continuous hot-panel soak ran for 618,371ms. Feed sequence advanced from 96 to 1,355 (`+1,259`, above the `+1,200` threshold).
- Footprint and Liquidity remained mounted and non-zero at the end (`409px` and `434px` respectively); no accumulating layout collapse or error boundary appeared.
- Sampled DOM center prices moved both upward and downward (`96,488 → 96,509 → 96,485`), proving the visible ladder was not static.
- Top-of-workbench and Footprint/Liquidity viewport states were visually inspected in the in-app browser. The browser control surface does not expose a console stream in this runtime, so no zero-console-error claim is made; the Next server showed no KATANA route failure during the run.
