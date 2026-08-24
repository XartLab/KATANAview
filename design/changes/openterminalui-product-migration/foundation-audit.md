# OpenTerminalUI Product Migration Foundation Audit

- **Change:** `openterminalui-product-migration`
- **Audit scope:** project-level `DESIGN.md` and `MOTION.md` invariants, design-system/stack compatibility, and existing component/provider metadata.
- **Target runtime:** Windows-first native Rust/GPUI. React/Next is the legacy web oracle, not the target product runtime.
- **Result:** **BLOCKED — both reusable project foundations are absent.** Implementation is not unlocked.
- **PRD:** [_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md](../../../_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md)

This audit intentionally did not synthesize, repair, or edit a foundation and did not edit UI/source code. No packages were installed and `npx` was not used. The only durable file written by this workstream is this report.

## Foundation checker evidence

The public checkers were run against the repository root. Exit-code meanings are those returned by the scripts: `0` ready, `1` invalid/error, `2` synthesis required/blocked.

| Command | Exit | Observed result |
|---|---:|---|
| `node C:/Users/Administrator/.agents/skills/design-pipeline/scripts/check-design-foundation.cjs --project-root C:/Users/Administrator/orca/KATANAview --json` | `2` | `status: synthesis-required`; expected project file `DESIGN.md`; next command is `init-design-synthesis.cjs`. |
| `node C:/Users/Administrator/.agents/skills/design-pipeline/scripts/check-motion-foundation.cjs --project-root C:/Users/Administrator/orca/KATANAview --json` | `2` | `status: synthesis-required`; expected project file `MOTION.md`; next action is synthesis from `references/motion-foundation.md`. |
| `node C:/Users/Administrator/.agents/skills/design-pipeline/scripts/designer-pipeline.cjs --root C:/Users/Administrator/orca/KATANAview foundation check --json` | `2` | Aggregate `status: blocked`; both `foundations.design.status` and `foundations.motion.status` are `synthesis-required`. |

### DESIGN.md findings

- No project-level `C:/Users/Administrator/orca/KATANAview/DESIGN.md` exists.
- An existing uppercase candidate exists at `[_bmad-output/planning-artifacts/ux-designs/ux-KATANAview-2026-08-23/DESIGN.md](_bmad-output/planning-artifacts/ux-designs/ux-KATANAview-2026-08-23/DESIGN.md)`, but it is not the project root foundation. Running the actual checker against it with `--design-file _bmad-output/planning-artifacts/ux-designs/ux-KATANAview-2026-08-23/DESIGN.md --json` returned exit `1`, `status: invalid`, `DESIGN.md frontmatter must contain a non-empty name`.
- The candidate has `title`, not the required frontmatter `name` (`_bmad-output/.../DESIGN.md:1-5`). Its visible headings also do not provide `## Product Context` or `## Source Decisions`; those are required by the checker/reference. It must not be copied or treated as a passing substitute.

The checker implementation and synthesis reference require:

1. YAML frontmatter beginning the file with a non-empty `name`.
2. Non-empty level-two sections matching `Product Context`; `Overview` or `Brand & Style`; `Colors`; `Typography`; `Layout` or `Layout & Spacing`; `Components`; `Do's and Don'ts`; and `Source Decisions` or `Evidence and Adaptation`.
3. Source Decisions must explicitly identify adopted and rejected source properties. The synthesis contract also requires the active change id or artifact path to be linked/named.
4. One reusable project foundation at root, not a lowercase change `design.md`, token dump, or planning-only copy.

Authoritative implementation/reference paths:

- `C:/Users/Administrator/.agents/skills/design-pipeline/scripts/check-design-foundation.cjs`
- `C:/Users/Administrator/.agents/skills/design-pipeline/scripts/design-synthesis-core.cjs:22-30,313-393`
- `C:/Users/Administrator/.agents/skills/design-pipeline/references/design-synthesis.md:1-35,165-224`

### MOTION.md findings

- No project-level `C:/Users/Administrator/orca/KATANAview/MOTION.md` exists. Repository glob evidence found no other `MOTION.md` or lowercase `motion.md` that can satisfy the project invariant.
- There is no checker result to misread as partial readiness; the actual checker returned `synthesis-required`, exit `2`.

