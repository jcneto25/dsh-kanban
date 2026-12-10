# dsh-kanban

Kanban boards for the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness): seven gated columns per workspace, fed by the repository's own documents and its GitHub issues.

> **Status: reference implementation.** These packages build and their tests pass, but installing them into a DSH profile does **not** work today: they depend on `dsh-storage-domain`, `dsh-fs`, and `dsh-subprocess`, which the harness composes from its own checkout and does not expose to an external profile. The working installation is the in-tree one, in the harness repository. This repository exists so the code is not lost and so the packages can be published if the harness ever exposes those services.

## Packages

| Package | Role |
|---|---|
| `dsh-kanban` | The board: a versioned storage domain, the column gates, and WIP limits |
| `dsh-kanban-controller` | Reads a repository's open GitHub issues through `gh` and mirrors them as cards |
| `dsh-client-ui-kanban` | The Web page: seven columns, drag and drop, document scan, and session start |

## Build

```bash
pnpm install
pnpm -r exec tsc -b
```

Each package then bundles with `tsdown` from its own directory.

## License

MIT
