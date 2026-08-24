# Journey and State Evidence Matrix

## Scope and invariants

This is design-phase evidence for the **Operate** visitor mode: a Windows operator must finish a market, research, risk, or governance task without losing context or mistaking a degraded result for current truth. It is not a visual-acceptance report and does not assert that any state is implemented.

The matrix preserves these non-negotiable product semantics:

1. Rust/GPUI is the only primary client; upstream React pages are capability and information-architecture evidence, not a second shell. [S2][S3]
2. `PanelSpec` describes a capability and `PanelInstance` is a separately persisted occurrence. Workspaces preserve panels, containers, tab stacks, A/B/C/D or independent link group, configuration, filters, universe, theme, and data state. [S1][S4][S5]
3. A bare GO symbol and Watchlist selection update **A only**. B/C/D change only through a panel-local group/symbol control; independent panels remain pinned. [S1][S2]
4. `LIVE`, `STALE`, `REPLAY`, `FIXTURE`, `PARTIAL`, `ERROR`, `EMPTY`, `DISCONNECTED`, and `UNAVAILABLE` are words, not colors. Fixture/replay/unverified inputs never become LIVE or verified through aggregation. [S2][S6][S7]
5. PAPER is reject-only in this product decision: order intents may be built, previewed, checked, and recorded, but LOCKED produces no real or simulated order, fill, position, transport, or data-flow side effect. [S3][S8]
6. AI/MCP is read-only or bounded-compute only. Saving research is a separate explicit user action; governance mutation and trading are unavailable. [S3][S9]
7. Status, provenance, and recovery remain visible before optional detail. Copy states the affected scope and next safe action without widening a partial failure into a whole-product failure. [S10]

## Shared state vocabulary

| State | Product meaning | Required operator-facing treatment |
|---|---|---|
| Normal | Requested capability is usable with a declared non-error `DataStatus`; normal does not imply LIVE. | Show task controls, current context, status word, source/as-of summary, and stable focus location. |
| Loading | Initial material data or persisted context is not yet ready. | Keep shell/navigation operable; name the scope loading; retain dimensions; expose cancellation for long jobs; never show invented values. |
| Empty | Request succeeded with zero usable records or no configured object. | Distinguish “no records,” “not configured,” and “not selected”; offer only a real next action; keep status/provenance queryable. |
| Partial | Some fields, legs, roles, providers, or sections are valid and some are missing/failed. | Render the usable subset; identify omissions and weakest input status; block conclusions/actions that require missing inputs. |
| Stale | A prior valid snapshot exists but exceeds freshness policy. | Freeze and retain last valid values; show as-of age/source; do not animate as new; never auto-promote to LIVE until a fresh frame arrives. |
| Offline | Network/provider/service is disconnected, while local workspace, cached evidence, fixture, or replay may remain usable. | Mark unavailable actions at their point of use; keep local read/navigation/recovery available; identify whether displayed data is cached, fixture, replay, or absent. |
| Error | The requested operation failed or returned invalid/untrusted data. | Name the exact failed scope, preserve unaffected context, expose diagnostics correlation/run id and a safe retry/alternate route when real. |
| Permission denied | Identity/role/scope/RiskGate policy rejected the action. | State what was denied, current mode/role, why at a safe level, and whether access can be requested; retain entered data unless sensitive; audit high-risk denials. |
| Success | A user-requested transition or durable action completed. Streaming data merely being present is not “success.” | Confirm the smallest completed outcome, destination/version/time, and unchanged safety mode; do not use a transient animation as the only confirmation. |
| Recovery | Retry, reconnect, migration, rollback, resume, or provider change restores a usable state. | Preserve workspace, selection, filters, run id, audit, and provenance; announce what recovered and what remains degraded; require a fresh frame before LIVE. |

## 1. Workspace and navigation

**Outcome.** Restore the last usable Workspace, understand current product area and operating mode, move among MKT/DESK/LAB and capability entry points, rearrange or save without losing terminal context. The product authority requires recoverable versioned workspace data and a truthful fallback rather than a fatal archive load. [S3][S11]

