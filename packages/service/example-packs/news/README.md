# News pack (sample)

The first feature written as a pack from day one (ADR 0056, 2026-11-20 amendment). It is a sample for whoever picks up XartLab/KATANAview#2183: copy its shape, then fill in what the list below says is missing.

It wraps a self-hosted news service, the [newsnow fork](https://github.com/2233admin/newsnow) (MIT), as a runner and hands over one dataset:
`news.feed` (merged time stream, newest first; `timeBasis` says whether a row's time is the source's publish time or the time the service first saw it).

The runner does not scrape anything. Collection, storage and per-source intervals live in the news service (`GET /api/feed`, answer shape `FeedItemView` in the news service's `server/feed/service.ts`, commit 06acca5, read 2026-11-27; the endpoint was rewritten in 2233admin/newsnow#7).

Setup: run the news service, set `NEWSNOW_URL` in the manifest if it is not on `http://127.0.0.1:3000`, then `katana packs add <path>`.

The service must run on the same machine as the runner. Its `/api/feed` only answers callers on the loopback address (403 "only allowed from this machine" otherwise; `server/registry/http.ts`), and the only way around that is a `USER_SOURCES_TOKEN`, which a manifest cannot carry because it refuses secret-looking env vars. The runner puts the service's own reason (the `message` of a 400 or 403) into its error text, and gives up after 30 s with an error that names the service.

What is here:

- `runner/server.mjs`, `runner/client.mjs`, `runner/map.mjs`: the runner, the HTTP call to the service (timeout, error text), and the pure mapping from the service's answer to dataset rows.
- `tools/feed.json`: one analysis tool, a table of time, source and title.
- The `feed` tool takes `limit`, `source`, `symbol`, `from`, `to` and `cursor`, all passed straight to the service's `/api/feed` (`server/feed/params.ts`; the service does the filtering). When there is a next page, the result carries `nextCursor` and `source.incomplete` says so with the cursor in it (the host keeps only `rows` and `source` of a table); pass it back as `cursor`.
- Each row also has `firstSeenAt` (when the service first saw it; `time` may be an earlier publish time), `seq`, `groupId` and `sourcesCount`. `key` is the `groupId`: by default the service returns one row per group of the same story, and the row that represents a group can change with the query range.
- `boards/news.json`: a one-pane board that opens that tool.

Not done (see #2183 and its module issues):

- The dense news panel itself (one line per item, endless scroll, new items entering at the top). The table tool here only proves the data path.
- Pushing new rows without a refresh (the service has an SSE stream, `/api/feed/stream`; the runner does not use it).
- Per-row symbols, alignment to trading days, and tags (impact, direction, themes) from the news service's enrichment (#2188, not merged yet, so not mapped). A cell holds only text, a number, a boolean or null, so a list of symbols or markets per news item cannot sit in one cell: when #2189 needs "symbol x trading day x news", either filter on the service (`symbol`, `from`, `to` above) or add a second dataset with one row per news item and symbol.
- Source management in Settings (#2185, #2189).
- Other packs reading `news.feed`: symbol details, standby page, morning brief, whiteboard, agent.

Open questions the contract does not answer yet:

- A runner must list at least one market, and news does not belong to one. The four MICs in the manifest are a placeholder.
- `network` only accepts domain names, so a service on `127.0.0.1` cannot be declared. It is left empty.

Numbers in the manifest and where they come from (the contract has no defaults and no caps for them, so the author states them; the open measurement ticket is XartLab/KATANAview#2063):

- `timeoutMs` and `maxTotalMs`, 30 s each: provisional, not measured against the real service. They are equal because the runner sends no progress notifications, so the second one adds nothing to the first. One call is one HTTP GET for at most 200 rows (the service's `MAX_LIMIT` in `server/feed/params.ts`, which its comment marks as provisional). What was measured, on 2026-11-27 on a 2-core Linux box with a local stub that served 200 rows (8 runs): starting the process and the MCP handshake took 160-250 ms, one `feed` call 40-70 ms. That is the runner's own cost only. The service's answer time was measured once against a real news service (newsnow main, commit 06acca5, built and run on the same box, about 2,000 items stored after a few minutes of collecting): 20 requests for `limit=200`, 89 KB each, median 5 ms, slowest 252 ms (the first one). A database that has collected for days is bigger and was not measured, so 30 s stays a ceiling set far above what was seen, not a measured value. To be replaced by a measurement on a long-running service in #2063.
- `ttlMs`, 60 s: derived. The news service collects on a one-minute tick (`scheduledTasks` in `nitro.config.ts`; `server/collector/collect.ts`), and the fastest source interval is 2 minutes (`MIN_INTERVAL_MS` in `server/registry/spec.ts`; commit 06acca5, read 2026-11-27). New rows can only appear on a tick, so a cache shorter than 60 s cannot show anything newer; a longer one would hide new rows.
- `concurrency`, 1: the runner holds no state and one call already fetches the whole page; a second parallel call would fetch the same rows.
