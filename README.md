# @adamcjm/dsh-enhancer

[![npm version](https://img.shields.io/npm/v/@adamcjm/dsh-enhancer.svg)](https://www.npmjs.com/package/@adamcjm/dsh-enhancer)
[![license](https://img.shields.io/npm/l/@adamcjm/dsh-enhancer.svg)](LICENSE)

**English** | [中文](docs/README.zh-CN.md)

A [DeepSeek Harness](https://github.com/omdsh-dev/dsh) plugin that adds the small,
everyday operations the shipped workspace menus are missing. It is deliberately named
after the *area* rather than one feature, so new menu enhancements can be added without
renaming the package again.

![dsh-enhancer overview: workspace status badges and all sidebar enhancements](docs/assets/en/hero.png)

*Overview: workspace status badges, open folder, hide & restore, trash & retention, workspace-scoped multi-select, and compatibility diagnostics.*

## Feature gallery

![Workspace menu and View options: Open folder, Hide workspace, Select sessions, Show hidden workspaces](docs/assets/en/workspace-menu.png)

*The workspace row menu adds **Open folder**, **Hide workspace** and **Select sessions**; **View options → Show hidden workspaces (N)** brings hidden workspaces back, and their row menu then offers **Unhide workspace**.*

![Animation: workspace status badges — the blue spinner rotates while running, then becomes a green unread check with count 2](docs/assets/en/workspace-status.gif)

*A running session (`spinner` + count) finishes and turns into a successful-unread check; the waiting and failed-unread badges stay static.*

![Animation: a plain click sets an anchor on row 1, holding Shift and clicking row 3 selects rows 1–3 as a range, then archived-only and select-all presets run](docs/assets/en/multi-select.gif)

*The animation shows a plain click setting the anchor on row 1, then holding **Shift** and clicking row 3 to select rows 1–3 as a range. The archived row is shown expanded for illustration; when it is hidden in DSH, **Select archived only** still works and the delete count includes the hidden archived sessions.*

![English demo of the Trash panel and retention setting](docs/assets/en/trash-retention.png)

*Trash panel: restore, permanently delete, empty trash, and the retention control with its live countdowns.*

![Animation: changing retention from 30 to 7 days updates the explanation and immediately deletes an overdue entry](docs/assets/en/trash-retention.gif)

*The GIF shows the 30 → 7 day change: until **Save** is pressed the explanation still shows 30 days; after saving, the Host sweeps immediately, the 10-day-old entry disappears and the remaining countdowns become 4 and 6 days.*

Today it ships these workspace and sidebar enhancements:

| Where | Entry | What it does |
| --- | --- | --- |
| Workspace row → "…" menu | **Open folder** | Opens the workspace's directory in Finder, Explorer or your file manager |
| Workspace row → "…" menu | **Hide workspace** / **Unhide workspace** | Hides the workspace and every session it owns from the sidebar |
| Sidebar → View options | **Show hidden workspaces (N)** | Reveals hidden workspaces again so they can be restored |
| Session row → "…" menu | **Move to Trash** | Moves the session's files to `$DSH_HOME/trash`; restore it before the retention expires |
| Workspace row → "…" menu | **Select sessions** | Workspace-scoped multi-select. While selecting: **Select all in this workspace**, **Select archived only**, **Delete selected sessions (n)** and **Cancel selection**. Shift-click a checkbox selects a range from the last clicked row |
| Workspace title | **Status badges** | Counted icon badges after the title: blue rotating spinner = running, amber circled `!` = waiting for you (approval / plan review / question), red circled `✕` = failed-unread, green circled `✓` = successful-unread. Aggregated from `workspace.sessionIds`, so collapsed workspaces show them too; only running animates; no session-row marker is added |
| Settings → Plugins → Trash, or the sidebar-footer Trash button → floating panel | **Trash retention** | Whole days, 30 by default. Entries older than the retention are permanently deleted automatically; the control carries a permanent explanation underneath and every trash row shows how many days are left |

Almost display-only by design:

- no archive, unarchive, rename, move or pin side effects beyond what a user action asks for;
- no changes to workspace records, session logs or the archive set;
- opening a folder is read-only: it launches the OS file manager and nothing else;
- moving a session to the trash never deletes it: the files are renamed into
  `$DSH_HOME/trash/sessions/` and can be restored;
- the only durable non-trash state is one small Host file
  (`$DSH_HOME/storages/dsh-enhancer.json`), which also stores `trashRetentionDays`
  (default 30);
- the trash has no entry-count or size cap. Entries leave it only by a manual
  restore/permanent delete or by reaching the retention (counted from
  `deletedAt`, in whole days), after which their files are permanently removed.

## Install

```bash
dsh plugin --profile <profile> add @adamcjm/dsh-enhancer
```

Or wire it by hand in the profile's `package.json`:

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

Restart the Host (or let the profile's live patch reload pick it up) and refresh the Web UI.

### Local development

Point the profile at this checkout instead of the registry:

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

The README images and GIFs are generated from a standalone synthetic demo page containing
only fictional data (`acme-dashboard`, `notes-service`, …); nothing is captured from a real
DSH profile. The demo inlines the DSH theme tokens, the plugin's production CSS and the
four status glyphs. Rebuild them with `node scripts/readme-media/build.mjs` (needs local
Google Chrome, Python 3 with Pillow and ImageMagick; override the browser path with
`CHROME_BIN`). Each language gets its own set under `docs/assets/en/` and `docs/assets/zh/`.

`npm test` runs three zero-dependency suites: the browser half in a `vm` sandbox with a
fake DOM (`test/verify.mjs`), the Host half against a temp `DSH_HOME` and Node-style
request/response fakes (`test/host.mjs`), and the dual-theme token/contrast check
(`test/theme.mjs`). The suite never launches the real file manager.

## Usage

### Open a workspace folder

Click the "…" button on any workspace row and choose **Open folder**. The Host resolves the
directory from the workspace registry and launches:

| Platform | Command |
| --- | --- |
| macOS | `/usr/bin/open <path>` |
| Windows | `explorer.exe <path>` |
| Linux | `xdg-open <path>` |

The entry reports failures in place instead of dismissing the menu silently:

- **Folder no longer exists** — the registered directory is gone (`status()` is `missing-dir`);
- **Could not open** — the launcher could not be spawned, or the platform is unsupported.

The page never sends a path. It sends only a workspace id, and the Host looks the directory
up itself, so a stale row can never make the Host open an arbitrary folder. The registered
path is the canonical `fs.realpath` of the directory at registration time, which means it is
unaffected by renaming the workspace (`rename` only changes the display title).

### Hide and restore workspaces

1. **Workspace row → "…" menu → Hide workspace** — the row and all of its sessions disappear.
   While hidden rows are visible again, the same entry reads **Unhide workspace**.
2. **Sidebar → View options → Show hidden workspaces (N)** — a persisted switch that reveals
   every hidden workspace; the label carries the current hidden count.

Hidden ids live on the Host in `$DSH_HOME/storages/dsh-enhancer.json`. The browser keeps no
copy: it fetches the state once, then receives every change over an SSE stream
(`/dsh-enhancer/stream`), so Desktop and `dsh web` (two Host processes sharing one
`$DSH_HOME`) stay in sync without a refresh. Mutations travel as increments, so two clients
hiding different workspaces cannot overwrite each other. The same state file also carries
the permanent-delete tombstones described below.

### Move a session to the trash

**Session row → "…" menu → Move to Trash.**

The **Move to Trash** entry is painted with DSH's danger/error color and danger hover
background, matching the native **Delete workspace** action.

- A **running** session is refused: the dialog says so and offers only Close. Stop the
  session first.
- A session with **child sessions** (sub-agents) asks what to do:
  - **Delete only this session** — the parent leaves, the children stay in place as orphans
    (their `parentSession` now points at a session that no longer exists);
  - **Delete with N child sessions** — the parent and all of its children move together, and
    restoring the parent restores them too.
- A session whose files cannot be located is reported and **nothing is touched** — the plugin
  fails closed rather than guessing a path.

Files move to `$DSH_HOME/trash/sessions/<timestamp>_<sessionId>/data/`, beside a
`manifest.json` that records the title, workspace, cwd, original relative path, size and the
child entries created by the same deletion.

### Trash panel: restore, delete permanently, empty

The same panel opens from two entry points:

- **Settings → Plugins → Trash** — the dedicated plugins-page tab;
- the **Trash button in the sidebar footer**, next to Settings, which carries a count badge
  for top-level trash entries — clicking it toggles the floating Trash dialog.

The list shows **top-level** trash entries only. Each row displays the session title, owning
workspace, relative deletion age, remaining retention days, size and child count. Child
entries cascaded with a parent are stored separately but do not get their own row: they
travel with the parent when it is restored or deleted. Tick entries (or **Select all**) to
enable the actions:

| Button | Scope | Confirmation |
| --- | --- | --- |
| **Restore (N)** | the ticked entries only | none |
| **Delete permanently (N)** | the ticked entries only | yes, "cannot be recovered" |
| **Empty trash (N)** | the whole trash, ignores the selection | yes, "empties everything" |

Restoring a parent also restores the child entries created with it. Restored sessions are
re-attached to their original workspace when it still exists, otherwise re-grouped by their
cwd. If a restored row does not appear in the sidebar right away, the panel shows a notice
suggesting a page refresh (Cmd+R) while it retries the session pull in the background.
Partial restore/purge answers keep the successful items applied, list the failed ones with
their reasons, and leave failed selections available for retry. `Empty trash` removes only
`$DSH_HOME/trash/sessions/*` — it never touches DSH's own `sessions/` directory. In the
floating Trash panel only the session list scrolls: the header, retention control, notices
and the fixed **Empty trash (N)** footer stay in place.

Permanent deletion records each removed session id (including children removed by a cascade)
as a durable tombstone in `$DSH_HOME/storages/dsh-enhancer.json`. DSH's Host keeps a session
object in memory for as long as the process has it open, and its `session.list` merges those
live objects with the files on disk. Without the tombstone, an opened-and-deleted session could
reappear under **Ungrouped** once its trash entry was gone. Tombstones stay active across
reloads, Host restarts and Desktop/web sync; **Restore** clears any matching tombstone. They
hide the ghost row durably — DSH still owns the live Host object until it unloads the session
or restarts. Up to 5,000 tombstones are persisted (oldest trimmed first). The deletion path
also performs a second, guaranteed post-mutation session pull to avoid DSH's stale single-flight
refresh. Mutating trash operations are serialized under a cross-process trash lock and stale
workspace pruning merges disk state under lock, so concurrent restore/purge and Desktop/web
Hosts cannot lose a tombstone or hide a restored session. Details and acceptance criteria live
in [docs/ghost-sessions.md](docs/ghost-sessions.md).

### Trash retention

Settings → Plugins → Trash (or the floating Trash panel) has a **Trash retention**
setting in whole days, 30 by default. A permanent explanation sits directly
under the control and always shows the currently effective value, e.g. *Items kept
in the trash for more than 30 days are permanently deleted automatically and cannot
be recovered.*

- Entries count from the manifest's `deletedAt`. Purging a parent group expires its
  child entries with it. An entry without a readable date is left alone.
- Sweeps run when the Host starts, every minute on an unref'd timer, whenever
  `GET /trash` lists the trash, and immediately when a save shortens the retention
  (the mutation answers only after that sweep). A busy trash lock simply postpones
  the sweep.
- Every automatic purge goes through the same trash lock and durable tombstone
  path as a manual permanent delete, so an opened session never resurfaces as an
  "Ungrouped" ghost.
- The effective value is synchronized across Desktop/web through the state SSE
  stream. Alternatively, the retention mutation is `{ type: 'setTrashRetentionDays', days }`.
- The setting is saved explicitly with **Save**; the explanation reflects the saved
  value, the input never changes the retention until saved, and shortening the
  retention may purge already-overdue entries right away.
- Trash rows show `N days left` / `还剩 N 天` and overdue rows awaiting a sweep show
  `Deleted automatically soon` / `即将自动删除`. The move-to-trash confirmation also
  states the automatic permanent deletion.

### Select and delete several sessions

Selection is strictly workspace-scoped: while one workspace is selecting, every
other workspace keeps its **Select sessions** entry visible but disabled, and
only the active workspace's visible, non-blank session rows receive checkboxes.

#### Shift-click range selection

Shift-click selects a contiguous range on the **checkboxes**, in the sidebar order you
see on screen. A short example with five visible session rows:

1. **Plain-click row 1's checkbox.** Row 1 becomes selected and is remembered as the
   **anchor** — the starting point for range selection.
2. **Hold Shift and click row 3's checkbox.** Rows 1, 2 and 3 become selected together:
   the anchor, the clicked row, and every visible checkbox row in between.
3. **Still holding Shift, click row 5's checkbox.** Rows 4 and 5 are added, so rows 1–5
   are now selected. The anchor is still row 1, so each Shift-click extends the range
   from the same starting row.

How it behaves:

- **Add-only.** Shift-click adds the range to the existing selection. It never unselects
  rows, never toggles them off and never shrinks a previous range; selected rows outside
  the new range are kept. To remove one row, plain-click its checkbox. To leave the mode,
  choose **Cancel selection**.
- **The anchor is the last plain-clicked checkbox.** A plain click toggles that row and
  moves the anchor there — even when that plain click deselects the row. Shift-click never
  moves the anchor.
- **Direction and order.** The range follows the visible sidebar order and works upward or
  downward from the anchor. Only rows currently showing a checkbox in the active workspace
  take part: collapsed sessions, archived rows hidden by the current view, the blank
  "New session" row, subagent/side rows and all other workspaces are skipped. Expand or
  reveal those rows first if they should be included.
- **Presets reset the anchor.** After **Select all in this workspace** or **Select archived
  only** there is no anchor. The next Shift-click simply selects the row you click and makes
  it the new anchor. If the previous anchor row no longer has a checkbox (collapsed, hidden
  or deleted), Shift-click starts a new anchor in the same way.
- **Click the checkbox, not the title.** A checkbox click never opens a session; clicking a
  session title still opens it and leaves the selection unchanged. Selection and the anchor
  live in page memory only — reloading the page exits multi-select.

Once a workspace is selecting, its "…" menu offers these workspace-scoped actions:

- **Select all in this workspace** replaces the selection with every eligible main session
  of this workspace known to the client's trash-filtered session list. Archived sessions are
  included; blank sessions and subagent/side sessions are excluded.
- **Select archived only** replaces the selection with this workspace's eligible archived
  sessions. This works even while archived rows are hidden by the current View options —
  the hidden sessions still count and are deleted; checkboxes only appear when their rows
  are visible.
- **Delete selected sessions (n)** shows the live count in the open menu (disabled at n = 0)
  and starts the batch flow described below; **Cancel selection** leaves the mode.

1. Open the workspace row's "…" menu and choose **Select sessions**. The workspace title row
   shows a **Selecting** badge, and only that workspace's visible, non-blank session rows gain
   a leading checkbox. Other workspaces, nested workspaces and unowned sessions stay
   unchanged; the blank "New session" row has no checkbox.
   While selecting, the active workspace's menu shows **Delete selected sessions (N)** in
   DSH's danger/error color (button, icon, label and danger hover background).
2. Tick checkboxes. A plain click toggles only that row; holding Shift while clicking selects a
   range as described above. Clicking a checkbox never opens the session, and clicking a
   session title still opens it and keeps the selection. Selection state and the anchor live
   in page memory only, so reloading the page leaves the mode.
3. Re-open the same workspace's menu. It now shows **Select all in this workspace**,
   **Select archived only**, **Delete selected sessions (n)** and **Cancel selection** instead
   of **Select sessions**; the open menu updates its count as the selection changes. While
   one workspace is selecting, other workspace menus keep **Select sessions** visible but
   disabled.
4. **Delete selected sessions (n)** first inspects every chosen session and its direct
   children, then opens a confirmation. A running selected session, or a running direct
   child, blocks the whole batch: close the dialog, stop it or deselect it, then retry. If
   any chosen session has child sessions, the dialog offers **Delete only the n selected
   sessions** or **Delete with child sessions** (which also moves unselected direct children,
   as in single-session deletion). Cancelling keeps the selection.
5. Confirming moves the targets one by one through the same restorable trash API used by
   the single-session entry. A selected parent already covering its selected direct children
   is not asked to delete those children twice. Full success clears the selection, exits
   multi-select and refreshes the session and trash lists. On a partial failure the moved
   sessions leave the selection and refresh the lists, while the failed sessions stay ticked
   and the dialog lists them with their errors; close it to retry from the workspace menu or
   choose **Cancel selection**.
6. Hiding or deleting the selecting workspace exits multi-select automatically. The badge,
   row highlight and every injected checkbox are removed.

Multi-select is strictly workspace-scoped: the selection never spans workspaces, and a
batch delete only targets sessions of the workspace whose menu opened the dialog. The mode
is not persisted to the Host, and no existing single-session delete or trash behavior
changes.

### Workspace status badges

Every workspace title shows compact counted badges, right after the title box and
before the hover actions, aggregating the workspace's eligible main sessions
(main, non-archived, non-blank; subagent/side sessions never contribute). Each
state has its own inline-SVG glyph and soft tinted pill — shape and motion carry
the meaning, colour only reinforces it:

| Badge (icon + count) | Meaning | Source of truth |
| --- | --- | --- |
| amber circled **!** (static) | **waiting for you**: approval, plan review or question | `status.pendingInteraction.kind` in `{approval, plan-review, question}` |
| red circled **✕** (static) | **failed, unread** | `completionUnread === true` with `completionFailed === true` |
| blue **spinner** ring (rotating, 1.2s linear) | **running** | `status.running === true` |
| green circled **✓** (static) | **successful, unread** | `completionUnread === true` without `completionFailed` |

Badges are ordered by how urgently you are needed: **waiting → failed-unread →
running → successful-unread**. A workspace can show several badges at once (for
example one running session and two unread ones; a waiting session that is unread
counts in both). Badges come from `workspace.sessionIds` plus
`uiSession.sessionStatus`, not from visible session rows, so a collapsed workspace
still shows every count. Hover/assistive technology gets a title such as
`运行中：1 个会话` or the waiting breakdown
`等待你处理：2 个会话（审批 1、计划确认 0、回答 1）`. The session rows themselves
remain completely owned by DSH; this plugin adds no session-row markers. Only
the running spinner animates; the other three stay still, and
`prefers-reduced-motion: reduce` stops the spinner (the static ring remains).

The badges are ephemeral like DSH's own reading table: a Host restart or plugin
reload resets unread history. Reading a session in the visible, focused main view
(or marking it read) clears its unread contribution immediately. When nothing is
running, waiting or unread, the cluster disappears.

### Compatibility diagnostics

Missing optional slots or services are reported instead of failing silently. The plugin
logs `[dsh-enhancer]` warnings to the console and, when the Trash panel is available, lists
the same messages in a **Compatibility diagnostics** block at the bottom of that panel. Its
heading names the verified DSH target (`0.4.0-alpha.1`) and every entry names the missed slot
or injection point — for example `workspaces.list unavailable; hide is disabled`,
`sessions.list unavailable; trash filtering is off`, `slots unavailable; trash UI is off`,
`uiSession.sessionStatus unavailable; workspace status badges are off`, or
`MutationObserver unavailable; menu entries are off`. Features whose dependencies are
present keep running. Transient sync warnings (for example a failed Host request with its
HTTP reason) are collected with the same mechanism; repeated messages are deduplicated. If
the `plugins.tab` slot itself is unavailable there is no Trash tab to render the block, so
the console warning is the diagnostic.

## Themes

Every color in the injected UI is a DSH semantic `--dsw-*` token from
`@deepseek-ai/dsh-client-ui-theme@0.4.0-alpha.1` (the three sheets are byte-identical to the
vendored rc.3 fixture). There are no fixed light or dark colors, no
dark-only fallbacks and no private theme detection: DSH resolves light, dark and system
selection into the CSS variables on `body` / `body[data-ds-dark-theme]`, so changing the
theme at runtime updates the plugin's controls without reloading the page or re-registering
the plugin.

Covered surfaces include the workspace menu entries and hidden-workspace marker, the
per-state workspace status badges (tinted pills and semantic icon colours), the sidebar
footer button and its count badge, trash panel rows/checkboxes/empty state/buttons, the
retention control and its permanent explanation, compatibility diagnostics, restore
notices, confirmation dialogs and their mask, inline errors, and primary/destructive buttons.
Surfaces and copy are paired through DSH's label, layer, border, danger and warning tokens;
primary buttons and the count badge use `--dsw-alias-button-primary-fill` with
`--dsw-alias-label-primary-foreground`.

`node test/theme.mjs` (part of `npm test`) captures the stylesheet that `apply()` really
injects, checks every referenced token against the DSH 0.3.0-rc.3 theme sheets vendored in
`test/fixtures/dsh-0.3.0-rc.3/theme/` (byte-identical to the 0.4.0-alpha.1 sheets), and computes
WCAG contrast for the key surfaces in both palettes. When a readable local 0.3.0-rc.3
installation is present it also verifies the fixture hashes against the installed theme
sheets. This is a computed token/contrast check, not a screenshot-based visual regression
suite.

## How it works

- **Hiding** never touches the DOM. The plugin wraps the `workspaces.list` client model
  (`getSnapshot`/`subscribe`) and projects a filtered snapshot, so the sidebar, its search
  results and the Hero workspace picker all hide the workspace from one place. Sessions
  belonging to a hidden workspace are unioned into a *view-only* archived set so the shipped
  grouping cannot trail them into "Ungrouped" — nothing is written to the archive.
- **Menu entries** are DOM additions. The plugin recognises the rendered Workspace row menu
  and View options menu (including both DSH 0.4's `Edit workspace…` and older `Rename` copy)
  and appends entries that clone the shipped item's own classes. A `MutationObserver` finds
  the menu portal after it opens. In multi-select mode the same bridge inserts a leading checkbox into the active
  workspace's non-blank session rows and a **Selecting** badge into its title row,
  re-attaching them after React repaints. The workspace status bridge computes per-workspace
  counts from `workspace.sessionIds` plus the subscribed `uiSession.sessionStatus` table,
  and inserts a compact `dsh-enh-ws-status` cluster directly after `projectText` boxes
  (before the hover row actions). It follows workspace snapshot changes so the aggregate
  stays current while a workspace is collapsed, and never touches session-row status dots.
  The session menu entry, trash tab, sidebar footer action and overlays are **real
  slots** (`sidebar.workspaces.session.menu.item`, `plugins.tab`, `sidebar.footer.action`,
  `shell.overlay`), not DOM injections. `plugins.tab` replaces the `settings.plugins.tab` slot
  removed in DSH 0.3.
- **The Host half** owns the durable state and the `open-workspace` action. Opening is a
  detached `spawn` with `stdio: 'ignore'`, so the HTTP request resolves as soon as the
  launcher exists.
- **Trashing** never edits DSH's storage in place. The Host renames the session directory
  into the trash and writes the manifest first, then drops the durable references through
  the public registry API (`detachSession`, `unarchiveSession`, `unpinSession`) — detach
  happens only after the files are gone, so the sidebar cannot keep showing a session whose
  files moved. A session is located by matching the `<sessionId>` entry name inside
  `$DSH_HOME/sessions/<group>/`, so a change in DSH's path encoding or a switch to a
  single-file layout fails closed instead of deleting the wrong thing. After restore or
  purge the browser re-pulls the session list through `sessions.refresh()` (with the retired
  `sessions.refreshList()` kept as a fallback for older DSH builds).

## Upgrading from `@adamcjm/dsh-workspace-visibility`

This package replaces it. The hidden-workspace feature is identical, and the first start
adopts the old state file once, so your hidden list survives the upgrade.

```bash
dsh plugin --profile <profile> remove @adamcjm/dsh-workspace-visibility
dsh plugin --profile <profile> add @adamcjm/dsh-enhancer
```

Migration details:

- `$DSH_HOME/storages/workspace-visibility.json` is read once, copied to
  `dsh-enhancer.json`, and **left in place** so a rollback still works.
- Do not keep both packages enabled at the same time: each one injects its own menu entries,
  so the workspace menu would show duplicates.

## Compatibility

- DSH `0.4.0-alpha.1` is the declared and verified target:
  `"engines": { "dsh": "^0.4.0-alpha.1" }`. Per SemVer/semver 7.x that range accepts
  `0.4.0-alpha.1`, later `0.4.0` prereleases, `0.4.0` and later `0.4.x` releases; it excludes
  `0.4.0-alpha.0`, `0.3.x` and `0.5.0`.
- Compatibility work for 0.4.0-alpha.1 (the three theme sheets are byte-identical to the
  rc.3 fixture): the applicable rc.3/rc.4 upgrade-guide items do not touch this plugin's
  surfaces. Runtime verification covers the environment-based `workspaceRegistry`
  (`environments.mainDirectory`, attach/detach and archive/pin methods), `sessionPersistence`,
  `sessionController`, `agents` and `webServer`; client model `workspaces.list` (including its
  `phase: 'ready'` baseline), `sessions.list` plus `sessions.refresh()`, locale service, slots
  API and the `plugins.tab` / `sidebar.footer.action` / `shell.overlay` /
  `sidebar.workspaces.session.menu.item` slots; the `uiSession.sessionStatus` reading
  table (`getSnapshot()` / `subscribe()`) through an optional `uiSession` /
  `uiSession.sessionStatus` child-scope injection; `--dsw-*` theme tokens. The open-folder
  route uses `environments.mainDirectory(workspace.defaultEnvironmentId)` and a direct
  directory check because DSH 0.4 removed `Workspace.path` and `Workspace.status()`.
- Node.js 20+ in the Host process.
- macOS, Windows and Linux. "Open folder" requires a desktop session; on a headless Host the
  route answers with `open-failed`.
- The Host that serves your page is the one that opens the folder. With a remote Host, the
  file manager opens on the remote machine (or fails), never on your laptop.

## License

MIT
