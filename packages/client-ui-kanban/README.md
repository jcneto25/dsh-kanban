---
description: "The browser kanban board: seven gated columns for one workspace, reachable from the sidebar panel list and driven by the kanban Remote face."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-kanban

English | [中文](README.zh.md)

## Summary

Draw the work of one workspace as a board of seven columns. A card moves by dragging it onto a column or onto another card, and by the column picker on the card itself — both reach the same Host gate, so a keyboard or a screen reader moves a card exactly as a pointer does. A refusal keeps its sentence where the user is looking: inside the card form when the form caused it, above the board otherwise. Nothing in this package renders a board it did not read from the Host.

## Table of Contents

- [What it registers](#what-it-registers) - [The page](#the-page) - [Moving work](#moving-work) - [Model Experience](#model-experience) - [Known Limitations and Deferred Work](#known-limitations-and-deferred-work) - [Dev Note](#dev-note)

-----

<a id="what-it-registers"></a>
## What it registers

- **The panel** — the keyed `main` entry `kanban`, seated inside `ctx.remoteAccess.whenAccess('kanban/board', …)`: the page appears when the Host grants access to the board and disappears when it withdraws it. - **The sidebar entry** — `sidebar.panellist` with id `kanban`, order 6, labelled from the `kanban` dictionary namespace, drawing its own column glyph. - **The store** — `createKanbanStore()`: the selected workspace, how far the read got, the board as last read, and the failure sentence. Cards live in that authoritative read, never in a second copy.

The plugin's `inject` requires `slots`, `locale`, `remote`, `remote.kanban`, and `remoteAccess`.

<a id="the-page"></a>
## The page

The header holds the board title, a workspace picker, Refresh, and New card. The board is a horizontal strip of seven columns; In Progress states its limit as `used/limit`. Selecting a workspace reads its board, and the page opens the first workspace's board once, so a fresh panel is never blank. Creating and editing happen in one dialog: title, description, acceptance criteria written one per line (`[x] ` marks one already met), and the blocked reason. After every settled mutation the page re-reads the board, so a created or moved card is rendered from the Host's answer rather than from a guess.

<a id="moving-work"></a>
## Moving work

Both routes call `kanban/moveCard` with the same arguments:

- **Drag** — onto a column to land at its end, or onto a card to land in front of it; the column under the pointer is outlined while dragging. - **The column picker** — a `select` on each card named after the card's title, which moves it to the column's end.

Deleting asks once on the card itself (`Delete?`) before calling `kanban/deleteCard`.

## Model Experience

None, as this package draws a board in the browser and registers no tool, prompt section, or session event.

#### KV Cache effect

None; board reads and writes travel over the Remote and assemble no model request.

## Known Limitations and Deferred Work

- **One workspace at a time.** The page reads the board the picker names; it does not show every workspace's board side by side. - **No keyboard drag.** Reordering inside a column is drag-only; the column picker moves a card between columns, not within one. - **No filters, search, or swimlanes.** Every card of the column is drawn. - **Acceptance criteria are edited as text.** There is no per-item checkbox in the UI; the `[x]` prefix is the only way to mark one met. - **No issue or documentation sources.** The page shows what the Host stored; linking a GitHub issue or a document is deferred. - **Deletion is immediate after one confirmation.** There is no undo. - **The dialog is a fixed dark surface.** It does not yet follow the shell's light theme.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The frontmatter discriminator is `package-reference`. Data reaches the page through three channels only: the plugin's store, component-local state, and pure `useMemo` derivations — the page holds no transport call and no Cordis context. Every Remote call sits in [`board-source.ts`](src/client/board-source.ts), which is the only module that names `ctx.remote.kanban`.

</details>
