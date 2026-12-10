---
description: "The Host kanban service: one durable board per workspace, seven gated columns, and the Remote face the browser board renders from."
kind: "package-reference"
---

# @deepseek-ai/dsh-kanban

English | [中文](README.zh.md)

## Summary

Own the durable board of a workspace and the rules that guard it. A card is plain JSON — title, description, kind, acceptance criteria, the reason it is blocked, the identities it points at — and the board holds cards in seven fixed columns. Each column states what it admits. Every mutation runs on a per-workspace chain, so a human and an Agent moving cards at once cannot interleave a read-modify-write. The board persists through the storage domain seam, keyed by workspace identity, and reading a board writes nothing.

## Table of Contents

- [What it registers](#what-it-registers) - [The board model](#the-board-model) - [The gates](#the-gates) - [Ordering](#ordering) - [Scanning the repository's documents](#scanning-the-repositorys-documents)
- [Model Experience](#model-experience) - [Known Limitations and Deferred Work](#known-limitations-and-deferred-work) - [Dev Note](#dev-note)

-----

<a id="what-it-registers"></a>
## What it registers

- **The service** — `ctx.kanban`, a [`TypertRemoteService`](../../typert/protocol) with namespace `kanban`. Its `inject` requires `storageDomain`; it opens the `kanban` domain in `[Service.init]` and closes it with the plugin. - **The Remote face** — five generated methods, each taking one request object and resolving to a `RemoteResult`: `kanban/board` reads one workspace's board, `createCard` creates one, `updateCard` replaces its mutable fields, `moveCard` moves it into a column, and `deleteCard` removes it. - **The client namespace** — `./client` re-exports the types plus the `COLUMN_IDS`, `COLUMN_TITLES`, and `WIP_TOTAL` tables, so browser code imports the vocabulary from one place instead of restating it.

<a id="the-board-model"></a>
## The board model

`BoardRecord` is what persists: `workspaceId`, `name`, `cards`, and the creation and update instants. `Card` carries identity, column, rank, title, description, `kind` (`task` | `bug` | `spike` `doc`), `origin` (`manual` in this phase), acceptance criteria, an optional `blockedReason`, the identities it points at, labels, an optional assignee, and three instants. `BoardView` is the read shape: the same header plus one `ColumnView` per fixed column, in display order, with `wipLimit` present only on In Progress.

The vocabulary is not duplicated: `COLUMN_IDS` is the single list of columns and `COLUMN_TITLES` the single set of titles.

<a id="the-gates"></a>
## The gates

`assertEntry(card, others)` runs on create, on update, and on move — the gate belongs to the column, never to the verb that reached it. It collects **every** failed rule rather than stopping at the first, and the service translates the collection into one `gateway/bad-request` Remote failure whose `details.issues` names each field.

| Column | Admits |
|---|---|
| Backlog | anything: raw capture, before triage |
| TODO | at least one acceptance criterion |
| In Progress | at most three cards in total, and one per assignee |
| Blocked | a non-empty `blockedReason` |
| Review | nothing mechanical; a verdict is prose |
| Bugs | nothing mechanical; a reproduction is prose |
| Done | every acceptance criterion checked |

Leaving Blocked clears the reason, so re-entering it argues afresh instead of inheriting a stale sentence.

<a id="ordering"></a>
## Ordering

`order` is a **fractional rank**, not an index: a move lands the card halfway between its two neighbours, so a concurrent move never renumbers the column. When neighbours get closer than `1e-6`, the target column is renumbered in `STEP` (1024) increments before the insertion, keeping the visual order. `columnCards` sorts by rank and breaks ties by identity, so two clients that see the same ranks always render the same order.

## Scanning the repository's documents

`kanban/scanDocs` reads the workspace's own Markdown and offers what it finds as Backlog candidates. It runs **only when asked**: the board page has a Scan docs control, and nothing scans on open.

Three rules state work someone wrote down: an unchecked task box (`- [ ] …`), an inline `TODO:` or `FIXME:`, and a heading that admits a section is not built (e.g. "Planned: …", "Deferred …"). A finding inside a fenced code block is ignored — a document that shows example Markdown is not asking for that example to be done. Dependency and build directories (`node_modules`, `dist`, `lib`, `.git`) are never descended into.

Every candidate lands in **Backlog** with `origin: 'docs'`, `kind: 'doc'`, the `docs` label, and a `sourceRef` carrying its path, heading, and line. A human triages it; nothing reaches TODO automatically.

Scanning again is safe. A finding whose path and title already sit on a card refreshes that card's `sourceRef` (its line or heading moved) instead of creating a second card, and a card whose source no longer yields a finding is reported in `vanished` — never deleted, because an agent or a person may have advanced it since the last scan.

## Model Experience

None, as this package registers no tool, prompt section, or session event and the board is written through the Remote face by the browser.

#### KV Cache effect

None; board reads and writes travel over the Remote and assemble no model request.

## Known Limitations and Deferred Work

- **No Agent tools yet.** `kanban_list`, `kanban_create`, `kanban_move`, and `kanban_note` are phase 4; until then an Agent cannot read or write the board.
- **No `gh` integration yet.** Issues are phase 3; this phase reads only the repository's own Markdown.
- **No board creation or rename through the Remote face.** The first read of a workspace announces the default board name, and the first mutation persists it; renaming is deferred.
- **`origin` is `manual` or `docs`.** The `gh-issue` and `agent` origins are reserved for later phases.
- **Drift is refreshed on demand, not watched.** A moved source is noticed when a scan runs.
- **`external` is unused.** No remote state is tracked until phase 3.
- **Review and Bugs are not gated.** A verdict and a reproduction are prose, so moving a card there asserts nothing the Host can check.
- **WIP limits are fixed.** Three in total and one per assignee are constants, not per-board configuration.
- **Assignees are identities, not members.** `{ kind: 'human' }` and `{ kind: 'agent', id }` name a holder for the WIP rule; there is no membership directory.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The frontmatter discriminator is `package-reference`, and this file carries the two sections `pnpm run doc-sync` requires for a package that touches no model input. The seven columns are fixed in this phase; a custom column is deferred until a real board needs one.

The package owns its own data and composes no other service, so it **is** the Remote service — the same arrangement as [`schedule/schedule`](../../schedule/schedule/README.md) and [`goal/goal`](../../goal/goal/README.md). A `packages/api/kanban-controller` appears only if a later phase must compose `gh`, the doc scanner, and the workspace registry behind one face.

</details>