The exact required foundation contract is defined by:

- `C:/Users/Administrator/.agents/skills/design-pipeline/scripts/check-motion-foundation.cjs`
- `C:/Users/Administrator/.agents/skills/design-pipeline/scripts/motion-foundation-core.cjs:7-70,137-250,283-505,507-568`
- `C:/Users/Administrator/.agents/skills/design-pipeline/references/motion-foundation.md:1-133`
- `C:/Users/Administrator/.agents/skills/design-pipeline/references/motion-foundation.schema.json`
- Primitive registry: `C:/Users/Administrator/.agents/skills/design-pipeline/references/motion-primitives.json` (`design-pipeline.motion-primitives.v1`)

A future authored `MOTION.md` must, at minimum:

1. Start with frontmatter `schema: design-pipeline.motion-foundation.v0.1`, a non-empty `name`, an allowed posture (`static`, `minimal`, `expressive`, `cinematic`, or `procedural`), and `primitiveRegistry: design-pipeline.motion-primitives.v1`.
2. Use one language consistently for all seven required second-level headings: Motion Thesis, Motion Principles, Motion Vocabulary, Procedural Motion, Runtime Policy, Reduced Motion, and Source Decisions (or the accepted Chinese aliases).
3. Put an authored, non-empty decision in every required section; include non-empty principles and runtime/procedural policy content.
4. Record adopted and rejected source properties and `codeCopied: false` in the normalized source decision model.
5. Define a reduced-motion substitute or fallback. `static` explicitly means no moving primitive selection; any non-static posture must select registered `primitive: <id>` values from the registry.
6. Remain declarative: no script tags, fenced code blocks, arrow functions, `eval`/`Function`, `require`, or dynamic imports.

A static posture is permitted, but it must be an authored accessibility/product decision rather than an omitted motion file.

## Pipeline/runtime self-checks

| Command | Exit | Observed result |
|---|---:|---|
| `node C:/Users/Administrator/.agents/skills/design-pipeline/scripts/designer-pipeline.cjs --root C:/Users/Administrator/orca/KATANAview doctor --json` | `0` | Pipeline package healthy: Node `26.7.0`, `nodeSupported: true`, `missing: []`; bundled MengTo, shadcnio, Prism, and Holosticker snapshots all reported ready. |
| `node C:/Users/Administrator/.agents/skills/design-pipeline/scripts/check-deps.cjs --json` (default environment) | `1` | **Tool mismatch:** default skill root was `C:/Users/Administrator/AppData/Roaming/orca/codex-runtime-home/home/skills`, so the checker reported Core pipeline `FAIL` with `requiredMissing: 247`, even though the requested public scripts are present under `C:/Users/Administrator/.agents/skills/design-pipeline`. |
| `DESIGN_PIPELINE_SKILL_ROOTS=C:/Users/Administrator/.agents/skills node C:/Users/Administrator/.agents/skills/design-pipeline/scripts/check-deps.cjs --json` (equivalent environment override used) | `0` | Core pipeline `OK`, result `OK`. This is the trustworthy companion probe for this workstation because it points at the public script/skill path used for this audit. |

The default `check-deps.cjs` result must not be interpreted as a missing design-pipeline installation. It is an environment-root mismatch. The explicit-root run still found the companion groups listed below as absent; these are enhancement/optional fallbacks, not blockers for the two foundation checker contracts.

## Missing companion skills

Source: explicit-root `check-deps.cjs --json`, registry `C:/Users/Administrator/.agents/skills/design-pipeline/references/companion-capabilities.json`.

