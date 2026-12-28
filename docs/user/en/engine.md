# External engine: how to start

This English page covers what the run center's "How to start" and "How to set it up" links point to. The rest of the engine guide is in Chinese.

The engine is k-atana's Nautilus node. It runs as a separate process on this computer, and the local service connects to its bridge. Not starting it is not a fault: market data, charts, accounts and alerts keep working.

## What the line at the top means

| Line at the top | Meaning | What to do |
| --- | --- | --- |
| Local service not connected | The browser cannot reach the local service, which holds the monitoring and engine data | Start the local service first |
| Local service has no external engine configured | The service was started with `KATANA_ENGINE_URL=off`, so it does not connect to an engine | Remove that environment variable (or set it to the engine bridge address) and restart the local service |
| Local service has no external engine configured, and the hover text names an environment variable | `KATANA_ENGINE_URL` is not set and a test runner variable (`VITEST`, `TEST_WORKER_INDEX`, `NODE_TEST_CONTEXT`) is present | Remove the variable named in the hover text, or set `KATANA_ENGINE_URL` to the engine bridge address, then restart the local service |
| Engine is not running | The service is trying to connect but nothing answers: the engine node is not started | See "How to start" below. If it fails to start, the last error lines of the process appear next to the status light |
| Connecting to the engine | The service is connecting to the bridge and has no answer yet | Wait a few seconds. If it stays like this, treat it as "Engine is not running" |

## How to start

No command line and no environment variables are needed. The quickest way: New › New from template › **Strategy runs**. The local service looks for what is installed: `qmtcli` on PATH with a readable funds account, or a folder containing `scripts/katana.py` next to the KATANAview repository, in your home directory (`k-atana`, `katana`), or in the service's working directory and its parents. When it finds one, the empty area shows a line such as "Detected k-atana engine · Connect"; click it to save and connect. When it finds nothing, the line offers to open the form for that provider instead. Click × to hide the line until the page is reopened. No new engine is suggested while something is already listening on the engine bridge port.

You can also add connections by hand, then pick a layout:

1. **QMT** (China A-shares only): Add › QMT, with a single field for the qmtcli command (usually `qmtcli`).
2. **Strategy engine**: Add › Strategy engine. The installed app ships an engine; when running from source, enter the **k-atana folder** (the repository root that contains `scripts/katana.py`). After you click "Connect", the local service starts the engine and restarts it with backoff if it exits (from 1 second, doubling, up to 30 seconds). If the first start exits 5 times in a row before the engine is ready, or cannot reach the exchange or gateway within 35 seconds, or makes no progress for 90 seconds, it counts as failed and is not retried. Disconnecting, deleting the connection or closing KATANA stops the engine. The connection's light and reason show the engine's state; the reason is the engine's last error lines.
3. From New › New from template pick **Strategy runs**. The chart is at the top left, accounts and logs at the bottom left, and the run center and order ticket share the right column.

The top of the run center can start and stop the engine process: "Start engine" when it is not connected, then "Process starting", "Process running" or "Process failed to start" (with the reason, and "Retry"). "Shut down engine process" stops the engine and the gateway: strategies stop running, and stop orders already on the exchange stay there. It differs from "Stop engine", which tells the node to stop opening positions while the process keeps running and managing them.

## Signal files

The TradingView signal strategy only reads signal files from a local inbox folder. This version has no address that receives TradingView webhooks (k-atana#3750), so TradingView alerts cannot reach it yet.

Once the instance has started, the engine creates the inbox folder under its state folder. Where depends on the execution mode:

| Execution mode | Inbox folder (relative to the engine state folder) |
| --- | --- |
| Local matching | `engine/sandbox/plans/<instance id>.signals/` |
| OKX demo | `engine/demo/plans/<instance id>.signals/` |
| OKX live | `engine/plans/<instance id>.signals/` |

With local matching, the engine state folder is `engine/state-sandbox` under the local service's data folder. One signal per `*.json` file, with exactly these two fields:

```json
{"signal": "buy", "time": "2026-01-01T00:00:00Z"}
```

`buy` buys one portion; `sell` sells everything this strategy bought. Write the file under another extension, then rename it to `.json` inside the folder. Signals older than 60 seconds are not executed, and a buy signal is accepted at most once a minute. The quantity needs a price from the first closed 1-minute bar after start; a buy sent before that is logged as having no fresh price.
