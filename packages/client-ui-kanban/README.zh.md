---
description: "浏览器看板：单个工作区的七个带准入条件的列，可从侧栏面板列表进入，由 kanban Remote 面驱动。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-kanban

[English](README.md) | 中文

## 概述

把一个工作区的工作画成七列看板。卡片可以拖到某一列或另一张卡片上，也可以用卡片自身的列选择器移动——两条路径到达同一个 Host 准入条件，因此键盘和读屏用户移动卡片与指针操作完全等价。被拒绝时，说明文字留在用户正在看的地方：表单引起的错误显示在对话框中，其余显示在看板上方。本包渲染的看板始终来自 Host 的读取结果。

## 目录

- [注册了什么](#what-it-registers) - [页面](#the-page) - [移动工作](#moving-work) - [模型体验](#model-experience) - [已知限制与暂缓事项](#known-limitations-and-deferred-work) - [开发备注](#dev-note)

-----

<a id="what-it-registers"></a>
## 注册了什么

- **面板** —— `main` 的键控条目 `kanban`，置于 `ctx.remoteAccess.whenAccess('kanban/board', …)` 内：Host 授予访问时出现，撤回时消失。 - **侧栏条目** —— `sidebar.panellist`，id 为 `kanban`，order 6，标签来自 `kanban` 字典命名空间，自带列形图标。 - **Store** —— `createKanbanStore()`：所选工作区、读取进度、最近一次读取到的看板，以及失败说明。卡片只存在于这份权威读取中。

插件的 `inject` 需要 `slots`、`locale`、`remote`、`remote.kanban` 与 `remoteAccess`。

<a id="the-page"></a>
## 页面

页头有看板标题、工作区选择器、刷新与新建卡片。看板是横向排列的七列；In Progress 以 `已用/上限` 显示限制。选择工作区即读取其看板，页面首次打开时会自动读取第一个工作区的看板，因此新面板不会是空的。创建与编辑在同一个对话框内完成：标题、描述、每行一条的验收标准（`[x] ` 表示已完成）、以及受阻原因。每次变更完成后页面都会重新读取看板，因此新建或移动的卡片来自 Host 的答复而不是猜测。

<a id="moving-work"></a>
## 移动工作

两条路径都以相同参数调用 `kanban/moveCard`：

- **拖动** —— 拖到某一列即落在列尾，拖到某张卡片前即落在它前面；拖动时指针所在列会加轮廓。 - **列选择器** —— 每张卡片上以卡片标题命名的 `select`，把卡片移到目标列尾。

删除会在卡片上先确认一次（`Delete?`），然后调用 `kanban/deleteCard`。

<a id="model-experience"></a>
## 模型体验

无，因为本包只在浏览器中绘制看板，不注册工具、提示段或会话事件。

#### KV Cache effect

无；看板的读写都经由 Remote，不组装模型请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与暂缓事项

- **一次一个工作区。** 页面只读取选择器所指的看板，不并排显示所有工作区。 - **没有键盘拖拽。** 列内重排只能拖动；列选择器只在列之间移动。 - **没有筛选、搜索或泳道。** 列中每张卡片都会绘制。 - **验收标准以文本编辑。** 界面没有逐项复选框，`[x]` 前缀是唯一勾选方式。 - **没有 issue 或文档来源。** 页面显示 Host 存储的内容，关联 GitHub issue 或文档属于后续阶段。 - **删除在确认一次后立即执行**，无法撤销。 - **对话框是固定的深色面**，尚未跟随浅色主题。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>供维护者的工作上下文——点击展开</summary>

frontmatter 判别字段为 `package-reference`。数据只通过三种渠道到达页面：插件的 store、组件局部状态、以及纯 `useMemo` 派生——页面不持有传输调用，也不持有 Cordis 上下文。所有 Remote 调用集中在 [`board-source.ts`](src/client/board-source.ts)。

</details>