- **Visual taste (enhancement, WARN):** `impeccable`, `frontend-design`, `design-taste-frontend`, `ui-ux-pro-max`, `web-design-guidelines`, `emil-design-eng`.
- **Motion design (enhancement, WARN):** `design-motion-principles`, `animation-vocabulary`, `review-animations`, `apple-design`, `vercel-react-view-transitions`.
- **Poster/still-image motion (optional, WARN):** `gc-minimal-zine-poster-v0-3`, `gc-still-image-motion-director`.
- **Animation implementation (optional, WARN):** `gsap-core`, `gsap-timeline`, `gsap-scrolltrigger`, `gsap-react`, `gsap-plugins`, `gsap-utils`, `gsap-performance`, `gsap-frameworks`, `animejs`, `pixijs`, `pixijs-accessibility`, `pixijs-application`, `pixijs-assets`, `pixijs-blend-modes`, `pixijs-color`, `pixijs-core-concepts`, `pixijs-create`, `pixijs-custom-rendering`, `pixijs-environments`, `pixijs-events`, `pixijs-filters`, `pixijs-html-source`, `pixijs-math`, `pixijs-migration-v8`, `pixijs-performance`, `pixijs-scene-container`, `pixijs-scene-core-concepts`, `pixijs-scene-dom-container`, `pixijs-scene-gif`, `pixijs-scene-graphics`, `pixijs-scene-mesh`, `pixijs-scene-particle-container`, `pixijs-scene-sprite`, `pixijs-scene-text`, `pixijs-ticker`.
- **Video/HTML composition (optional, WARN):** `hyperframes`, `hyperframes-cli`, `hyperframes-core`, `hyperframes-animation`.
- **React/Next.js engineering (optional, WARN and not target-runtime relevant):** `vercel-react-best-practices`, `vercel-composition-patterns`, `next-dev-loop`, `next-cache-components-adoption`, `next-cache-components-optimizer`.
- **Matt Pocock development (optional, WARN):** missing `matt-tdd`, `matt-code-review`; installed in the explicit-root probe: `codebase-design`, `grill-with-docs`, `implement`.
- **Feedback/contribution (optional, WARN):** missing `gstack-learn`, `gstack-spec`, `gstack-review`, `gstack-ship`; installed: `gstack`.

The built-in pipeline, interface-discipline source suite, MengTo catalog, and inert catalogs are not missing companion installs. The bundled fallback is to use the built-in visual/accessibility/motion gates and the foundation checkers.

## Design-system and stack probes

### Governed options

Command: `node C:/Users/Administrator/.agents/skills/design-pipeline/scripts/designer-pipeline.cjs --root C:/Users/Administrator/orca/KATANAview design-system options --json` — exit `0`, `status: valid`.

Observed governed surface:

- **Styling:** 5 options — `tailwindcss`, `scss`, `less`, `postcss-only`, `none`.
- **UI libraries:** 15 — `shadcn-ui`, `shadcn-svelte`, `daisyui`, `radix-ui`, `headless-ui`, `park-ui`, `chakra-ui`, `heroui`, `mantine`, `mui`, `ant-design`, `base-ui`, `ark-ui`, `react-aria`, `none`.
- **shadcn preset dimensions:** 8 styles, 3 bases (`radix`, `base`, `aria`), 8 base colors, 25 themes, 26 font choices, and 5 radii choices. These are web-oriented options and are not a native GPUI dependency recommendation.
- **Other catalog metadata:** 10 governed tools, 1 hand-drawn icon source, and 127 indexed skills.
- **Astryx search:** stable attributed reference entries exist for `Tab`, `TabList`, `TabMenu`, `SideNav`, `Toolbar`, `CommandPalette`, and its input/list/item/group/footer/empty states. The search is a reference catalog; it does not make Astryx a project dependency or a GPUI implementation.

Provider profile command: `... designer-pipeline.cjs ... design-system profiles --json` — exit `0`, `status: valid`. The only profile is `astryx`, whose compatibility is `react >=19`, `react-dom >=19`, and `@stylexjs/stylex ^0.19` (`C:/Users/Administrator/.agents/skills/design-pipeline/references/design-system-provider-profiles.json:5-18`). There is no GPUI/native provider profile.

### Framework/stack compatibility

Evidence paths:

- `C:/Users/Administrator/orca/KATANAview/package.json:5-41`: legacy web package is Next `^16.0.0`, React/React DOM `^19.0.0`, Material Web, `react-grid-layout`, and other web dependencies.
- `C:/Users/Administrator/orca/KATANAview/Cargo.toml:18-22`: native workspace pins `gpui = 0.2.2` and `gpui-component = 0.5.1`.
- `C:/Users/Administrator/.agents/skills/design-pipeline/scripts/frontend-stack-core.cjs:8-10,108-151`: governed frontend framework enum is only `react`, `svelte`, `vue`, `solid`, `reflex`, or `agnostic`; the governed UI library set has no GPUI entry.

