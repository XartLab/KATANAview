# QA

## Self-Check

- Command: `node C:\\Users\\Administrator\\.codex\\skills\\design-pipeline\\scripts\\check-deps.cjs --json`
- Result: pass
- Missing required skills: none
- Missing enhancement skills: none
- Missing optional skills: none
- Fallbacks used: GBrain absent; Next.js 16.2.9 is below `next-dev-loop` 16.3+ hard floor, so repository-native tests/build and available HTTP/browser checks are used.

## Static Checks

- Lint: repository has no lint script
- Typecheck: `pnpm exec tsc --noEmit` passed.
- Tests: targeted suites passed (50/50 and 14/14); full Vitest passed (66 files, 707 tests).
- Build: `pnpm build` passed, including the vendor-free distribution gate and Next.js production compilation.
- OpenSpec: `openspec validate atas-smart-dom-operator-flow --strict` passed.
- HTTP smoke: `GET http://localhost:3000/` returned 200 `text/html`.
- Code Intel/static: doctor passed with all required tools. Normal pipeline artifact `20260715-184236` recorded 5 passed / 1 Sentrux failure because the repository-wide baseline predates several already-committed slices (`complex functions 6 -> 14`); the baseline was not replaced. An isolated current-HEAD-to-this-delta Sentrux gate passed with `No degradation detected` (`coupling 0.27 -> 0.27`, cycles and god files unchanged).
- Listener ownership: static search finds the trading `window` keydown/keyup owner only in `components/terminal/use-hotkeys.ts`; Trade Ticket has no window keyboard listeners.

## Browser / Visual Checks

- 375x812: not run; phone layout is not a primary target for this desktop operator workbench.
- 768x1024: pass for constrained desktop fallback; body `scrollWidth === clientWidth === 768`, Smart DOM overflow remains internal (`512 > 295`).
- 1440x900: pass; body `1440 === 1440`, Smart DOM internal scroll `512 > 304`, Trade Ticket remained usable.
- 1920x1080: pass; body `1920 === 1920`, Smart DOM internal scroll `512 > 341`.
- Visual snapshots: dense terminal language preserved; fixture/mode status remains visible; the six-column Orderflow projection stays inside the Smart DOM panel.
- Console: zero application errors; one expected Lit development-mode warning from the Next dev bundle.

## Motion Checks

- `motion.md` required? no
- Reason: no new choreography or animation system; existing in-place 200ms mode transition and global reduced-motion policy remain.

## Accessibility Checks

- Keyboard tab order: actionable depth cells are buttons; empty opposite-side cells are non-interactive grid cells.
- Focus ring: explicit `:focus-visible` ring remains on executable depth cells.
- ARIA labels / names: browser semantic snapshot exposed ordered column headers, row gridcells, exact order-side/size/price button names, and lock status.
- Contrast: existing terminal tokens retained and visually checked in dark theme.
- Touch targets: not a touch-first surface; no new touch-only interaction introduced.
- Form errors: not applicable
- Screen reader announcements where relevant: pending

## Engineering Fit

- Uses existing components/tokens: yes; PanelShell, settings drawer, RiskGate, Execution Gateway, and terminal tokens reused.
- Avoids unnecessary dependencies: yes
- Does not create parallel OpenSpec/GBrain source of truth: yes
- React/Next conventions checked when applicable: yes; shared state is explicit through PanelContext and no new dependency was added.
- Animation library choice justified: no library added

## Agent-Readable State

- `state.json` exists: yes
- `events.jsonl` exists: yes
- `handoff.md` exists: yes
- Final consistency: pass

## Scorecard

| Dimension | Score | Notes |
| --- | ---: | --- |
| Visual taste | 8 | dense operator language and truthful source/mode badges preserved |
| UX clarity | 9 | settings now change observable columns; unavailable features are disabled |
| Accessibility | 8 | semantic grid, named actions, focus rings, non-interactive empty cells |
| Responsiveness | 8 | no page-level horizontal overflow at 768/1440/1920; wide DOM scroll is panel-local |
| Motion quality | 9 | no new motion surface; existing reduced-motion policy retained |
| Engineering fit | 9 | one keyboard owner, one shared trading runtime, no dependency growth |
| Performance risk | 9 | fixture projection is memoized and bounded to existing ladder rows |

## Decision Audit

| Decision | Principle | Result | Risk |
| --- | --- | --- | --- |
| Preserve dense terminal visual language | operational tools favor repeated scanability | no decorative redesign | wide column sets need containment |
| One render track per column config entry | controls must change observable behavior | header/rows share one projection | migration changes fixture column density |
| Terminal owns keyboard listeners | one gesture, one command owner | Trade Ticket consumes shared state | panel focus runtime remains deferred |

## Final Verdict

- Pass / fail: pass
- Blocking issues: none
- Non-blocking issues: repository-wide Sentrux baseline is stale and remains governance debt; the isolated change gate passes and the baseline was not rewritten.
- Follow-up tasks: embedded Footprint renderer, verified TDX depth, template CRUD remain separate changes