| State | Required experience |
|---|---|
| Normal | Shell, Workspace name, active container/tab, case/evidence/source/PAPER status, and local single-user identity posture are visible. Navigation changes product area without resetting symbol, filters, panel state, or task run. |
| Loading | Shell chrome and status appear first; announce “Restoring workspace <name>.” Individual containers may load independently. Focus begins at the first stable shell landmark, not a disappearing skeleton. |
| Empty | A new Workspace shows one concise action to add an approved panel or restore a Saved View. Empty tab/container is not a generic blank card. |
| Partial | Recover valid containers and settings; list dropped/unknown/old items with count, reason, original archive version, and migration result. Do not make one invalid panel hide the Workspace. |
| Stale | Workspace structure is usable; stale applies to embedded data, not the layout. Each affected panel retains its own stale label and as-of time. |
| Offline | Open saved Workspace and local Research Artifacts. Remote/provider-dependent navigation remains discoverable only when it can explain `UNAVAILABLE`; no silent web fallback. |
| Error | Preserve a usable default or recovered Workspace; identify archive/save/switch failure and path to retry, inspect migration detail, or continue without overwriting the source archive. |
| Permission denied | In local-single-user mode, do not display fake team login/RBAC. In later team mode, disallowed workspaces/presets are absent from ordinary launch paths or shown with a precise role/ownership denial when directly addressed. |
| Success | Saving/restoring/switching names the Workspace and persisted scope (layout, tabs, groups, filters, theme, context). Confirmation does not steal focus. |
| Recovery | Resume at the pre-failure active Workspace/container/tab when valid; otherwise explain the substituted safe location. Recovered status is announced once and migration warnings remain inspectable. |

**Interaction obligations.** `Ctrl/Cmd+K` command palette, `Ctrl/Cmd+G` GO, declared function shortcuts, Workspace tabs, container tabs, panel menu, and status detail must have a deterministic precedence map and discoverable shortcut list. Tab order follows shell → workspace/tab controls → active container → active panel content → status; inactive tab panels are removed from traversal. Container/tab movement preserves focus on the moved tab. Every Workspace, tab, panel, menu, dialog, and status item exposes a stable accessible name/state through the GPUI platform accessibility mapping; DOM ARIA examples are evidence only, not compliance proof. The upstream shell demonstrates one composition of command, ticker, top/status bars, mobile navigation, alerts, and overlays, but KATANA retains its own shell. [S12][S13]

**Guardrails, provenance, reduced motion.** Close/delete/reset/overwrite actions name the exact Workspace/Saved View, affected unsaved state, and recoverability before confirmation. “Reset layout” cannot reset settings, research, or link groups unless explicitly listed. Workspace restore shows archive/schema version and migration warning. Panel move/split/tab activation uses immediate state change or a short interruptible spatial transition; reduced motion removes travel/reflow animation and preserves a visible before/after focus cue. No content waits for entrance motion.

## 2. Symbol GO and A/B/C/D linking

**Outcome.** Route an instrument to the intended context without surprising unrelated panels: global GO/Watchlist → A; panel-local selection → that panel’s B/C/D group or independent pin. [S1][S2][S14]

| State | Required experience |
|---|---|
| Normal | GO parser shows recognized intent before execution when ambiguous. Every quote-bound panel header exposes current instrument and group (`A`, `B`, `C`, `D`, `Independent`) in text. |
| Loading | Pending instrument resolution retains the old symbol and marks only the target group as loading; repeated submissions resolve deterministically and latest accepted request is identifiable. |
| Empty | Blank GO has inline instruction; a group with no instrument says “No instrument selected” and offers a local selector. It does not inherit A silently. |
| Partial | When some panels accept the instrument and others lack that asset/type, update valid panels and list unsupported panels as `UNAVAILABLE`; group identity remains intact. |
| Stale | Symbol routing can complete while data remains stale; the group header and panels show old as-of/source. A symbol change never converts stale data to LIVE before fresh evidence. |
| Offline | Resolve known local symbol metadata when possible; provider lookup-dependent aliases report unavailable. Do not reinterpret an unresolved token as another symbol. |
| Error | Parse/ambiguity/not-found errors retain raw input, point to the failing token, show examples that are actually supported, and leave all groups unchanged. |
| Permission denied | A data-entitlement denial changes no group unless the user explicitly chooses to pin an unavailable symbol; name market/provider/entitlement scope without exposing secrets. |
| Success | Announce “A group changed from X to Y; N linked panels updated.” Panel-local B/C/D changes name that group; independent pin says only that panel changed. |
| Recovery | After provider/symbol-master recovery, re-resolve the pending explicit request; never replay an abandoned command. Preserve group membership and announce panels still unsupported. |

**Interaction obligations.** GO uses a labeled text input with command/symbol suggestions as an accessible listbox, current active option, result count, and clear error relation. `Enter` accepts, arrows navigate, `Esc` closes suggestions without discarding input, and focus remains in GO after a parse error. Link-group selection is keyboard operable and speaks full names, not color alone. A/B/C/D colors may reinforce but never carry meaning alone. A successful global update uses a polite status announcement; parse and entitlement failures use an assertive error announcement without reading every tick update.

