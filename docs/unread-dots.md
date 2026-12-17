> **已被取代：** 从 1.7.0 起，单独的工作区绿点已升级为工作区级状态徽标（运行中 / 等待你处理 / 失败未读 / 成功未读），实现与验收见 `test/verify.mjs` 第 13 节与 README 的「工作区状态徽标」。本文保留为 1.6.x 的历史设计记录。

# 工作区完成未读绿点（1.5.0 后修订）

## 目标

DSH 原生已经在会话行显示完成未读的绿色圆点（`StateDot state="done"`）。本次修订：

- **移除 1.5.0 添加的会话标题行蓝色圆点**，会话行完全交还给 DSH 原生状态点，不再向会话行注入任何圆点。
- 仅在工作区标题行补上聚合标记，而且样式与官方会话行绿色完成点**完全一致**。

## 状态与边界规则

沿用 DSH 原生 `ctx.uiSession.sessionStatus` 阅读记录，不新增 Host 端存储：

- 工作区绿点条件：该工作区快照 `workspace.sessionIds` 中至少有一个会话满足：
  - 主会话：`sessions.list.byId[id].origin` 不是 `subagent` 或 `side`；
  - 不是空白新会话（`blank !== true`），也不在 `archivedSessionIds` 中；
  - `status.completionUnread === true`；
  - `status.completionFailed !== true`（失败未读对应原生红点，不点亮绿点）；
  - `status.running !== true`；
  - `status.pendingInteraction` 为 `undefined`/`null`（等待交互时原生显示 warning 点，不是绿色完成点）。
- 手动「标为未读」的空闲成功会话同样满足绿色完成点条件，会点亮工作区绿点。
- 会话行不注入任何标记；原生完成绿点、失败红点、等待/运行状态点保持原样。
- 在可见且聚焦的主视图阅读会话或使用「标为已读」后，`completionUnread` 变为 false；当工作区不再有满足条件的会话时，工作区绿点消失。
- DSH 阅读记录保存在 Host 内存：Host 重启或插件重载后历史会话重新按已读处理，工作区绿点也会清空。这是 DSH 原生语义。

## 界面与同步

- 工作区行：在 `[data-row-key^="workspace:"]` 的 `projectText` 标题容器**前一个兄弟位置**插入
  `<span class="dsh-enh-ws-done-dot" data-state="done" data-dsh-enh-ws-done aria-hidden="true">`。
- 样式逐项复刻官方 `@deepseek-ai/dsh-client-ui-primitives` 的 `StateDot({ state: 'done' })`（`appearance="dot"`、默认 size 10）：
  - `.dot { position: relative; display: inline-block; flex: none }` + 内联 `width:10px; height:10px`；
  - `.dot::after { content:''; position:absolute; inset:20%; border-radius:50%; corner-shape:round; background:currentColor }`；
  - `.dot[data-state='done'] { color: var(--dsw-alias-state-success-primary) }`。
  - 即 10px 占位盒中居中绘制 6px 实心圆，颜色为官方 success token；**没有光晕、没有自定义蓝色、没有额外背景**。圆点 `pointer-events:none`，不拦截点击。
- 复用侧栏现有 `MutationObserver` 扫描，并订阅：
  - `uiSession.sessionStatus.getSnapshot()/subscribe()`：阅读/运行/待交互状态变化；
  - 已包装的 `workspaces.list.subscribe`：折叠状态下的 `sessionIds` / `archivedSessionIds` / 收藏等模型变化；
  - `sessions.list.subscribe`：会话标题/来源/blank 等元数据变化。
- 状态、工作区模型或 React 重绘后自动补回/移除绿点；若节点仍挂载但被 React 移到 `projectText` 之后，则移回正确位置；稳定状态不重复写入 DOM，避免 MutationObserver 自激循环。
- 阅读状态通过可选的局部 `ctx.inject(['uiSession', 'uiSession.sessionStatus'], …)` 子作用域接入，不加入顶层必需 `inject`。服务缺失时基础功能照常加载、绿点静默关闭；服务出现、替换或卸载时子作用域自动订阅/清理并触发一次重绘。
- 插件卸载/停用时移除工作区绿点并退订所有相关订阅。

## 验收标准

- **W1** 状态表为空或没有满足条件的主会话时，工作区行不显示绿点。
- **W2** 存在满足条件的主会话时，其工作区标题 `projectText` 前恰好出现一个绿点；其他工作区不受影响。
- **W3** 绿点的类名、`data-state="done"`、宽高（10px）、`::after` 的 `inset:20%`、`border-radius:50%`、`background:currentColor`、颜色 token（`--dsw-alias-state-success-primary`）与官方 `StateDot done` 一致；样式中不存在旧蓝色圆点/光晕规则。
- **W4** 任何状态下都不向 `[data-row-key^="session:"]` 会话行注入圆点（包括完成未读、失败未读、手动未读、多选选中）。
- **W5** 会话被阅读（`completionUnread=false`）后，如果它是工作区最后一个满足条件的会话，工作区绿点立即消失；仍有其他满足条件会话时保留；全部读完后消失。
- **W6** 会话运行中（`running=true`）不计入绿点；`completionFailed=true` 的失败未读不计入绿点；存在 `pendingInteraction` 不计入绿点；空闲成功会话手动标为未读时计入。
- **W7** 归档会话、空白会话、`subagent`/`side` 来源的会话不计入工作区绿点。
- **W8** 工作区折叠（会话行不在 DOM）时仍按 `sessionIds` 聚合显示绿点；只改变 `archivedSessionIds` 或 `sessionIds` 并触发工作区订阅时，工作区绿点即时更新。
- **W9** React 重绘移除节点后下一轮补回一个绿点；节点仍挂载但被移到 `projectText` 之后时被移回原位，不产生重复节点或稳定态写入。
- **W10** 多选模式与工作区绿点共存：checkbox 仍在会话行首，选中/取消不影响工作区绿点，也不新增会话行圆点。
- **W11** 顶层必需依赖不含 `uiSession*`；缺少阅读服务的组合仍能加载基础插件并注册全部 5 个 slot，只是不显示工作区绿点；插件卸载后绿点全部移除、所有订阅取消。
- **W12** 1.4.0 的多选批量删除、单会话删除、回收站、隐藏工作区回归通过；`test/theme.mjs` 对官方绿点样式契约全部通过。

## 测试

自动化在 `test/verify.mjs` 中用 fake DOM 驱动 `installDomBridge` 与 `apply`，模拟 `sessions.list`、`workspaces.list`、局部 `uiSession.sessionStatus` 子作用域、状态快照及订阅回调，覆盖 W1–W2、W4–W11；`test/theme.mjs` 验证 W3 及主题 token；真实 DSH 界面只由用户刷新后人工确认，不自动操作真实窗口。
