---
description: "Host 端看板服务：每个工作区一块持久看板、七个带准入条件的列，以及浏览器看板据以渲染的 Remote 面。"
kind: "package-reference"
---

# @deepseek-ai/dsh-kanban

[English](README.md) | 中文

## 概述

持有一个工作区的持久看板，并守护它的规则。卡片是纯 JSON——标题、描述、类型、验收标准、受阻原因、它指向的身份——看板把卡片放进七个固定列。每一列声明它能接收什么。每次变更都在按工作区串行化的链上执行，因此人和智能体同时移动卡片不会交错读改写。看板通过存储域接缝持久化，以工作区身份为键，且读取看板不会写入。

## 目录

- [注册了什么](#what-it-registers) - [看板模型](#the-board-model) - [各列的准入条件](#the-gates) - [排序](#ordering) - [扫描仓库文档](#scanning-the-repositorys-documents)
- [模型体验](#model-experience) - [已知限制与暂缓事项](#known-limitations-and-deferred-work) - [开发备注](#dev-note)

-----

<a id="what-it-registers"></a>
## 注册了什么

- **服务** —— `ctx.kanban`，命名空间为 `kanban` 的 Typert Remote 服务。其 `inject` 需要 `storageDomain`，在初始化时打开 `kanban` 域，并随插件关闭。 - **Remote 面** —— 五个生成方法，各接收一个请求对象并解析为 `RemoteResult`：`kanban/board` 读取看板，`createCard` 创建卡片，`updateCard` 替换可变更字段，`moveCard` 把卡片移入某列，`deleteCard` 删除卡片。 - **客户端命名空间** —— `./client` 重导出类型以及 `COLUMN_IDS`、`COLUMN_TITLES`、`WIP_TOTAL`，浏览器只需从一处导入词表。

<a id="the-board-model"></a>
## 看板模型

`BoardRecord` 是持久化的形状：`workspaceId`、`name`、`cards`，以及创建与更新时刻。`Card` 携带身份、所在列、排名、标题、描述、`kind`（`task` | `bug` | `spike` | `doc`）、`origin`（本阶段恒为 `manual`）、验收标准、可选的受阻原因、它指向的身份、标签、可选负责人，以及三个时刻。`BoardView` 是读取形状：同样的页头，加上按显示顺序排列的每个固定列的 `ColumnView`，`wipLimit` 只出现在 In Progress 上。

词表不做重复：`COLUMN_IDS` 是列的唯一列表，`COLUMN_TITLES` 是标题的唯一来源。

<a id="the-gates"></a>
## 各列的准入条件

`assertEntry` 在创建、修改、移动时都会运行——准入条件属于列，而不属于到达它的动作。它收集**全部**失败的规则，由服务转换为一个 `gateway/bad-request` 失败，`details.issues` 逐条给出字段。

| 列 | 允许 |
|---|---|
| Backlog | 任何内容：分诊之前的原始捕获 |
| TODO | 至少一条验收标准 |
| In Progress | 全盘最多三张，且每位负责人一张 |
| Blocked | 非空的受阻原因 |
| Review | 不做机械校验；结论是正文 |
| Bugs | 不做机械校验；复现是正文 |
| Done | 每条验收标准都已勾选 |

离开 Blocked 会清除原因，因此再次进入时必须重新给出理由。

<a id="ordering"></a>
## 排序

`order` 是**分数排名**而不是索引：一次移动把卡片停在两个邻居的正中间，因此并发移动从不会重排整列。当邻居间距小于 `1e-6` 时，目标列在插入前按 `STEP`（1024）重新编号，保持视觉顺序。`columnCards` 按排名排序并用身份打破并列，因此看到相同排名的两个客户端总是渲染相同顺序。

<a id="scanning-the-repositorys-documents"></a>
## 扫描仓库文档

`kanban/scanDocs` 读取工作区自带的 Markdown，并把发现的内容作为 Backlog 候选提供。它**只在被要求时**运行：看板页面上有「扫描文档」按钮，打开看板不会自动扫描。

三条规则捕捉有人写下却未完成的工作：未勾选的任务框（`- [ ] …`）、行内的 `TODO:` 或 `FIXME:`、以及承认某节尚未建好的标题（例如「Planned: …」「Deferred …」）。代码块内的发现会被忽略——展示示例 Markdown 的文档并不是在要求完成那个示例。依赖与构建目录（`node_modules`、`dist`、`lib`、`.git`）不会被深入。

每个候选都落在 **Backlog**，带 `origin: 'docs'`、`kind: 'doc'`、`docs` 标签，以及记录路径、标题和行号的 `sourceRef`。由人来分诊；没有任何内容会自动进入 TODO。

再次扫描是安全的。若某条发现的路径与标题已在卡片上，则刷新该卡片的 `sourceRef`（行号或标题位置移动），而不是再建一张；若某张卡片的来源不再产生发现，则在 `vanished` 中报告——**绝不删除**，因为自上次扫描以来智能体或人可能已经推进了它。

<a id="model-experience"></a>
## 模型体验

无，因为本包不注册工具、提示段或会话事件，看板由浏览器经 Remote 面写入。

#### KV Cache effect

无；看板的读写都经由 Remote，不组装模型请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与暂缓事项

- **尚无智能体工具。** `kanban_list`、`kanban_create`、`kanban_move`、`kanban_note` 属于第四阶段。
- **尚无 `gh` 集成。** issue 属于第三阶段；本阶段只读取仓库自带的 Markdown。
- **尚无看板创建与重命名。** 默认名称在首次读取时给出，首次变更时持久化。
- **`origin` 为 `manual` 或 `docs`。** `gh-issue` 与 `agent` 是后续阶段保留的取值。
- **漂移按需刷新，而非监听。** 来源移动只有在扫描运行时才会被发现。
- **`external` 未使用。** 第三阶段之前不跟踪任何远程状态。
- **Review 与 Bugs 不做校验。** 结论与复现都是正文，移动卡片到这两列不构成 Host 可检查的断言。
- **WIP 上限为常量。** 总量三张、每人一张是常量，不是按看板配置。
- **负责人是身份，不是成员。** `{ kind: 'human' }` 与 `{ kind: 'agent', id }` 只用于 WIP 规则。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>供维护者的工作上下文——点击展开</summary>

frontmatter 判别字段为 `package-reference`，且本文件包含 `pnpm run doc-sync` 对不接触模型输入的包所要求的两节。本阶段的七列是固定的；自定义列推迟到真实看板需要时。

本包拥有自己的数据、不组合其他服务，因此它**就是**该 Remote 服务（[`TypertRemoteService`](../../typert/protocol)）——与 [`schedule/schedule`](../../schedule/schedule/README.zh.md) 和 [`goal/goal`](../../goal/goal/README.zh.md) 相同。只有当后续阶段必须把 `gh`、文档扫描与工作区注册表合成一个面时，才会出现 `packages/api/kanban-controller`。

</details>
