# {{name}}

A KATANAview extension pack. Made with `katana-pack create`; MIT licensed (see `LICENSE`).

## Develop

```
katana-pack check .      # validate the manifest and try one fetch per dataset
katana-pack dev .        # link into your local service and hot-reload on save
katana-pack pack .       # build widgets (if any) and produce a tarball
katana packs add <path>  # install into a service by hand
```

Add the GitHub topic `katana-pack` to your repository so others can find it.

## What is here

| Path | Contribution |
| --- | --- |
| `datasets/indices.yaml` | maps an HTTP API onto the standard `cn.indices` dataset |
| `tools/symbol-readout.json` | an analysis tool (declarative, no code) |
| `boards/overview.json` | a workspace template |
| `i18n/*.po` | strings; ids start with `pack.<pack id>.` |
| `help/intro.md` | help page |
| `optional/runner/` | example out-of-process runner (Node, MCP over stdio) |
| `optional/widget/` | example code widget (React table, follows the link group) |

Move an `optional/` folder to the pack root and add the matching section to `katana.contributes` (each folder has a `manifest-snippet.json`). Delete `optional/` before you publish.
