# Ghost sessions after permanent deletion

## Symptom

After opening a session, moving it to the trash, and then **Empty trash** (or
**Delete permanently**), the session can reappear in the sidebar under
**Ungrouped** even though both its original files and its trash entry are gone.
Unopened, cold sessions do not reproduce the problem.

## Root cause

1. `lib/index.js` moves session files into `$DSH_HOME/trash/sessions/` and
   detaches the id from the workspace registry. It does not own the Host's live
   Session/Agent handle, so an already-opened session remains in DSH's in-memory
   `ctx.sessions` registry.
2. DSH's Host session list (`@deepseek-ai/dsh-session-query` →
   `listSessions`) merges persisted files with `ctx.sessions.list()` live
   sessions. A live session stays in `session.list` after its files leave disk.
3. `installTrashProjection` in `lib/client.js` filters `sessions.list` by ids
   found in `trashStore.entries`. While an entry exists the live ghost is
   hidden. After a permanent delete or empty, the entry is gone and the filter
   empties, so the Host's raw snapshot lets the ghost resurface. Because
   `detachSession` already removed its workspace, it lands in **Ungrouped**.
4. Secondary race: DSH's `sessions.refresh()` is single-flight and may return a
   pull that began *before* the file mutation. The files are then already gone
   but the stale snapshot still contains the row. The plugin's old
   `sessions.listInflight` check was a no-op because DSH 0.3.0-rc.2 does not
   expose that property on the service.

The live Host object is intentionally not dismantled by the plugin: DSH
0.3.0-rc.2 has no public per-session eviction API, and reaching into private
Host registries would be unsafe. The ghost row is therefore hidden durably; the
process memory is reclaimed when DSH unloads the session or restarts.

## Design

### 1. Durable tombstones (Host is the source of truth)

- Host state (`$DSH_HOME/storages/dsh-enhancer.json`) gains
  `purgedSessionIds: string[]`, capped at 5,000 ids (oldest trimmed first).
  Older state files normalize to an empty list; older clients ignore the field.
- Permanent deletion collects *every* session id actually removed:
  - `/trash/purge` reads each successful parent manifest, including
    `manifest.children`, before removing it;
  - `/trash/empty` records the manifest ids of every entry directory whose
    removal succeeds.
  - Orphaned children that were left on disk are not tombstoned.
- The route then persists those ids through the existing locked state mutation
  path (`addPurgedSessions`) before responding, so every Host process and Client
  receives the authoritative state over SSE/poll.
- `/trash/restore` removes matching tombstones (`removePurgedSessions`) so a
  restored or intentionally reused id can show again.
- Both `/trash/purge` and `/trash/empty` include `removedSessionIds` in their
  response for backward-compatible clients that want an optimistic update.
- Tombstones are unioned with current trash entry ids in the projection; a
  tombstone survives reloads, Host restarts, and cross-client state transfer.
- Every mutating trash operation (`move`, `restore`, `purge`, `empty`) and its
  tombstone state write run under one shared cross-process trash lock
  (`$DSH_HOME/storages/dsh-enhancer.json.trash.lock`), ordered
  `trash-lock → state-lock`. A restore and a purge can therefore never
  interleave to resurrect files and then tombstone them; the lock file carries
  a unique owner token so a stale takeover cannot unlink another owner's lock,
  and a dead PID is treated as abandoned. If the lock is busy past the wait,
  the route answers `trash-busy` instead of deleting without serialization.
- `pruneStale()` also takes the shared state lock and re-reads the disk state
  before writing, so a stale Host cannot overwrite tombstones persisted by
  another Host process.

### 2. Client-side store and projection

- `createStore` tracks a `purged` id set mirroring `purgedSessionIds`, exposes
  `addPurged`, `removePurged`, `isPurged`, `purgedIds`; changes notify listeners
  and emit incremental mutations (`addPurgedSessions` /
  `removePurgedSessions`).
