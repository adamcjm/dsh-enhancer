# Changelog

All notable changes to `@adamcjm/dsh-enhancer` are recorded here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project adheres to [Semantic Versioning](https://semver.org/).

This package is the successor of `@adamcjm/dsh-workspace-visibility`. Its 0.x history is
not repeated here; it lives in that repository. The rename makes room for further workspace
menu enhancements without changing the package name again.

## [1.7.5] — 2026-12-25

### Changed

- Declared and verified support for DSH `0.4.0-alpha.1`
  (`engines.dsh: ^0.4.0-alpha.1`).
- Open-folder now resolves a workspace's main directory through
  `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`
  and checks that directory directly, because DSH 0.4 removed `Workspace.path`
  and `Workspace.status()`.
- Workspace-menu detection accepts DSH 0.4's `Edit workspace…` / `编辑工作区…`
  action alongside the older `Rename` / `重命名` copy.

## [1.7.4] — 2026-12-17

### Changed

- README (English and Chinese): added a dedicated **Shift-click range
  selection** / **按住 Shift 连选** section with a worked five-row example and
  explicit rules — a plain click toggles one row and sets the anchor; Shift-click
  only adds the visible sidebar range from that anchor (it never unselects or
  shrinks); repeated Shift-clicks extend from the same anchor; presets reset the
  anchor; collapsed, hidden, blank, subagent/side and other-workspace rows are
  excluded; only checkbox clicks select, title clicks open the session.
- Corrected the earlier wording that claimed a second Shift-click could shrink
  the range.
- README multi-select animations (EN/ZH): the plain-click frame now outlines the
  first row and labels it as the anchor; the Shift frame shows a `Shift` keycap
  pill (“+ click row 3” / “+ 点击第 3 行”), outlines the target row, and uses
  clearer step captions. Each phase is now 800 ms for easier reading.

## [1.7.3] — 2026-12-17

### Changed

- README layout: moved every feature screenshot and GIF into a **Feature
  gallery** section directly below the hero overview and above the feature
  table and installation instructions, in both English and Chinese, so visitors
  see the enhancements without scrolling deep into usage documentation.
- Removed the now-duplicated inline media from the lower Usage sections; the
  prose there is unchanged. The gallery adds captions for the Trash panel and
  retention screenshot and keeps the same six local visuals per language.

## [1.7.2] — 2026-12-17

### Changed

- README media refresh: removed the in-image “illustrative / synthetic demo data”
  footer lines from every screenshot, GIF and menu illustration; captions now
  describe the feature rather than the fixture.
- The overview hero now carries eight feature cards covering every enhancement
  in one consistent layout for both languages: workspace status badges, open
  folder, hide & restore workspaces, the Trash panel and floating entry, trash
  retention, workspace-scoped multi-select, move & batch delete, and
  compatibility diagnostics.
- Added a sanitized `workspace-menu.png` (EN/ZH) illustrating **Open folder**,
  **Hide workspace**, **Select sessions**, **View options → Show hidden
  workspaces** and **Unhide workspace**.
- Trimmed empty space from the status, multi-select and retention GIFs and the
  Trash screenshot. English and Chinese assets use identical scene structure,
  canvas sizes, animation timings and feature ordering.

## [1.7.1] — 2026-12-17

### Added

- Complete bilingual feature documentation in `README.md` (English) and
  `docs/README.zh-CN.md` (Chinese): floating Trash panel entry point, trash
  panel actions and parent-child semantics, preset/range-selection details,
  compatibility diagnostics and the retention sweep schedule.
- Sanitized README images and animated GIFs under `docs/assets/en/` and
  `docs/assets/zh/` (hero overview, workspace status animation, workspace-scoped
  multi-select animation, trash retention screenshot and retention animation).
  Every asset uses fictional demo data rendered from a standalone page with the
  real DSH theme tokens, plugin CSS and SVG glyphs; the reproducible generator
  lives in `scripts/readme-media/` (`node scripts/readme-media/build.mjs`).
- README install/theme descriptions now mention the per-state badge colours and
  icon shapes, while the trashing order is documented accurately (files move
  before registry detach).

## [1.7.0] — 2026-12-17

### Added

- **Trash retention** (`trashRetentionDays`, default 30, in whole days) configured
  from Settings → Plugins → Trash and the floating Trash panel. The control sits
  above the list with a permanent explanation directly underneath that always
  shows the saved value: items in the trash longer than that many days are
  permanently deleted automatically. Each row shows its remaining days
  (`还剩 N 天`, or `即将自动删除` once overdue). The move-to-trash confirmation also
  states the automatic deletion.
- Expired entries are swept on Host start, every minute, on `GET /trash`, and
  immediately when a save shortens the retention. Purging a parent entry expires
  its children with it; manifests without a readable `deletedAt` are never
  auto-deleted. Sweeps reuse the cross-process trash lock and durable tombstone
  path, so opened sessions stay hidden after their files are gone.
- **Workspace status badges** replace the lone green done dot. Every workspace
  title now shows counted dot badges for running (blue), waiting for you
  (amber: approval / plan review / question), failed-unread (red) and
  successful-unread (green). Counts aggregate `workspace.sessionIds` with
  `uiSession.sessionStatus`, so collapsed workspaces show them without session
  row DOM. Hover titles spell out the counts (and the waiting breakdown).
- **Compatibility diagnostics**: missed slots / optional services are collected
  instead of failing silently and listed at the bottom of the Trash panel under
  "Compatibility diagnostics (verified against DSH 0.3.0-rc.3)", with the missed
  slot or injection point named in the message.
- **Multi-select presets and range select**: while a workspace is selecting, its
  menu adds **Select all in this workspace** and **Select archived only**; the
  delete count updates in the open menu. Shift-click selects a range from the
  last plain-clicked checkbox in sidebar order. Selection stays strictly inside
  one workspace; other workspaces' multi-select entry stays disabled.

### Changed

- Workspace status badges now carry a per-state inline SVG glyph instead of a
  plain coloured dot: blue rotating spinner ring = running, amber circled `!` =
  waiting for you, red circled `✕` = failed-unread, green circled `✓` =
  successful-unread, each on a softly tinted pill. Only the running spinner
  animates (1.2s linear; stopped under `prefers-reduced-motion: reduce`). Badge
  order follows urgency: waiting → failed-unread → running → successful-unread.
- The trash has no entry-count or size cap (the old 1000-entry listing cap is
  removed). The `GET /trash` response now also carries `retentionDays`; the
  retention change is the incremental mutation `{ type: 'setTrashRetentionDays', days }`.
- Trash hint and move confirmations no longer promise "restore at any time";
  they reference the retention period.
- Declared and verified target moved to DSH **0.3.0-rc.3**
  (`engines.dsh: ^0.3.0-rc.3`); the vendored theme fixture was re-recorded for
  rc.3 (its three CSS sheets are byte-identical to rc.2).
- No system notifications are added; `dsh-session-notification` already covers
  that surface.

## [1.6.3] — 2026-12-16

### Fixed

- The session-row **Move to Trash** menu entry and the workspace multi-select
  menu's **Delete selected sessions (N)** entry now use DSH's danger/error
  color for the button, icon and label, with the danger hover background,
  matching the native **Delete workspace** action instead of inheriting the
  default label color. Added DOM class checks for both entries and theme
  token checks for the danger label/hover declarations.

## [1.6.2] — 2026-12-15

### Fixed

- Permanently deleted sessions no longer reappear under **Ungrouped** after
  **Delete permanently** or **Empty trash**. DSH keeps opened sessions alive
  in the Host registry and still returns them from `session.list` after their
  files move to trash; the previous client-only filter disappeared together
  with the last trash entry. The Host now persists tombstones for every
  permanently removed session (including cascaded children, excluding
  orphaned children left on disk) as `purgedSessionIds` in the synced state
  file, and the `sessions.list` projection unions them with current trash
  entries. Tombstones survive reloads, Host restarts and Desktop/web state
  sync; restoring clears matching tombstones. Up to 5,000 tombstones are kept
  (oldest trimmed first).
- Session refresh after trash mutations is now race-free against DSH's
  single-flight `sessions.refresh()`: the plugin waits for the first pull to
  settle and starts one new pull, so a request begun before the mutation can
  no longer win. Trash entries are still cleared only after that fresh pull,
  and an optimistic tombstone closes the remaining window.
- `/trash/purge` and `/trash/empty` now return `removedSessionIds`; the client
  controller accepts `rememberPurged` / `forgetPurged` hooks, and the
  projection subscribes to the tombstone store. Design and acceptance criteria
  are recorded in `docs/ghost-sessions.md`.
- Serialized all mutating trash file operations and their tombstone writes
  under one cross-process owner-token trash lock (`trash-lock → state-lock`),
  so a concurrent restore and purge can no longer leave files restored while
  a tombstone hides them; busy locks answer `trash-busy` instead of proceeding
  unserialized.
- `pruneStale()` now re-reads the disk state under the state lock before
  persisting, so an un-polled Host cannot overwrite another Host's new
  tombstone.
- Structured partial restore/purge responses (`HTTP 200`, `ok:false`,
  non-empty `failed[]`) are accepted by the client instead of becoming a
  transport error: successful tombstones are updated, the list refreshes, and
  the partial-failure notice is preserved.

## [1.6.1] — 2026-12-15

### Fixed

- In the floating Trash modal, the **Empty trash (N)** footer now stays fixed at
  the bottom of the dialog instead of scrolling with the list. The modal panel
  clips its content and only the new `.dsh-enh-trash-list` container scrolls;
  the header and restore notice also stay fixed. The Plugins-page Trash tab
  reuses the same list container without forcing nested scrolling. Added DOM
  structure checks and CSS contract checks for the fixed footer.

## [1.6.0] — 2026-12-15

### Changed

- Removed the session-row blue dot introduced in 1.5.0. DSH already marks
  completed-but-unread session rows with its own status dot; the enhancer now
  leaves session rows entirely to DSH and injects no session-row marker.
- Replaced the workspace blue halo dot with an exact DOM/CSS twin of DSH's
  `StateDot({ state: 'done' })`: a 10px flex-none inline box whose `::after`
  paints a 6px `currentColor` core at `inset: 20%`, using the official
  `--dsw-alias-state-success-primary` token. No halo and no custom blue.
- The workspace green dot appears only while the workspace's `sessionIds`
  contain an eligible main, non-blank, non-archived session with
  `completionUnread=true`, `completionFailed!==true`, `running!==true`, and no
  pending interaction. Failed unread sessions (native red dot), running
  sessions, pending-interaction sessions, archived/blank/subagent/side rows do
  not light the green workspace dot. Manual unread on an idle successful
  session does. Reading all eligible sessions removes the workspace dot.
- Updated the fake-DOM, workspace-subscription, repaint/misplacement and theme
  contract tests for the workspace-only official-style green dot (session-row
  injections must be absent; green dot declarations must match `StateDot done`).

## [1.5.0] — 2026-12-15

### Added

- Blue **completed-unread** dots for main sessions and their workspaces. The session
  dot sits immediately before the session title (after the leading status slot) and
  appears while the shipped reading table reports `completionUnread` and the session
  is not running. A workspace title gets a blue dot before its `projectText` box while
  any non-archived, non-blank main session in that workspace is completed-unread and idle.
- The indicator follows DSH's own reading state through
  `ctx.uiSession.sessionStatus` (`getSnapshot()` / `subscribe()`): opening and reading a
  session or marking it read removes the session dot, and the workspace dot disappears
  when no eligible unread session remains. Failed/cancelled unread completions and
  manual unread marks also qualify; the native status dots stay intact.
- `subagent` and `side` sessions, blank New-session rows, and archived sessions never
  receive or contribute to a blue dot. A running session hides its dot until a later
  completion is unread. The dots coexist with the 1.4.0 multi-select checkboxes and
  workspace badge, are restored after React repaints, are removed on plugin teardown,
  and follow `workspaces.list` subscriptions so a collapsed workspace's aggregate dot
  updates when its `sessionIds` or `archivedSessionIds` change. Reading is wired in an
  optional `ctx.inject(['uiSession', 'uiSession.sessionStatus'], …)` child scope instead
  of a top-level `inject` dependency: a composition without `ui-session-status` still
  loads the base plugin and all other features, just without dots.
- Token-based blue dot styling (`--dsw-alias-state-business-primary` with a translucent
  halo), the optional `uiSession` / `uiSession.sessionStatus` child-scope injection, Chinese/English
  documentation, design and acceptance criteria in `docs/unread-dots.md`, and fake-DOM
  checks in `test/verify.mjs` for session dots, workspace aggregation, reading/removal,
  running suppression, failed/manual unread, archived/blank/subagent/side exclusions,
  repaint recovery, misplaced-dot correction, workspace model updates while collapsed,
  missing-reading-service startup, multi-select coexistence and teardown.

### Changed

- Bumped the package version to 1.5.0 and documented the reading-indicator semantics
  (including DSH's Host-memory lifetime: a Host restart resets history to read) in the
  English and Chinese READMEs.

## [1.4.0] — 2026-12-15

### Added

- Workspace-scoped multi-select for sessions. Each workspace row's `…` menu gains
  **Select sessions**; while that workspace is selecting, its visible non-blank session
  rows show a leading checkbox and the workspace title row shows a **Selecting** badge.
  Clicking a checkbox only toggles the selection; clicking a session title still opens it.
- While one workspace is selecting, every other workspace menu keeps **Select sessions**
  visible but disabled, so the selection can never span workspaces. The active workspace's
  menu shows **Delete selected sessions (n)** (disabled at zero) and **Cancel selection**.
  Hiding or deleting the selecting workspace exits the mode automatically.
- Batch **Delete selected sessions** preflight and confirmation through the existing
  restorable trash API: selected sessions and their direct children are inspected first, a
  running session blocks the whole batch, child sessions can be kept or moved together, and
  moves run sequentially. Parents already moving their selected direct children do not send
  those children twice. Full success exits multi-select; partial failures keep the failed
  sessions selected and list their errors for a retry. Existing single-session deletion is
  unchanged.
- English and Chinese copy, light/dark token-based styles, and new fake-DOM / fake-fetch
  checks in `test/verify.mjs` for the selection store, menus, checkboxes, row repaints,
  scope locking, workspace marker, workspace hide/delete cleanup, preflight blocking,
  cascade de-duplication, partial failure, retry and single-delete regression.

### Changed

- Bumped the package version to 1.4.0 and documented multi-select in the English and
  Chinese READMEs.

## [1.3.0] — 2026-12-15

### Added

- Declared DSH 0.3.0-rc.2 as the supported runtime with
  `"engines": { "dsh": "^0.3.0-rc.2" }`. The range accepts `0.3.0-rc.2`, later `0.3.0`
  prereleases, `0.3.0` and later `0.3.x` releases; it excludes `0.3.0-rc.1`, `0.2.x` and
  `0.4.0`.
- Light, dark and system-following theme support for the injected UI, driven entirely by the
  semantic `--dsw-*` tokens defined by `@deepseek-ai/dsh-client-ui-theme@0.3.0-rc.2`.
  Removed every dark-only fallback and fixed color from the stylesheet: workspace menu
  entries, hidden-workspace marker, sidebar footer buttons, trash count badge, trash panel
  rows/checkboxes/empty state/buttons, restore notices, confirmation dialogs and their mask,
  inline errors, and primary/destructive buttons now use DSH layer, label, border, danger,
  warning and primary-button tokens. Runtime theme switches update the styles without a page
  reload or re-registration.
- New `test/theme.mjs`, wired into `npm test`. It captures the actually injected stylesheet,
  verifies every referenced `--dsw-*` token against the vendored, SHA-256-pinned DSH
  0.3.0-rc.2 theme sheets in both palettes, rejects fallbacks, literal colors and dark-only
  selectors, and computes WCAG contrast for key surfaces. When a readable 0.3.0-rc.2
  installation is available it also checks the fixture against the installed sheets.
  `test/verify.mjs` adds checks for the 0.3.0-rc.2 workspace snapshot readiness contract and
  the `sessions.refresh()` / legacy `refreshList()` fallback.

### Fixed

- Moved the trash tab from the removed `settings.plugins.tab` slot to `plugins.tab`, the
  contributed Plugins-page tab slot in DSH 0.3.0-rc.2.
- Session list refresh after restore/purge now calls `sessions.refresh()` (DSH
  0.3.0-rc.2) with `sessions.refreshList()` kept as a fallback for older builds.
- Client-side pruning of hidden ids for deleted workspaces now recognizes the 0.3.0-rc.2
  Workspace snapshot shape (`phase: 'ready'`, `state: 'idle'`) in addition to the legacy
  `state: 'ready'`.

### Changed

- Bumped the package version to 1.3.0 and updated the English/Chinese README compatibility
  and theme documentation.

## [1.2.6] — 2026-10-23

### Fixed

- Purging one entry or emptying the trash no longer makes the deleted sessions reappear under
  **Ungrouped**. Both actions only refreshed the trash store; once the entries dropped, the
  `sessions.list` projection lifted its filter and exposed the stale rows that were still in
  the client snapshot. Both actions now re-pull `session/list` **first**, and only then drop the
  entries, so the filter is still in place while the snapshot catches up.
- Restore goes through the same helper: re-pull with the filter in place, then lift it. No more
  one-frame flash.

## [1.2.5] — 2026-10-23

### Fixed

- **Removed the page reload from the restore path.** 1.2.3 reloaded the page when a restored
  session had not appeared within 900 ms; that reload can race the desktop web boot and abort
  the plugin import (`web boot: 1 entry did not activate` / `import failed`), which leaves the
  app on the crash screen. The plugin never calls `location.reload()` now.
- Instead of reloading, restore waits for any in-flight `session/list` pull, retries the pull
  once, and — when the row still has not landed — shows a dismissible notice in the trash panel
  asking for a manual reload (`Cmd+R`).
- `refreshSessions` now waits for an in-flight pull before requesting a new one, so a restore no
  longer reuses a generation that was fetched before the trash list settled.

## [1.2.4] — 2026-10-23

### Fixed

- The permanent-delete and empty-trash confirmation dialogs now appear **above** the trash
  panel instead of behind it. Both are occupants of `shell.overlay`, and the panel's order was
  higher, so its backdrop covered the confirmation. The dialog now renders after the panel
  (`order` 80 vs 60) and carries a dedicated higher z-index as a second guard.

## [1.2.3] — 2026-10-23

### Fixed

- Restoring a session now **verifies the result instead of assuming it**. After the
  `refreshList()` re-pull, the plugin checks the client snapshot for the restored session ids
  and reloads the page once when they are still missing. `refreshList` is single-flight, so it
  can answer with a generation fetched before the trash-list refresh settled, leaving a restored
  session invisible until the next manual reload.

## [1.2.2] — 2026-10-23

### Fixed

- **Restoring a session now makes it reappear** in its workspace and in search. Moving the files
  back was not enough: the client's session snapshot had already dropped the row, and nothing
  re-pulled `session/list`, so the restored session stayed invisible. Restore (and delete) now
  call the client sessions service's `refreshList()`, which re-reads the Host and brings the
  session back into every list-driven surface.
- Sessions restored before this version show up after the next page load or session-list
  refresh; their files were already back on disk.

## [1.2.1] — 2026-10-23

### Fixed

- The sidebar trash entry now matches the host's own footer buttons: a fixed 28×28 icon button
  with the count as an absolutely positioned badge. The previous version used an inline count,
  which made the button taller/wider than the neighbouring mobile-access button and pushed it
  out of line.

## [1.2.0] — 2026-10-23

### Added

- **Trash entry in the sidebar foot**: one icon button beside Settings opens a floating trash
  panel, so deleted sessions and their restore/purge actions are reachable without going into
  Settings. The button carries a badge with the number of deleted sessions and stays pressed
  while the panel is open; the panel closes on backdrop click or the × button.
- The panel reuses the same list body as the Settings tab (multi-select, Restore (N), Delete
  permanently (N), Empty trash (N)), so the two surfaces can never drift apart.

## [1.1.5] — 2026-10-23

### Fixed

- A trashed session no longer lands under **Ungrouped**. The sidebar's session rows come from
  the `sessions.list` client model, which is a *different* data source than the workspace
  registry: `detachSession` re-groups rows but never reloads that list, so a trashed session
  stayed visible with no group and dropped into Ungrouped. The plugin now wraps
  `sessions.list` and filters out every session currently in the trash, so the row disappears
  from every surface (workspace groups, Ungrouped, recents) as soon as the delete lands —
  without a page reload.
- `inject` now includes `sessions`; the ordering-only fix from 1.1.4 is retained but was not
  sufficient on its own.

## [1.1.4] — 2026-10-23

### Fixed

- A trashed session no longer flashes under **Ungrouped** before disappearing.
  `detachSession` used to run *before* the files moved, so the sidebar re-read its session
  list while the session still existed, painted it under Ungrouped, and never received a
  second push that would remove it. The files now move first; the detach (which is what makes
  the sidebar re-read) happens after, so the row simply disappears.
- Deleting an **ungrouped** session reloads the page once after the move. Such a session has
  no workspace row to detach, so no push reaches the sidebar and its row would otherwise stay
  as a ghost that answers "session not found" on a second attempt.

## [1.1.3] — 2026-10-23

### Changed

- Trash dialog copy now talks about the **session**, not its files: "会话不会立即删除" /
  "会话会从回收站彻底移除" / "回收站里的所有会话". The underlying behaviour is unchanged; the
  old wording made it read like files were being deleted immediately.

## [1.1.2] — 2026-10-23

### Fixed

- A session that was merely **opened** no longer blocks its own deletion. DSH keeps a view's
  Agent alive for the whole view lifetime, and the Host's busy check treated that live Agent
  as a running turn, so any session you had clicked on reported "is running, cannot delete".
  The session controller's `running` flag is now authoritative; the live-Agent check is only
  a fallback for the degraded case where controller rows are unavailable.
- `POST /dsh-enhancer/trash/inspect` now reports `runningSource` (`controller` or `agent`) and
  `loaded`, so this distinction is observable instead of guessed.

## [1.1.1] — 2026-10-23

### Fixed

- The trash dialog's overlay now declares `pointer-events: auto`. `shell.overlay` is a
  click-through layer by contract, so without it the backdrop and its buttons never received
  a click and the confirmation could not be used.

## [1.1.0] — 2026-10-23

### Added

- **Move to Trash** in every Session row's "…" menu. The session's files move to
  `$DSH_HOME/trash/sessions/<stamp>_<sessionId>/data/` beside a `manifest.json`; nothing is
  deleted.
  - Running sessions are refused, with the reason shown in the dialog.
  - Sessions with child sessions ask whether to cascade: "only this session" leaves the
    children in place as orphans, "with N child sessions" moves them together.
  - Unlocatable session files fail closed with an error instead of guessing a path.
- **Settings → Plugins → Trash tab**: a multi-select list showing title, workspace, age, size
  and child count. Restore (N) and Delete permanently (N) act on the ticked entries; Empty
  trash (N) acts on the whole trash. Restoring a parent restores the child entries created
  with it.
- Host routes `GET /dsh-enhancer/trash`, `POST /trash/inspect`, `POST /trash/move`,
  `POST /trash/restore`, `POST /trash/purge`, `POST /trash/empty`.
- The session menu entry, the confirmation overlay and the trash tab are **real slots**
  (`sidebar.workspaces.session.menu.item`, `shell.overlay`, `settings.plugins.tab`);
  `inject` now includes `slots`.

### Compatibility

- Session location deliberately does not decode DSH's cwd directory encoding: it matches the
  `<sessionId>` entry name inside `$DSH_HOME/sessions/<group>/`, also tolerates a single-file
  shape, and fails closed on anything unexpected.
- Trashing goes through the public registry API (`detachSession`, `unarchiveSession`,
  `unpinSession`) before moving files, so the sidebar updates without pointing at nothing.
- `sessions/` is never modified except by the rename in and out of the trash; emptying the
  trash touches `$DSH_HOME/trash/sessions/*` only.

## [1.0.2] — 2026-10-23

Identical to 1.0.1. 1.0.1 was stuck in npm's staged-publishing pipeline while its
registry state still reported `1.0.0` as latest, so it was republished under a new
version to complete the install. Use 1.0.2.

### Fixed

- The Host half no longer fails activation on a real Cordis context: a context proxy throws
  when a plugin reads a service it was not injected with, so reading the `openWorkspaceFolder`
  test seam is now guarded by `try`/`catch` and falls back to the platform launcher. 1.0.0
  failed to activate with `cannot get property "openWorkspaceFolder" without inject`.
- The Host test suite now mounts the plugin behind a proxy that mimics that Cordis behaviour,
  so the regression cannot come back unnoticed.

## [1.0.1] — 2026-10-23

Superseded by 1.0.2 (same content); kept only because npm will not unpublish a version that
was staged and released.

## [1.0.0] — 2026-10-23

### Added

- **Open folder** in every Workspace row's "…" menu: opens the workspace directory in
  Finder (macOS), Explorer (Windows) or `xdg-open` (Linux). The Host resolves the path from
  the workspace registry, so the page only ever sends a workspace id; the directory is the
  canonical `fs.realpath` captured at registration, unaffected by renaming the workspace.
- The entry reports failures in place: **Folder no longer exists** for a deleted directory
  (`status() === 'missing-dir'`), **Could not open** for a failed launcher or an unsupported
  platform.
- Host route `POST /dsh-enhancer/open-workspace`, answering `{ ok, path }` on success and a
  structured `{ ok: false, error }` otherwise.

### Changed

- Package renamed from `@adamcjm/dsh-workspace-visibility` to `@adamcjm/dsh-enhancer`, with a
  deliberately generic name so future menu enhancements fit without another rename.
- Every internal identifier follows: client factory id, locale namespace, route prefix
  (`/dsh-enhancer`), stylesheet id, symbol keys and `data-dsh-enh-*` attributes.
- State file moved to `$DSH_HOME/storages/dsh-enhancer.json`.

### Migration

- On first start the previous package's `workspace-visibility.json` is adopted once: it is
  copied to `dsh-enhancer.json` and left in place so a rollback still works. Hidden
  workspaces and the Show-hidden switch survive the upgrade.
- Both packages must not be enabled at the same time; each injects its own menu entries, so
  the workspace menu would show duplicates.

### Carried over from 0.2.7

- Hide workspace / Unhide workspace in the Workspace row menu, with the hidden workspace's
  sessions kept out of the sidebar through a view-only archived projection.
- Show hidden workspaces (N) switch in the View options menu.
- Durable Host state with cross-process sync (Desktop and `dsh web` share `$DSH_HOME`) and
  an SSE stream for live updates.
