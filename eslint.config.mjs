import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import turboConfig from "eslint-config-turbo/flat";
export default defineConfig([
  ...nextVitals,
  ...nextTs,
  ...turboConfig,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "node_modules/**",
    "next-env.d.ts",
    "public/**",
    "packages/tv-chart/vendor/**",
    "kline-orderbook-chart-dist/**",
    "kline-orderbook-chart-demo/**",
    "..tv-udf-adapter/**",
    "crates/**",
    "services/**",
    "migration/**",
    "_bmad/**",
    "_bmad-output/**",
    "openspec/**",
    "design/**",
    ".scratch/**",
    ".sentrux/**",
    ".omc/**",
    ".katana/**",
    ".design-pipeline/**",
    ".claude/**",
    ".agents/**",
  ]),
]);
