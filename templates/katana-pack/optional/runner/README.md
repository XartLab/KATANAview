# Runner example

1. Move this folder to `runner/` at the pack root.
2. Add `@modelcontextprotocol/sdk` and `zod` to `dependencies` in `package.json` (pin exact versions).
3. Merge `manifest-snippet.json` into `katana.contributes`, and put `"node"` in `katana.permissions.runner`.
4. `katana-pack check .` starts the runner once and asks for the dataset table.

A runner can only hand over tables. It cannot place orders, read accounts or read keys.
