# News pack

The first feature written as a pack from day one (ADR 0056, 2026-11-20 amendment). It is a sample for whoever picks up XartLab/KATANAview#2183: copy its shape, then fill in what the list below says is missing.

It wraps a self-hosted news service, the [newsnow fork](https://github.com/2233admin/newsnow) (MIT), as a runner and hands over four datasets:

- `news.feed`: the merged time stream, newest first. One row per group of reports of the same story. `timeBasis` says whether a row's time is the source's publish time or the time the service first saw it.
- `news.days`: for one market and a trade-date range, how many items each trading day has, split by impact type and direction (a long table: one row per day and dimension). For the markers on a chart.
- `news.themes`: one trading day's items, one row per theme (items with no theme get one row with an empty theme). For "events of the day, grouped by theme".
- `news.meta`: the impact-type table of each market (with its order) and whether the service has a tagging model configured.

The runner does not scrape anything. Collection, storage, tagging and per-source intervals live in the news service. The contract is the service at commit `eba18ff` (2233admin/newsnow#10, read 2026-11-27): `GET /api/feed`, `GET /api/feed/days`, `GET /api/feed/meta`. Answer shapes are `FeedItemView` and `DaysResponse` in `server/feed/service.ts`, `Align` and `ItemTags` in `server/enrich/types.ts`.

Setup: run the news service, set `NEWSNOW_URL` in the manifest if it is not on `http://127.0.0.1:3000`, then `katana packs add <path>`.

The service must run on the same machine as the runner. Its `/api/feed` only answers callers on the loopback address (403 "only allowed from this machine" otherwise; `server/registry/http.ts`), and the only way around that is a `USER_SOURCES_TOKEN`, which a manifest cannot carry because it refuses secret-looking env vars. The service does not answer CORS preflights, so a browser cannot read it directly: the app reads these datasets through the local service. The runner puts the service's own reason (the `message` of a 400 or 403) into its error text, and gives up after 30 s with an error that names the service.

What is here:

- `runner/server.mjs`, `runner/client.mjs`, `runner/map.mjs`, `runner/params.mjs`: the runner, the HTTP calls to the service (timeout, error text), the pure mapping from the service's answers to dataset rows, and the tool parameters with their format checks (a malformed value is refused before anything is sent).
- `tools/feed.json`: one analysis tool, a table of time, source and title. `boards/news.json`: a one-pane board that opens the News panel (the table tool stays for analysis boards). `tools/day-events.json`: the day's news grouped by theme (`news.themes`, one trading day taken from the board's trade-date channel) with time, title, impact type and source count. Today `GroupedList` orders groups by the value of the group field (not by how many rows they hold), titles the no-theme group "—" instead of "未归题材", and a table column cannot map `direction` values to 利好 / 利空 / 中性, so the tile has no direction column; all three need a change in `src/analysis/katana-catalog.tsx`, which other open PRs are editing (#2363, #2430).
- `feed` takes `limit`, `source`, `category`, `symbol`, `q`, `from`, `to`, `market`, `tradeDate`, `tradeDateFrom`, `tradeDateTo`, `impact`, `direction`, `theme` and `cursor`, all passed straight to `/api/feed` (`server/feed/params.ts`; the service does the filtering). `category` also takes non-ASCII names ("财经"), unlike `source`. `q` is at most 5 words of 64 characters and at most 100 characters in all (the service limits the whole string); the three limits are read from the service's source when the fixtures are recorded and a test checks they match. When there is a next page, the last row's `nextCursor` column holds the cursor and `source.incomplete` says so (the host keeps only `rows` and `source` of a table); pass it back as `cursor`.
- Each `news.feed` row also has `firstSeenAt` (when the service first saw it; `time` may be an earlier publish time), `seq`, `groupId` and `sourcesCount`. `key` is the `groupId`: by default the service returns one row per group, and the row that represents a group can change with the query range.
- Columns added for the news panel: `category`; `symbols` (ids joined by `,`, empty string if none); `memberSources` (names of the other sources that reported the same story, joined by `,`, without this row's own source, no links); `tagged` (false means the group has not been tagged, as opposed to tagged with a missing field); `impact`, `direction`, `gist` (null when untagged or when the model left that field out); `themes` (joined by `,`; empty string means the model gave none, null means it gave no theme field); `market`, `tradeDate`, `session`. `market` is the `market` argument if given, else the only market the item is aligned to, else null; `tradeDate` and `session` are that market's entry in the item's `align` (after-close items and holidays align to the next trading day). `direction` is `positive`, `negative`, `neutral` or null and is a reading of the news, not a price call. `gist` and `themes` are paraphrases made by the model of third-party text: show them as plain text.
- A service older than `eba18ff` answers items without `tags` or `align`; the runner fails loudly instead of showing every item as untagged.
- `themes` follows the cursor until the end or 10 pages (2000 rows). If there is more, `source.incomplete` says how many items were not fetched, counted with `news.days` for the same arguments.
- Tests run the runner against responses recorded from the real service (`e2e/fixtures/news/`, `scripts/record-news-fixtures.mjs`, replayed by `packages/service/src/dev/fake-newsnow.ts`).

Not done (see #2183 and its module issues):

- Pushing new rows without a refresh (the service has an SSE stream, `/api/feed/stream`; it does not support the impact, direction, theme, market and trade-date filters, and the runner does not use it).
- Deep reads (`/api/feed/deep`, costs model calls), links of the other reports in a group.
- Source management in Settings (#2185, #2189 part B: needs write actions in the runner contract).
- Other packs reading `news.feed`: standby page, whiteboard.

Open questions the contract does not answer yet:

- A runner must list at least one market, and news does not belong to one. The five venues in the manifest (the four MICs plus `BINANCE`, the venue of the service's crypto symbols) are a placeholder. The top-level `katana.markets` only takes four-letter ISO 10383 codes (`manifest.ts`), so `BINANCE` appears only in the runner's own `markets`; the two lists are not meant to be the same.
- `network` only accepts domain names, so a service on `127.0.0.1` cannot be declared. It is left empty.

Numbers in the manifest and where they come from (the contract has no defaults and no caps for them, so the author states them; the open measurement ticket is XartLab/KATANAview#2063). The page cap of `themes` is the one number added with the new tools: 10 pages x 200 rows = 2000 rows, about 0.9 MB at 89 KB per 200 rows (measured below), far under the 10 MiB limit of one MCP message; provisional until #2063.

- `timeoutMs` and `maxTotalMs`, 30 s each: provisional. They are equal because the runner sends no progress notifications, so the second one adds nothing to the first. One call is one HTTP GET for at most 200 rows (the service's `MAX_LIMIT` in `server/feed/params.ts`, which its comment marks as provisional). What was measured, on 2026-11-27 on a 2-core Linux box with a local stub that served 200 rows (8 runs): starting the process and the MCP handshake took 160-250 ms, one `feed` call 40-70 ms. That is the runner's own cost only. The service's answer time was measured once against a real news service (newsnow main, commit 06acca5, built and run on the same box, about 2,000 items stored after a few minutes of collecting): 20 requests for `limit=200`, 89 KB each, median 5 ms, slowest 252 ms (the first one). A database that has collected for days is bigger and was not measured, so 30 s stays a ceiling set far above what was seen, not a measured value. To be replaced by a measurement on a long-running service in #2063.
- `ttlMs`, 60 s: derived. The news service collects on a one-minute tick (`scheduledTasks` in `nitro.config.ts`; `server/collector/collect.ts`), and the fastest source interval is 2 minutes (`MIN_INTERVAL_MS` in `server/registry/spec.ts`; commit 06acca5, read 2026-11-27). New rows can only appear on a tick, so a cache shorter than 60 s cannot show anything newer; a longer one would hide new rows.
- `concurrency`, 1: the runner holds no state and one call already fetches the whole page; a second parallel call would fetch the same rows.
