# {{name}}

A KATANAview extension pack. Made with `katana-pack create`; MIT licensed (see `LICENSE`).

## Develop

The `katana-pack` command lives in the KatanaConsole checkout (`packages/service`). Run it from there; relative paths are resolved from the directory you call it in (via `INIT_CWD`), so `.` means your pack:

```
cd ~/work/my-pack
pnpm --dir <KatanaConsole> katana-pack check .      # validate the manifest, check the files made it into the tarball, try one fetch per dataset
pnpm --dir <KatanaConsole> katana-pack dev .        # lists the permissions and asks (--yes skips it), links into your local service, re-checks on save
pnpm --dir <KatanaConsole> katana-pack pack .       # build widgets (if any) and produce a tarball
```

Or put the binary on your PATH once: `pnpm --dir <KatanaConsole>/packages/service link --global`, then `katana-pack check .` works anywhere.
`check` only validates the shell of tools and boards; their deep checks run when the pack is installed in the app.
Do not run `check` or `dev` on a repository you do not trust: they start the pack's runner commands.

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