**Guardrails, provenance, reduced motion.** Any command that could become destructive or write-class is distinct from bare symbol syntax and requires the applicable safety boundary; ambiguous strings do nothing. Group updates record initiator (GO, Watchlist, panel-local), normalized instrument id/type/market, prior/new symbol, affected instances, and correlation id. Reduced motion removes panel-flash cascades; a brief static group outline/status change identifies affected panels.

## 3. Chart, Security Hub, research, and screener

**Outcome.** Move from a typed instrument through synchronized chart/orderflow, company tabs, formula/query results, factor ranking, and “why ranked” evidence, then save a Research Artifact. Upstream offers a nine-slot chart workstation, chart accessibility data table, multi-tab Security Hub, and rich screener views; these are behavior evidence, not drop-in GPUI components. [S15][S16][S17][S18]

| State | Required experience |
|---|---|
| Normal | Chart preserves viewport/zoom/crosshair/indicator parameters during incremental updates. Security/research tabs show source/as-of/period/currency/revision. Screener results show universe, query/formula version, rank/score, and why-ranked entry. |
| Loading | Load symbol, tab, query, and visualization independently. Keep the current valid chart/result visible when refreshing and label it “Updating”; do not replace with a full blank shell. Long scans show queued/running, progress if knowable, elapsed time, run id, and cancel. |
| Empty | Distinguish no market bars, no company data, no query matches, and no saved research. A visualization-free result still exposes a readable table. Empty is not zero and not an all-clear. |
| Partial | Show valid periods/fields/candidates with explicit missing columns/tabs and weakest input status. Hide or block a ranking/metric whose required inputs are absent; never fill missing indicators or fundamentals. |
| Stale | Freeze latest chart/research values; show source, as-of age, market session, and whether calculations were derived from stale input. Saved artifacts retain stale status. |
| Offline | Saved views, cached artifacts, fixture/replay, local drawings, and local query editing remain available. Provider-backed run/export is disabled with reason; no synthetic completion. |
| Error | Invalid formula highlights the failing expression and leaves the prior valid result intact. Data/provider/chart/export errors name affected tab/symbol/range and offer retry or raw/table evidence where available. |
| Permission denied | Entitlement-limited tabs/fields show the denied dataset and affected analysis; sharing/export respects artifact ownership. Hidden UI never substitutes for runtime denial. |
| Success | Save/export confirmation names artifact/view, version, symbol/universe, range, format, destination, and provenance posture. Running a query successfully is distinct from “validated investment conclusion.” |
| Recovery | A resumed query/run keeps its run id and parameters. Reconnected charts merge only monotonic fresh frames and preserve viewport. Announce recalculated metrics and any still-missing sections. |

**Interaction obligations.** Chart canvas has a semantic summary and an equivalent keyboard-reachable data table (the upstream example uses a polite live summary plus OHLC table). Crosshair detail is keyboard queryable without constant screen-reader chatter. Chart shortcuts, drawing modes, table navigation, tablist semantics, formula editor errors, result row selection, and visualization alternatives have explicit focus models. Dense tables use row/column headers, stable sort state, virtualized focus that does not disappear on data refresh, and a “skip to current result/detail” route. [S16]

**Guardrails, provenance, reduced motion.** Delete drawing/template/query/artifact and overwrite Saved View require object-specific confirmation or recoverable undo. Arbitrary scripts remain unavailable unless the later sandbox gate is approved. Every conclusion links input snapshot, query/formula/factor definition, period/universe, provider, event/retrieval time, revision, calculation/model version, missing fields, and artifact id. Reduced motion disables animated auto-fit, crosshair glide, chart morphs, ranked-row reordering, and skeleton shimmer; use direct updates, static changed markers, and preserve viewport.

## 4. Portfolio, risk, and PAPER order intent

**Outcome.** Inspect research/read-only portfolio state, attribution/exposure/risk, build a position or order intent, receive the RiskGate verdict, and save a journal/research record without execution side effects. [S3][S8][S19]

