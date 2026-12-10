---
description: "The GitHub issue source for the kanban board: detects the repository, runs gh, and mirrors open issues as cards."
kind: "package-reference"
---

# @deepseek-ai/dsh-api-kanban-controller

English | [中文](README.zh.md)

## Summary

Read the open issues of the repository a workspace belongs to and mirror them onto that workspace's board. The board keeps owning the cards and the column gates; this package owns only the conversation with GitHub, so the domain package stays free of subprocess and network concerns.

The source reports why it cannot work instead of failing quietly. A missing `gh`, a logged-out `gh`, a repository with no GitHub remote, and a `gh` refusal are four different sentences, because each one tells the operator to do something different.

## Table of Contents

- [What it registers](#what-it-registers)
- [How the source is detected](#how-the-source-is-detected)
- [Mirroring](#mirroring)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="what-it-registers"></a>
## What it registers

- **The service** — `ctx.kanbanIssues`, a `TypertRemoteService` with namespace `kanbanIssues`. Its `inject` requires `kanban`, `workspaceRegistry`, and `subprocess`.
- **`kanbanIssues/source`** — reports the state of the issue source for one workspace, without throwing when it is unusable.
- **`kanbanIssues/mirror`** — reads the open issues and writes them onto the board.

<a id="how-the-source-is-detected"></a>
## How the source is detected

1. `gh repo view --json url` in the workspace directory: a failure means the directory is not a GitHub repository.
2. The remote URL is read into `owner/name`; `git@github.com:o/r.git`, `https://github.com/o/r.git`, `ssh://git@github.com/o/r.git`, and a URL carrying credentials all resolve.
3. `gh auth status`: a missing command and a logged-out session are reported separately.

<a id="mirroring"></a>
## Mirroring

`gh issue list --state open --json number,title,url,state,body,labels` supplies the issues. An issue labelled `bug` lands in the Bugs column and everything else in Backlog. Each card records `links.issueNumber` and `links.issueUrl`, so the next pass refreshes that card instead of creating a second one.

Pull, one way: the board never closes an issue and never writes to the repository. A card whose issue no longer appears open is reported in `closed` and left where it is, because a human decides what happens to work that already exists.

## Model Experience

None, as this package registers no tool, prompt section, or session event and issues reach the board as cards a person mirrors.

#### KV Cache effect

None; `gh` output travels over the Remote and assembles no model request.

## Known Limitations and Deferred Work

- **Pull only.** Pushing a card's state back to the issue is not implemented.
- **Open issues only.** Closed issues are neither mirrored nor used to close a card.
- **One repository per workspace.** The source reads the workspace's own remote and no other.
- **No pagination beyond the cap.** One pass reads at most the configured number of issues.
- **The mirror is manual.** Nothing runs on a timer or on board open.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The frontmatter discriminator is `package-reference`. This package exists because phase 3 composes three services — the board, the workspace registry, and the subprocess seam — which is exactly the case `packages/api/*` is for.

`SubprocessLocal` registers `ctx.subprocess` itself, so a test mounts it alone; mounting both the abstract service and the local runtime is a duplicate registration.

</details>