- `createTrashController` accepts `rememberPurged` / `forgetPurged` hooks. On a
  successful purge/empty it adds the removed ids **before** reloading trash, so
  there is no flicker while entries disappear. Restore forgets restored ids.
- Partial business failures (`HTTP 200`, `ok:false`, non-empty `failed[]` plus
  `restored`/`purged`/`removedSessionIds`) are treated as structured results,
  not transport errors. Successful ids still update tombstones, the list
  refreshes, and the partial-failure message survives that refresh.
- `installTrashProjection` accepts `purgedStore`, includes tombstones in its
  change signature and deleted set, and subscribes to the store so a normal
  React subscription re-renders as soon as a tombstone arrives.

### 3. Fresh post-mutation refresh

`refreshClientSessionsFresh` waits for the first `sessions.refresh()` (or the
legacy `refreshList()`) to settle, then starts a second pull. Whatever the
first call joined, the second starts after our mutation and cannot be a stale
pre-deletion single-flight request. `loadTrashAfterRefresh` keeps the ordering:

1. start/avert the fresh session pull;
2. wait for the fresh snapshot;
3. only then clear the trash entries with `loadTrash()`.

The optimistic tombstone closes the small window between step 2 and 3.

## Non-goals

- Evicting DSH's live Agent/Session handle from Host memory (not exposed by DSH
  0.3.0-rc.2; requires an upstream Host API).
- Recovering deleted files or changing the trash file layout.
- Hiding a session from clients that do not have the enhancer plugin installed.

## Acceptance criteria

| # | Criterion | Verified by |
| --- | --- | --- |
| A1 | Moving a session to trash still hides it via its entry. | `test/verify.mjs` 10/12b |
| A2 | Clearing entries without a tombstone reproduces the raw ghost row (documented baseline). | `test/verify.mjs` 10b |
| A3 | A tombstone hides the raw live row after trash entries are gone and persists across a new raw snapshot/refresh. | `test/verify.mjs` 10b, 12b |
| A4 | Subscribers of `sessions.list` are notified when the tombstone store changes. | `test/verify.mjs` 10b |
| A5 | Purge and empty add tombstones before clearing entries; empty includes all removed ids, cascade parent includes its children, orphaned children are not added. | `test/verify.mjs` 12b; `test/host.mjs` X/Y/Z |
| A6 | Tombstones are persisted on disk, reload after a fresh Host instance, are idempotent to add, can be removed explicitly, and cap at 5,000 ids keeping the newest. | `test/host.mjs` Z + Z2 |
| A7 | Restore clears a matching tombstone and re-exposes the session. | `test/verify.mjs` 12b; `test/host.mjs` W |
| A8 | A refresh started during a stale in-flight pull performs one new pull after the first settles (including after a rejected first pull). | `test/verify.mjs` 7b |
| A9 | Older state payloads without `purgedSessionIds` normalize to an empty tombstone list; unrelated workspace/multi-select/theme behaviour is unchanged. | `test/verify.mjs` 2 + 11; `test/theme.mjs` |
| A10 | Styling/UI behaviour, including the fixed Empty-trash footer, remains covered. | `test/verify.mjs` 9; `test/theme.mjs` |
| A11 | Partial restore/purge responses still forget/remember successful ids, refresh, and keep the partial-failure notice. | `test/verify.mjs` 12b |
| A12 | A paused purge blocks a concurrent restore; the restore then reports `entry-not-found`, files stay gone, and the tombstone remains. | `test/host.mjs` Z4 |
| A13 | A stale Host running `pruneStale()` merges another Host's new tombstone instead of overwriting it. | `test/host.mjs` Z3 |

## Rollback

Reverting this change to 1.6.1 leaves `purgedSessionIds` in the state file; the
older Host/client normalize it away. The extra `removedSessionIds` response
field is additive. No session files are removed beyond the existing trash
behaviour.