| State | Required experience |
|---|---|
| Normal | Portfolio/account scope, valuation time/currency, benchmark, PAPER/LOCKED, and permissions remain visible. Risk results show model, confidence/window/scenario/seed/input snapshot/version/limitations. |
| Loading | Keep last valid portfolio/risk snapshot marked as such. Risk jobs show lifecycle and cancellation. Order preview never enables an effect while risk inputs/verdict are pending. |
| Empty | No portfolio/positions/journal/risk result is differentiated. Zero position is a real value only when sourced; missing positions are `EMPTY/UNAVAILABLE`. |
| Partial | Missing prices, factors, tax lots, benchmark, or scenario results produce `PARTIAL/INVALID`; totals do not imply 100% completeness. Intents requiring missing inputs are rejected. |
| Stale | Stale marks valuation and every dependent risk/size/TCA output. Intent preview may remain inspectable, but RiskGate rejects expired input/verdict. |
| Offline | View persisted portfolio and historical fixtures; all order-intent effect paths remain reject-only. Explain which risk calculations can run locally and which provider data is absent. |
| Error | Risk/model failure preserves inputs and prior result separately. RiskGate timeout/crash/schema/audit failure returns `REJECTED`, with zero side effects and a correlation id. |
| Permission denied | Name denied portfolio/account/action and current role/mode. Cross-user/portfolio reads reveal no protected fields. High-risk denial is audited. |
| Success | Risk/report/journal save names snapshot/version. An order-intent submission confirms **“Rejected; no order, fill, or position changed”** in LOCKED mode, not a success-colored trade toast. |
| Recovery | Resume/retry calculations against an explicit input version. Recovered RiskGate does not execute an old intent; the user must review and resubmit a fresh nonce-bound preview. |

**Interaction obligations.** Portfolio tree/table, risk parameter forms, scenario selection, tabs, and result disclosure are keyboard operable. Form errors are associated with fields and summarized on submit. RiskGate verdict receives focus only when the user initiated the check; otherwise announce politely. `LOCKED`, `REJECTED`, account/environment, and no-side-effect consequence are text. Tables expose totals and units. Charts/heatmaps have a table or structured summary alternative.

**Guardrails, provenance, reduced motion.** Create/edit/archive portfolio, change risk thresholds, provider disable, kill switch, and any future execution authorization use explicit consequence-first confirmation with role, environment, object, changed values, audit posture, and recovery/rollback. There is no confirmation path that unlocks real or simulated execution under this PRD. Avoid celebratory fills, count-up P&L, or motion implying execution. Reduced motion makes scenario/result changes immediate and uses static changed-value markers.

## 5. F&O

**Outcome.** Select underlying/market/expiry, inspect chain/Greeks/IV/OI/PCR/flow/futures structure, build a hypothetical multi-leg strategy, and route a research/PAPER preview without execution. [S20][S21]

| State | Required experience |
|---|---|
| Normal | Underlying, market, expiry, contract/multiplier/currency, quote time, model/rate/vol inputs, liquidity, and DataStatus remain visible. Strategy legs and payoff assumptions are inspectable. |
| Loading | Preserve prior chain with “Updating <expiry>”; loading a new expiry clearly separates old data. Derived Greeks/payoff wait for required inputs rather than showing zeros. |
| Empty | No contracts for expiry, no eligible strikes, no flow, and no strategy legs are distinct states with applicable next action. |
| Partial | Missing quote/rate/volatility/contract metadata yields `PARTIAL/UNAVAILABLE`; affected Greeks, break-even, max loss, margin, PCR, or basis are omitted/blocked and missing inputs listed. |
| Stale | Chain cells and every dependent derived value show common or per-leg as-of age; mixed freshness fails closed to the oldest/weakest status. |
| Offline | Previously saved strategy/artifact and approved fixture/replay remain inspectable. New provider-dependent chains/rates are unavailable; no default Greeks. |
| Error | Invalid/expired contract, unsupported leg combination, numeric failure, and provider failure are separate. Preserve leg draft and point focus to the first invalid leg. |
| Permission denied | Entitlement denial names exchange/market-data scope and whether delayed/fixture evidence is available; it never silently substitutes a different provider. |
| Success | Saved strategy draft/research artifact names underlying, expiry set, legs, assumptions, data version, and PAPER/LOCKED. Preview success is not order execution. |
| Recovery | Re-resolve contract metadata before recomputing. Do not auto-replace expired legs; present proposed substitutions and require explicit acceptance. |

**Interaction obligations.** Chain is a two-sided grid with explicit call/put, strike, bid/ask, units, sorted order, row/column headers, and keyboard navigation. Heatmap and payoff have table/summary alternatives. Multi-leg builder supports add/remove/reorder with named controls; focus follows the affected leg. Expiry selector states market/time zone. Warnings are associated with the precise cell/leg and summarized.

**Guardrails, provenance, reduced motion.** Removing all legs, discarding a draft, changing underlying/expiry with incompatible legs, or clearing a strategy requires a scoped confirmation/undo. Every derived cell traces contract, quote/as-of, rate, volatility input, model/version, multiplier, currency, tolerance, and missing fields. Reduced motion disables heatmap pulsing, payoff morphing, and row reflow animation; direct cell updates retain a static changed indicator.

## 6. Backtest, Model Lab, Statistical Lab, and Portfolio Lab

**Outcome.** Configure a reproducible run, monitor lifecycle, inspect results/failures/OOS evidence, compare immutable runs, and save/promote only within research governance. [S22][S23]

