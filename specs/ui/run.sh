#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# 每个市场独立容器。三个市场各 200 秒，构建、开户和上传不占探索时间。
set -euo pipefail
symbols=(004998 SIM1 SIM3)
if (($#)); then
  case $1 in 004998|SIM1|SIM3) symbols=("$1") ;; *) exit 2 ;; esac
fi
replay=()
if (($# == 2)); then
  [[ -f $2 && $2 = /* ]]
  replay=(-v "$2:/replay.bin:ro")
fi
E2E_APP_PORT=5341 node scripts/e2e-build.mjs app
mkdir -p test-results
out=$(mktemp -d "$PWD/test-results/bombadil.XXXXXXXX")
mounts=()
for path in node_modules packages scripts/service-handoff-plugin.ts specs/ui e2e/bombadil-start.ts e2e/enter-app.ts e2e/fixtures/trading-desk-archive.json package.json; do
  mounts+=(-v "$PWD/$path:/work/$path:ro")
done
status=0
for symbol in "${symbols[@]}"; do
  docker run --rm -i --network none --shm-size=1g -w /work "${mounts[@]}" "${replay[@]}" \
    -v "$out:/results" mcr.microsoft.com/playwright:v1.66.1-noble bash -s -- "$symbol" <<'RUN' || status=1
set -euo pipefail
export HOME=$(mktemp -d) KATANA_DATA_DIR=$(mktemp -d) KATANA_SERVICE_HANDOFF=$(mktemp -d)/service.json
export KATANA_SERVICE_ORIGINS=http://127.0.0.1:5341
export KATANA_ENGINE_URL=off KATANA_BINANCE=off KATANA_ASHARE=off KATANA_ALPACA=off KATANA_MACRO=off
export KATANA_DETECT=off KATANA_SIM_ASHARE=fixture
export CHROME=$(node -p "require('@playwright/test').chromium.executablePath()")
printf '%s\n' '#!/bin/sh' 'exec "$CHROME" --accept-lang=zh-CN "$@"' > /usr/local/bin/google-chrome
chmod +x /usr/local/bin/google-chrome
export PATH="$PWD/node_modules/.bin:$PATH"
mkdir /tmp/app
cp -a "$PWD/node_modules/.cache/katana-e2e/app/." /tmp/app/
node --experimental-strip-types packages/service/src/standalone.ts &
node --experimental-strip-types --input-type=module -e '
  import { preview } from "vite-plus"
  import { serviceHandoffPlugin } from "./scripts/service-handoff-plugin.ts"
  await preview({ configFile: false, envDir: false, plugins: [serviceHandoffPlugin()],
    build: { outDir: "/tmp/app" }, preview: { host: "127.0.0.1", port: 5341, strictPort: true } })
' &
# 沿用 Playwright 的五分钟启动预算。
curl -fsS --retry 300 --retry-all-errors --retry-delay 1 --retry-max-time 300 "$KATANA_SERVICE_ORIGINS/__katana/service" -o /dev/null
node --experimental-strip-types e2e/bombadil-start.ts "$1" "/tmp/app/$1.html"
mode=(--time-limit 200s)
if [[ -f /replay.bin ]]; then mode=(--reproduce /replay.bin); fi
bombadil browser test --headless --no-sandbox --chrome-grant-permissions=local-network-access \
  --instrument-javascript inline --width 1600 --height 900 "${mode[@]}" --output-path "/results/$1.bin" \
  "$KATANA_SERVICE_ORIGINS/$1.html" specs/ui/properties.ts 2>&1 | tee "/results/$1.log"
grep -q ' Clicking ' "/results/$1.log"
RUN
done
exit "$status"
