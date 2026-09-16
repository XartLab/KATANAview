// 仓级 vitest 配置：include 覆盖全仓 `**/*.test.{ts,tsx}`（lib / app / components / packages 均在内）。
const configRoot = decodeURIComponent(new URL(".", import.meta.url).pathname).replace(
  /^\/([A-Za-z]:)/,
  "$1",
);

const vitestConfig = {
  test: {
    environment: "node",
    include: ["**/*.test.ts", "**/*.test.tsx"],
    exclude: ["node_modules/**", ".next/**", "**/..tv-udf-adapter/**"],
  },
  resolve: {
    alias: {
      "@": configRoot,
    },
  },
};

export default vitestConfig;