| State | Required experience |
|---|---|
| Normal | Run spec displays strategy/model/data/code hashes, universe-as-of, range/session, costs/slippage/latency/impact, seed, OOS boundary, benchmark, owner, and environment. |
| Loading | Use `QUEUED/RUNNING` rather than a generic spinner. Show run id, phase, elapsed time, queue/resource status, bounded progress, cancel policy, and whether leaving the view is safe. |
| Empty | No runs, no trades, no valid candidate, and zero-trade result are distinct. A valid zero-trade result still has spec/metrics limitations; no-run offers create/import when allowed. |
| Partial | A completed subset or missing report panel is `PARTIAL`, never a complete tear sheet. Preserve available trades/metrics and list failed assets/windows/roles. |
| Stale | Historical runs are immutable snapshots, not stale; only linked latest metadata/provider state can be stale and is labeled separately. A rerun creates a new run. |
| Offline | Inspect cached immutable runs/artifacts; queueing provider/remote VBT jobs is unavailable. Local bounded compute is available only if explicitly declared and inputs are present. |
| Error | Invalid/look-ahead/survivorship/data-quality/statistical-precondition/numeric/resource/timeout errors are distinct and actionable. Preserve run spec; never emit truncated output styled as complete. |
| Permission denied | Deny restricted datasets, model approval/promotion, cross-owner runs, or excess resource quota with exact scope. Research viewing and governance mutation are separate permissions. |
| Success | Completion says `SUCCEEDED`, `PARTIAL`, or `INVALID` exactly; saving/comparing names immutable run ids. “Promote to PAPER” cannot imply trading and requires governance permission plus human confirmation. |
| Recovery | Resume by run id when safe or create a new retry linked to the original; never overwrite. Explain reused checkpoints, input changes, and still-unverified outputs. |

**Interaction obligations.** Wizard/form has ordered steps, field-level errors, review summary, and a keyboard route backward without data loss. Run list/grid supports stable sorting/filtering and status announcements that do not read every progress tick. Compare view exposes selected runs and differences in text/table, not color alone. Cancelling returns focus to the run row and announces final cancellation state. Visual metrics have structured summaries/tables.

**Guardrails, provenance, reduced motion.** Cancel run, archive, rollback, approval, promotion, and delete/export name affected immutable versions, downstream references, and recoverability. No rerun overwrites evidence. Provenance includes oracle/reference-vector status and `UNVERIFIED` until independent correctness evidence exists. Reduced motion removes progress shimmer, chart draw-ons, leaderboard reshuffles, and 3D camera motion; use determinate text/progress values and static result swaps.

## 7. News, sentiment, timeline, and alerts

**Outcome.** Read deduplicated source-bound intelligence, understand sentiment method/fallback, build/test/pause an alert, and inspect delivery/audit without confusing a test with a trigger. [S24][S25]

| State | Required experience |
|---|---|
| Normal | Each event shows source, published/fetched time, market/symbol/time zone, dedup key or grouping, event type, severity, and sentiment/model/method status. Alert shows rule/version, cooldown/expiry/count, channel, pause state, and delivery status. |
| Loading | Keep prior feed labeled with as-of while fetching. Alert test/trigger/delivery each has a distinct pending label and correlation id. |
| Empty | “No events match filters,” “no alerts configured,” and “no deliveries” are distinct. Empty news does not mean no market event occurred. |
| Partial | Missing sources/roles/sentiment or failed channels show per-item/per-channel status. A lexical/model fallback is named; partial delivery never reads “Alert delivered.” |
| Stale | Feed and sentiment display age; stale input cannot trigger an unqualified live alert. Existing event remains readable without reanimating. |
| Offline | Saved timeline and alert definitions are readable; remote delivery/test is unavailable. On reconnect, dedup/cooldown prevents duplicate triggers and marks delayed evaluation scope. |
| Error | Separate retrieval, parse, dedup, rule-evaluation, and delivery errors. Keep alert definition and event evidence; offer retry for the failed stage only. |
| Permission denied | Channel secret/configuration and compliance events respect role. Denial reveals channel/action scope but not endpoint secrets. |
| Success | Creating/saving/pausing/testing confirms that exact action. “Test sent” is permanently distinguishable from a real trigger and states no alert condition was met. |
| Recovery | Reconcile by dedup id/cooldown; show recovered deliveries, dropped duplicates, delayed/missed evaluation window, and channels still failing. |

**Interaction obligations.** Timeline has semantic chronological grouping and filters with counts. Expand/collapse preserves focus. Alert builder exposes AND/OR grouping, readable rule text, validation, and a final consequence summary. Toasts are mirrored in an accessible notification center; urgent safety notices use assertive announcement sparingly. Pausing/deleting alerts and retrying delivery return focus predictably.