A public `design-system resolve-stack` probe with an ephemeral request selecting `framework: agnostic`, `styling: none`, `uiLibrary: none`, and a brief explicitly naming Rust GPUI returned exit `0`, `status: ready`, with no blockers. This is only the pipeline's framework-agnostic/no-library fallback; it is **not** proof of GPUI compatibility. A second public resolver probe with `framework: gpui` returned exit `1` and `frontend stack: unsupported framework gpui`. The ephemeral probe inputs were deleted after the commands; no probe artifact was added to the repository.

Conclusion: do not resolve this migration as React, Next, shadcn, Astryx, or any other web runtime. The future design artifacts must state native Rust/GPUI as the target and treat the web stack/catalog as evidence only.

### Existing component/provider metadata

Commands and evidence:

- `... designer-pipeline.cjs ... component providers --framework agnostic --json` — exit `0`, `status: ready`, package metadata path `C:/Users/Administrator/orca/KATANAview/package.json`. It reports one ready **project-owned** `project-dom` provider (DOM interfaces and generic keyboard/focus/loading/empty/error/selection/grid capabilities). Candidate providers `vuetify0`, `react-aria`, and `ark-ui` have no installed packages; none is a native GPUI provider.
- `... designer-pipeline.cjs ... component inventory --framework agnostic --json` — exit `0`, `status: ready`; 95 discovered project component files, 0 capability-tagged, all `provenance: unverified`. Representative paths include `components/terminal/terminal.tsx`, `command-bar.tsx`, `panel-registry.tsx`, `panel-shell.tsx`, `workspace-tabs.tsx`, `watchlist.tsx`, `price-chart.tsx`, `panels/order-book.tsx`, `panels/tape.tsx`, `panels/footprint.tsx`, `panels/heatmap.tsx`, and `settings-drawer.tsx`.
- Existing change artifact `design/changes/openterminalui-product-migration/component-routing/design-system-capability-inventory.json:618-636` records the broad brief, 14 searched capability families, `directQueryResults: 0`, and `zeroResultInconclusive: true`. Existing `design-system-reference-routes.json:18-20,844-857` is `platform: web`, `status: review`, and marks `app-shell`, `command-palette`, `date-picker`, `loading-state`, `color-picker`, `empty-state`, `error-state`, and `side-nav` unavailable. These artifacts are useful routing evidence but cannot satisfy a native foundation or native provider contract.
- Native metadata is project-owned rather than pipeline-provider metadata: `crates/katana-domain/src/lib.rs:150-166,590-1092` owns serializable `PanelSpec`/registry contracts; `crates/katana-panels/src/lib.rs:14-59` exposes native panel registration; `crates/katana-theme/src/lib.rs:1-19,52-69` owns the serializable visual token contract.

## Repository design conventions and target constraints

- PRD product authority: `[_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md](../../../_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md)` states Windows-first Native Rust/GPUI is the only primary client, rejects a hidden React/FastAPI/WebView second shell, preserves Shell/Workspace/Panel semantics, and requires truthful provenance, PAPER/RiskGate, reduced motion, focus, and keyboard behavior (`prd.md:46-60`).
- Domain vocabulary authority: `CONTEXT.md:1-26` fixes `PanelSpec`, `PanelInstance`, Workspace, A/B/C/D link groups, GO-to-A, kd-feed, Evidence, and PAPER boundaries.
- Existing visual-system conventions: `_bmad-output/planning-artifacts/ux-designs/ux-KATANAview-2026-08-23/DESIGN.md:47-184`, `docs/ux/UX_DECISION_LEDGER.md`, `docs/ux/ATAS_CAPTURE_PROTOCOL.md`, `docs/ux/ORDERFLOW_ACCEPTANCE_GATES.md`, and `docs/ux/RENDERING_DOCTRINE.md` preserve dense terminal hierarchy, status/provenance visibility, Roboto Mono/CJK fallback, compact rows, three themes, keyboard/focus constraints, and non-generic operational surfaces. They are evidence, not a passing project foundation.
- Native architecture authority: `openspec/changes/migrate-next-to-gpui-rust-kernel/design.md:1-30,77-90,128-144` says GPUI Component provides behavior/layout infrastructure only, `katana-theme` owns product tokens, and dense Chart/Footprint/Liquidity/Orderflow paths are native Rust/GPUI; it explicitly rejects a second Next/React+GPUI primary runtime.
- Native token implementation: `crates/katana-theme/src/lib.rs:1-13,52-69` says GPUI defaults must not replace KATANAview values and maps CSS/interaction-token evidence into a serializable native theme. The future foundation must preserve this ownership rather than introduce a web component library.
- OpenSpec is present at `openspec/`. Per `C:/Users/Administrator/.agents/skills/design-pipeline/references/development-compatibility.md:5-27`, future design artifacts should link to the active OpenSpec change instead of becoming a parallel acceptance source. The current native migration change is `openspec/changes/migrate-next-to-gpui-rust-kernel/`; reconcile the OpenSpec/design change identity before synthesis.

