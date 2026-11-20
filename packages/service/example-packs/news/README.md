# News pack (sample)

The first feature written as a pack from day one (ADR 0056, 2026-11-20 amendment). It is a sample for whoever picks up XartLab/KATANAview#2183: copy its shape, then fill in what the list below says is missing.

It wraps a self-hosted news service, the [newsnow fork](https://github.com/2233admin/newsnow) (MIT), as a runner and hands over one dataset:
`news.feed` (merged time stream, newest first; `timeBasis` says whether a row's time is the source's publish time or the time the service first saw it).

The runner does not scrape anything. Collection, storage and per-source intervals live in the news service (`GET /api/feed`, 2233admin/newsnow#2).

Setup: run the news service, set `NEWSNOW_URL` in the manifest if it is not on `http://127.0.0.1:3000`, then `katana packs add <path>`.

What is here:

- `runner/server.mjs`, `runner/map.mjs`: the runner and the pure mapping from the service's answer to dataset rows.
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

Pending numbers (no measurement yet): timeouts 30 s, cache 60 s (the news service's shortest collection interval is one minute, so a shorter cache cannot show anything newer).