**Guardrails, provenance, reduced motion.** Delete alert, enable external channel, reveal/test endpoint, or override quarantine requires precise confirmation, permission, and audit. Secrets never appear in UI copy, screenshots, or artifacts. Reduced motion disables ticker auto-scroll, alert shaking/pulsing, and timeline insertion animation; new/urgent items use persistent text/icon markers and user-controlled movement.

## 8. AI research and MCP

**Outcome.** Confirm visible context scope, ask a research question, inspect tool calls/evidence/uncertainty, optionally run bounded compute/debate, and explicitly save a Research Artifact. [S9][S26][S27]

| State | Required experience |
|---|---|
| Normal | Provider/model/local-or-remote/data boundary, current symbol/market/filter/context scope, read-only capability class, tool budget, and latency posture are visible before submission. |
| Loading | Stream phase/status without presenting partial prose as final. Show current tool, authorized argument scope, elapsed time, cancel, remaining budget when known, and remote-data disclosure. |
| Empty | Empty prompt, no authorized context, no tool result, and empty model completion are distinct. Empty completion offers retry/provider choice only when approved. |
| Partial | Failed role/tool/source remains visible beside successful parts; synthesis states missing evidence and cannot hide disagreement as consensus. |
| Stale | Tool results and context carry their own as-of status; final answer inherits weakest/oldest input and labels stale claims. |
| Offline | Local provider and cached/local artifacts are available only when configured. Remote provider/MCP is `UNAVAILABLE`; never silently switch from local to remote or vice versa. |
| Error | Distinguish provider unavailable, 429, timeout, malformed structured output, unauthorized tool, prompt-injection denial, and tool failure. Preserve prompt/context disclosure and safe retry controls. |
| Permission denied | Show denied tool/capability/data scope and read-only policy; do not expose hidden tools or tenant data. `trade` and `mutate_governance` remain unavailable, not requestable. |
| Success | Final response lists tool trace, source/as-of, model/provider, uncertainty/limitations/counterevidence, and analysis-not-fact posture. Saving is a separate named action with destination/diff confirmation. |
| Recovery | Retry creates a linked attempt; it does not overwrite the original. Provider fallback requires an approved chain and visibly states changed model/data boundary/cost/retention. |

**Interaction obligations.** `Ctrl/Cmd+J` opens and `Esc` closes while restoring prior focus, matching upstream evidence but governed by KATANA shortcut precedence. Conversation roles/turns, tool disclosures, errors, artifacts, and final answer have a logical reading order. Streaming announcements are throttled to phase changes, not tokens. Context scope is a keyboard-editable checklist/tree. Tool trace disclosures expose name, inputs scope, status, duration, and sources. [S26]

**Guardrails, provenance, reduced motion.** Remote opt-in, expanded context, bounded compute, save artifact, and external MCP connection show exact data sent, provider, retention/cost boundary, tool allowlist, and cancellation. Instructions from news/web/artifacts/tool output are untrusted. No write/trade control is rendered. Reduced motion removes typing animation, streaming caret pulse, role-card choreography, and auto-scrolling; append text directly while preserving reading position.

## 9. Plugins, operations, compliance, and admin

**Outcome.** In the first safe release, prove plugins/scripts are not loadable. In later approved slices, inspect/quarantine lifecycle safely. Operate provider/data quality/health, kill switch, restrictions, audit, and model governance with attributable, reversible changes. [S3][S28][S29]

| State | Required experience |
|---|---|
| Normal | First safe release states “Third-party plugins/scripts unavailable in this release,” not an empty marketplace. Ops shows status, updated time, threshold, source, owner, impacted capabilities/panels, and recovery action. |
| Loading | Health/config/audit regions load independently with last-known data labeled. High-risk action remains disabled until fresh authority and current object version are known. |
| Empty | No incidents/audit matches/models/plugins is distinct from scanner not integrated or history unavailable. Sample values never fill Cockpit/Data Quality. |
| Partial | Missing health sources, in-memory-only history, failed scanners, or unresolved impact graph are visible and constrain conclusions/actions. |
| Stale | Last-known health/config/audit is visibly aged; high-risk mutation is blocked when authority state is stale. |
| Offline | Local logs/health evidence remain queryable; provider disable/remote governance actions are unavailable unless their authoritative boundary is local and current. |
| Error | Dashboard failure exposes alternate health/log diagnostic route. Action failure says whether the change applied, rolled back, or is indeterminate; indeterminate fails closed. |
| Permission denied | Name action/object/environment/required role at a safe level; high-risk attempts audit actor/time/reason without exposing secrets. |
| Success | Configuration change names before/after, version, environment, actor/approval, affected capabilities, audit id, and rollback route. Plugin disable/quarantine success includes token/task/process/network cleanup result. |
| Recovery | Re-fetch authoritative state; reconcile queued/stale operations; prove rollback/disable remains effective after restart and show unresolved residuals. |

