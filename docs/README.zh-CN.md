# @adamcjm/dsh-enhancer

[English](../README.md) | 中文

[![npm version](https://img.shields.io/npm/v/@adamcjm/dsh-enhancer.svg)](https://www.npmjs.com/package/@adamcjm/dsh-enhancer)
[![license](https://img.shields.io/npm/l/@adamcjm/dsh-enhancer.svg)](../LICENSE)

一个 [DeepSeek Harness](https://github.com/omdsh-dev/dsh) 插件：补上自带工作区菜单里缺的几个日常操作。
包名按**功能领域**而不是单个功能命名，所以以后继续加菜单增强不需要再改名。

![dsh-enhancer 概览：脱敏演示侧栏中的工作区状态徽标](assets/zh/hero.png)

*示意图：使用虚构的工作区与会话名（`acme-dashboard`、`notes-service` 等）在独立演示页中渲染，采用插件真实 CSS 与 SVG 图标，不包含任何真实工作区、会话或用户数据。*

目前提供以下增强：

| 位置 | 入口 | 作用 |
| --- | --- | --- |
| 工作区行 →「…」菜单 | **打开文件夹** | 用 Finder / 资源管理器 / 系统文件管理器打开该工作区所在目录 |
| 工作区行 →「…」菜单 | **隐藏工作区** / **取消隐藏工作区** | 从侧边栏隐藏该工作区及它名下的全部会话 |
| 侧栏 → 视图选项 | **显示隐藏工作区 (N)** | 重新显示隐藏的工作区，便于逐个恢复 |
| 会话行 →「…」菜单 | **移到回收站** | 把会话文件移到 `$DSH_HOME/trash`，在保留期内可恢复 |
| 工作区行 →「…」菜单 | **多选会话** | 按工作区多选，仅本工作区可多选；其他工作区在多选期间禁用。菜单提供「全选本工作区」「只选已归档」「删除所选(n)会话」「取消多选会话」，支持 Shift 连选 |
| 工作区标题 | **工作区状态徽标** | 标题后方显示带计数的图标徽标：蓝色旋转 spinner = 运行中、琥珀色圆圈 `!` = 等待你处理（审批 / 计划确认 / 回答）、红色圆圈 `✕` = 失败未读、绿色圆圈 `✓` = 成功未读。按 `workspace.sessionIds` 聚合，折叠的工作区同样可见；只有运行中会旋转；不向会话行添加标记 |
| 设置 → 插件 → 回收站，或侧栏底部回收站按钮 → 浮动面板 | **回收站保留期** | 以天为单位，默认 30 天。超过保留期的条目到期自动彻底删除；控件正下方常驻说明文案，每条回收站记录显示剩余天数 |

设计上只做显示过滤、本地打开和可恢复的移动：

- 除用户主动操作外，不产生归档、取消归档、重命名、移动、置顶的副作用；
- 不改工作区记录、会话日志或归档集合；
- 「打开文件夹」是只读操作：只调用系统文件管理器，不改任何数据；
- 「移到回收站」不删除文件：目录被重命名进 `$DSH_HOME/trash/sessions/`，可恢复；
- 唯一持久化的非回收站状态是一个很小的 Host 文件（`$DSH_HOME/storages/dsh-enhancer.json`），其中也保存 `trashRetentionDays`（默认 30）；
- 回收站不设条数或容量上限。条目只会因用户手动恢复/永久删除或到达保留期而离开（从 `deletedAt` 起按整天计算），到期后文件被永久移除。

## 安装

```bash
dsh plugin --profile <profile> add @adamcjm/dsh-enhancer
```

或者在 profile 的 `package.json` 里手工接线：

```json
{
  "dependencies": {
    "@adamcjm/dsh-enhancer": "^1.0.0"
  },
  "dsh": {
    "profile": {
      "bundles": ["…", "@adamcjm/dsh-enhancer"]
    }
  }
}
```

重启 Host（或等 profile 的 live patch 重载）后刷新 Web UI。

### 本地开发

让 profile 指向本地目录而不是 registry：

```json
{
  "dependencies": {
    "@adamcjm/dsh-enhancer": "link:/absolute/path/to/dsh-enhancer"
  },
  "dsh": {
    "profile": {
      "bundles": ["…", "@adamcjm/dsh-enhancer"]
    }
  }
}
```

README 中的图片与 GIF 全部来自独立的脱敏演示页，只含虚构数据（`acme-dashboard`、`notes-service` 等），不从任何真实 DSH profile 抓取。演示页内联 DSH 主题 token、插件生产 CSS 与四枚状态图标；中英文各一套，分别位于 `docs/assets/zh/` 与 `docs/assets/en/`。重新生成：`node scripts/readme-media/build.mjs`（需要本机 Google Chrome、带 Pillow 的 Python 3 和 ImageMagick；可用 `CHROME_BIN` 指定浏览器路径）。

`npm test` 包含三组零依赖自检：浏览器半侧在 `vm` 沙箱里用假 DOM 跑（`test/verify.mjs`），
Host 半侧用临时 `DSH_HOME` 和 Node 风格的请求/响应假对象跑（`test/host.mjs`），另有
双主题 token/对比度检查（`test/theme.mjs`）。测试**不会**真的拉起文件管理器。

## 使用

### 打开工作区文件夹

点工作区行上的「…」，选 **打开文件夹**。Host 从工作区注册表里取目录并启动：

| 平台 | 命令 |
| --- | --- |
| macOS | `/usr/bin/open <path>` |
| Windows | `explorer.exe <path>` |
| Linux | `xdg-open <path>` |

失败时就地提示，不会静默关掉菜单：

- **目录不存在** —— 注册的目录已被删除（`status()` 为 `missing-dir`）；
- **打开失败** —— 启动器无法拉起，或平台不支持。

页面从不传路径，只传工作区 id，目录由 Host 自己查注册表，所以一个过期的行不可能让 Host
打开任意目录。注册的路径是登记时 `fs.realpath` 规范化后的绝对路径，因此**不受工作区改名影响**
（`rename` 只改显示标题）。

### 隐藏与恢复工作区

1. **工作区行 →「…」菜单 → 隐藏工作区** —— 该行及其所有会话消失；在「显示隐藏工作区」打开时，
   同一项变为 **取消隐藏工作区**。
2. **侧栏 → 视图选项 → 显示隐藏工作区 (N)** —— 持久化开关，打开后所有隐藏工作区重新出现；
   括号里是当前隐藏数量。

隐藏 id 存在 Host 的 `$DSH_HOME/storages/dsh-enhancer.json`，浏览器不保留副本：启动时拉一次，
之后通过 SSE（`/dsh-enhancer/stream`）接收每次变更，因此 Desktop 和 `dsh web`（两个共享同一
`$DSH_HOME` 的 Host 进程）无需刷新即可同步。变更以增量发送，两个客户端隐藏不同工作区不会互相覆盖。
同一状态文件还保存下文所述的永久删除墓碑。

### 把会话移到回收站

**会话行 →「…」菜单 → 移到回收站。**

「移到回收站」菜单项使用 DSH 的危险/错误色文案与图标，并配危险悬停背景，与原生「删除工作区」一致。

- **运行中的会话会被拒绝**：对话框只显示「正在运行，无法删除」和关闭按钮，先停止会话再删。
- **有子会话时**会问你怎么处理：
  - **只删当前会话** —— 父会话进回收站，子会话留在原地变成孤儿（`parentSession` 指向一个不存在的会话）；
  - **连同 N 个子会话** —— 父子一起进回收站，恢复父会话时会一并恢复它们。
- **找不到会话文件时直接报错，什么都不动** —— 宁可失败也不猜路径。

文件被移到 `$DSH_HOME/trash/sessions/<时间戳>_<sessionId>/data/`，旁边是记录标题、工作区、cwd、
原始相对路径、大小和同批子会话条目的 `manifest.json`。

### 回收站面板：恢复、永久删除、清空

同一个回收站面板有两个打开入口：

- **设置 → 插件 → 回收站** 标签页；
- 侧栏底部的 **回收站按钮**（设置按钮旁，带顶层条目数量徽标）——点击打开/关闭浮动回收站对话框。

列表只展示**顶层**回收站条目，每行显示会话标题、所属工作区、删除时长、剩余保留天数、大小和子会话数。随父会话级联移入的子条目单独存储但不单独占行，恢复或删除父条目时一起处理。勾选条目（或点 **全选**）后：

| 按钮 | 作用范围 | 确认 |
| --- | --- | --- |
| **恢复 (N)** | 仅勾选的条目 | 不需要 |
| **永久删除 (N)** | 仅勾选的条目 | 需要（「无法恢复」） |
| **清空回收站 (N)** | 整个回收站，忽略勾选 | 需要（「清空全部」） |

恢复父会话时会一并恢复同批的子会话条目。会话恢复到原工作区（工作区还在的话），否则按 cwd 重新归组。恢复后若侧栏暂未出现该会话，面板会提示刷新页面（Cmd+R），后台同时重试拉取会话列表。恢复或永久删除部分失败时，成功项照常生效并刷新列表，失败项逐项列出原因并保留勾选便于重试。「清空回收站」只删 `$DSH_HOME/trash/sessions/*`，**永远不碰 DSH 自己的 `sessions/`**。浮动回收站面板中只有会话列表滚动；标题、保留期设置、通知和底部「清空回收站 (N)」按钮都固定。

永久删除会把每个被移除会话的 id（包括级联删除的子会话）作为持久化墓碑记录到
`$DSH_HOME/storages/dsh-enhancer.json`。DSH Host 会为进程内打开过的会话保留内存对象，其
`session.list` 会把内存会话与磁盘文件合并；如果没有墓碑，打开过又被删除的会话在回收站条目消失后
可能重新出现在「未分组」。墓碑在页面刷新、Host 重启以及 Desktop/web 同步之间持续生效；
「恢复」会清除匹配的墓碑。墓碑只持久隐藏幽灵行——DSH 仍持有 Host 内存对象，直到其卸载该会话或重启。
最多保存 5,000 条墓碑（超出时先移除最旧的）。删除流程还会在变更后强制发起第二次会话拉取，避免
DSH 单飞刷新返回删除前的旧快照。所有修改回收站文件的操作由跨进程回收站锁串行化，失效工作区清理
也会在锁内合并磁盘状态，因此并发恢复/永久删除或 Desktop/web 两个 Host 不会丢失墓碑或隐藏已恢复会话。
设计与验收标准见 [ghost-sessions.md](ghost-sessions.md)。

### 回收站保留期

「设置 → 插件 → 回收站」和浮动回收站面板里都有 **回收站保留期** 设置（整数天，默认 30）。设置控件正下方常驻说明：“移入回收站超过 30 天的项目会自动彻底删除，之后不再保留。”其中天数始终是当前生效值，保存新值后立即更新。

![中文回收站面板与保留期设置示意](assets/zh/trash-retention.png)

![动图：保留期从 30 天改为 7 天，说明文案同步更新，超期条目立即被彻底删除](assets/zh/trash-retention.gif)

*保留期示意（脱敏数据）。GIF 演示 30 → 7 天的修改：按下 **保存** 前说明文案仍显示 30 天；保存后 Host 立即清理，移入回收站 10 天的条目消失，剩余条目的倒计时变为 4 天和 6 天。*

- 从条目 manifest 的 `deletedAt` 起按天计算；父条目的连带子条目随父条目一起到期；缺少可读日期的旧条目不会被自动删除。
- 清理时机：Host 启动、Host 每分钟定时清理、打开/刷新回收站列表（`GET /trash`）、以及保存更短的保留期时（这次保存请求会在清理完成后才返回）。回收站锁被占用时顺延到下一次清理。
- 自动清理复用与手动永久删除相同的跨进程回收站锁和持久化 tombstone，已打开的会话不会以幽灵行重新出现。
- 回收站不设条数或容量上限；条目只会因用户手动恢复/永久删除或保留期到期而离开。
- 插件页使用 **保存** 才会生效；说明文字始终反映已保存的保留期，缩短保留期会立刻清理已超期的条目。
- 每条记录显示 `还剩 N 天` / `N days left`，超期等待清理时显示 `即将自动删除` / `Deleted automatically soon`；移到回收站的确认对话框也会写明超过保留期会自动彻底删除。
- 桌面端与 Web 通过状态 SSE 实时同步保留期与墓碑变化；回收站列表和侧栏数量徽标会随墓碑变化刷新。

### 多选并删除会话

多选严格限定在一个工作区内：某个工作区处于多选状态时，其他工作区的「多选会话」保持可见但禁用，只有当前工作区的可见会话行首出现 checkbox；不支持跨工作区多选。

进入多选后，该工作区的菜单会提供 **全选本工作区**（本工作区全部可选主会话，包含已归档、跳过空白行）、**只选已归档**（仅本工作区归档会话；即使归档行当前被隐藏也可选中）、**删除所选(n)会话** 和 **取消多选会话**。按住 Shift 点击 checkbox 会从上次单击的行到当前行连选；再按住 Shift 点击可继续从同一锚点调整范围。具体语义：

- **全选本工作区**：替换当前选择，选中本工作区在客户端「已过滤回收站」会话列表中已知的全部可选主会话——包含已归档会话，排除空白会话与 `subagent` / `side` 会话。
- **只选已归档**：替换当前选择，仅保留本工作区的可选已归档会话。即使当前视图选项隐藏了归档行也同样生效——隐藏会话仍计入并会被删除，只有归档行可见时才显示勾选框。
- **删除所选(n)会话**：菜单打开期间计数随选择实时更新，n = 0 时禁用；**取消多选会话**退出多选。
- **Shift 连选**：按侧栏顺序选中从上次普通点击行到 Shift 点击行之间的连续范围（只包含当前显示勾选框的行）；连续 Shift 点击从同一锚点扩展或收缩范围，普通点击其他行会把锚点移到该行。

![动图：勾选复选框、Shift 连选范围，再切换“只选已归档”和“全选本工作区”预设](assets/zh/multi-select.gif)

*脱敏演示。为便于说明，图中已归档行以展开状态展示；真实 DSH 中即使归档行被隐藏，「只选已归档」仍然有效，删除计数也会包含隐藏的归档会话。*

1. 打开工作区行的「…」菜单，点 **多选会话**。该工作区标题行出现 **多选模式** 徽标并高亮，只有该工作区下可见、非空白的会话行首出现 checkbox；其他工作区、子工作区和不属于工作区的行不变，空白“新会话”行没有 checkbox。
   多选进行中时，当前工作区菜单中的「删除所选(N)会话」使用 DSH 的危险/错误色（按钮、图标、文案及危险悬停背景）。
2. 勾选 checkbox 只切换选中/取消，不会打开会话；点击会话标题仍正常打开会话且保留勾选。选择状态只保存在当前页面内存中，刷新页面即退出多选。
3. 再次打开**同一工作区**的菜单：显示 **全选本工作区**、**只选已归档**、**删除所选(n)会话**（n 为当前工作区的已选数，n = 0 时禁用）和 **取消多选会话**，不再显示「多选会话」；菜单保持打开时计数随选择实时更新。某个工作区处于多选时，其他工作区菜单里的「多选会话」变灰禁用，不能切换或跨区选择。
4. 点 **删除所选(n)会话** 后先检查所选会话及其直接子会话，再弹出确认。有运行中的所选会话或运行中的直接子会话时整批阻止，关闭对话框后停止或取消勾选再重试。所选会话有子会话时可选 **仅删除所选 n 个会话** 或 **连同子会话一起删除**（后者也移走未选中的直接子会话，与单删一致）。取消对话框保留多选和勾选。
5. 确认后逐个调用现有可恢复回收站 API 移动目标；父会话连带删除已覆盖的选中直接子会话不会被重复发送。全部成功会清空选择、退出多选并刷新会话与回收站列表。部分失败时已移走项退出选择并刷新列表，失败项仍保持勾选，对话框列出失败标题和原因；关闭后可从工作区菜单重试或取消多选。
6. 隐藏或删除正在多选的工作区时自动退出多选，徽标、行高亮和全部注入的 checkbox 一并移除。

多选严格限定在单个工作区内：选择不会跨工作区累计，批量删除也只处理发起该多选的工作区的会话。多选状态不写入 Host；现有单会话删除和回收站行为保持不变。

### 工作区状态徽标

每个工作区标题在标题容器之后、悬停操作按钮之前显示一组紧凑的计数徽标，聚合该工作区内符合条件的主会话（主会话、未归档、非空白；`subagent` / `side` 行不计入）。每种状态都有自己的内联 SVG 图标和淡色胶囊底——形状与动效承担主要辨识，颜色只做强化：

![动图：工作区状态徽标——运行中的蓝色 spinner 旋转，结束后变成计数为 2 的绿色未读对勾](assets/zh/workspace-status.gif)

*脱敏演示：一个运行中的会话（spinner + 计数）完成后变为成功未读对勾；等待处理与失败未读徽标保持静止。*

| 徽标（图标 + 计数） | 含义 | 状态来源（`uiSession.sessionStatus`） |
| --- | --- | --- |
| 琥珀色圆圈内感叹号 **!**（静止） | **等待你处理**：审批、计划确认或回答 | `pendingInteraction.kind` 属于 `approval` / `plan-review` / `question` |
| 红色圆圈内叉 **✕**（静止） | **失败未读** | `completionUnread === true` 且 `completionFailed === true` |
| 蓝色缺口圆环 **spinner**（1.2s 匀速旋转） | **运行中** | `status.running === true` |
| 绿色圆圈内对勾 **✓**（静止） | **成功未读** | `completionUnread === true` 且不是失败 |

徽标按“需要你行动的程度”排序：**等待审核 → 失败未读 → 运行中 → 成功未读**。同一工作区可同时显示多个徽标（例如 1 个运行中 + 2 个成功未读；等待处理的未读会话在两个计数里各算一次）。徽标依据 `workspace.sessionIds` 和状态表聚合，不依赖可见的会话行 DOM，因此折叠工作区同样显示全部计数。鼠标悬停或读屏会读到 `运行中：1 个会话`、`等待你处理：2 个会话（审批 1、计划确认 0、回答 1）` 这样的说明。会话行仍完全由 DSH 自己渲染，本插件不添加任何会话行圆点。只有运行中的 spinner 旋转，其余三种保持静止；系统开启“减弱动态效果”（`prefers-reduced-motion: reduce`）时 spinner 停转，但静态缺口圆环仍在。

徽标与 DSH 原生阅读记录同生命周期：Host 重启或插件重载后历史未读清零；在可见且聚焦的主视图阅读或标为已读立即减少未读计数；没有运行、等待或未读时整组徽标消失。

### 兼容性诊断

缺少可选 slot 或可选服务时，插件会报告出来，而不是静默失效：控制台打印 `[dsh-enhancer]` 警告；回收站面板可用时，相同消息还会列在面板底部的 **兼容性诊断** 区块。标题标明已验证目标 DSH 版本（`0.3.0-rc.3`），每条诊断写明未命中的 slot 或注入点，例如 `workspaces.list unavailable; hide is disabled`、`sessions.list unavailable; trash filtering is off`、`slots unavailable; trash UI is off`、`uiSession.sessionStatus unavailable; workspace status badges are off`、`MutationObserver unavailable; menu entries are off`。依赖齐全的功能继续运行。临时同步警告（例如带 HTTP 原因的 Host 请求失败）也会通过同一机制收集，重复消息自动去重。若 `plugins.tab` slot 本身不可用，就没有回收站标签页可显示该区块，此时控制台警告就是诊断入口。

## 主题

注入 UI 的颜色全部来自 `@deepseek-ai/dsh-client-ui-theme@0.3.0-rc.3` 的 `--dsw-*` 语义 token。
没有固定浅色/深色颜色、没有暗色专属 fallback，也不自行检测主题：DSH 把浅色、深色和跟随系统的
结果解析到 `body` / `body[data-ds-dark-theme]` 的 CSS 变量上，所以运行中切换主题时，插件控件
无需刷新页面或重新注册即可更新。

覆盖范围包括：工作区菜单入口与隐藏工作区标记、工作区状态徽标（各状态淡色胶囊与语义图标色）、
侧栏底部按钮及数量徽标、回收站面板的行/复选框/空态/按钮、保留期控件及常驻说明、兼容性诊断、
恢复通知、确认对话框及遮罩、内联错误提示、主要按钮与危险按钮。表面与文字通过 DSH 的
label、layer、border、danger、warning 等语义 token 配对；主要按钮和数量徽标使用
`--dsw-alias-button-primary-fill` 与 `--dsw-alias-label-primary-foreground`。

`node test/theme.mjs`（已接入 `npm test`）会截取 `apply()` 实际注入的样式表，对其中每个引用的
token 在 `test/fixtures/dsh-0.3.0-rc.3/theme/` 随仓库保存的 DSH 0.3.0-rc.3 主题表中核验，并在
浅/深两套调色板下计算关键表面的 WCAG 对比度。本机存在可读的 0.3.0-rc.3 安装时，还会用安装的
主题表核验 fixture 哈希。该测试是基于 token 与对比度的计算检查，不是基于截图的视觉回归测试。

## 实现原理

- **隐藏**不碰 DOM：插件包装 `workspaces.list` 客户端模型（`getSnapshot`/`subscribe`），投影出过滤后的
  快照，侧边栏、搜索结果和 Hero 工作区选择器因此在一处统一生效。隐藏工作区名下的会话被并入一个
  *仅视图层* 的归档集合，避免自带分组把它们甩进 "Ungrouped" —— 归档集合本身不会被写入。
- **菜单项**是 DOM 追加。DSH 0.3.0-rc.3 里工作区行菜单和视图选项菜单都是硬编码数组、没有 slot，
  所以插件克隆自带菜单项的 class 追加条目，并用 `MutationObserver` 在菜单打开后找到 portal。
  多选模式也用同一座桥：在活动工作区的非空白会话行首插入 checkbox、给它标题行加「多选模式」徽标，
  并在 React 重绘后补回；活动工作区菜单还提供「全选本工作区」「只选已归档」，Shift 点击 checkbox 从
  上次单击行连选。工作区状态徽标同样由这座桥根据订阅的 `uiSession.sessionStatus` 与
  `workspace.sessionIds` 计算计数，插在 `projectText` 标题容器之后、悬停操作按钮之前，并跟随工作区
  快照变化，所以折叠状态下工作区的全部计数也会更新；它不触碰会话行的原生状态点。会话菜单项、回收站 tab、侧栏底部动作和浮层则是**正规 slot**
  （`sidebar.workspaces.session.menu.item`、`plugins.tab`、`sidebar.footer.action`、`shell.overlay`），
  不是 DOM 注入。`plugins.tab` 取代 DSH 0.3 已移除的 `settings.plugins.tab`。
- **Host 半侧**负责持久化状态和 `open-workspace` 动作。打开是 detach 的 `spawn`，
  `stdio: 'ignore'`，所以 HTTP 请求在启动器出现后立刻返回。
- **回收站**不原地改 DSH 存储：先把会话目录 rename 进回收站并写 manifest，再通过公开的 registry API
  清掉持久引用（`detachSession`、`unarchiveSession`、`unpinSession`）——等文件移走后才会 detach，
  所以侧栏不会继续显示文件已经不存在的会话。会话靠 `$DSH_HOME/sessions/<group>/` 下名为
  `<sessionId>` 的条目定位，所以 DSH 路径编码变化或改成单文件布局时只会**失败关闭**，不会删错东西。
  恢复或清除之后，浏览器通过 `sessions.refresh()` 重新拉取会话列表（旧版 DSH 的
  `sessions.refreshList()` 保留为回退）。
- **保留期清理**从 Host 启动、每分钟定时器、`GET /trash` 列表请求以及缩短保留期的保存请求触发，
  复用同一把回收站锁与持久化墓碑。**兼容性诊断**由各安装器把缺失的 slot / 可选服务报告给
  回收站控制器，并在面板底部渲染，详见上文。

## 从 `@adamcjm/dsh-workspace-visibility` 升级

本包取代它。隐藏/显示功能完全一致，首次启动会一次性接续旧状态文件，隐藏列表不会丢。

```bash
dsh plugin --profile <profile> remove @adamcjm/dsh-workspace-visibility
dsh plugin --profile <profile> add @adamcjm/dsh-enhancer
```

迁移细节：

- `$DSH_HOME/storages/workspace-visibility.json` 只读一次，内容复制到 `dsh-enhancer.json`，
  旧文件**原样保留**，方便回滚。
- 不要两个包同时启用：各自注入自己的菜单项，工作区菜单里会出现两份重复条目。

## 兼容性

- 声明并针对 DSH `0.3.0-rc.3` 验证：`"engines": { "dsh": "^0.3.0-rc.3" }`。按 SemVer 与
  semver 7.x 的语义，该范围接受 `0.3.0-rc.3`、之后的 `0.3.0` 预发布版、`0.3.0` 以及后续
  `0.3.x`；排除 `0.3.0-rc.2`、`0.2.x` 和 `0.4.0`。三张主题样式表与 rc.2 字节一致。
- 针对 0.3.0-rc.3 的兼容性核对覆盖：Host 服务 `workspaceRegistry`、`sessionPersistence`、
  `sessionController`、`agents`、`webServer`；客户端模型 `workspaces.list`（含
  `phase: 'ready'` 基线）、`sessions.list` 与 `sessions.refresh()`、locale 服务、slots API，
  以及 `plugins.tab` / `sidebar.footer.action` / `shell.overlay` /
  `sidebar.workspaces.session.menu.item` 插槽、`uiSession.sessionStatus` 阅读表
  （`getSnapshot()` / `subscribe()`）经可选的 `uiSession` / `uiSession.sessionStatus`
  子作用域注入，以及 `--dsw-*` 主题 token。
- Host 进程 Node.js 20+。
- macOS / Windows / Linux。「打开文件夹」需要桌面会话；无头 Host 会返回 `open-failed`。
- 打开动作发生在**提供页面的那个 Host** 上。Host 在远程时，文件管理器会开在远端（或失败），
  不会开在你的笔记本上。

## License

MIT
