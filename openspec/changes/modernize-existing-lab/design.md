# Design

Modify `components/backtest/lab.tsx` and scoped `.bt-lab` rules in `app/backtest.css`. Existing chart components remain the implementation. Use existing theme and price-direction tokens, retain numerical formatting, and give interface text and data distinct hierarchy. Do not add a new design package or third-party dependencies.

The strategy selector remains available in both views and controls the existing `result`. A visible example-data label and strategy/date context accompany the previews. A named gallery index links to stable existing component sections. Tabs have keyboard navigation and associated panels. Keep all six previews accessible, their chart interactions and the dashboard's factor evaluation intact.

Native sub-agent works in `cere-357-visual-audit`, isolated worktree at `C:/Users/Administrator/AppData/Local/Temp/katana-cere357-visual`, fixed base `12ad56b0ba78abf2102e0efe2737cb9ae2575e99`. Owned source paths: lab.tsx, backtest.css, lab.test.tsx, tests/e2e/lab-visual.spec.ts. Coordinator owns integration and this specification. Read-only source and host audits have separate worktrees and reports. No agent shares product write ownership.

Validation: targeted unit tests, TypeScript, full tests, production build, real Chrome journeys and before/after captures at 1440 and 390 pixels across existing themes. Independent EVL reruns the required commands after integration. Code Intel lite admission `1788586592943-12284-core`; Sentrux session `20260905-133640`. Lite evidence is structural and does not claim a full semantic architecture assessment.

Rollback is limited to this leaf's source/test diff; the prior rejected research artifacts and unrelated work are excluded.