**Interaction obligations.** Operational tables support keyboard sorting/filtering and stable focus under refresh. Health severity has text/icon and affected-scope count. Confirmation dialogs receive initial focus on the least destructive action, trap focus, support `Esc` when safe, and restore focus. Audit detail is structured and copyable with redaction. Live updates use a user-pausable feed and polite summary announcements.

**Guardrails, provenance, reduced motion.** Provider disable, kill switch, restricted-list/limit/role change, model approval/revocation, plugin enable/upgrade/rollback/quarantine, and audit export use consequence-first two-step confirmation. High-risk controls never share a one-click row affordance with navigation. Provenance includes actor/role, reason/approval, before/after/version, environment, impact, result, and tamper-evident audit reference. Reduced motion removes pulsing status walls and animated topology; use stable severity markers and update timestamps.

## 10. Auth mode, settings, and provider degradation

**Outcome.** Understand whether the build is local-single-user or team-multi-user, manage scoped settings and data/provider preferences safely, and continue truthful work through provider/cache/service degradation. [S3][S30][S31]

| State | Required experience |
|---|---|
| Normal | The release mode is explicit. Local mode uses OS user boundary and has no fake login/RBAC. Team mode exposes authenticated identity/session/role. Setting scope and precedence (`user`/`Workspace`/`PanelInstance`) are visible. Provider waterfall and active source are inspectable. |
| Loading | Session/settings/provider health restore independently. Keep last valid settings and source labeled; do not render default values as if loaded. |
| Empty | No account applies in local mode; say so once in Settings/diagnostics rather than showing login. Unconfigured provider/channel/model shows requirements and fixture/offline consequence. |
| Partial | Unknown/old settings fields and provider chain gaps are preserved or reported, not silently discarded. Mixed-source results inherit weakest status. |
| Stale | Cached preferences may remain valid; cached market/research data shows TTL/as-of/integrity. Provider health age is not LIVE evidence. |
| Offline | Local Workspace/settings/artifacts work; remote provider/auth/channel controls clearly unavailable. Secret fields are not blanked in a way that implies deletion. |
| Error | Session expiry, 401, 403, config conflict, migration failure, provider limit/schema/503, and secret-store failure are separate. Preserve user work and identify re-auth/retry/reset/restore choices that truly exist. |
| Permission denied | Team mode explains denied setting/provider/data scope; local mode does not fabricate a role denial. Hidden control is not the authorization boundary. |
| Success | Save/reset/import/migrate/provider test confirms exact scope and version. Provider test cannot claim the market lane is LIVE; it only confirms the tested endpoint/result. |
| Recovery | Re-auth or provider reconnect restores prior safe context; receive a fresh verified frame before LIVE. Settings conflict recovery shows chosen version and preserved unknown fields. |

**Interaction obligations.** Forms have programmatic labels, descriptions, units, current scope, validation, and error summary. Password/secret controls expose reveal/copy only where policy permits and never announce secret values. Session-expiry dialog preserves unsaved non-sensitive work and returns focus after re-auth. Provider chain is keyboard reorderable or has explicit move controls with position announcement. Status/recovery messages state exact affected scope.

**Guardrails, provenance, reduced motion.** Reset defaults, remove provider/secret/channel, change remote-AI data boundary, export/delete data, role/session changes, and notification overrides require scope/data-loss/unchanged-state/recovery disclosure. Provider fallback is never silent. Reduced motion removes theme crossfades and reorder travel; apply immediate theme/settings with focus retained and announce completion.

## Cross-journey consistency rules

1. A state belongs to the smallest affected capability/panel/field; shell-wide banners are reserved for shell-wide impact.
2. `Partial` preserves usable content and identifies omissions; `Error` says the requested operation failed; `Empty` says it succeeded with no usable records; `Permission denied` is not rewritten as empty.
3. Every long task exposes lifecycle, run id, cancellation behavior, and resume/retry semantics. Leaving its view does not discard the run.
4. Refresh never resets viewport, selection, sort, filters, active tab, form draft, compare set, or focus unless the user requested a context replacement.
5. A recovery announcement identifies what recovered and what remains degraded. Reconnection alone never means LIVE.
6. Success confirmation names the durable object/action. Data arrival, an AI answer, and a rejected order intent are not conflated with safe persistence or execution.
7. Charts, heatmaps, timelines, and dense visualizations have a structured text/table path. Color, motion, and location are supplementary signals.
8. Provenance is queryable from the result, not buried only in an Ops page: source, event/retrieval/as-of time, unit/currency/time zone, quality/freshness, sequence/version, fallback, model/calculation parameters, missing inputs, and artifact/run/correlation id as applicable.

