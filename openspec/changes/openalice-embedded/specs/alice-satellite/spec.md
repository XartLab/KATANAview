## ADDED Requirements

### Requirement: Account and Alice routes are authenticated and allow-listed

`/api/account/*` and `/api/alice/*` SHALL require a KATANAview session, SHALL only forward explicitly enumerated routes and methods to a loopback upstream, and SHALL reject account identifiers not authorized for that session.

#### Scenario: Unauthenticated account read

- **WHEN** a request without a valid KATANAview session calls `/api/account/<id>?resource=positions`
- **THEN** the route returns 401 and no upstream UTA request is made

#### Scenario: Cross-account read

- **WHEN** an authenticated session requests an `accountId` outside its authorized set
- **THEN** the route returns 403 and no upstream UTA request is made

#### Scenario: Unlisted upstream path

- **WHEN** a caller attempts to reach an Alice path that is not in the proxy allowlist
- **THEN** the proxy returns 404 and performs no forwarding

### Requirement: Account read models stay separate

The positions/orders panel SHALL expose an explicit account selector whose entries carry orthogonal `accountKind`, `provider`, `environment`, `accountId`, `sourceMode`, `readModelSource` and `provenance` fields. Fixture, replay and UTA read models SHALL never be merged; the panel SHALL render no UTA data until a UTA account is explicitly selected and authorized; and `accountKind`, `environment` and `sourceMode` SHALL come only from their authoritative fields, never inferred from the UTA client's transport `status`, showing `unknown` when absent.

#### Scenario: Default state

- **WHEN** the panel mounts with no selection
- **THEN** it shows the fixture read model with `readModelSource: fixture`, `accountKind: not_applicable`, and the D-001 fixture badge

#### Scenario: UTA account selected

- **WHEN** the operator selects an authorized UTA account
- **THEN** positions, orders, fills and balances come only from `/api/account/<id>` and the badge shows `provider: uta` and its `environment` from account metadata

#### Scenario: Transport status does not become account semantics

- **WHEN** the UTA client reports `status: LIVE` but account metadata lacks `environment`
- **THEN** the badge shows `environment: unknown` and never labels the account as live

### Requirement: Alice session surface is honest about scope

The Alice panel SHALL consume the WebPi REST contract (`open`, `get` with `revision`, `prompt`, `abort`), SHALL label itself as a Pi session, SHALL NOT join symbol link groups (`quoteBound: false`), and SHALL surface upstream `unsupported_surface` and unreachable states verbatim instead of falling back to fixture content.

#### Scenario: Non-Pi session

- **WHEN** the selected session's agent is not `pi`
- **THEN** the panel shows the upstream `unsupported_surface` reason and offers no fake conversation

#### Scenario: Alice unreachable

- **WHEN** `/api/alice/health` fails
- **THEN** the panel and the terminal-status connection drawer show Alice as unreachable and the source status bar is unchanged

### Requirement: Alice output is hypothesis, not execution

Every rendered Alice message SHALL carry provider, workspace and session provenance. Any order intent produced by Alice SHALL be rendered as an intent card that opens the Trade Ticket; the panel SHALL have no direct path to any order repository or UTA write endpoint. This requirement depends on the `execution-authority` capability owned by `unify-execution-gateway` and adds nothing to it.

#### Scenario: Intent card

- **WHEN** an Alice message contains an order intent
- **THEN** the only affordance is "在 Trade Ticket 中打开", which submits through the Execution Gateway with source `trade_ticket` and is rejected under the current lock, and `rejectWrite` is never invoked

### Requirement: Agent side effects are bounded by an approved OpenAlice profile

A prompt from KATANAview SHALL only be forwarded to an Alice workspace whose profile id is in KATANAview's approved set. The approved profile SHALL be proven on the OpenAlice side — by tests in that repository delivered as a cross-repo receipt — to enforce a tool allowlist, an audit record per tool call, and UTA `readOnly` with no trading tool available. KATANAview SHALL label the Alice panel as having agent side effects even though it has no trading write path.

#### Scenario: Prompt to unapproved profile

- **WHEN** a prompt targets a workspace whose profile is not approved
- **THEN** the proxy returns 403 and no request reaches Alice

#### Scenario: Cross-repo receipt missing

- **WHEN** the OpenAlice profile tests or receipt are absent for the configured profile
- **THEN** KATANAview keeps the input disabled with a visible reason and Phase 2 input does not ship

#### Scenario: Trading tool absent under approved profile

- **WHEN** the approved profile's tool inventory is listed
- **THEN** it contains no UTA write tool and UTA remains `readOnly`
