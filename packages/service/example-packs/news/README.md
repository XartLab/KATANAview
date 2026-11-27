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
- `boards/news.json`: a one-pane board that opens that tool.

Not done (see #2183 and its module issues):

- The dense news panel itself (one line per item, endless scroll, new items entering at the top). The table tool here only proves the data path.
- Paging past the first 200 rows, and pushing new rows without a refresh.
- Symbols and price change per row, and merging the same story from several sources (#2188).
- Source management in Settings (#2185, #2189).
- Other packs reading `news.feed`: symbol details, standby page, morning brief, whiteboard, agent.

Open questions the contract does not answer yet:

- A runner must list at least one market, and news does not belong to one. The four MICs in the manifest are a placeholder.
- `network` only accepts domain names, so a service on `127.0.0.1` cannot be declared. It is left empty.

Numbers in the manifest and where they come from (the contract has no defaults and no caps for them, so the author states them; the open measurement ticket is XartLab/KATANAview#2063):

- `timeoutMs` and `maxTotalMs`, 30 s each: provisional, not measured against the real service. They are equal because the runner sends no progress notifications, so the second one adds nothing to the first. One call is one HTTP GET for at most 200 rows (the service's `MAX_LIMIT` in `server/feed/params.ts`, which its comment marks as provisional). What was measured, on 2026-11-27 on a 2-core Linux box with a local stub that served 200 rows (8 runs): starting the process and the MCP handshake took 160-250 ms, one `feed` call 40-70 ms. That is the runner's own cost only. The news service's answer time was not measured (it cannot be started in the cloud session), so 30 s is a ceiling set far above the runner's cost, not a measured value. To be replaced by a measurement against the real service in #2063.
- `ttlMs`, 60 s: derived. The news service collects on a one-minute tick (`scheduledTasks` in `nitro.config.ts`; `server/collector/collect.ts`), and the fastest source interval is 2 minutes (`MIN_INTERVAL_MS` in `server/registry/spec.ts`; commit 06acca5, read 2026-11-27). New rows can only appear on a tick, so a cache shorter than 60 s cannot show anything newer; a longer one would hide new rows.
- `concurrency`, 1: the runner holds no state and one call already fetches the whole page; a second parallel call would fetch the same rows.