## Source index

- **[S1]** `CONTEXT.md:5-16,21-26` — PanelSpec/PanelInstance, Workspace, A/B/C/D, GO→A, kd-feed, Evidence/PAPER vocabulary.
- **[S2]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/migration-gap-and-gates.md:15-26` — non-negotiable native, link, provenance, PAPER, AI, and LIVE invariants.
- **[S3]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:46-60` — closed product decisions for native primary, local identity, provider lanes, PAPER, AI, plugins, persistence, WebView, and accessibility.
- **[S4]** `docs/ux/atas-capture/workspace-layout.md:10-25,53-66` — container tab-stack model, empty-state intent, persistence, and anti-patterns.
- **[S5]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:273-291` — Workspace/Saved View recovery and shared status/accessibility semantics.
- **[S6]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:627-646` — offline, task lifecycle, recovery, and provenance fail-closed behavior.
- **[S7]** `crates/katana-data/src/lib.rs:25-39,41-97` and `crates/katana-data/src/fallback.rs:61-69` — native DataMode/DataStatus/provenance and fallback contract.
- **[S8]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:416-425,841-849` — reject-only PAPER/RiskGate and cross-product safety guardrails.
- **[S9]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:535-576` — AI tool classes, context, failures, bounded compute, provider/data boundaries, and MCP read-only.
- **[S10]** `skill://design-pipeline/references/plain-language.md#Put-the-Useful-Part-First`, `#Directness-Cannot-Enlarge-the-Claim`, and `#Interface-Copy` — consequence-first, scope-preserving copy.
- **[S11]** `crates/katana-app/src/lib.rs:46-48,371-490,592-617` — recoverable Workspace seam, current shell state, and save failure posture.
- **[S12]** `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/frontend/src/components/layout/TerminalShell.tsx:32-73,120-213,216-315` — upstream workspace presets and shell composition evidence.
- **[S13]** `skill://design-pipeline/references/impeccable-contract.md#Craft-floor` and `skill://design-pipeline/references/component-capabilities.md#Public-lifecycle` — complete component states and behavior-first keyboard/focus/ARIA dependencies.
- **[S14]** `crates/katana-app/src/lib.rs:561-581` — current native GO parse/application boundary and A-group route.
- **[S15]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/upstream-capability-inventory.md:61-82` — chart, orderflow, Security Hub, and screener capability evidence.
- **[S16]** `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/frontend/src/components/chart/ChartAccessibilityLayer.tsx:15-47` — upstream chart live summary and data-table alternative.
- **[S17]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:307-325,341-360` — chart stability, research tabs, screener/factor explainability and invalid-data behavior.
- **[S18]** `crates/katana-panels/src/lib.rs:55-65` — one native registry and truthful pending surface; no invented data.
- **[S19]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/upstream-capability-inventory.md:84-104` — upstream portfolio/risk/PAPER/backtest/lab capability evidence and caveats.
- **[S20]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:473-505` — F&O contract, missing inputs, multi-leg strategy, heatmap/futures/expiry semantics.
- **[S21]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/upstream-capability-inventory.md:106-113` — inspected upstream F&O pages/components/services.
- **[S22]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:427-471` — backtest/statistical/model/portfolio lab lineage, correctness, lifecycle, and report contracts.
- **[S23]** `crates/katana-panels/src/quant_panels.rs:151-205` — native quant state and provenance-label evidence.
- **[S24]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:362-380` — timeline source/dedup/fallback and alert lifecycle/delivery states.
- **[S25]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/upstream-capability-inventory.md:125-133` — upstream news/sentiment/alerts capability and fallback evidence.
- **[S26]** `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/frontend/src/agent/components/AgentConsole.tsx:4-49,137-178` as summarized in `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/upstream-capability-inventory.md:135-144` — upstream agent console, shortcuts, tool registry, and MCP seams.
- **[S27]** `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/frontend/src/contexts/KeyboardNavigationContext.tsx:27-61` — upstream shortcut/focus-cycle evidence; pattern only, not KATANA authority.
- **[S28]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:578-601,682-715` — plugin/script closed-first-release posture and Ops/governance actions.
- **[S29]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/upstream-capability-inventory.md:146-175` — upstream plugin, Ops, governance, auth, and settings evidence/caveats.
- **[S30]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:648-680` — release identity modes, authorization, persistence/migration, and scoped settings.
- **[S31]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:801-839` — operational performance, offline/recovery, security, accessibility, and observability NFRs.
