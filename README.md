# @adamcjm/dsh-enhancer

[![npm version](https://img.shields.io/npm/v/@adamcjm/dsh-enhancer.svg)](https://www.npmjs.com/package/@adamcjm/dsh-enhancer)
[![license](https://img.shields.io/npm/l/@adamcjm/dsh-enhancer.svg)](LICENSE)

**English** | [中文](docs/README.zh-CN.md)

A [DeepSeek Harness](https://github.com/omdsh-dev/dsh) plugin that adds the small,
everyday operations the shipped workspace menus are missing. It is deliberately named
after the *area* rather than one feature, so new menu enhancements can be added without
renaming the package again.

Today it ships six things:

| Where | Entry | What it does |
| --- | --- | --- |
| Workspace row → "…" menu | **Open folder** | Opens the workspace's directory in Finder, Explorer or your file manager |
| Workspace row → "…" menu | **Hide workspace** / **Unhide workspace** | Hides the workspace and every session it owns from the sidebar |
| Sidebar → View options | **Show hidden workspaces (N)** | Reveals hidden workspaces again so they can be restored |
| Session row → "…" menu | **Move to Trash** | Moves the session's files to `$DSH_HOME/trash`, restorable from Settings → Plugins → Trash |
| Workspace row → "…" menu | **Select sessions** | Workspace-scoped multi-select with a leading checkbox on its visible session rows; re-open the menu to **Delete selected sessions (n)** or **Cancel selection** |
| Workspace title | **Green done dot** | Uses DSH's own green completed-unread dot style when the workspace contains an eligible completed-unread main session; no session-row marker is added |

Almost display-only by design:

- no archive, unarchive, rename, move or pin side effects beyond what a user action asks for;
- no changes to workspace records, session logs or the archive set;
- opening a folder is read-only: it launches the OS file manager and nothing else;
- moving a session to the trash never deletes it: the files are renamed into
  `$DSH_HOME/trash/sessions/` and can be restored;
- the only durable non-trash state is one small Host file
  (`$DSH_HOME/storages/dsh-enhancer.json`).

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

**Restore from Settings → Plugins → Trash.** The tab lists every deleted session with its
title, workspace, age, size and child count. Tick the entries you want, then:

| Button | Scope | Confirmation |
| --- | --- | --- |
| **Restore (N)** | the ticked entries only | none |
| **Delete permanently (N)** | the ticked entries only | yes, "cannot be recovered" |
| **Empty trash (N)** | the whole trash, ignores the selection | yes, "empties everything" |

Restoring a parent also restores the child entries created with it. Restored sessions are
re-attached to their original workspace when it still exists, otherwise re-grouped by their
cwd. `Empty trash` only removes `$DSH_HOME/trash/sessions/*` — it never touches DSH's own
`sessions/` directory. In the floating Trash panel only the session list scrolls; the
**Empty trash (N)** footer stays fixed at the bottom of the dialog.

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

### Select and delete several sessions

1. Open the workspace row's "…" menu and choose **Select sessions**. The workspace title row
   shows a **Selecting** badge, and only that workspace's visible, non-blank session rows gain
   a leading checkbox. Other workspaces, nested workspaces and unowned sessions stay
   unchanged; the blank "New session" row has no checkbox.
   While selecting, the active workspace's menu shows **Delete selected sessions (N)** in
   DSH's danger/error color (button, icon, label and danger hover background).
2. Tick the checkboxes. Clicking a checkbox toggles the selection without opening the
   session; clicking a session title still opens it and keeps the selection. Selection state
   lives in page memory only, so reloading the page leaves the mode.
3. Re-open the same workspace's menu. It now shows **Delete selected sessions (n)** (disabled
   at n = 0) and **Cancel selection** instead of **Select sessions**. While one workspace is
   selecting, other workspace menus keep **Select sessions** visible but disabled.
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

### Workspace completed-unread green dot

DSH already marks a completed-but-unread session row with its native green **done** dot
(and uses red for a failed unread completion). This plugin adds **no session-row dots**.
It only adds the missing workspace-level indicator, drawn as an exact DOM twin of DSH's
own green `StateDot` because the shipped workspace title has no status slot.

- The workspace dot sits immediately before the workspace title's `projectText` box. It
  uses the official shape and colour: a 10px flex-none inline box whose `::after` is
  inset by 20% and paints a 6px `currentColor` core using
  `--dsw-alias-state-success-primary`; there is no halo or custom blue colour.
- It appears while any main, non-archived, non-blank session owned by that workspace is in
  the state that makes DSH paint its own green session dot: `completionUnread=true`,
  `completionFailed` not true, not running, and no pending interaction. Failed unread
  sessions keep only their native red dot and do not light a green workspace dot. An
  explicit **Mark as unread** on an idle successful session does light the green dot.
- Reading the session in the visible, focused main view or choosing **Mark as read**
  clears `completionUnread` in DSH's reading table. When no eligible session is left in
  the workspace, its green dot disappears. The state comes from
  `ctx.uiSession.sessionStatus`; nothing is stored or invented by this plugin.
- `subagent` and `side` sessions, blank "New session" rows, and archived sessions never
  contribute to the workspace dot. A collapsed workspace still shows the dot because the
  marker is aggregated from `workspace.sessionIds`, not from visible DOM rows; changes to
  the workspace model or reading table redistribute it immediately.
- The workspace dot is an ephemeral indicator. DSH keeps reading records in Host memory,
  so a Host restart or plugin reload resets historical sessions to read and clears the
  dot. This is the same lifetime as DSH's native unread reminders.
- The dot is `pointer-events: none`, coexists with the multi-select checkbox (which stays
  first in the session row) and the **Selecting** workspace badge, and is restored after
  React repaints. Reading status is wired in an optional
  `ctx.inject(['uiSession', 'uiSession.sessionStatus'], …)` child scope: a composition
  without `ui-session-status` still loads every other feature and simply shows no dot.
  The design and acceptance criteria are recorded in
  [`docs/unread-dots.md`](docs/unread-dots.md).

## Themes

Every color in the injected UI is a DSH semantic `--dsw-*` token from
`@deepseek-ai/dsh-client-ui-theme@0.3.0-rc.2`. There are no fixed light or dark colors, no
dark-only fallbacks and no private theme detection: DSH resolves light, dark and system
selection into the CSS variables on `body` / `body[data-ds-dark-theme]`, so changing the
theme at runtime updates the plugin's controls without reloading the page or re-registering
the plugin.

Covered surfaces include the workspace menu entries and hidden-workspace marker, the sidebar
footer button and its count badge, trash panel rows/checkboxes/empty state/buttons, restore
notices, confirmation dialogs and their mask, inline errors, and primary/destructive buttons.
Surfaces and copy are paired through DSH's label, layer, border, danger and warning tokens;
primary buttons and the count badge use `--dsw-alias-button-primary-fill` with
`--dsw-alias-label-primary-foreground`.

`node test/theme.mjs` (part of `npm test`) captures the stylesheet that `apply()` really
injects, checks every referenced token against the DSH 0.3.0-rc.2 theme sheets vendored in
`test/fixtures/dsh-0.3.0-rc.2/theme/`, and computes WCAG contrast for the key surfaces in both
palettes. When a readable local 0.3.0-rc.2 installation is present it also verifies the fixture
hashes against the installed theme sheets. This is a computed token/contrast check, not a
screenshot-based visual regression suite.

## How it works

- **Hiding** never touches the DOM. The plugin wraps the `workspaces.list` client model
  (`getSnapshot`/`subscribe`) and projects a filtered snapshot, so the sidebar, its search
  results and the Hero workspace picker all hide the workspace from one place. Sessions
  belonging to a hidden workspace are unioned into a *view-only* archived set so the shipped
  grouping cannot trail them into "Ungrouped" — nothing is written to the archive.
- **Menu entries** are DOM additions. The shipped Workspace row menu and View options menu
  are hardcoded arrays with no slot in DSH 0.3.0-rc.2, so the plugin appends entries that
  clone the shipped item's own classes. A `MutationObserver` finds the menu portal after it
  opens. In multi-select mode the same bridge inserts a leading checkbox into the active
  workspace's non-blank session rows and a **Selecting** badge into its title row,
  re-attaching them after React repaints. The workspace done-dot bridge inserts a
  `dsh-enh-ws-done-dot` span before `projectText` boxes from the subscribed
  `uiSession.sessionStatus` table, and follows workspace snapshot changes so the aggregate
  stays current while a workspace is collapsed. It never touches session-row status dots.
  The session menu entry, trash tab, sidebar footer action and overlays are **real
  slots** (`sidebar.workspaces.session.menu.item`, `plugins.tab`, `sidebar.footer.action`,
  `shell.overlay`), not DOM injections. `plugins.tab` replaces the `settings.plugins.tab` slot
  removed in DSH 0.3.
- **The Host half** owns the durable state and the `open-workspace` action. Opening is a
  detached `spawn` with `stdio: 'ignore'`, so the HTTP request resolves as soon as the
  launcher exists.
- **Trashing** never edits DSH's storage directly. The Host first drops the durable
  references through the public registry API (`detachSession`, `unarchiveSession`,
  `unpinSession`), then renames the session directory into the trash and writes the
  manifest. A session is located by matching the `<sessionId>` entry name inside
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

- DSH `0.3.0-rc.2` is the declared and verified target:
  `"engines": { "dsh": "^0.3.0-rc.2" }`. Per SemVer/semver 7.x that range accepts
  `0.3.0-rc.2`, later `0.3.0` prereleases, `0.3.0` and later `0.3.x` releases; it excludes
  `0.3.0-rc.1`, `0.2.x` and `0.4.0`.
- Compatibility work for 0.3.0-rc.2: Host services `workspaceRegistry`, `sessionPersistence`,
  `sessionController`, `agents` and `webServer`; client model `workspaces.list` (including its
  `phase: 'ready'` baseline), `sessions.list` plus `sessions.refresh()`, locale service, slots
  API and the `plugins.tab` / `sidebar.footer.action` / `shell.overlay` /
  `sidebar.workspaces.session.menu.item` slots; the `uiSession.sessionStatus` reading
  table (`getSnapshot()` / `subscribe()`) through an optional `uiSession` /
  `uiSession.sessionStatus` child-scope injection; `--dsw-*`
  theme tokens.
- Node.js 20+ in the Host process.
- macOS, Windows and Linux. "Open folder" requires a desktop session; on a headless Host the
  route answers with `open-failed`.
- The Host that serves your page is the one that opens the folder. With a remote Host, the
  file manager opens on the remote machine (or fails), never on your laptop.

## License

MIT
