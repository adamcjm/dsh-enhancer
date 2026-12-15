# 完成未读蓝色圆点（1.5.0）

## 目标

在侧栏用蓝色亮点标出“主会话已完成但用户尚未阅读”的会话，并在工作区标题上聚合显示该工作区是否有这样的会话。已读后圆点即时消失。

## 状态与边界规则

沿用 DSH 原生 `ctx.uiSession.sessionStatus` 阅读记录，不新增 Host 端存储：

- 会话蓝点条件：`status.completionUnread === true && status.running !== true`。
- 未读包含正常完成、失败或取消后未读，以及用户手动“标为未读”；失败时原生红色状态点仍保留。
- 蓝点是**额外**标记，保留 DSH 原生的会话状态点（完成绿点/失败红点）。
- 只统计主会话：`sessions.list.byId[id].origin` 为 `subagent` 或 `side` 的行不显示、不计数；空白新会话不显示、不计数。
- 归档会话不显示蓝点，也不计入工作区蓝点（与原生归档行不显示状态点一致）。
- 工作区蓝点条件：该工作区快照 `item.sessionIds` 中至少有一个主会话满足上述未读条件且未归档。
- 读取状态变化（打开会话并确认已读、标为已读、手动标为未读、新一轮完成、开始运行等）会立即触发页面同步；无未读会话后工作区蓝点自动移除。
- DSH 阅读记录保存在 Host 内存：Host 重启或插件重载后历史会话重新按已读处理，蓝点也会清空。这是 DSH 的原生语义。

## 界面与同步

- 会话行：在 `[data-row-key^="session:"]` 行的标题元素（`[class*="title"]`）**前一个兄弟位置**插入 `<span class="dsh-enh-unread-dot" data-dsh-enh-unread-for="session">`，即紧邻标题左侧；不修改 React 管理的标题节点。多选 checkbox 仍位于行首。
- 工作区行：在 `[data-row-key^="workspace:"]` 行的 `projectText` 标题容器前插入同样式的圆点（`data-dsh-enh-unread-for="workspace"`），即紧邻工作区标题左侧。
- 样式使用主题 token `--dsw-alias-state-business-primary` 作为亮蓝底色，并加同色低透明度光晕；圆点 `pointer-events: none`，不拦截会话打开或菜单点击，`aria-hidden="true"`（原生状态文本仍向读屏提供完成/失败信息）。
- 复用侧栏现有 `MutationObserver` 扫描与 `uiSession.sessionStatus.getSnapshot()/subscribe()`：状态变化、工作区模型变化（含折叠时 `sessionIds`/`archivedSessionIds` 更新）或 React 重绘后自动补回圆点；稳定状态不重复写入文本或移动节点，避免自触发扫描循环。
- 阅读状态通过可选的局部 `ctx.inject(['uiSession', 'uiSession.sessionStatus'], …)` 子作用域接入，不加入顶层必需 `inject`。服务缺失时基础功能照常加载、圆点静默关闭；服务出现、替换或卸载时子作用域自动订阅/清理并触发一次重绘。
- 插件卸载/停用时移除所有注入圆点并取消订阅。

## 验收标准

- **U1** 无未读完成时，会话与工作区标题均无蓝点。
- **U2** 主会话 `completionUnread=true` 且 `running!==true` 时，会话标题左侧出现恰好一个蓝点，位置为标题前一个兄弟。
- **U3** 同一工作区存在满足条件的主会话时，工作区标题左侧出现恰好一个蓝点，位置为 `projectText` 前一个兄弟；其他工作区不受影响。
- **U4** 已读（`completionUnread` 变为 false）后会话蓝点消失；当工作区不再有未读主会话，工作区蓝点消失。
- **U5** 会话运行中（`running=true`）不显示蓝点，也不计入工作区蓝点；再次完成且未读时恢复。
- **U6** 失败/取消未读、手动标为未读同样显示蓝点，且不改变原生状态点。
- **U7** 归档会话、空白会话、`subagent`/`side` 来源的会话不显示蓝点，也不计入工作区蓝点。
- **U8** 折叠的工作区仍按数据聚合显示工作区蓝点；折叠时只改变工作区模型的 `archivedSessionIds` 或 `sessionIds` 并触发模型订阅，工作区蓝点也应即时更新；会话行恢复可见后补齐会话蓝点。
- **U9** 行重绘、注入节点被移除，或节点仍挂载但被移到标题之后时，下一轮同步把蓝点移回/补回正确位置，且不产生重复圆点或稳定态 DOM 写入。
- **U10** 多选模式与蓝点共存：checkbox 在行首，蓝点紧邻会话标题左侧，勾选/取消不影响蓝点。
- **U11** 插件卸载后蓝点全部移除、状态订阅与工作区订阅取消；顶层必需依赖不含 `uiSession*`，局部状态服务不存在时基础插件照常加载并注册原有菜单/回收站 slot，只是不显示蓝点。
- **U12** 原有多选批量删除、单会话删除、回收站、隐藏工作区功能及 1.4.0 全部测试继续通过；`test/theme.mjs` 对新样式继续通过。

## 测试

自动化在 `test/verify.mjs` 中用 fake DOM 驱动 `installDomBridge` 与 `apply`，模拟 `sessions.list`、`workspaces.list`、局部 `uiSession.sessionStatus` 子作用域、状态快照及订阅回调；覆盖 U1–U11。真实 DSH 界面只由用户刷新后人工确认，不自动操作真实窗口。