## What the future design stage must produce

This audit does not perform these steps. The next design stage must:

1. Use requirements-driven synthesis from `C:/Users/Administrator/.agents/skills/design-pipeline/references/design-synthesis.md`, with the linked PRD, `CONTEXT.md`, OpenSpec change, native theme contract, UX evidence, and current Cargo/package metadata as inputs. Do not use a copied template or the existing planning DESIGN candidate as the product foundation.
2. Establish the active change identity and any required decision/grill/scope evidence in the existing OpenSpec/design convention. Do not create a second source of truth or a fake local Wayfinder map.
3. Author and validate **root** `DESIGN.md` with every required section and adopted/rejected source decisions. Its direction must describe KATANAview's dense, stateful, provenance-visible native terminal and explicitly keep GPUI Component defaults subordinate to `katana-theme`.
4. Author and validate **root** `MOTION.md` with an explicit posture (including `static` if chosen), declarative runtime policy, reduced-motion fallback, and only registry-backed primitive IDs when non-static. Native GPUI implementation semantics belong in the later change spec, not executable Markdown.
5. Produce the change-level artifacts required by the pipeline and OpenSpec convention: `brief.md`, `directions.md` (2–3 directions plus selected direction), lowercase `design.md` linked to the validated project `DESIGN.md`, lowercase `motion.md` linked to the validated project `MOTION.md` and hash when motion is non-trivial, `tasks.md`, and later `qa.md`/state evidence. These are distinct from the reusable project foundations.
6. Re-run both direct checkers and the aggregate `foundation check --json`; only a pair of `status: ready` results unlocks implementation. A web-only route, framework-agnostic fallback, token dump, or existing lowercase file does not unlock it.
7. Preserve the migration's native boundary in every downstream design decision: Rust/GPUI is the product runtime; React/Next, Material Web, Astryx, and existing TSX components are oracle/reference inputs only; WebView is limited to explicitly allowed isolated browser-bound surfaces.

## Final readiness statement

**BLOCKED.** Root `DESIGN.md` and root `MOTION.md` are both `synthesis-required` (exit `2`). The current pipeline itself is healthy when invoked from the requested public skill path, but its governed stack registry has no `gpui` framework/provider and its default companion probe has a skill-root mismatch. Future implementation must wait until the two root foundation checkers independently and jointly report `ready`.

## Tool mismatch and file-scope verification

- Public design-pipeline scripts at `C:/Users/Administrator/.agents/skills/design-pipeline/scripts` executed successfully. The only observed mismatch is `check-deps.cjs` defaulting to `C:/Users/Administrator/AppData/Roaming/orca/codex-runtime-home/home/skills`; explicit `DESIGN_PIPELINE_SKILL_ROOTS=C:/Users/Administrator/.agents/skills` resolves that mismatch.
- No `npx` or package-manager command was run. No source/UI file was edited. Ephemeral resolver inputs were deleted.
- Workspace already contained extensive staged/unstaged/untracked changes unrelated to this audit; they were not modified. Post-write `test -f .../foundation-audit.md && git status --short -- design/changes/openterminalui-product-migration/foundation-audit.md` succeeded and returned only `?? design/changes/openterminalui-product-migration/foundation-audit.md`; no other durable path was written by this workstream.
