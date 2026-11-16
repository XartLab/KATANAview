# Code widget example

1. Move this folder's `src/` to the pack root as `widgets-src/` (one file per widget; `widget.tsx` builds to `dist/widget.js`).
2. Merge `manifest-snippet.json` into `katana.contributes`.
3. `katana-pack pack .` builds it into one file with React and the SDK bundled in.

The widget runs in a sandboxed cross-origin iframe (decision record 0053). It can read what the host API offers and nothing else; network access is limited to the hosts in `katana.permissions.network`.
