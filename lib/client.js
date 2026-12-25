/**
 * Browser half of `@adamcjm/dsh-enhancer`.
 *
 * WHAT IT DOES
 * ------------
 * Quality-of-life additions to the shipped workspace menus:
 *
 *   1. Every Workspace row's own "…" menu gains **Open folder**, which asks the
 *      Host to reveal that workspace's directory in Finder / Explorer / the
 *      platform's file manager.
 *   2. The same menu gains **Hide workspace**; while the hidden rows are shown
 *      again, the entry reads **Unhide workspace**.
 *   3. The sidebar **View options** menu gains a **Show hidden workspaces**
 *      switch that reveals every hidden workspace so it can be restored.
 *
 * Display only: nothing is archived, deleted, renamed or written into the
 * workspace registry, session logs or archive sets. Opening a folder is a
 * read-only side effect on the user's desktop.
 *
 * PERSISTENCE AND SYNC
 * --------------------
 * Hidden ids and the switch live on the Host in
 * `$DSH_HOME/storages/dsh-enhancer.json` (lib/index.js). The browser
 * keeps no copy: at boot the state is fetched once and then kept current by an
 * SSE stream (`/dsh-enhancer/stream`), so a change made in Desktop
 * reaches an open Web page (and other tabs/browsers sharing the same Host)
 * without a refresh — the same push model as the shipped `workspace/follow`
 * stream. Local mutations travel as increments, so two clients hiding
 * different workspaces cannot overwrite each other. On first start the Host
 * adopts the previous package's `workspace-visibility.json` once, so upgrading
 * keeps every hidden workspace.
 *
 * WHY THERE IS NO SLOT
 * --------------------
 * In DSH 0.3.0-rc.2 the shipped sidebar (`@deepseek-ai/dsh-client-ui-workspace`)
 * exposes slots for *Session* row menus and *Session* row buttons, but the
 * Workspace row menu (`ProjectRowItem`'s `workspaceMenuItems`) and the View
 * options menu (`ViewOptionsMenu`) are hardcoded arrays with no slot. So the
 * entries are appended to those menus as DOM, exactly where the user asked for
 * them. The entries clone the shipped menu item's own classes, so a restyle
 * keeps them native-looking; nothing hardcodes a hashed CSS-module name.
 *
 * The *hiding* itself does not touch the DOM: the plugin wraps the
 * `workspaces.list` client model (`getSnapshot`/`subscribe`, the same seam the
 * shipped sidebar reads lazily) and projects a filtered snapshot. That makes
 * the sidebar, its search results and the Hero workspace picker disappear the
 * workspace in one place, and it keeps working even if the menu DOM changes.
 *
 * THE "UNGROUPED" PITFALL
 * -----------------------
 * The shipped grouping builds one group per *visible* workspace and trails
 * every session that is not accounted by a visible workspace into an
 * "Ungrouped" bucket (`groupByWorkspace` in ui-workspace). Simply removing a
 * workspace from `items` would therefore spill all of its sessions into
 * "Ungrouped". The projection instead marks those sessions as archived
 * (view-only union into `archivedSessionIds`), so the shipped sidebar's own
 * archive visibility filter keeps them out — no Host archive write, no data
 * loss. Consequence: with the shipped **All conversations (show archived)**
 * view selected, those sessions would appear as archived rows under
 * "Ungrouped"; the default **Hide archived** view — and the Unhide action —
 * keeps the sidebar identical.
 *
 * FORMAT
 * ------
 * Plain `window.__ModuleLoader__.load` factory, no build step: edit, refresh
 * the page, done. Only `react` is taken from the platform module table.
 */

try {
  window.__ModuleLoader__.load({
  id: '@adamcjm/dsh-enhancer',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    /* ------------------------------------------------------------------ *
     * React from the platform module table (fall back to the page global). *
     * ------------------------------------------------------------------ */
    let React = null
    try { React = require('react') } catch (error) { /* dynamic half: global fallback */ }
    if (!React) React = globalThis.React
    if (!React) throw new Error('dsh-enhancer: React runtime unavailable')
    const h = React.createElement
    const useSyncExternalStore = typeof React.useSyncExternalStore === 'function'
      ? React.useSyncExternalStore
      : function fallbackUseSyncExternalStore(subscribe, getSnapshot) {
        // React < 18 fallback: re-render on every store notification.
        const value = React.useState(getSnapshot)[0]
        const force = React.useState(0)[1]
        React.useEffect(function () {
          let alive = true
          const off = subscribe(function () { if (alive) force(function (n) { return n + 1 }) })
          return function () { alive = false; if (typeof off === 'function') off() }
        }, [subscribe])
        return value
      }

    /* ------------------------------------------------------------------ *
     * Constants                                                          *
     * ------------------------------------------------------------------ */
    const NS = 'dsh-enhancer'
    /** Host HTTP surface owned by lib/index.js. */
    const API_PREFIX = '/dsh-enhancer'
    const STATE_URL = API_PREFIX + '/state'
    const MUTATE_URL = API_PREFIX + '/mutate'
    const OPEN_URL = API_PREFIX + '/open-workspace'
    const STREAM_URL = API_PREFIX + '/stream'
    /** 0.1.x kept the hidden set here; removed once, then never touched again. */
    const LEGACY_STORAGE_KEY = 'dsh-enhancer.state.v1'
    const STYLE_ID = 'dsh-enhancer/style'
    const MENU_FLAG = 'data-dsh-enh-item'
    const ROW_FLAG = 'data-dsh-enh-hidden-row'
    const INSTALL_MARK = Symbol.for('@adamcjm/dsh-enhancer/installed')
    /** Marks the `sessions.list` model wrapper so two instances never nest. */
    const TRASH_PROJECTION_MARK = Symbol.for('@adamcjm/dsh-enhancer/trash-projection')

    const WORKSPACE_ROW_SELECTOR = '[data-row-key^="workspace:"]'
    const SESSION_ROW_SELECTOR = '[data-row-key^="session:"]'
    const MENU_SELECTOR = '[role="menu"]'
    const MENU_ITEM_SELECTOR = '[role="menuitem"]'
    const MENU_VIEWPORT_SELECTOR = '[class*="viewport"]'
    /** Active multi-select workspace row marker. */
    const WS_ACTIVE_ATTR = 'data-dsh-enh-multi-active'
    /** Selected session row marker. */
    const SELECTED_ATTR = 'data-dsh-enh-selected'

    /** How long a row/button click may arm the next opened menu. */
    const ARM_TTL_MS = 2500

    /** Shipped copy used to recognise which menu just opened (zh + en). */
    const SHIPPED_TEXT = {
      // DSH 0.4.0-alpha.1 renamed the workspace menu action from "Rename" to "Edit workspace…".
      rename: ['重命名', 'Rename', '编辑工作区', 'Edit workspace'],
      deleteWorkspace: ['删除工作区', 'Delete workspace'],
      groupBy: ['分组方式', 'Group by'],
      viewOptionsAria: ['视图选项', 'View options'],
    }

    const EYE_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><path d="M8 3.5c-2.9 0-5.3 2.1-6.3 4.5 1 2.4 3.4 4.5 6.3 4.5s5.3-2.1 6.3-4.5C13.3 5.6 10.9 3.5 8 3.5Z"/><circle cx="8" cy="8" r="1.9"/><path d="M2.5 13.5 13.5 2.5"/></svg>'
    const CHECK_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.6"><path d="m3.5 8.5 3 3 6-7"/></svg>'
    const FOLDER_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><path d="M1.8 4.2c0-.6.5-1.1 1.1-1.1h2.9l1.3 1.4h5.9c.6 0 1.1.5 1.1 1.1v5.8c0 .6-.5 1.1-1.1 1.1H2.9c-.6 0-1.1-.5-1.1-1.1V4.2Z"/><path d="M1.8 6.2h12.4"/></svg>'
    const SELECT_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.2"/><path d="m5 8.3 2.1 2.1 3.9-4.6"/></svg>'
    const CANCEL_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.3"><path d="m4 4 8 8M12 4l-8 8"/></svg>'
    const ARCHIVE_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><rect x="2" y="2.8" width="12" height="3" rx=".8"/><path d="M3.2 5.8v6.4c0 .6.4 1 1 1h7.6c.6 0 1-.4 1-1V5.8M6.3 8.6h3.4"/></svg>'
    /** Workspace status glyphs: shape (not only colour) distinguishes each state. */
    const WORKSPACE_STATUS_SVG = {
      spinner: '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true" focusable="false"><path d="M9.81 3.8A4.4 4.4 0 1 1 6 1.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
      exclamation: '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true" focusable="false" stroke="currentColor" stroke-width="1.2"><circle cx="6" cy="6" r="4.6"/><path d="M6 3.3v3.3" stroke-width="1.5" stroke-linecap="round"/><circle cx="6" cy="8.45" r=".75" fill="currentColor" stroke="none"/></svg>',
      cross: '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true" focusable="false" stroke="currentColor" stroke-width="1.2"><circle cx="6" cy="6" r="4.6"/><path d="m4.25 4.25 3.5 3.5m0-3.5-3.5 3.5" stroke-linecap="round"/></svg>',
      check: '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true" focusable="false" stroke="currentColor" stroke-width="1.2"><circle cx="6" cy="6" r="4.6"/><path d="m3.7 6.15 1.6 1.6 3-3.35" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    }

    /* ------------------------------------------------------------------ *
     * Dictionaries                                                        *
     * ------------------------------------------------------------------ */
    const zh = {
      'menu.openFolder': '打开文件夹',
      'menu.openFolderMissing': '目录不存在',
      'menu.openFolderFailed': '打开失败',
      'menu.trash': '移到回收站',
      'menu.hide': '隐藏工作区',
      'menu.unhide': '取消隐藏工作区',
      'menu.select': '多选会话',
      'menu.bulkDelete': '删除所选({n})会话',
      'menu.cancelSelect': '取消多选会话',
      'menu.selectAllInWorkspace': '全选本工作区',
      'menu.selectArchived': '只选已归档',
      'selection.badge': '多选模式',
      'selection.selectSession': '选择「{name}」',
      'selection.shiftHint': '按住 Shift 点击可连选',
      'viewOptions.showHidden': '显示隐藏工作区',
      'viewOptions.showHiddenCount': '显示隐藏工作区 ({n})',
      'trash.tab': '回收站',
      'trash.open': '回收站',
      'trash.title': '回收站',
      'trash.hint': '删除的会话先放在这里，可在保留期内恢复。',
      'trash.noticeHidden': '会话已恢复。如果侧栏里还没有出现，请刷新页面（Cmd+R）。',
      'trash.empty': '回收站是空的。',
      'trash.loading': '正在加载…',
      'trash.refresh': '刷新',
      'trash.selectAll': '全选',
      'trash.restore': '恢复',
      'trash.restoreCount': '恢复 ({n})',
      'trash.purge': '永久删除',
      'trash.purgeCount': '永久删除 ({n})',
      'trash.emptyTrash': '清空回收站 ({n})',
      'trash.workspace': '工作区：{name}',
      'trash.childrenCount': '含 {n} 个子会话',
      'trash.daysLeft': '还剩 {n} 天',
      'trash.expiringSoon': '即将自动删除',
      'retention.label': '回收站保留期',
      'retention.unit': '天',
      'retention.save': '保存',
      'retention.saving': '保存中…',
      'retention.hint': '移入回收站超过 {days} 天的项目会自动彻底删除，之后不再保留。',
      'retention.dirty': '保存后生效',
      'retention.invalid': '请输入大于 0 的整数天数。',
      'diagnostics.title': '兼容性诊断（已验证目标 DSH 0.4.0-alpha.1）',
      'diagnostics.hint': '以下功能或注入点未在当前 DSH 中命中，其余功能继续运行：',
      'wsStatus.group': '工作区状态',
      'wsStatus.waitingTitle': '等待你处理：{n} 个会话（审批 {approval}、计划确认 {planReview}、回答 {question}）',
      'wsStatus.running': '运行中：{n} 个会话',
      'wsStatus.failedUnread': '失败未读：{n} 个会话',
      'wsStatus.successUnread': '成功未读：{n} 个会话',
      'common.untitled': '未命名会话',
      'common.noWorkspace': '无工作区',
      'common.cancel': '取消',
      'common.close': '关闭',
      'dialog.trashTitle': '移到回收站',
      'dialog.trashBody': '将「{name}」移到回收站？会话不会立即删除，可在「设置 → 插件 → 回收站」里恢复；超过 {days} 天会自动彻底删除。',
      'dialog.workspace': '所属工作区：{name}',
      'dialog.childrenAsk': '这个会话有 {n} 个子会话。要一起删掉吗？只删父会话会让子会话变成孤儿。',
      'dialog.trashOnlyParent': '只删当前会话',
      'dialog.trashWithChildren': '连同 {n} 个子会话',
      'dialog.trashConfirm': '移到回收站',
      'dialog.inspecting': '正在检查会话…',
      'dialog.running': '「{name}」正在运行，无法删除。请先停止它。',
      'dialog.trashFailedHint': '无法删除这个会话，请稍后重试。',
      'dialog.purgeTitle': '永久删除',
      'dialog.purgeBody': '永久删除选中的 {n} 个会话？会话会从回收站彻底移除，无法恢复。',
      'dialog.purgeConfirm': '永久删除',
      'dialog.emptyTitle': '清空回收站',
      'dialog.emptyBody': '清空全部 {n} 项？这会永久删除回收站里的所有会话，无法恢复。',
      'dialog.emptyConfirm': '清空',
      'dialog.batchTitle': '删除所选会话',
      'dialog.batchBody': '将选中的 {n} 个会话移到回收站？会话不会立即删除，可在「设置 → 插件 → 回收站」里恢复；超过 {days} 天会自动彻底删除。',
      'dialog.batchChildrenAsk': '其中 {n} 个所选会话有子会话。只删所选会让未选中的子会话变成孤儿；也可连同子会话一起删除。',
      'dialog.batchOnlySelected': '仅删除所选 {n} 个会话',
      'dialog.batchWithChildren': '连同子会话一起删除',
      'dialog.batchConfirm': '移到回收站',
      'dialog.batchBack': '返回选择',
      'dialog.batchBlocked': '以下会话现在不能删除，请关闭后取消勾选或先停止运行：',
      'dialog.batchChildRunning': '子会话「{name}」正在运行，无法连同删除',
      'dialog.batchPartial': '已删除 {succeeded} 个所选会话，{failed} 个失败；失败的会话仍保持选中，可关闭后重试。',
      'time.justNow': '刚刚',
      'time.minutesAgo': '{n} 分钟前',
      'time.hoursAgo': '{n} 小时前',
      'time.daysAgo': '{n} 天前',
      'error.session-running': '会话正在运行，无法删除',
      'error.child-running': '有子会话正在运行，无法删除',
      'error.session-not-found': '会话不存在',
      'error.session-file-not-found': '找不到会话文件',
      'error.entry-not-found': '回收站条目不存在',
      'error.target-exists': '原位置已有同名会话',
      'error.restore-partial': '部分条目恢复失败',
      'error.purge-partial': '部分条目删除失败',
      'error.fetch-unavailable': '网络请求不可用',
      'error.request-failed': '请求失败',
      'error.trash-failed': '移到回收站失败',
      'error.trash-busy': '另一个回收站操作正在进行，请稍后重试',
      'error.restore-failed': '恢复失败',
      'error.purge-failed': '删除失败',
      'error.inspect-failed': '检查会话失败',
      'error.retention-invalid': '请输入大于 0 的整数天数',
    }
    const en = {
      'menu.openFolder': 'Open folder',
      'menu.openFolderMissing': 'Folder no longer exists',
      'menu.openFolderFailed': 'Could not open',
      'menu.trash': 'Move to Trash',
      'menu.hide': 'Hide workspace',
      'menu.unhide': 'Unhide workspace',
      'menu.select': 'Select sessions',
      'menu.bulkDelete': 'Delete selected sessions ({n})',
      'menu.cancelSelect': 'Cancel selection',
      'menu.selectAllInWorkspace': 'Select all in this workspace',
      'menu.selectArchived': 'Select archived only',
      'selection.badge': 'Selecting',
      'selection.selectSession': 'Select "{name}"',
      'selection.shiftHint': 'Shift-click to select a range',
      'viewOptions.showHidden': 'Show hidden workspaces',
      'viewOptions.showHiddenCount': 'Show hidden workspaces ({n})',
      'trash.tab': 'Trash',
      'trash.open': 'Trash',
      'trash.title': 'Trash',
      'trash.hint': 'Deleted sessions wait here and can be restored within the retention period.',
      'trash.noticeHidden': 'Session restored. If it does not show up in the sidebar, reload the page.',
      'trash.empty': 'The trash is empty.',
      'trash.loading': 'Loading…',
      'trash.refresh': 'Refresh',
      'trash.selectAll': 'Select all',
      'trash.restore': 'Restore',
      'trash.restoreCount': 'Restore ({n})',
      'trash.purge': 'Delete permanently',
      'trash.purgeCount': 'Delete permanently ({n})',
      'trash.emptyTrash': 'Empty trash ({n})',
      'trash.workspace': 'Workspace: {name}',
      'trash.childrenCount': '{n} child sessions',
      'trash.daysLeft': '{n} days left',
      'trash.expiringSoon': 'Deleted automatically soon',
      'retention.label': 'Trash retention',
      'retention.unit': 'days',
      'retention.save': 'Save',
      'retention.saving': 'Saving…',
      'retention.hint': 'Items kept in the trash for more than {days} days are permanently deleted automatically and cannot be recovered.',
      'retention.dirty': 'Applies after saving',
      'retention.invalid': 'Enter a whole number of days greater than 0.',
      'diagnostics.title': 'Compatibility diagnostics (verified against DSH 0.4.0-alpha.1)',
      'diagnostics.hint': 'These features or injection points did not match this DSH; everything else keeps running:',
      'wsStatus.group': 'Workspace status',
      'wsStatus.waitingTitle': 'Needs your attention: {n} sessions (approval {approval}, plan review {planReview}, question {question})',
      'wsStatus.running': 'Running: {n} sessions',
      'wsStatus.failedUnread': 'Failed, unread: {n} sessions',
      'wsStatus.successUnread': 'Completed, unread: {n} sessions',
      'common.untitled': 'Untitled session',
      'common.noWorkspace': 'No workspace',
      'common.cancel': 'Cancel',
      'common.close': 'Close',
      'dialog.trashTitle': 'Move to Trash',
      'dialog.trashBody': 'Move "{name}" to the trash? Nothing is deleted yet; restore it from Settings → Plugins → Trash. After {days} days it is permanently deleted automatically.',
      'dialog.workspace': 'Workspace: {name}',
      'dialog.childrenAsk': 'This session has {n} child sessions. Delete them too? Keeping only the parent leaves them orphaned.',
      'dialog.trashOnlyParent': 'Delete only this session',
      'dialog.trashWithChildren': 'Delete with {n} child sessions',
      'dialog.trashConfirm': 'Move to Trash',
      'dialog.inspecting': 'Inspecting the session…',
      'dialog.running': '"{name}" is running and cannot be deleted. Stop it first.',
      'dialog.trashFailedHint': 'This session could not be deleted. Try again later.',
      'dialog.purgeTitle': 'Delete permanently',
      'dialog.purgeBody': 'Permanently delete the selected {n} sessions? They leave the trash and cannot be recovered.',
      'dialog.purgeConfirm': 'Delete permanently',
      'dialog.emptyTitle': 'Empty trash',
      'dialog.emptyBody': 'Empty all {n} entries? Every session in the trash is deleted permanently and cannot be recovered.',
      'dialog.emptyConfirm': 'Empty',
      'dialog.batchTitle': 'Delete selected sessions',
      'dialog.batchBody': 'Move the {n} selected sessions to the trash? Nothing is deleted yet; restore them from Settings → Plugins → Trash. After {days} days they are permanently deleted automatically.',
      'dialog.batchChildrenAsk': '{n} of the selected sessions have child sessions. Deleting only the selected sessions leaves unselected children orphaned; you can also delete their children together.',
      'dialog.batchOnlySelected': 'Delete only the {n} selected sessions',
      'dialog.batchWithChildren': 'Delete with child sessions',
      'dialog.batchConfirm': 'Move to Trash',
      'dialog.batchBack': 'Back to selection',
      'dialog.batchBlocked': 'These sessions cannot be deleted right now. Close this dialog, deselect them, or stop them first:',
      'dialog.batchChildRunning': 'Child session "{name}" is running and cannot be deleted together with its parent',
      'dialog.batchPartial': 'Deleted {succeeded} selected sessions; {failed} failed and remain selected. Close this dialog to retry.',
      'time.justNow': 'just now',
      'time.minutesAgo': '{n} minutes ago',
      'time.hoursAgo': '{n} hours ago',
      'time.daysAgo': '{n} days ago',
      'error.session-running': 'The session is running and cannot be deleted',
      'error.child-running': 'A child session is running and cannot be deleted',
      'error.session-not-found': 'Session not found',
      'error.session-file-not-found': 'Session files not found',
      'error.entry-not-found': 'Trash entry not found',
      'error.target-exists': 'A session already occupies the original path',
      'error.restore-partial': 'Some entries could not be restored',
      'error.purge-partial': 'Some entries could not be deleted',
      'error.fetch-unavailable': 'Network access is unavailable',
      'error.request-failed': 'Request failed',
      'error.trash-failed': 'Could not move the session to the trash',
      'error.trash-busy': 'Another trash operation is in progress. Try again shortly',
      'error.restore-failed': 'Restore failed',
      'error.purge-failed': 'Delete failed',
      'error.inspect-failed': 'Could not inspect the session',
      'error.retention-invalid': 'Enter a whole number of days greater than 0',
    }

    /** Bind a namespace translator and fill `{name}` placeholders. */
    function makeT(bind) {
      return function t(key, vars) {
        let text = ''
        try { text = bind(key) } catch (error) { text = key }
        if (typeof text !== 'string' || text === '') text = key
        if (vars === undefined) return text
        return text.replace(/\{(\w+)\}/g, function (_, name) {
          return vars[name] === undefined ? '' : String(vars[name])
        })
      }
    }

    /**
     * Label for the View options entry. The current hidden count travels in
     * parentheses so the switch also tells you how many rows it would reveal.
     */
    function showHiddenLabelText(t, count) {
      const n = typeof count === 'number' && count > 0 ? count : 0
      return t('viewOptions.showHiddenCount', { n: n })
    }

    /* ------------------------------------------------------------------ *
     * Pure helpers (also exported as `__test` for test/verify.mjs)        *
     * ------------------------------------------------------------------ */
    function asId(value) {
      return typeof value === 'string' && value.length > 0 ? value : null
    }

    /**
     * Normalize one Host state payload. The Host is the only source of truth;
     * anything malformed degrades to "nothing hidden" instead of throwing.
     */
    function normalizeIdArray(value) {
      const out = []
      const seen = new Set()
      if (!Array.isArray(value)) return out
      for (const entry of value) {
        const id = asId(entry)
        if (id === null || seen.has(id)) continue
        seen.add(id)
        out.push(id)
      }
      return out
    }

    /** Trash retention is configured in whole days; mirrors lib/index.js. */
    const DEFAULT_RETENTION_DAYS = 30
    const MAX_RETENTION_DAYS = 36500
    const DAY_MS = 24 * 60 * 60 * 1000
    function normalizeRetentionDays(value) {
      return Number.isInteger(value) && value >= 1 && value <= MAX_RETENTION_DAYS
        ? value
        : DEFAULT_RETENTION_DAYS
    }

    /**
     * Whole days left before one trash entry is auto-purged. Rounded up so a
     * just-deleted entry with 30 days shows "30 days left", not 29. Returns
     * `null` for a manifest without a readable `deletedAt`.
     */
    function retentionRemainingDays(deletedAt, days, nowMs) {
      const deleted = Date.parse(String(deletedAt))
      if (!Number.isFinite(deleted)) return null
      const now = typeof nowMs === 'number' ? nowMs : Date.now()
      const span = normalizeRetentionDays(days) * DAY_MS
      return Math.max(0, Math.ceil((deleted + span - now) / DAY_MS))
    }

    /** Only these pending kinds are visible in DSH's own session status. */
    function pendingKindOf(pendingInteraction) {
      const kind = pendingInteraction !== null && typeof pendingInteraction === 'object'
        ? pendingInteraction.kind
        : (typeof pendingInteraction === 'string' ? pendingInteraction : undefined)
      return kind === 'approval' || kind === 'plan-review' || kind === 'question' ? kind : null
    }

    function emptyWorkspaceCounts() {
      return { waiting: 0, approval: 0, planReview: 0, question: 0, running: 0, failedUnread: 0, successUnread: 0 }
    }

    /**
     * Aggregate one workspace's main sessions into disjoint status buckets
     * (except that running / waiting / unread may coexist on one session, just
     * like DSH's own row can show several dots). Pure and host-independent.
     */
    function summarizeWorkspaceStatus(ids, statuses, isEligible) {
      const counts = emptyWorkspaceCounts()
      if (!Array.isArray(ids) || statuses === null || statuses === undefined
        || typeof statuses.get !== 'function' || typeof isEligible !== 'function') return counts
      const seen = new Set()
      for (const value of ids) {
        if (typeof value !== 'string' || value === '' || seen.has(value)) continue
        seen.add(value)
        let eligible = false
        try { eligible = isEligible(value) === true } catch (error) { eligible = false }
        if (!eligible) continue
        let status
        try { status = statuses.get(value) } catch (error) { status = null }
        if (status === null || status === undefined || typeof status !== 'object') continue
        if (status.running === true) counts.running += 1
        const kind = pendingKindOf(status.pendingInteraction)
        if (kind !== null) {
          counts.waiting += 1
          if (kind === 'approval') counts.approval += 1
          else if (kind === 'plan-review') counts.planReview += 1
          else counts.question += 1
        }
        if (status.completionUnread === true) {
          if (status.completionFailed === true) counts.failedUnread += 1
          else counts.successUnread += 1
        }
      }
      return counts
    }

    function normalizeRemoteState(input) {
      const object = (input !== null && typeof input === 'object' && !Array.isArray(input)) ? input : {}
      return {
        hidden: normalizeIdArray(object.hidden),
        purgedSessionIds: normalizeIdArray(object.purgedSessionIds),
        showHidden: object.showHidden === true,
        legacyCleanupDone: object.legacyCleanupDone === true,
        trashRetentionDays: normalizeRetentionDays(object.trashRetentionDays),
      }
    }

    /** Include `extra` ids in a view-only archived list, order-stable. */
    function mergeArchived(base, extra) {
      const list = Array.isArray(base) ? base : []
      if (extra === null || extra.length === 0) return list
      const seen = new Set(list)
      let changed = false
      const out = list.slice()
      for (const id of extra) {
        if (typeof id !== 'string' || seen.has(id)) continue
        seen.add(id)
        out.push(id)
        changed = true
      }
      return changed ? out : list
    }

    /**
     * Project the client Workspace snapshot for the sidebar.
     *
     * - `items` loses the hidden workspaces;
     * - the sessions those workspaces account become view-only archived ids,
     *   so the shipped grouping cannot trail them into "Ungrouped";
     * - pins owned by them are dropped (the Host keeps pin and archive sets
     *   mutually exclusive, and these sessions are view-archived here).
     *
     * Returns the untouched snapshot object when nothing is hidden, keeping
     * `useSyncExternalStore` referentially stable.
     */
    function filterProjection(raw, hidden) {
      if (raw === null || typeof raw !== 'object') return raw
      const items = Array.isArray(raw.items) ? raw.items : []
      let hiddenCount = 0
      const hiddenSessionIds = []
      const hiddenSessionSet = new Set()
      for (const item of items) {
        if (item === null || typeof item !== 'object') continue
        if (!hidden.has(item.workspaceId)) continue
        hiddenCount += 1
        if (Array.isArray(item.sessionIds)) {
          for (const sessionId of item.sessionIds) {
            if (typeof sessionId !== 'string' || hiddenSessionSet.has(sessionId)) continue
            hiddenSessionSet.add(sessionId)
            hiddenSessionIds.push(sessionId)
          }
        }
      }
      if (hiddenCount === 0) return raw

      const base = Array.isArray(raw.archivedSessionIds) ? raw.archivedSessionIds : []
      const archivedSessionIds = mergeArchived(base, hiddenSessionIds)
      let pinnedSessionIds = raw.pinnedSessionIds
      if (Array.isArray(pinnedSessionIds)) {
        const kept = pinnedSessionIds.filter(function (id) { return !hiddenSessionSet.has(id) })
        if (kept.length !== pinnedSessionIds.length) pinnedSessionIds = kept
      }
      return {
        ...raw,
        items: items.filter(function (item) {
          return item !== null && typeof item === 'object' && !hidden.has(item.workspaceId)
        }),
        archivedSessionIds: archivedSessionIds,
        pinnedSessionIds: pinnedSessionIds,
      }
    }

    /** Which shipped menu is this? Answers by visible copy, so it is i18n-safe. */
    function menuKindFromText(text) {
      const value = typeof text === 'string' ? text : ''
      const hasAny = function (list) {
        return list.some(function (needle) { return value.includes(needle) })
      }
      if (hasAny(SHIPPED_TEXT.groupBy)) return 'viewOptions'
      if (hasAny(SHIPPED_TEXT.rename) && hasAny(SHIPPED_TEXT.deleteWorkspace)) return 'workspace'
      return null
    }

    /** True when a clicked element sits on the shipped View options trigger. */
    function isViewOptionsTrigger(target) {
      if (target === null || target === undefined || typeof target.closest !== 'function') return false
      const button = target.closest('button[aria-label]')
      if (button === null) return false
      const label = typeof button.getAttribute === 'function' ? button.getAttribute('aria-label') : null
      if (typeof label !== 'string') return false
      const value = label.trim()
      return SHIPPED_TEXT.viewOptionsAria.some(function (needle) { return value.includes(needle) })
    }

    /** Workspace id carried by the row that contains `target`, or null. */
    function workspaceIdFromTarget(target) {
      if (target === null || target === undefined || typeof target.closest !== 'function') return null
      const row = target.closest(WORKSPACE_ROW_SELECTOR)
      if (row === null || typeof row.getAttribute !== 'function') return null
      const key = row.getAttribute('data-row-key')
      if (typeof key !== 'string' || !key.startsWith('workspace:')) return null
      return asId(key.slice('workspace:'.length))
    }

    /* ------------------------------------------------------------------ *
     * View state store                                                    *
     * ------------------------------------------------------------------ */
    /**
     * The plugin's in-memory view state. NOTHING is persisted in the browser:
     * the Host state file is the single authority (see `installSync`), exactly
     * like the shipped Workspace registry.
     *
     * Local mutations update the projection immediately (optimistic UI) and are
     * forwarded to the Host through the registered mutation sink.
     */
    function createStore(options) {
      const opts = options === undefined ? {} : options
      let hidden = new Set()
      let purged = new Set()
      let showHidden = false
      let legacyCleanupDone = false
      let trashRetentionDays = DEFAULT_RETENTION_DAYS
      let ready = false
      let version = 0
      let snapshot = null
      let sink = null
      const listeners = new Set()

      /** One stable object per version: React's useSyncExternalStore needs it. */
      function makeSnapshot() {
        return {
          hidden: hidden,
          purged: purged,
          showHidden: showHidden,
          legacyCleanupDone: legacyCleanupDone,
          trashRetentionDays: trashRetentionDays,
          ready: ready,
          version: version,
        }
      }
      snapshot = makeSnapshot()

      function notify() {
        version += 1
        snapshot = makeSnapshot()
        for (const listener of Array.from(listeners)) {
          try { listener() } catch (error) { /* a subscriber must not break the rest */ }
        }
      }

      function emit(mutation) {
        if (sink === null) return
        try { sink(mutation) } catch (error) { /* the sync bridge reports its own failures */ }
      }

      const store = {
        getState: function () { return snapshot },
        getVersion: function () { return version },
        subscribe: function (listener) {
          if (typeof listener !== 'function') return function () {}
          listeners.add(listener)
          return function () { listeners.delete(listener) }
        },
        isHidden: function (workspaceId) { return hidden.has(workspaceId) },
        hiddenCount: function () { return hidden.size },
        hiddenIds: function () { return Array.from(hidden) },
        isPurged: function (sessionId) { return purged.has(sessionId) },
        purgedIds: function () { return Array.from(purged) },
        /**
         * Durably remember permanently-deleted sessions so a ghost row still
         * held by a live Host registry never resurfaces under "Ungrouped".
         * The Host persists the same ids; the optimistic copy avoids a flash.
         */
        addPurged: function (sessionIds) {
          const ids = normalizeIdArray(sessionIds)
          const added = []
          for (const id of ids) {
            if (!purged.has(id)) { purged.add(id); added.push(id) }
          }
          if (added.length === 0) return false
          notify()
          emit({ type: 'addPurgedSessions', sessionIds: added })
          return true
        },
        removePurged: function (sessionIds) {
          const ids = normalizeIdArray(sessionIds)
          const removed = []
          for (const id of ids) {
            if (purged.delete(id)) removed.push(id)
          }
          if (removed.length === 0) return false
          notify()
          emit({ type: 'removePurgedSessions', sessionIds: removed })
          return true
        },
        /**
         * Apply the Host's authoritative state. Returns whether anything the UI
         * renders changed, so an echo of our own mutation does not repaint.
         */
        applyRemoteState: function (input) {
          const next = normalizeRemoteState(input)
          const nextHidden = new Set(next.hidden)
          const nextPurged = new Set(next.purgedSessionIds)
          let changed = ready !== true
          if (nextHidden.size !== hidden.size) {
            changed = true
          } else {
            for (const id of nextHidden) {
              if (!hidden.has(id)) { changed = true; break }
            }
          }
          if (nextPurged.size !== purged.size) {
            changed = true
          } else {
            for (const id of nextPurged) {
              if (!purged.has(id)) { changed = true; break }
            }
          }
          if (next.showHidden !== showHidden) changed = true
          if (next.legacyCleanupDone !== legacyCleanupDone) changed = true
          if (next.trashRetentionDays !== trashRetentionDays) changed = true
          legacyCleanupDone = next.legacyCleanupDone
          trashRetentionDays = next.trashRetentionDays
          hidden = nextHidden
          purged = nextPurged
          showHidden = next.showHidden
          ready = true
          if (changed) notify()
          return changed
        },
        /** Record the one-shot legacy cleanup locally (no repaint needed). */
        markLegacyCleanupDone: function () {
          legacyCleanupDone = true
        },
        /** Bridge the Host mutation channel; returns a deregister function. */
        setMutationSink: function (fn) {
          sink = typeof fn === 'function' ? fn : null
          return function () { if (sink === fn) sink = null }
        },
        setHidden: function (workspaceId, next) {
          const id = asId(workspaceId)
          if (id === null) return false
          const already = hidden.has(id)
          let switchCleared = false
          if (next === true) {
            // Hiding always takes effect immediately: leaving the "show hidden"
            // switch on would keep the just-hidden row on screen.
            if (already && showHidden !== true) return false
            hidden.add(id)
            if (showHidden === true) {
              showHidden = false
              switchCleared = true
            }
          } else {
            if (!already) return false
            hidden.delete(id)
            // Nothing left to reveal: drop the switch back to its default.
            if (hidden.size === 0 && showHidden === true) {
              showHidden = false
              switchCleared = true
            }
          }
          notify()
          emit({ type: 'setHidden', workspaceId: id, value: next === true })
          // The Host must learn about the implicit switch reset too, otherwise
          // its state (and every other client) would keep it on.
          if (switchCleared) emit({ type: 'setShowHidden', value: false })
          return true
        },
        toggleHidden: function (workspaceId) {
          const id = asId(workspaceId)
          if (id === null) return false
          return store.setHidden(id, !hidden.has(id))
        },
        setShowHidden: function (next) {
          const value = next === true
          if (showHidden === value) return false
          showHidden = value
          notify()
          emit({ type: 'setShowHidden', value: value })
          return true
        },
        toggleShowHidden: function () { return store.setShowHidden(!(showHidden === true)) },
        /** Drop ids whose workspace no longer exists (called on a ready snapshot). */
        prune: function (validIds) {
          const valid = validIds instanceof Set ? validIds : new Set(Array.isArray(validIds) ? validIds : [])
          let changed = false
          for (const id of Array.from(hidden)) {
            if (valid.has(id)) continue
            hidden.delete(id)
            changed = true
            emit({ type: 'setHidden', workspaceId: id, value: false })
          }
          if (changed) notify()
          return changed
        },
        dispose: function () {
          listeners.clear()
          sink = null
        },
      }
      return store
    }

    /**
     * Ephemeral multi-select state for ONE workspace at a time.
     *
     * Nothing here touches the Host or localStorage: a reload leaves the mode,
     * and selecting in another Workspace stays locked until this one exits.
     * A session belongs to the selection only by id, never by a DOM node.
     */
    function createSelectionStore() {
      let workspaceId = null
      let selected = new Set()
      /** Last plain-clicked session: the anchor for Shift-click range selection. */
      let anchor = null
      let version = 0
      let snapshot = { workspaceId: null, selected: new Set(), count: 0, version: 0 }
      const listeners = new Set()

      function publish() {
        version += 1
        snapshot = {
          workspaceId: workspaceId,
          selected: new Set(selected),
          count: selected.size,
          version: version,
        }
        for (const listener of Array.from(listeners)) {
          try { listener() } catch (error) { /* a subscriber must not break the rest */ }
        }
      }

      return {
        getSnapshot: function () { return snapshot },
        subscribe: function (listener) {
          if (typeof listener !== 'function') return function () {}
          listeners.add(listener)
          return function () { listeners.delete(listener) }
        },
        activeWorkspaceId: function () { return workspaceId },
        isActive: function () { return workspaceId !== null },
        count: function () { return selected.size },
        has: function (sessionId) { return typeof sessionId === 'string' && selected.has(sessionId) },
        selectedIds: function () { return Array.from(selected) },
        anchorId: function () { return anchor },
        /** Enter multi-select for a workspace; refused while another one is active. */
        enter: function (nextWorkspaceId) {
          const id = asId(nextWorkspaceId)
          if (id === null || workspaceId !== null) return false
          workspaceId = id
          selected = new Set()
          anchor = null
          publish()
          return true
        },
        exit: function () {
          if (workspaceId === null && selected.size === 0) return false
          workspaceId = null
          selected = new Set()
          anchor = null
          publish()
          return true
        },
        toggle: function (sessionId) {
          const id = asId(sessionId)
          if (workspaceId === null || id === null) return false
          if (selected.has(id)) selected.delete(id)
          else selected.add(id)
          anchor = id
          publish()
          return selected.has(id)
        },
        /**
         * Shift-click range select: add every id between the anchor and this
         * one in the caller's visual row order. The anchor stays put so later
         * Shift-clicks adjust the range from the same origin. Without a usable
         * anchor this behaves like a plain click.
         */
        selectRangeTo: function (sessionId, orderedIds) {
          const id = asId(sessionId)
          if (workspaceId === null || id === null || !Array.isArray(orderedIds)) return false
          const targetIndex = orderedIds.indexOf(id)
          if (targetIndex < 0) return false
          const anchorIndex = anchor === null ? -1 : orderedIds.indexOf(anchor)
          if (anchorIndex < 0) {
            if (!selected.has(id)) selected.add(id)
            anchor = id
            publish()
            return true
          }
          const from = Math.min(anchorIndex, targetIndex)
          const to = Math.max(anchorIndex, targetIndex)
          let changed = false
          for (let index = from; index <= to; index += 1) {
            const value = asId(orderedIds[index])
            if (value === null || selected.has(value)) continue
            selected.add(value)
            changed = true
          }
          if (changed) publish()
          return changed
        },
        /**
         * Replace the whole selection with a preset (select all / archived
         * only). Callers pass ids already filtered to the active workspace.
         */
        replaceIds: function (sessionIds) {
          if (workspaceId === null || !Array.isArray(sessionIds)) return false
          const next = new Set()
          for (const value of sessionIds) {
            const id = asId(value)
            if (id !== null) next.add(id)
          }
          let changed = next.size !== selected.size
          if (!changed) {
            for (const id of next) {
              if (!selected.has(id)) { changed = true; break }
            }
          }
          selected = next
          anchor = null
          if (changed) publish()
          return changed
        },
        /** Drop ids that were deleted (e.g. the successful part of a batch). */
        removeIds: function (sessionIds) {
          if (workspaceId === null || !Array.isArray(sessionIds)) return false
          let changed = false
          for (const value of sessionIds) {
            if (typeof value === 'string' && selected.delete(value)) {
              changed = true
              if (anchor === value) anchor = null
            }
          }
          if (changed) publish()
          return changed
        },
        dispose: function () { listeners.clear() },
      }
    }

    /* ------------------------------------------------------------------ *
     * Host bridge: one GET at boot, SSE afterwards, increments on change  *
     * ------------------------------------------------------------------ */
    /**
     * The browser keeps no copy of the state. At boot the authoritative state
     * is fetched once, then every change arrives through the SSE stream; local
     * mutations are sent as increments so two clients cannot overwrite each
     * other. This mirrors the shipped `workspace/follow` model.
     */
    function installSync(ctx, store, options) {
      const opts = options === undefined ? {} : options
      const warn = typeof opts.warn === 'function' ? opts.warn : function () {}
      const win = typeof window === 'undefined' ? null : window
      const fetchFn = (win !== null && typeof win.fetch === 'function')
        ? win.fetch.bind(win)
        : (typeof fetch === 'function' ? fetch : null)
      let disposed = false
      let source = null
      let retryTimer = null
      let queue = []
      let sending = false
      let booted = false

      if (fetchFn === null) {
        warn('fetch 不可用，隐藏状态无法同步 / fetch unavailable; state stays in memory')
        return function () {}
      }

      async function requestJson(url, init) {
        const response = await fetchFn(url, {
          credentials: 'same-origin',
          cache: 'no-store',
          ...(init === undefined ? {} : init),
        })
        if (!response || response.ok !== true) {
          throw new Error('HTTP ' + (response ? response.status : 'failure'))
        }
        return await response.json()
      }

      function scheduleRetry() {
        if (disposed || retryTimer !== null) return
        retryTimer = setTimeout(function () {
          retryTimer = null
          flush()
        }, 4000)
      }

      async function flush() {
        if (disposed || sending || queue.length === 0) return
        sending = true
        const batch = queue
        queue = []
        try {
          let latest = null
          for (const mutation of batch) {
            latest = await requestJson(MUTATE_URL, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(mutation),
            })
          }
          if (latest !== null) store.applyRemoteState(latest)
        } catch (error) {
          queue = batch.concat(queue)
          if (queue.length > 64) queue.splice(0, queue.length - 64)
          warn('同步到 Host 失败，稍后重试 / failed to sync to the Host: ' + String((error && error.message) || error))
          scheduleRetry()
        } finally {
          sending = false
        }
        if (!disposed && queue.length > 0) flush()
      }

      function enqueue(mutation) {
        if (disposed) return
        queue.push(mutation)
        if (queue.length > 64) queue.splice(0, queue.length - 64)
        flush()
      }

      function removeLegacyKey() {
        try {
          if (win !== null && win.localStorage !== undefined) {
            win.localStorage.removeItem(LEGACY_STORAGE_KEY)
          }
        } catch (error) { /* private mode / storage disabled */ }
      }

      function connectStream() {
        if (disposed) return
        const Ctor = (win !== null && typeof win.EventSource === 'function') ? win.EventSource : null
        if (Ctor === null) {
          warn('EventSource 不可用，多客户端同步暂停 / EventSource unavailable; live sync is off')
          return
        }
        try {
          source = new Ctor(STREAM_URL)
        } catch (error) {
          source = null
          return
        }
        source.onmessage = function (event) {
          if (disposed || typeof event.data !== 'string') return
          let state = null
          try { state = JSON.parse(event.data) } catch (error) { return }
          store.applyRemoteState(state)
        }
        source.onerror = function () { /* EventSource reconnects by itself */ }
      }

      async function bootstrap() {
        try {
          const state = await requestJson(STATE_URL)
          if (disposed) return
          // One-shot legacy cleanup, recorded on the Host so later starts skip
          // it entirely (the browser is not touched again afterwards).
          if (state !== null && typeof state === 'object' && state.legacyCleanupDone !== true) {
            removeLegacyKey()
            enqueue({ type: 'setLegacyCleanupDone', value: true })
          }
          store.applyRemoteState(state)
          booted = true
          connectStream()
        } catch (error) {
          if (disposed) return
          warn('无法读取 Host 状态，稍后重试 / cannot read the Host state: ' + String((error && error.message) || error))
          if (retryTimer === null) {
            retryTimer = setTimeout(function () {
              retryTimer = null
              if (!disposed && !booted) bootstrap()
            }, 5000)
          }
        }
      }

      const offSink = store.setMutationSink(enqueue)
      bootstrap()

      return function dispose() {
        disposed = true
        if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null }
        offSink()
        try { if (source !== null) source.close() } catch (error) { /* ignore */ }
      }
    }

    /* ------------------------------------------------------------------ *
     * Data layer: wrap the client Workspace model                        *
     * ------------------------------------------------------------------ */
    /**
     * Replace `getSnapshot`/`subscribe` on `workspaces.list` with a filtering
     * projection. The shipped sidebar calls both lazily on that same model
     * instance, so the whole browsing surface (rows, search, the Hero picker)
     * reads the projection. A disposer restores the original own-property shape.
     */
    function installWorkspaceProjection(ctx, store, options) {
      const opts = options === undefined ? {} : options
      const warn = typeof opts.warn === 'function' ? opts.warn : function () {}
      let service = null
      try { service = typeof ctx.get === 'function' ? ctx.get('workspaces') : null } catch (error) { service = null }
      const model = service !== null && service !== undefined ? service.list : null
      if (model === null || model === undefined
        || typeof model.getSnapshot !== 'function' || typeof model.subscribe !== 'function') {
        warn('workspaces.list 不可用，隐藏功能未启用 / workspaces.list unavailable; hide is disabled')
        return function () {}
      }
      if (model[INSTALL_MARK] === true) {
        warn('workspaces.list 已被其它插件包装，跳过 / workspaces.list is already wrapped; skipped')
        return function () {}
      }

      const originalGetSnapshot = model.getSnapshot
      const originalSubscribe = model.subscribe
      const ownGetSnapshot = Object.getOwnPropertyDescriptor(model, 'getSnapshot')
      const ownSubscribe = Object.getOwnPropertyDescriptor(model, 'subscribe')

      let cacheRaw = null
      let cacheVersion = -1
      let cacheOut = null
      let pruneScheduled = false

      function schedulePrune(raw) {
        // Only prune on a settled baseline; an empty loading snapshot must not
        // be mistaken for "every hidden workspace was deleted".
        // DSH 0.3 splits the snapshot into `phase` (arrival lifecycle) and
        // `state` (request state): a ready baseline is `{ phase: 'ready',
        // state: 'idle' }`, so `state === 'ready'` alone never matches there.
        if (raw === null || typeof raw !== 'object') return
        if (raw.phase !== 'ready' && raw.state !== 'ready') return
        if (pruneScheduled) return
        pruneScheduled = true
        const run = function () {
          pruneScheduled = false
          const current = raw
          if (current === null || typeof current !== 'object') return
          const valid = new Set()
          const items = Array.isArray(current.items) ? current.items : []
          for (const item of items) {
            if (item !== null && typeof item === 'object') valid.add(item.workspaceId)
          }
          store.prune(valid)
        }
        if (typeof setTimeout === 'function') setTimeout(run, 0)
        else run()
      }

      const wrappedGetSnapshot = function () {
        const raw = originalGetSnapshot.call(model)
        schedulePrune(raw)
        const state = store.getState()
        if (state.hidden.size === 0 || state.showHidden === true) {
          cacheRaw = raw
          cacheVersion = state.version
          cacheOut = raw
          return raw
        }
        if (cacheRaw === raw && cacheVersion === state.version) return cacheOut
        const out = filterProjection(raw, state.hidden)
        cacheRaw = raw
        cacheVersion = state.version
        cacheOut = out
        return out
      }

      const wrappedSubscribe = function (listener) {
        const offModel = originalSubscribe.call(model, listener)
        const offStore = store.subscribe(listener)
        return function () {
          if (typeof offModel === 'function') {
            try { offModel() } catch (error) { /* ignore */ }
          }
          offStore()
        }
      }

      try {
        model.getSnapshot = wrappedGetSnapshot
        model.subscribe = wrappedSubscribe
      } catch (error) {
        warn('包装 workspaces.list 失败：' + String(error) + ' / cannot wrap workspaces.list')
        return function () {}
      }
      if (model.getSnapshot !== wrappedGetSnapshot || model.subscribe !== wrappedSubscribe) {
        warn('workspaces.list 属性只读，隐藏功能未启用 / workspaces.list properties are read-only')
        return function () {}
      }
      try { Object.defineProperty(model, INSTALL_MARK, { value: true, configurable: true }) } catch (error) { /* marker optional */ }

      return function dispose() {
        try {
          if (model.getSnapshot === wrappedGetSnapshot) {
            if (ownGetSnapshot !== undefined) Object.defineProperty(model, 'getSnapshot', ownGetSnapshot)
            else delete model.getSnapshot
          }
          if (model.subscribe === wrappedSubscribe) {
            if (ownSubscribe !== undefined) Object.defineProperty(model, 'subscribe', ownSubscribe)
            else delete model.subscribe
          }
          if (model[INSTALL_MARK] === true) delete model[INSTALL_MARK]
        } catch (error) { /* best effort */ }
        cacheRaw = null
        cacheOut = null
      }
    }

    /* ------------------------------------------------------------------ *
     * DOM layer: menu entries, row marker, styles                         *
     * ------------------------------------------------------------------ */
    const CSS = `
.dsh-enh-menu-item{display:flex;align-items:center;gap:8px;width:100%;padding:6px 10px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font-size:13px;line-height:18px;text-align:left;cursor:pointer;font-family:inherit}
.dsh-enh-menu-item:hover{background:var(--dsw-alias-interactive-bg-hover)}
button.dsh-enh-menu-item-danger{color:var(--dsw-alias-state-error-primary)}
button.dsh-enh-menu-item-danger:hover{background:var(--dsw-alias-interactive-bg-hover-danger)}
.dsh-enh-menu-item-danger .dsh-enh-menu-danger-color{color:var(--dsw-alias-state-error-primary)}
.dsh-enh-menu-icon{display:inline-flex;flex:none;align-items:center;justify-content:center;width:16px;height:16px;color:var(--dsw-alias-menu-icon)}
.dsh-enh-menu-label{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[${ROW_FLAG}]{opacity:.55}
[${ROW_FLAG}] [class*="title"]{font-style:italic}
.dsh-enh-foot{display:inline-flex;align-items:center;justify-content:center;gap:4px;box-sizing:border-box;height:28px;min-width:28px;padding:0 6px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;cursor:pointer}
.dsh-enh-foot:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-enh-foot[aria-pressed="true"]{color:var(--dsw-alias-state-business-primary)}
.dsh-enh-foot svg{display:block;flex:none}
.dsh-enh-foot-count{font-variant-numeric:tabular-nums}
.dsh-enh-trash-panel{display:flex;flex-direction:column;gap:12px;padding:4px 0 24px;font-size:13px;color:var(--dsw-alias-label-primary)}
.dsh-enh-trash-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dsh-enh-trash-head-title{font-size:14px;font-weight:600}
.dsh-enh-trash-hint{flex:1;min-width:0;color:var(--dsw-alias-label-secondary);font-size:12px}
.dsh-enh-trash-actions{display:flex;align-items:center;gap:8px}
.dsh-enh-retention{flex:none;display:flex;flex-direction:column;gap:6px;padding-top:2px}
.dsh-enh-retention-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsh-enh-retention-label{display:inline-flex;align-items:center;gap:6px;font-weight:500;white-space:nowrap}
.dsh-enh-retention-input{box-sizing:border-box;width:72px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l3);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:26px}
.dsh-enh-retention-input:disabled{opacity:.55}
.dsh-enh-retention-unit{color:var(--dsw-alias-label-secondary);font-size:12px}
.dsh-enh-retention-hint{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5}
.dsh-enh-retention-dirty{color:var(--dsw-alias-state-warn-label);font-size:12px}
.dsh-enh-diagnostics{flex:none;margin-top:6px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.5}
.dsh-enh-diagnostics-title{font-weight:600;color:var(--dsw-alias-label-primary)}
.dsh-enh-diagnostics-list{margin:4px 0 0;padding-inline-start:16px;max-height:96px;overflow:auto;overflow-wrap:anywhere}
.dsh-enh-trash-row{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l3)}
.dsh-enh-trash-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-enh-trash-check{flex:none;width:15px;height:15px;accent-color:var(--dsw-alias-state-business-primary);cursor:pointer}
.dsh-enh-trash-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.dsh-enh-trash-name{font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-enh-trash-meta{display:flex;gap:10px;flex-wrap:wrap;color:var(--dsw-alias-label-secondary);font-size:12px}
.dsh-enh-trash-ws{display:inline-flex;align-items:center;gap:4px}
.dsh-enh-trash-empty{padding:28px 12px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:13px}
.dsh-enh-trash-list{display:flex;flex-direction:column;gap:6px;min-height:0}
.dsh-enh-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;box-sizing:border-box;height:28px;padding:0 12px;border:1px solid var(--dsw-alias-border-l3);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1;cursor:pointer}
.dsh-enh-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-enh-btn:disabled{opacity:.45;cursor:default}
.dsh-enh-btn[aria-disabled="true"]{opacity:.45;cursor:default}
.dsh-enh-btn-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
.dsh-enh-btn-primary:hover{background:var(--dsw-alias-button-primary-hover)}
.dsh-enh-btn-danger{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary)}
.dsh-enh-btn-danger:hover{background:var(--dsw-alias-interactive-bg-hover-danger)}
.dsh-enh-trash-foot{display:flex;justify-content:flex-end;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l2)}
.dsh-enh-notice{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 10px;padding:8px 6px 8px 10px;border-radius:8px;background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5}
.dsh-enh-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--dsw-alias-bg-mask-1);pointer-events:auto}
.dsh-enh-overlay-top{z-index:2147483002}
.dsh-enh-dialog{width:440px;max-width:100%;box-sizing:border-box;padding:20px;border-radius:12px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent);font-size:13px;line-height:1.6}
.dsh-enh-dialog-title{font-size:15px;font-weight:600;margin-bottom:10px}
.dsh-enh-dialog-body{color:var(--dsw-alias-label-secondary)}
.dsh-enh-dialog-body strong{color:var(--dsw-alias-label-primary);font-weight:600}
.dsh-enh-dialog-error{margin-top:10px;padding:8px 10px;border-radius:6px;border:1px solid var(--dsw-alias-state-error-primary);background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-label-primary);font-size:12px}
.dsh-enh-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:18px;flex-wrap:wrap}
.dsh-enh-dialog-note{margin-top:10px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dsh-enh-footer-button{position:relative;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:28px;height:28px;min-width:28px;padding:0;margin:0;align-self:center;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;cursor:pointer}
.dsh-enh-footer-button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-enh-footer-button[aria-pressed="true"]{color:var(--dsw-alias-state-business-primary)}
.dsh-enh-footer-badge{position:absolute;top:-1px;right:-3px;min-width:13px;height:13px;padding:0 3px;box-sizing:border-box;border-radius:7px;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);font-size:9px;line-height:13px;font-weight:600;text-align:center;font-variant-numeric:tabular-nums;pointer-events:none}
.dsh-enh-trash-modal{width:680px;max-width:calc(100vw - 48px);max-height:calc(100vh - 96px);display:flex;flex-direction:column}
.dsh-enh-trash-modal .dsh-enh-trash-panel{flex:1 1 auto;overflow:hidden;min-height:0}
.dsh-enh-trash-modal .dsh-enh-trash-list{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;min-height:0}
.dsh-enh-trash-modal .dsh-enh-trash-head,.dsh-enh-trash-modal .dsh-enh-trash-foot,.dsh-enh-trash-modal .dsh-enh-notice{flex:none}
.dsh-enh-dialog-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px}
.dsh-enh-icon-button{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font-size:16px;line-height:1}
.dsh-enh-icon-button:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
[data-dsh-enh-item] button:disabled{opacity:.45;cursor:default}
[data-dsh-enh-item] button:disabled:hover{background:transparent}
.dsh-enh-ws-badge{flex:none;display:inline-flex;align-items:center;height:18px;padding:0 6px;box-sizing:border-box;margin-inline-start:4px;border-radius:9px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font-size:11px;line-height:16px;font-weight:500;white-space:nowrap;pointer-events:none}
[${WS_ACTIVE_ATTR}]{background-color:var(--dsw-alias-interactive-bg-hover)}
.dsh-enh-row-check{flex:none;width:14px;height:14px;margin:0 8px 0 2px;padding:0;accent-color:var(--dsw-alias-state-business-primary);cursor:pointer}
[${SELECTED_ATTR}]{background-color:var(--dsw-alias-interactive-bg-hover)}
.dsh-enh-batch-list{margin:8px 0 0;padding-inline-start:18px;max-height:200px;overflow:auto;display:flex;flex-direction:column;gap:4px;overflow-wrap:anywhere}
.dsh-enh-batch-list li{line-height:1.5}
.dsh-enh-ws-status{display:inline-flex;flex:none;align-items:center;gap:3px;margin-inline-start:2px}
.dsh-enh-ws-status-badge{display:inline-flex;align-items:center;gap:3px;box-sizing:border-box;height:18px;padding:0 6px 0 4px;border-radius:9px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font-size:11px;line-height:18px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.dsh-enh-ws-status-badge[data-state="warning"]{background:var(--dsw-alias-state-warn-tertiary)}
.dsh-enh-ws-status-badge[data-state="error"]{background:var(--dsw-alias-interactive-bg-hover-danger)}
.dsh-enh-ws-status-badge[data-state="ongoing"]{background:var(--dsw-alias-state-business-tertiary)}
.dsh-enh-ws-status-badge[data-state="done"]{background:var(--dsw-alias-state-success-tertiary)}
.dsh-enh-ws-status-icon{display:inline-flex;flex:none;align-items:center;justify-content:center;width:12px;height:12px;color:var(--dsw-alias-label-secondary)}
.dsh-enh-ws-status-icon[data-state="warning"]{color:var(--dsw-alias-state-warn-primary)}
.dsh-enh-ws-status-icon[data-state="ongoing"]{color:var(--dsw-alias-state-business-primary);transform-origin:50% 50%;animation:dsh-enh-spin 1.2s linear infinite}
.dsh-enh-ws-status-icon[data-state="error"]{color:var(--dsw-alias-state-error-primary)}
.dsh-enh-ws-status-icon[data-state="done"]{color:var(--dsw-alias-state-success-primary)}
.dsh-enh-ws-status-icon svg{display:block;flex:none}
@keyframes dsh-enh-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
@media (prefers-reduced-motion: reduce){.dsh-enh-ws-status-icon[data-state="ongoing"]{animation:none}}
`

    const TRASH_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><path d="M2.8 4.2h10.4M6.3 2.5h3.4M4.2 4.2l.6 8.2c.05.6.55 1.1 1.15 1.1h4.1c.6 0 1.1-.5 1.15-1.1l.6-8.2"/><path d="M6.6 6.6v4.2M9.4 6.6v4.2"/></svg>'

    function installStyles(doc) {
      if (doc === null || doc === undefined || typeof doc.getElementById !== 'function' || typeof doc.createElement !== 'function') {
        return function () {}
      }
      if (doc.getElementById(STYLE_ID) !== null) return function () {}
      const style = doc.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS
      const parent = doc.head !== null && doc.head !== undefined ? doc.head : doc.documentElement
      if (parent !== null && parent !== undefined && typeof parent.appendChild === 'function') parent.appendChild(style)
      return function () {
        const existing = doc.getElementById(STYLE_ID)
        if (existing !== null && typeof existing.remove === 'function') existing.remove()
      }
    }

    /** Close the shipped menu the way its own keyboard handling does. */
    function closeShippedMenu(doc, win) {
      try {
        const target = (doc.activeElement !== null && doc.activeElement !== undefined)
          ? doc.activeElement
          : (doc.body !== null && doc.body !== undefined ? doc.body : doc.documentElement)
        if (target === null || target === undefined || typeof target.dispatchEvent !== 'function') return
        const KeyboardEventCtor = (win !== null && win !== undefined && typeof win.KeyboardEvent === 'function')
          ? win.KeyboardEvent
          : (typeof KeyboardEvent === 'function' ? KeyboardEvent : null)
        if (KeyboardEventCtor === null) return
        target.dispatchEvent(new KeyboardEventCtor('keydown', {
          key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
        }))
      } catch (error) { /* the menu closes on the next outside click anyway */ }
    }

    /** Copy one shipped menu item's wrapper + item classes. */
    function createMenuItem(doc, menu) {
      const sampleItem = menu.querySelector(MENU_ITEM_SELECTOR)
      const sampleWrap = sampleItem !== null && sampleItem.parentElement !== null ? sampleItem.parentElement : null
      const wrap = doc.createElement('div')
      if (sampleWrap !== null && typeof sampleWrap.className === 'string' && sampleWrap.className !== '') {
        wrap.className = sampleWrap.className
      }
      const button = doc.createElement('button')
      button.type = 'button'
      button.setAttribute('role', 'menuitem')
      button.className = (sampleItem !== null && typeof sampleItem.className === 'string' && sampleItem.className !== '')
        ? sampleItem.className
        : 'dsh-enh-menu-item'
      const icon = doc.createElement('span')
      icon.className = 'dsh-enh-menu-icon'
      if (sampleItem !== null) {
        const sampleIcon = sampleItem.querySelector('span')
        if (sampleIcon !== null && typeof sampleIcon.className === 'string' && sampleIcon.className !== '') {
          icon.className = sampleIcon.className
        }
      }
      const label = doc.createElement('span')
      label.className = 'dsh-enh-menu-label'
      if (sampleItem !== null) {
        const sampleLabel = sampleItem.querySelector('span:last-child')
        if (sampleLabel !== null && typeof sampleLabel.className === 'string' && sampleLabel.className !== '') {
          label.className = sampleLabel.className
        }
      }
      button.appendChild(icon)
      button.appendChild(label)
      wrap.appendChild(button)
      wrap.setAttribute(MENU_FLAG, '')
      return { wrap: wrap, button: button, icon: icon, label: label }
    }

    function setSvg(element, svg) {
      if (element === null || element === undefined) return
      if (typeof element.innerHTML === 'string') element.innerHTML = svg
    }

    /** Avoid replacing text nodes when the copy is already current. */
    function setText(element, text) {
      if (element === null || element === undefined) return
      if (element.textContent !== text) element.textContent = text
    }

    /**
     * Wire the two shipped menus plus the hidden-row marker.
     *
     * A click captures which row (or the View options trigger) armed the next
     * menu; a MutationObserver scans for the menu's portal and appends the
     * matching entries. Every entry clones the shipped item's classes. The
     * entries live outside the menu's React tree, so each one closes the menu
     * with the same Escape keydown a keyboard user sends.
     */
    function installDomBridge(doc, win, store, bindLocale, options) {
      const opts = options === undefined ? {} : options
      const warn = typeof opts.warn === 'function' ? opts.warn : function () {}
      if (doc === null || doc === undefined || typeof doc.addEventListener !== 'function'
        || typeof doc.querySelectorAll !== 'function' || doc.body === null || doc.body === undefined) {
        return function () {}
      }
      /** The selection store is owned by apply(); direct __test callers get one locally. */
      const selection = opts.selection !== undefined && opts.selection !== null
        ? opts.selection
        : createSelectionStore()
      const beginBulkDelete = typeof opts.beginBulkDelete === 'function' ? opts.beginBulkDelete : function () {}
      const getWorkspaceSessionIds = typeof opts.getWorkspaceSessionIds === 'function' ? opts.getWorkspaceSessionIds : null
      const getSessionInfo = typeof opts.getSessionInfo === 'function' ? opts.getSessionInfo : null
      const getSessionStatusSnapshot = typeof opts.getSessionStatusSnapshot === 'function' ? opts.getSessionStatusSnapshot : null
      const getArchivedSessionIds = typeof opts.getArchivedSessionIds === 'function' ? opts.getArchivedSessionIds : null
      /** Re-bind on every injection so a locale switch also changes the copies. */
      function translate() {
        return typeof bindLocale === 'function' ? makeT(bindLocale()) : makeT(function (key) { return key })
      }
      const fetchFn = (win !== null && win !== undefined && typeof win.fetch === 'function')
        ? win.fetch.bind(win)
        : (typeof fetch === 'function' ? fetch : null)
      let armed = null
      let scanScheduled = false
      let disposed = false
      let labelResetTimer = null
      const disposers = []

      function now() { return Date.now() }

      function arm(kind, workspaceId) {
        armed = { kind: kind, workspaceId: workspaceId === undefined ? null : workspaceId, until: now() + ARM_TTL_MS }
      }

      function onPointerDownCapture(event) {
        if (disposed) return
        const target = event !== null && event !== undefined ? event.target : null
        const viewOptions = isViewOptionsTrigger(target)
        if (viewOptions) { arm('viewOptions'); return }
        const workspaceId = workspaceIdFromTarget(target)
        if (workspaceId !== null) arm('workspace', workspaceId)
      }

      function onKeyDownCapture(event) {
        if (disposed) return
        const key = event !== null && event !== undefined ? event.key : null
        if (key !== 'Enter' && key !== ' ') return
        onPointerDownCapture(event)
      }

      function scheduleScan() {
        if (disposed || scanScheduled) return
        scanScheduled = true
        const run = function () {
          scanScheduled = false
          if (!disposed) scan()
        }
        if (typeof setTimeout === 'function') setTimeout(run, 0)
        else run()
      }

      function scan() {
        if (armed !== null && now() > armed.until) armed = null
        const menus = Array.from(doc.querySelectorAll(MENU_SELECTOR))
        for (const menu of menus) {
          if (menu.querySelector('[' + MENU_FLAG + ']') !== null) {
            refreshInjectedEntries(menu)
            continue
          }
          const kind = menuKindFromText(typeof menu.textContent === 'string' ? menu.textContent : '')
          if (kind === null) continue
          if (armed === null || armed.kind !== kind) continue
          if (kind === 'workspace') {
            if (armed.workspaceId === null) continue
            injectWorkspaceEntry(menu, armed.workspaceId)
            armed = null
          } else {
            injectViewOptionsEntry(menu)
            armed = null
          }
        }
        markHiddenRows()
        syncSelectionRows()
        syncWorkspaceStatusBadges()
      }

      function labelForWorkspace(workspaceId) {
        return translate()(store.isHidden(workspaceId) ? 'menu.unhide' : 'menu.hide')
      }

      function labelForViewOptions() {
        return showHiddenLabelText(translate(), store.hiddenCount())
      }

      /** Keep an already-injected entry current while its menu stays open. */
      function refreshInjectedEntries(menu) {
        const t = translate()
        const wraps = Array.from(menu.querySelectorAll('[' + MENU_FLAG + ']'))
        for (const wrap of wraps) {
          const label = wrap.dshEnhLabel
          const button = wrap.querySelector('button')
          if (label === undefined || label === null) continue
          const kind = typeof wrap.getAttribute === 'function' ? wrap.getAttribute('data-dsh-enh-kind') : null
          if (kind === 'viewOptions') {
            setText(label, labelForViewOptions())
            if (button !== null && typeof button.setAttribute === 'function') {
              button.setAttribute('aria-checked', store.getState().showHidden === true ? 'true' : 'false')
            }
          } else if (kind === 'hide') {
            const id = typeof wrap.getAttribute === 'function' ? wrap.getAttribute('data-dsh-enh-workspace') : null
            if (id !== null && id !== undefined) setText(label, labelForWorkspace(id))
          } else if (kind === 'open') {
            // A transient failure copy must survive a state repaint.
            if (wrap.dshEnhError !== true) setText(label, t('menu.openFolder'))
          } else if (kind === 'select') {
            setText(label, t('menu.select'))
            if (button !== null) {
              const disabled = selection.isActive()
              button.disabled = disabled
              if (typeof button.setAttribute === 'function') button.setAttribute('aria-disabled', disabled ? 'true' : 'false')
            }
          } else if (kind === 'selectAll' || kind === 'selectArchived') {
            const id = typeof wrap.getAttribute === 'function' ? wrap.getAttribute('data-dsh-enh-workspace') : null
            setText(label, t(kind === 'selectAll' ? 'menu.selectAllInWorkspace' : 'menu.selectArchived'))
            if (button !== null) {
              const enabled = id !== null && id !== undefined && selection.activeWorkspaceId() === id && presetIdsFor(kind, id).length > 0
              button.disabled = !enabled
              if (typeof button.setAttribute === 'function') button.setAttribute('aria-disabled', enabled ? 'false' : 'true')
            }
          } else if (kind === 'bulk') {
            const n = selection.count()
            setText(label, t('menu.bulkDelete', { n: n }))
            if (button !== null) {
              const disabled = n === 0 || selection.activeWorkspaceId() === null
              button.disabled = disabled
              if (typeof button.setAttribute === 'function') button.setAttribute('aria-disabled', disabled ? 'true' : 'false')
            }
          } else if (kind === 'cancelSelect') {
            setText(label, t('menu.cancelSelect'))
          }
        }
      }

      /**
       * Append the workspace-row entries. "Open folder" comes first because it
       * is the everyday action; "Hide workspace" keeps its toggle copy.
       * Multi-select is scoped to this workspace: while it is active, other
       * workspaces keep their entry visible but disabled.
       */
      function injectWorkspaceEntry(menu, workspaceId) {
        const viewport = menu.querySelector(MENU_VIEWPORT_SELECTOR)
        const parent = viewport !== null ? viewport : menu
        parent.appendChild(createOpenFolderEntry(menu, workspaceId))
        parent.appendChild(createHideEntry(menu, workspaceId))
        const active = selection.activeWorkspaceId()
        if (active === null) {
          parent.appendChild(createSelectEntry(menu, workspaceId, false))
        } else if (active === workspaceId) {
          parent.appendChild(createSelectPresetEntry(menu, workspaceId, 'selectAll'))
          parent.appendChild(createSelectPresetEntry(menu, workspaceId, 'selectArchived'))
          parent.appendChild(createBulkDeleteEntry(menu, workspaceId))
          parent.appendChild(createCancelSelectionEntry(menu, workspaceId))
        } else {
          parent.appendChild(createSelectEntry(menu, workspaceId, true))
        }
      }

      function createOpenFolderEntry(menu, workspaceId) {
        const parts = createMenuItem(doc, menu)
        parts.wrap.setAttribute('data-dsh-enh-kind', 'open')
        parts.wrap.setAttribute('data-dsh-enh-workspace', workspaceId)
        parts.wrap.dshEnhLabel = parts.label
        parts.label.textContent = translate()('menu.openFolder')
        setSvg(parts.icon, FOLDER_SVG)
        parts.button.addEventListener('click', function (event) {
          if (event !== null && event !== undefined && typeof event.preventDefault === 'function') event.preventDefault()
          if (event !== null && event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
          openWorkspaceFolder(workspaceId, parts)
        })
        return parts.wrap
      }

      function createHideEntry(menu, workspaceId) {
        const parts = createMenuItem(doc, menu)
        const action = function (event) {
          if (event !== null && event !== undefined && typeof event.preventDefault === 'function') event.preventDefault()
          if (event !== null && event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
          store.setHidden(workspaceId, !store.isHidden(workspaceId))
          closeShippedMenu(doc, win)
        }
        parts.button.addEventListener('click', action)
        parts.wrap.setAttribute('data-dsh-enh-kind', 'hide')
        parts.wrap.setAttribute('data-dsh-enh-workspace', workspaceId)
        parts.wrap.dshEnhLabel = parts.label
        parts.label.textContent = labelForWorkspace(workspaceId)
        setSvg(parts.icon, EYE_SVG)
        return parts.wrap
      }

      /** Enter multi-select for this workspace, or render the locked entry. */
      function createSelectEntry(menu, workspaceId, disabled) {
        const parts = createMenuItem(doc, menu)
        parts.wrap.setAttribute('data-dsh-enh-kind', 'select')
        parts.wrap.setAttribute('data-dsh-enh-workspace', workspaceId)
        parts.wrap.dshEnhLabel = parts.label
        parts.label.textContent = translate()('menu.select')
        setSvg(parts.icon, SELECT_SVG)
        parts.button.disabled = disabled === true
        parts.button.setAttribute('aria-disabled', disabled === true ? 'true' : 'false')
        parts.button.addEventListener('click', function (event) {
          if (event !== null && event !== undefined && typeof event.preventDefault === 'function') event.preventDefault()
          if (event !== null && event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
          if (parts.button.disabled === true) return
          if (!selection.enter(workspaceId)) return
          closeShippedMenu(doc, win)
        })
        return parts.wrap
      }

      /**
       * Session ids a preset may pick inside ONE workspace. Only main,
       * non-blank sessions still present in the trash-filtered client model
       * qualify; archived sessions are included (the archived preset filters
       * them further). Subagent/side rows never enter a workspace-level batch.
       */
      function selectableSessionIds(workspaceId) {
        if (typeof workspaceId !== 'string' || workspaceId === '' || getWorkspaceSessionIds === null || getSessionInfo === null) return []
        let ids = null
        try { ids = getWorkspaceSessionIds(workspaceId) } catch (error) { ids = null }
        if (!Array.isArray(ids)) return []
        const seen = new Set()
        const out = []
        for (const value of ids) {
          const id = asId(value)
          if (id === null || seen.has(id)) continue
          let info = null
          try { info = getSessionInfo(id) } catch (error) { info = null }
          if (info === null || info === undefined || info.blank === true || info.main === false) continue
          seen.add(id)
          out.push(id)
        }
        return out
      }

      function archivedSessionIdsNow() {
        const set = new Set()
        if (getArchivedSessionIds !== null) {
          try {
            const ids = getArchivedSessionIds()
            if (Array.isArray(ids)) {
              for (const id of ids) {
                const value = asId(id)
                if (value !== null) set.add(value)
              }
            }
          } catch (error) { /* treat as nothing archived */ }
        }
        return set
      }

      /** Ids a select-all / archived-only preset would apply right now. */
      function presetIdsFor(kind, workspaceId) {
        const all = selectableSessionIds(workspaceId)
        if (kind === 'selectAll') return all
        if (kind === 'selectArchived') {
          const archived = archivedSessionIdsNow()
          return all.filter(function (id) { return archived.has(id) })
        }
        return []
      }

      /** "Select all in this workspace" / "Select archived only" (active workspace only). */
      function createSelectPresetEntry(menu, workspaceId, kind) {
        const parts = createMenuItem(doc, menu)
        parts.wrap.setAttribute('data-dsh-enh-kind', kind)
        parts.wrap.setAttribute('data-dsh-enh-workspace', workspaceId)
        parts.wrap.dshEnhLabel = parts.label
        parts.label.textContent = translate()(kind === 'selectAll' ? 'menu.selectAllInWorkspace' : 'menu.selectArchived')
        setSvg(parts.icon, kind === 'selectAll' ? CHECK_SVG : ARCHIVE_SVG)
        const enabled = presetIdsFor(kind, workspaceId).length > 0
        parts.button.disabled = !enabled
        parts.button.setAttribute('aria-disabled', enabled ? 'false' : 'true')
        parts.button.addEventListener('click', function (event) {
          if (event !== null && event !== undefined && typeof event.preventDefault === 'function') event.preventDefault()
          if (event !== null && event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
          if (parts.button.disabled === true || selection.activeWorkspaceId() !== workspaceId) return
          const ids = presetIdsFor(kind, workspaceId)
          if (ids.length === 0) return
          selection.replaceIds(ids)
        })
        return parts.wrap
      }

      /** Delete the current workspace's selection (disabled at n = 0). */
      function createBulkDeleteEntry(menu, workspaceId) {
        const parts = createMenuItem(doc, menu)
        parts.button.className = (parts.button.className ? parts.button.className + ' ' : '') + 'dsh-enh-menu-item-danger'
        parts.icon.className = (parts.icon.className ? parts.icon.className + ' ' : '') + 'dsh-enh-menu-danger-color'
        parts.label.className = (parts.label.className ? parts.label.className + ' ' : '') + 'dsh-enh-menu-danger-color'
        parts.wrap.setAttribute('data-dsh-enh-kind', 'bulk')
        parts.wrap.setAttribute('data-dsh-enh-workspace', workspaceId)
        parts.wrap.dshEnhLabel = parts.label
        const n = selection.count()
        parts.label.textContent = translate()('menu.bulkDelete', { n: n })
        setSvg(parts.icon, TRASH_SVG)
        parts.button.disabled = n === 0
        parts.button.setAttribute('aria-disabled', n === 0 ? 'true' : 'false')
        parts.button.addEventListener('click', function (event) {
          if (event !== null && event !== undefined && typeof event.preventDefault === 'function') event.preventDefault()
          if (event !== null && event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
          if (parts.button.disabled === true) return
          const ids = selection.selectedIds()
          if (ids.length === 0) return
          try { beginBulkDelete(ids, workspaceId) } catch (error) { /* the dialog is optional in direct DOM tests */ }
          closeShippedMenu(doc, win)
        })
        return parts.wrap
      }

      /** Leave multi-select and drop every selected session id. */
      function createCancelSelectionEntry(menu, workspaceId) {
        const parts = createMenuItem(doc, menu)
        parts.wrap.setAttribute('data-dsh-enh-kind', 'cancelSelect')
        parts.wrap.setAttribute('data-dsh-enh-workspace', workspaceId)
        parts.wrap.dshEnhLabel = parts.label
        parts.label.textContent = translate()('menu.cancelSelect')
        setSvg(parts.icon, CANCEL_SVG)
        parts.button.addEventListener('click', function (event) {
          if (event !== null && event !== undefined && typeof event.preventDefault === 'function') event.preventDefault()
          if (event !== null && event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
          selection.exit()
          closeShippedMenu(doc, win)
        })
        return parts.wrap
      }

      /**
       * Ask the Host to open this workspace's directory.
       *
       * The path never travels through the page: the Host resolves it from the
       * workspace registry, so a stale row can never open an arbitrary folder.
       * On failure the menu stays open and the label reports why — a silently
       * dismissed menu would look like nothing happened.
       */
      function openWorkspaceFolder(workspaceId, parts) {
        if (typeof fetchFn !== 'function') {
          showTemporaryLabel(parts, translate()('menu.openFolderFailed'))
          return
        }
        let request
        try {
          request = fetchFn(OPEN_URL, {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ workspaceId: workspaceId }),
          })
        } catch (error) {
          showTemporaryLabel(parts, translate()('menu.openFolderFailed'))
          return
        }
        Promise.resolve(request).then(function (response) {
          return response.json().then(function (payload) {
            return { ok: response.ok === true, payload: payload }
          }, function () { return { ok: false, payload: null } })
        }).then(function (result) {
          if (disposed) return
          const payload = (result.payload !== null && typeof result.payload === 'object') ? result.payload : {}
          if (result.ok === true && payload.ok === true) {
            closeShippedMenu(doc, win)
            return
          }
          showTemporaryLabel(parts, payload.error === 'missing-dir'
            ? translate()('menu.openFolderMissing')
            : translate()('menu.openFolderFailed'))
        }, function () {
          if (!disposed) showTemporaryLabel(parts, translate()('menu.openFolderFailed'))
        })
      }

      /** Show a transient failure copy, then fall back to the normal label. */
      function showTemporaryLabel(parts, text) {
        if (parts === null || parts === undefined || parts.label === null || parts.label === undefined) return
        parts.wrap.dshEnhError = true
        parts.label.textContent = text
        if (labelResetTimer !== null) clearTimeout(labelResetTimer)
        labelResetTimer = setTimeout(function () {
          labelResetTimer = null
          if (disposed) return
          parts.wrap.dshEnhError = false
          if (parts.label !== null && parts.label !== undefined) {
            parts.label.textContent = translate()('menu.openFolder')
          }
        }, 2400)
      }

      function injectViewOptionsEntry(menu) {
        const parts = createMenuItem(doc, menu)
        const on = store.getState().showHidden === true
        const action = function (event) {
          if (event !== null && event !== undefined && typeof event.preventDefault === 'function') event.preventDefault()
          if (event !== null && event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
          store.setShowHidden(!(store.getState().showHidden === true))
          closeShippedMenu(doc, win)
        }
        parts.button.addEventListener('click', action)
        parts.wrap.setAttribute('data-dsh-enh-kind', 'viewOptions')
        parts.wrap.dshWvLabel = parts.label
        parts.button.setAttribute('aria-checked', on ? 'true' : 'false')
        parts.label.textContent = labelForViewOptions()
        setSvg(parts.icon, on ? CHECK_SVG : EYE_SVG)
        const viewport = menu.querySelector(MENU_VIEWPORT_SELECTOR)
        ;(viewport !== null ? viewport : menu).appendChild(parts.wrap)
      }

      function markHiddenRows() {
        const state = store.getState()
        const rows = Array.from(doc.querySelectorAll(WORKSPACE_ROW_SELECTOR))
        for (const row of rows) {
          const key = typeof row.getAttribute === 'function' ? row.getAttribute('data-row-key') : null
          const id = typeof key === 'string' && key.startsWith('workspace:') ? key.slice('workspace:'.length) : ''
          const shouldMark = id !== '' && state.hidden.has(id)
          if (shouldMark) {
            if (typeof row.setAttribute === 'function') row.setAttribute(ROW_FLAG, '')
          } else if (typeof row.removeAttribute === 'function') {
            row.removeAttribute(ROW_FLAG)
          }
        }
      }

      /** Checkbox for one in-scope session row; its click never opens the row. */
      function createRowCheckbox(sessionId) {
        const input = doc.createElement('input')
        input.type = 'checkbox'
        input.className = 'dsh-enh-row-check'
        input.setAttribute('data-dsh-enh-session', sessionId)
        input.setAttribute('title', translate()('selection.shiftHint'))
        const stop = function (event) {
          if (event !== null && event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
        }
        input.addEventListener('pointerdown', stop)
        input.addEventListener('dblclick', stop)
        input.addEventListener('click', function (event) {
          if (event !== null && event !== undefined) {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
          }
          if (selection.activeWorkspaceId() === null) return
          if (event !== null && event !== undefined && event.shiftKey === true) {
            // Visible rows of the active workspace, in sidebar order, are the
            // range. Rows without an attached checkbox are out of scope.
            const ordered = []
            const rows = Array.from(doc.querySelectorAll(SESSION_ROW_SELECTOR))
            for (const row of rows) {
              const key = typeof row.getAttribute === 'function' ? row.getAttribute('data-row-key') : null
              const id = typeof key === 'string' && key.startsWith('session:') ? key.slice('session:'.length) : ''
              if (id === '') continue
              const check = row.dshEnhCheck
              if (row === input.parentElement || (check !== undefined && check !== null && check.parentElement === row)) ordered.push(id)
            }
            selection.selectRangeTo(sessionId, ordered)
          } else {
            selection.toggle(sessionId)
          }
        })
        return input
      }

      /**
       * Keep the DOM in sync with the ephemeral selection store.
       *
       * Only rows owned by the active workspace (its `sessionIds`) and known
       * to the sessions model can receive a checkbox. Blank "New session"
       * rows and every other workspace stay untouched. React may repaint a
       * row at any time, so this runs on every scan and re-attaches its node.
       */
      function syncSelectionRows() {
        let active = selection.activeWorkspaceId()
        let scope = null
        if (active !== null) {
          const ids = getWorkspaceSessionIds !== null ? getWorkspaceSessionIds(active) : null
          const gone = getWorkspaceSessionIds !== null && ids === null
          if (store.isHidden(active) || gone) {
            selection.exit()
            active = null
          } else if (Array.isArray(ids)) {
            scope = new Set(ids)
          }
        }
        // A session removed elsewhere (single-session trash, external purge)
        // or moved out of this workspace must not stay in the count or be
        // submitted by a later batch.
        if (active !== null) {
          const stale = []
          for (const id of selection.selectedIds()) {
            if (scope !== null && !scope.has(id)) { stale.push(id); continue }
            if (getSessionInfo !== null) {
              const info = getSessionInfo(id)
              if (info === null || info === undefined || info.blank === true || info.main === false) stale.push(id)
            }
          }
          if (stale.length > 0) selection.removeIds(stale)
        }
        const t = translate()

        const workspaceRows = Array.from(doc.querySelectorAll(WORKSPACE_ROW_SELECTOR))
        for (const row of workspaceRows) {
          const key = typeof row.getAttribute === 'function' ? row.getAttribute('data-row-key') : null
          const id = typeof key === 'string' && key.startsWith('workspace:') ? key.slice('workspace:'.length) : ''
          const marked = active !== null && id === active
          if (marked) {
            if (typeof row.setAttribute === 'function') row.setAttribute(WS_ACTIVE_ATTR, '')
            let badge = row.dshEnhBadge
            if (badge === undefined || badge === null || badge.parentElement !== row) {
              badge = doc.createElement('span')
              badge.className = 'dsh-enh-ws-badge'
              badge.setAttribute('aria-hidden', 'true')
              row.appendChild(badge)
              row.dshEnhBadge = badge
            }
            setText(badge, t('selection.badge'))
          } else {
            if (typeof row.removeAttribute === 'function') row.removeAttribute(WS_ACTIVE_ATTR)
            const badge = row.dshEnhBadge
            if (badge !== undefined && badge !== null && badge.parentElement === row) badge.remove()
            row.dshEnhBadge = null
          }
        }

        const sessionRows = Array.from(doc.querySelectorAll(SESSION_ROW_SELECTOR))
        for (const row of sessionRows) {
          const key = typeof row.getAttribute === 'function' ? row.getAttribute('data-row-key') : null
          const id = typeof key === 'string' && key.startsWith('session:') ? key.slice('session:'.length) : ''
          let selectable = false
          let info = null
          if (active !== null && id !== '' && scope !== null && scope.has(id) && getSessionInfo !== null) {
            info = getSessionInfo(id)
            selectable = info !== null && typeof info === 'object' && info.blank !== true && info.main !== false
          }
          let check = row.dshEnhCheck
          if (check !== undefined && check !== null && check.parentElement !== row) {
            row.dshEnhCheck = null
            check = null
          }
          if (selectable) {
            if (check === undefined || check === null) {
              check = createRowCheckbox(id)
              row.dshEnhCheck = check
            }
            const first = Array.isArray(row.children) && row.children.length > 0
              ? row.children[0]
              : (row.firstChild !== undefined ? row.firstChild : null)
            if (first !== check && typeof row.insertBefore === 'function') row.insertBefore(check, first)
            const selected = selection.has(id)
            check.checked = selected
            const title = typeof info.title === 'string' && info.title.trim() !== '' ? info.title.trim() : t('common.untitled')
            if (typeof check.setAttribute === 'function') check.setAttribute('aria-label', t('selection.selectSession', { name: title }))
            if (selected) row.setAttribute(SELECTED_ATTR, '')
            else row.removeAttribute(SELECTED_ATTR)
          } else {
            if (check !== undefined && check !== null && check.parentElement === row) check.remove()
            row.dshEnhCheck = null
            if (typeof row.removeAttribute === 'function') row.removeAttribute(SELECTED_ATTR)
          }
        }
      }

      /** The first element whose (hashed) class carries the shipped title name. */
      function titleOfRow(row) {
        let title = null
        try { if (typeof row.querySelector === 'function') title = row.querySelector('[class*="title"]') } catch (error) { title = null }
        if (title !== null && title !== undefined) return title
        const children = Array.isArray(row.children) ? row.children : []
        for (const child of children) {
          const cls = child !== null && child !== undefined && typeof child.className === 'string' ? child.className : ''
          if (cls.toLowerCase().includes('title')) return child
        }
        return null
      }

      /** The projectText wrapper that holds a workspace title, so the dot is a row sibling. */
      function workspaceTitleBoxOfRow(row) {
        let box = null
        try { if (typeof row.querySelector === 'function') box = row.querySelector('[class*="projectText"]') } catch (error) { box = null }
        if (box !== null && box !== undefined) return box
        const title = titleOfRow(row)
        if (title === null) return null
        const parent = title.parentElement
        return parent !== null && parent !== undefined && parent !== row ? parent : title
      }

      /**
       * Order, official DSH state name and glyph for every workspace badge.
       * The order follows how urgently the user is needed: waiting → failed
       * unread → running → successful unread.
       */
      const WORKSPACE_STATUS_DEFS = [
        { key: 'waiting', state: 'warning', glyph: 'exclamation' },
        { key: 'failedUnread', state: 'error', glyph: 'cross' },
        { key: 'running', state: 'ongoing', glyph: 'spinner' },
        { key: 'successUnread', state: 'done', glyph: 'check' },
      ]

      function workspaceStatusLabel(t, key, counts) {
        switch (key) {
          case 'waiting':
            return t('wsStatus.waitingTitle', {
              n: counts.waiting, approval: counts.approval, planReview: counts.planReview, question: counts.question,
            })
          case 'running': return t('wsStatus.running', { n: counts.running })
          case 'failedUnread': return t('wsStatus.failedUnread', { n: counts.failedUnread })
          case 'successUnread': return t('wsStatus.successUnread', { n: counts.successUnread })
          default: return ''
        }
      }

      /**
       * Build the icon+count badges from a fresh set of counts. Each state has
       * its own SVG glyph and tinted pill; only the running spinner animates.
       */
      function renderWorkspaceStatusCluster(cluster, counts, t) {
        for (const child of Array.from(cluster.children)) child.remove()
        cluster.setAttribute('aria-label', t('wsStatus.group'))
        cluster.setAttribute('title', t('wsStatus.group'))
        for (const def of WORKSPACE_STATUS_DEFS) {
          const n = counts[def.key]
          if (!(n > 0)) continue
          const badge = doc.createElement('span')
          badge.className = 'dsh-enh-ws-status-badge'
          badge.setAttribute('data-state', def.state)
          badge.setAttribute('data-dsh-enh-ws-status-badge', def.key)
          badge.setAttribute('data-count', String(n))
          badge.setAttribute('role', 'img')
          const label = workspaceStatusLabel(t, def.key, counts)
          badge.setAttribute('title', label)
          badge.setAttribute('aria-label', label)
          const icon = doc.createElement('span')
          icon.className = 'dsh-enh-ws-status-icon'
          icon.setAttribute('data-state', def.state)
          icon.setAttribute('data-glyph', def.glyph)
          icon.setAttribute('aria-hidden', 'true')
          icon.innerHTML = WORKSPACE_STATUS_SVG[def.glyph]
          const num = doc.createElement('span')
          num.className = 'dsh-enh-ws-status-count'
          num.setAttribute('aria-hidden', 'true')
          num.textContent = String(n)
          badge.appendChild(icon)
          badge.appendChild(num)
          cluster.appendChild(badge)
        }
      }

      /**
       * Aggregate status badges on every workspace title: running, waiting for
       * the user (approval / plan review / answer), failed-unread and
       * successful-unread. Built from workspace.sessionIds + the session-status
       * table, so a collapsed workspace still shows the counts without any
       * session row DOM. Session rows stay entirely owned by DSH.
       */
      function syncWorkspaceStatusBadges() {
        let statuses = null
        if (getSessionStatusSnapshot !== null) {
          try { statuses = getSessionStatusSnapshot() } catch (error) { statuses = null }
        }
        const archived = archivedSessionIdsNow()
        const isEligible = function (id) {
          if (archived.has(id) || getSessionInfo === null) return false
          let info = null
          try { info = getSessionInfo(id) } catch (error) { info = null }
          return info !== null && info !== undefined && info.blank !== true && info.main !== false
        }
        const t = translate()
        const workspaceRows = Array.from(doc.querySelectorAll(WORKSPACE_ROW_SELECTOR))
        for (const row of workspaceRows) {
          const key = typeof row.getAttribute === 'function' ? row.getAttribute('data-row-key') : null
          const wid = typeof key === 'string' && key.startsWith('workspace:') ? key.slice('workspace:'.length) : ''
          let ids = null
          if (wid !== '' && getWorkspaceSessionIds !== null) {
            try { ids = getWorkspaceSessionIds(wid) } catch (error) { ids = null }
          }
          const counts = summarizeWorkspaceStatus(ids, statuses, isEligible)
          let cluster = row.dshEnhWsStatus
          if (cluster !== undefined && cluster !== null && cluster.parentElement !== row) {
            row.dshEnhWsStatus = null
            cluster = null
          }
          const hasAny = WORKSPACE_STATUS_DEFS.some(function (def) { return counts[def.key] > 0 })
          const reference = hasAny ? workspaceTitleBoxOfRow(row) : null
          if (!hasAny || reference === null || reference === undefined || typeof row.insertBefore !== 'function') {
            if (cluster !== undefined && cluster !== null && cluster.parentElement === row) cluster.remove()
            row.dshEnhWsStatus = null
            continue
          }
          if (cluster === undefined || cluster === null) {
            cluster = doc.createElement('span')
            cluster.className = 'dsh-enh-ws-status'
            cluster.setAttribute('role', 'group')
            cluster.setAttribute('data-dsh-enh-ws-status', '')
            row.dshEnhWsStatus = cluster
          }
          // Right-aligned summary directly after the title box, before the
          // hover-revealed row actions. Only move an already-attached cluster
          // when React changed its position; rewriting every scan loops.
          const placed = cluster.parentElement === row && reference.nextElementSibling === cluster
          if (!placed) row.insertBefore(cluster, reference.nextElementSibling ?? null)
          const signature = [
            counts.waiting, counts.approval, counts.planReview, counts.question,
            counts.running, counts.failedUnread, counts.successUnread,
          ].join(':') + '|' + t('wsStatus.group')
          if (cluster.dshEnhSig !== signature) {
            renderWorkspaceStatusCluster(cluster, counts, t)
            cluster.dshEnhSig = signature
          }
        }
      }

      function clearWorkspaceStatusBadges() {
        for (const row of Array.from(doc.querySelectorAll(WORKSPACE_ROW_SELECTOR))) {
          const cluster = row.dshEnhWsStatus
          if (cluster !== undefined && cluster !== null && cluster.parentElement === row) cluster.remove()
          row.dshEnhWsStatus = null
        }
      }

      /** Remove everything the multi-select bridge injected into the sidebar. */
      function clearSelectionRows() {
        for (const row of Array.from(doc.querySelectorAll(WORKSPACE_ROW_SELECTOR))) {
          const badge = row.dshEnhBadge
          if (badge !== undefined && badge !== null && badge.parentElement === row) badge.remove()
          row.dshEnhBadge = null
          if (typeof row.removeAttribute === 'function') row.removeAttribute(WS_ACTIVE_ATTR)
        }
        for (const row of Array.from(doc.querySelectorAll(SESSION_ROW_SELECTOR))) {
          const check = row.dshEnhCheck
          if (check !== undefined && check !== null && check.parentElement === row) check.remove()
          row.dshEnhCheck = null
          if (typeof row.removeAttribute === 'function') row.removeAttribute(SELECTED_ATTR)
        }
      }

      doc.addEventListener('pointerdown', onPointerDownCapture, true)
      doc.addEventListener('click', onPointerDownCapture, true)
      doc.addEventListener('keydown', onKeyDownCapture, true)
      disposers.push(function () {
        doc.removeEventListener('pointerdown', onPointerDownCapture, true)
        doc.removeEventListener('click', onPointerDownCapture, true)
        doc.removeEventListener('keydown', onKeyDownCapture, true)
      })

      const MutationObserverCtor = (win !== null && win !== undefined && typeof win.MutationObserver === 'function')
        ? win.MutationObserver
        : (typeof MutationObserver === 'function' ? MutationObserver : null)
      let observer = null
      if (MutationObserverCtor !== null && doc.body !== null && doc.body !== undefined) {
        observer = new MutationObserverCtor(scheduleScan)
        try { observer.observe(doc.body, { childList: true, subtree: true }) } catch (error) { observer = null }
        if (observer !== null) {
          disposers.push(function () {
            try { observer.disconnect() } catch (error) { /* already gone */ }
          })
        }
      } else {
        warn('MutationObserver 不可用，菜单入口不会出现 / MutationObserver unavailable; menu entries are off')
      }

      const offStore = store.subscribe(function () { scheduleScan() })
      disposers.push(offStore)
      const offSelection = selection.subscribe(function () { scheduleScan() })
      if (typeof offSelection === 'function') disposers.push(offSelection)
      if (typeof opts.subscribeSessions === 'function') {
        try {
          const offSessions = opts.subscribeSessions(function () { scheduleScan() })
          if (typeof offSessions === 'function') disposers.push(offSessions)
        } catch (error) { /* the session list is optional for the DOM bridge */ }
      }
      if (typeof opts.subscribeWorkspaces === 'function') {
        try {
          const offWorkspaces = opts.subscribeWorkspaces(function () { scheduleScan() })
          if (typeof offWorkspaces === 'function') disposers.push(offWorkspaces)
        } catch (error) { /* workspace changes are optional for the DOM bridge */ }
      }
      if (typeof opts.subscribeSessionStatus === 'function') {
        try {
          const offStatus = opts.subscribeSessionStatus(function () { scheduleScan() })
          if (typeof offStatus === 'function') disposers.push(offStatus)
        } catch (error) { /* the reading table is optional for the DOM bridge */ }
      }
      scheduleScan()

      return function dispose() {
        disposed = true
        if (labelResetTimer !== null) {
          clearTimeout(labelResetTimer)
          labelResetTimer = null
        }
        for (const fn of disposers) {
          try { fn() } catch (error) { /* ignore */ }
        }
        clearSelectionRows()
        clearWorkspaceStatusBadges()
        if (selection.isActive()) selection.exit()
      }
    }

    /* ------------------------------------------------------------------ *
     * Session list projection: hide trashed sessions                      *
     *                                                                     *
     * The sidebar's rows come from the `sessions.list` model, which is a  *
     * different data source than the workspace registry. `detachSession`  *
     * only re-groups those rows; it does NOT reload the session list, so  *
     * a trashed session would stay visible with no group and land in      *
     * "Ungrouped". Wrapping this model is what actually removes it from   *
     * every surface (rows, ungrouped bucket, recents, search hints).      *
     * ------------------------------------------------------------------ */
    function installTrashProjection(ctx, trashStore, options) {
      const opts = options === undefined ? {} : options
      const warn = typeof opts.warn === 'function' ? opts.warn : function () {}
      let service = null
      try { service = typeof ctx.get === 'function' ? ctx.get('sessions') : null } catch (error) { service = null }
      const model = service !== null && service !== undefined ? service.list : null
      if (model === null || model === undefined
        || typeof model.getSnapshot !== 'function' || typeof model.subscribe !== 'function') {
        warn('sessions.list 不可用，已删除会话的过滤未启用 / sessions.list unavailable; trash filtering is off')
        return function () {}
      }
      if (model[TRASH_PROJECTION_MARK] === true) {
        warn('sessions.list 已被其它实例包装，跳过 / sessions.list is already wrapped; skipped')
        return function () {}
      }
      const originalGetSnapshot = model.getSnapshot
      const originalSubscribe = model.subscribe
      const ownGetSnapshot = Object.getOwnPropertyDescriptor(model, 'getSnapshot')
      const ownSubscribe = Object.getOwnPropertyDescriptor(model, 'subscribe')
      let cacheRaw = null
      let cacheSignature = null
      let cacheOut = null

      const purgedStore = opts.purgedStore !== undefined && opts.purgedStore !== null ? opts.purgedStore : null

      function purgedIds() {
        if (purgedStore === null || typeof purgedStore.purgedIds !== 'function') return []
        try { return normalizeIdArray(purgedStore.purgedIds()) } catch (error) { return [] }
      }

      /** Cheap change key: trashed entries plus durable permanent-delete tombstones. */
      function signature() {
        const entries = trashStore.getSnapshot().entries
        const entryIds = Array.isArray(entries)
          ? entries.filter(function (entry) { return entry !== null && entry !== undefined && typeof entry.sessionId === 'string' }).map(function (entry) { return entry.sessionId })
          : []
        const ghostIds = purgedIds()
        if (entryIds.length === 0 && ghostIds.length === 0) return ''
        return entryIds.sort().join('\u0000') + '\u0001' + ghostIds.slice().sort().join('\u0000')
      }

      function deletedSet() {
        const set = new Set()
        const entries = trashStore.getSnapshot().entries
        if (Array.isArray(entries)) {
          for (const entry of entries) {
            if (entry !== null && entry !== undefined && typeof entry.sessionId === 'string') set.add(entry.sessionId)
          }
        }
        for (const id of purgedIds()) set.add(id)
        return set
      }

      const wrappedGetSnapshot = function () {
        const raw = originalGetSnapshot.call(model)
        const sig = signature()
        if (sig === '') return raw
        if (cacheRaw === raw && cacheSignature === sig) return cacheOut
        if (raw === null || typeof raw !== 'object') return raw
        const deleted = deletedSet()
        let ids = raw.ids
        if (Array.isArray(ids)) {
          const kept = ids.filter(function (id) { return !deleted.has(id) })
          if (kept.length !== ids.length) ids = kept
        }
        let byId = raw.byId
        if (byId !== null && typeof byId === 'object') {
          let changed = false
          const next = {}
          for (const key of Object.keys(byId)) {
            if (deleted.has(key)) changed = true
            else next[key] = byId[key]
          }
          if (changed) byId = next
        }
        cacheRaw = raw
        cacheSignature = sig
        cacheOut = Object.assign({}, raw, { ids: ids, byId: byId })
        return cacheOut
      }

      const wrappedSubscribe = function (listener) {
        const offModel = originalSubscribe.call(model, listener)
        const offStore = trashStore.subscribe(listener)
        const offPurged = purgedStore !== null && typeof purgedStore.subscribe === 'function'
          ? purgedStore.subscribe(listener)
          : function () {}
        return function () {
          if (typeof offModel === 'function') { try { offModel() } catch (error) { /* ignore */ } }
          try { offStore() } catch (error) { /* ignore */ }
          try { offPurged() } catch (error) { /* ignore */ }
        }
      }

      try {
        model.getSnapshot = wrappedGetSnapshot
        model.subscribe = wrappedSubscribe
      } catch (error) {
        warn('包装 sessions.list 失败 / cannot wrap sessions.list')
        return function () {}
      }
      try { Object.defineProperty(model, TRASH_PROJECTION_MARK, { value: true, configurable: true }) } catch (error) { /* marker optional */ }

      return function dispose() {
        try {
          if (model.getSnapshot === wrappedGetSnapshot) {
            if (ownGetSnapshot !== undefined) Object.defineProperty(model, 'getSnapshot', ownGetSnapshot)
            else delete model.getSnapshot
          }
          if (model.subscribe === wrappedSubscribe) {
            if (ownSubscribe !== undefined) Object.defineProperty(model, 'subscribe', ownSubscribe)
            else delete model.subscribe
          }
          if (model[TRASH_PROJECTION_MARK] === true) delete model[TRASH_PROJECTION_MARK]
        } catch (error) { /* best effort */ }
        cacheRaw = null
        cacheSignature = null
        cacheOut = null
      }
    }

    /* ------------------------------------------------------------------ *
     * Session trash UI (slots)                                            *
     *                                                                     *
     * Three surfaces share one observable store: the Session row's "…"    *
     * menu entry, the confirmation overlay, and the Settings → Plugins →  *
     * Trash tab. Every action talks to lib/index.js; the browser never    *
     * touches session files itself.                                       *
     * ------------------------------------------------------------------ */
    const TRASH_URL = API_PREFIX + '/trash'
    const TRASH_INSPECT_URL = TRASH_URL + '/inspect'
    const TRASH_MOVE_URL = TRASH_URL + '/move'
    const TRASH_RESTORE_URL = TRASH_URL + '/restore'
    const TRASH_PURGE_URL = TRASH_URL + '/purge'
    const TRASH_EMPTY_URL = TRASH_URL + '/empty'

    /** Observable state shared by the three slot surfaces. */
    function createTrashStore() {
      let snapshot = {
        /** `null` or `{ type, ... }` — see the dialog component for the shapes. */
        dialog: null,
        /** Sidebar panel visibility (the trash entry beside Settings). */
        panelOpen: false,
        /** One-off notice key rendered above the list (e.g. a restore that may need a manual refresh). */
        notice: '',
        entries: [],
        loading: false,
        error: '',
        selected: [],
        busy: false,
        /** Effective Host retention in days; drives the countdown and hints. */
        retentionDays: DEFAULT_RETENTION_DAYS,
        savingRetention: false,
        retentionError: '',
      }
      const listeners = new Set()
      function set(patch) {
        snapshot = Object.assign({}, snapshot, patch)
        for (const listener of Array.from(listeners)) {
          try { listener() } catch (error) { /* a subscriber must not break the rest */ }
        }
      }
      return {
        getSnapshot: function () { return snapshot },
        subscribe: function (listener) {
          if (typeof listener !== 'function') return function () {}
          listeners.add(listener)
          return function () { listeners.delete(listener) }
        },
        set: set,
        dispose: function () { listeners.clear() },
      }
    }

    /** One JSON round trip with a uniform `{ ok, error }` failure shape. */
    function requestTrashJson(url, init, requestOptions) {
      const acceptPlainState = requestOptions !== undefined && requestOptions !== null && requestOptions.acceptPlainState === true
      const fetchFn = (typeof window !== 'undefined' && typeof window.fetch === 'function')
        ? window.fetch.bind(window)
        : (typeof fetch === 'function' ? fetch : null)
      if (fetchFn === null) return Promise.reject(new Error('fetch-unavailable'))
      const options = Object.assign({ credentials: 'same-origin', cache: 'no-store' }, init === undefined ? {} : init)
      return fetchFn(url, options).then(function (response) {
        return response.json().then(function (payload) {
          return { ok: response.ok === true, payload: payload }
        }, function () { return { ok: false, payload: null } })
      }).then(function (result) {
        const payload = result.payload
        // Restore/purge answer HTTP 200 with {ok:false, restored/purged,
        // failed:[...], removedSessionIds:[...]} when only part of a batch
        // failed. That is a structured business result, not a transport
        // failure: the controller must still remember/forget the successful
        // ids and refresh the trash. Only error-shaped payloads throw.
        const partialBusinessFailure = result.ok === true && payload !== null && payload.ok === false
          && Array.isArray(payload.failed) && payload.failed.length > 0
        if (result.ok !== true || payload === null || (payload.ok !== true && !partialBusinessFailure && !acceptPlainState)) {
          const code = (payload !== null && typeof payload.error === 'string')
            ? payload.error
            : 'request-failed'
          const error = new Error(code)
          error.code = code
          throw error
        }
        return payload
      })
    }

    /** Locale-aware "3 minutes ago". */
    function relativeTimeText(t, iso) {
      const then = Date.parse(String(iso))
      if (!Number.isFinite(then)) return ''
      const seconds = Math.max(0, Math.round((Date.now() - then) / 1000))
      if (seconds < 60) return t('time.justNow')
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return t('time.minutesAgo', { n: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('time.hoursAgo', { n: hours })
      return t('time.daysAgo', { n: Math.floor(hours / 24) })
    }

    /** Human byte size for one trash entry. */
    function formatBytes(bytes) {
      const value = typeof bytes === 'number' && Number.isFinite(bytes) ? bytes : 0
      if (value < 1024) return value + ' B'
      if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB'
      if (value < 1024 * 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB'
      return (value / (1024 * 1024 * 1024)).toFixed(2) + ' GB'
    }

    /**
     * All user actions in one object; the slot components receive it through
     * their `inject` props and never call `fetch` themselves.
     */
    /**
     * Pull the session list once through whichever method this DSH exposes.
     * DSH 0.3.0-rc.2 renamed the single-flight client pull to `sessions.refresh()`;
     * `refreshList()` remains a fallback for older Hosts.
     */
    function refreshClientSessions(sessions) {
      if (sessions === null || sessions === undefined) return null
      try {
        if (typeof sessions.refresh === 'function') return sessions.refresh()
        if (typeof sessions.refreshList === 'function') return sessions.refreshList()
      } catch (error) { /* refresh is best effort */ }
      return null
    }

    /**
     * DSH's `sessions.refresh()` is single-flight: a call made just after a
     * file-level trash mutation can simply join a pull that was already in
     * flight BEFORE the mutation and resolve with a stale list. Once that
     * first pull settles, start one new pull. The second call therefore
     * always begins after our mutation and cannot reuse the stale request.
     */
    function refreshClientSessionsFresh(sessions) {
      const first = refreshClientSessions(sessions)
      if (first === null || first === undefined || typeof first.then !== 'function') return null
      const pullAgain = function () {
        const second = refreshClientSessions(sessions)
        return second !== null && second !== undefined && typeof second.then === 'function' ? second : null
      }
      return first.then(pullAgain, pullAgain)
    }

    function createTrashController(store, bindLocale, hooks) {
      const options = hooks === undefined ? {} : hooks
      /** Readable compatibility/feature notes; deduplicated, newest last. */
      let diagnosticSnapshot = []
      const diagnosticListeners = new Set()
      function noteDiagnostic(message) {
        const text = String(message === undefined || message === null ? '' : message).trim()
        if (text === '' || diagnosticSnapshot.indexOf(text) >= 0) return
        diagnosticSnapshot = diagnosticSnapshot.concat([text]).slice(-20)
        for (const listener of Array.from(diagnosticListeners)) {
          try { listener() } catch (error) { /* a subscriber must not break diagnostics */ }
        }
      }
      function subscribeDiagnostics(listener) {
        if (typeof listener !== 'function') return function () {}
        diagnosticListeners.add(listener)
        return function () { diagnosticListeners.delete(listener) }
      }
      /**
       * Ask the client sessions service to re-pull `session/list`.
       *
       * Filtering alone can remove a trashed session from the list, but a
       * restored one only reappears when the model actually re-reads the Host —
       * the deleted files are gone from its snapshot and nothing else refreshes
       * it. DSH 0.3.0-rc.2 exposes that pull as `sessions.refresh()`; the
       * retired `refreshList()` name stays as a fallback for older Hosts.
       */
      function refreshSessions() {
        if (typeof options.refreshSessions !== 'function') return
        try { options.refreshSessions() } catch (error) { /* refresh is best effort */ }
      }
      function t() {
        return typeof bindLocale === 'function' ? makeT(bindLocale()) : makeT(function (key) { return key })
      }
      function refreshSessionsPending() {
        try {
          return typeof options.refreshSessions === 'function' ? options.refreshSessions() : null
        } catch (error) {
          return null
        }
      }
      /**
       * Re-pull the session list FIRST, then reload the trash entries.
       *
       * Order matters: while the trash store still holds the entries the
       * projection keeps filtering them out, so the stale snapshot rows never
       * flash; once the fresh snapshot is in place, dropping the entries is
       * safe. Doing it the other way round made purged/emptied sessions pop up
       * under "Ungrouped" for a moment (or forever, when the pull was stale).
       */
      function loadTrashAfterRefresh(done, preserveError) {
        const finish = function () {
          ui.loadTrash(preserveError === true ? { preserveError: true } : undefined)
          if (typeof done === 'function') { try { done() } catch (error) { /* caller's problem */ } }
        }
        const pending = refreshSessionsPending()
        if (pending !== null && pending !== undefined && typeof pending.then === 'function') {
          pending.then(finish, finish)
          return
        }
        finish()
      }
      function dialog() { return store.getSnapshot().dialog }
      function setDialog(next) { store.set({ dialog: next }) }
      function patchDialog(patch) {
        const current = dialog()
        if (current === null) return
        setDialog(Object.assign({}, current, patch))
      }

      const ui = {
        store: store,
        noteDiagnostic: noteDiagnostic,
        getDiagnostics: function () { return diagnosticSnapshot },
        subscribeDiagnostics: subscribeDiagnostics,
        /** Ask the Host what deleting this session would involve, then open the dialog. */
        beginDelete: function (sessionId, displayTitle) {
          setDialog({
            type: 'trash',
            sessionId: sessionId,
            displayTitle: typeof displayTitle === 'string' ? displayTitle : '',
            inspect: null,
            loading: true,
            error: '',
            busy: false,
          })
          requestTrashJson(TRASH_INSPECT_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId: sessionId }),
          }).then(function (payload) {
            patchDialog({ inspect: payload, loading: false })
          }).catch(function (error) {
            patchDialog({ loading: false, error: (error && error.code) || 'request-failed' })
          })
        },
        closeDialog: function () { setDialog(null) },
        /** Sidebar footer entry: open/close the trash panel. */
        togglePanel: function () {
          const open = store.getSnapshot().panelOpen === true
          store.set({ panelOpen: open !== true })
          if (open !== true) ui.loadTrash()
        },
        closePanel: function () { store.set({ panelOpen: false }) },
        dismissNotice: function () { store.set({ notice: '' }) },
        confirmDelete: function (includeChildren) {
          const current = dialog()
          if (current === null || current.busy === true) return
          patchDialog({ busy: true, error: '' })
          requestTrashJson(TRASH_MOVE_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              sessionId: current.sessionId,
              includeChildren: includeChildren === true,
              displayTitle: current.displayTitle,
            }),
          }).then(function () {
            setDialog(null)
            // Reloading the trash list updates the shared store; the
            // `sessions.list` projection is subscribed to it, so the row
            // disappears from every surface without a page reload.
            ui.loadTrash()
            // Also drop it from the raw snapshot so later pulls and searches
            // agree with what the sidebar now shows.
            refreshSessions()
          }).catch(function (error) {
            patchDialog({ busy: false, error: (error && error.code) || 'trash-failed' })
          })
        },
        /**
         * Batch delete, step 1: inspect the selected sessions (and their direct
         * children when a cascade might be chosen), then show the confirmation
         * or the blocked reasons. Nothing is moved here.
         */
        beginBatchDelete: function (sessionIds, workspaceId) {
          const list = []
          const seen = new Set()
          if (Array.isArray(sessionIds)) {
            for (const value of sessionIds) {
              if (typeof value !== 'string' || value === '' || seen.has(value)) continue
              seen.add(value)
              list.push(value)
            }
          }
          if (list.length === 0) return
          const pending = {
            type: 'batch-trash',
            workspaceId: typeof workspaceId === 'string' ? workspaceId : null,
            sessionIds: list,
            loading: true,
            busy: false,
            error: '',
            issues: [],
            failures: [],
            titles: {},
            inspects: {},
            childCount: 0,
            succeededCount: 0,
          }
          setDialog(pending)
          const inspectOne = function (sessionId) {
            return requestTrashJson(TRASH_INSPECT_URL, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId: sessionId }),
            }).then(function (payload) {
              return { sessionId: sessionId, ok: true, payload: payload }
            }, function (error) {
              return { sessionId: sessionId, ok: false, error: (error && error.code) || 'request-failed' }
            })
          }
          const finish = function (results, childResults) {
            if (dialog() !== pending) return
            const titles = {}
            const inspects = {}
            const issues = []
            let childCount = 0
            for (const result of results) {
              const payload = result.ok ? result.payload : null
              const title = payload !== null && typeof payload.title === 'string' && payload.title !== '' ? payload.title : ''
              if (title !== '') titles[result.sessionId] = title
              if (!result.ok) {
                issues.push({ sessionId: result.sessionId, title: title || result.sessionId, reason: 'inspect-failed' })
                continue
              }
              inspects[result.sessionId] = payload
              if (payload !== null && payload.running === true) {
                issues.push({ sessionId: result.sessionId, title: title || result.sessionId, reason: 'running' })
              } else if (payload !== null && payload.exists === false) {
                issues.push({ sessionId: result.sessionId, title: title || result.sessionId, reason: 'session-not-found' })
              }
              if (payload !== null && Array.isArray(payload.children) && payload.children.length > 0) childCount += 1
            }
            for (const result of (childResults || [])) {
              const title = typeof result.title === 'string' && result.title !== '' ? result.title : result.sessionId
              titles[result.sessionId] = title
              if (!result.ok) {
                issues.push({ sessionId: result.sessionId, title: title, reason: 'inspect-failed' })
              } else if (result.payload !== null && result.payload.running === true) {
                issues.push({ sessionId: result.sessionId, title: title, reason: 'child-running' })
              }
            }
            patchDialog({ loading: false, titles: titles, inspects: inspects, childCount: childCount, issues: issues, busy: false })
          }
          Promise.all(list.map(inspectOne)).then(function (results) {
            if (dialog() !== pending) return
            const selectedSet = new Set(list)
            const childIds = []
            const childTitles = {}
            for (const result of results) {
              const payload = result.ok ? result.payload : null
              const children = payload !== null && Array.isArray(payload.children) ? payload.children : []
              for (const child of children) {
                if (child === null || typeof child !== 'object') continue
                const id = typeof child.sessionId === 'string' ? child.sessionId : ''
                if (id === '' || selectedSet.has(id) || Object.prototype.hasOwnProperty.call(childTitles, id)) continue
                childIds.push(id)
                childTitles[id] = typeof child.title === 'string' ? child.title : ''
              }
            }
            if (childIds.length === 0) { finish(results, []); return }
            return Promise.all(childIds.map(function (id) {
              return inspectOne(id).then(function (result) {
                const title = childTitles[id] || (result.ok && result.payload !== null && typeof result.payload.title === 'string' ? result.payload.title : '')
                return Object.assign({}, result, { title: title })
              })
            })).then(function (childResults) {
              finish(results, childResults)
            })
          }).catch(function () {
            if (dialog() === pending) patchDialog({ loading: false, error: 'request-failed' })
          })
        },
        /**
         * Batch delete, step 2: move the targets one at a time through the
         * existing single-session API. With includeChildren, a selected parent
         * already covers its selected direct children, so those are not sent a
         * second time.
         */
        confirmBatchDelete: function (includeChildren) {
          const current = dialog()
          if (current === null || current.type !== 'batch-trash' || current.busy === true || current.loading === true) return
          if (Array.isArray(current.issues) && current.issues.length > 0) return
          if (Array.isArray(current.failures) && current.failures.length > 0) return
          const selected = Array.isArray(current.sessionIds) ? current.sessionIds.slice() : []
          if (selected.length === 0) return
          const cascade = includeChildren === true
          const titles = current.titles !== null && typeof current.titles === 'object' ? current.titles : {}
          const inspects = current.inspects !== null && typeof current.inspects === 'object' ? current.inspects : {}
          const targets = []
          if (!cascade) {
            for (const id of selected) targets.push({
              sessionId: id,
              includeChildren: false,
              displayTitle: typeof titles[id] === 'string' ? titles[id] : '',
            })
          } else {
            // The Host's cascade is one level deep. Skip a selected session
            // only when its own direct parent is a cascade target sent below;
            // a selected grandchild of that parent still needs its own move.
            const selectedSet = new Set(selected)
            const parentOf = new Map()
            for (const id of selected) {
              const info = inspects[id]
              if (info === null || info === undefined || !Array.isArray(info.children)) continue
              for (const child of info.children) {
                if (child === null || typeof child !== 'object') continue
                const childId = typeof child.sessionId === 'string' ? child.sessionId : ''
                if (childId !== '' && selectedSet.has(childId)) parentOf.set(childId, id)
              }
            }
            const targetMemo = new Map()
            const isTarget = function (id) {
              if (targetMemo.has(id)) return targetMemo.get(id)
              const parent = parentOf.get(id)
              const value = !(parent !== undefined && selectedSet.has(parent) && isTarget(parent))
              targetMemo.set(id, value)
              return value
            }
            for (const id of selected) {
              if (!isTarget(id)) continue
              targets.push({
                sessionId: id,
                includeChildren: true,
                displayTitle: typeof titles[id] === 'string' ? titles[id] : '',
              })
            }
          }
          if (targets.length === 0) return
          patchDialog({ busy: true, error: '', failures: [] })
          const busyDialog = dialog()
          const succeeded = []
          const failures = []
          const finishMoves = function () {
            if (dialog() !== busyDialog) return
            const succeededSet = new Set(succeeded)
            const movedSelected = selected.filter(function (id) { return succeededSet.has(id) }).length
            ui.loadTrash()
            refreshSessions()
            if (typeof options.onBatchFinished === 'function') {
              try {
                options.onBatchFinished({ workspaceId: current.workspaceId, succeeded: succeeded.slice(), failed: failures.slice() })
              } catch (error) { /* selection cleanup is best effort */ }
            }
            if (failures.length === 0) {
              setDialog(null)
            } else {
              patchDialog({ busy: false, failures: failures.slice(), succeededCount: movedSelected })
            }
          }
          const run = function (index) {
            if (index >= targets.length) { finishMoves(); return }
            const target = targets[index]
            requestTrashJson(TRASH_MOVE_URL, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                sessionId: target.sessionId,
                includeChildren: target.includeChildren,
                displayTitle: target.displayTitle,
              }),
            }).then(function () {
              succeeded.push(target.sessionId)
              if (target.includeChildren) {
                const info = inspects[target.sessionId]
                if (info !== null && info !== undefined && Array.isArray(info.children)) {
                  for (const child of info.children) {
                    if (child !== null && typeof child === 'object' && typeof child.sessionId === 'string' && child.sessionId !== '') succeeded.push(child.sessionId)
                  }
                }
              }
              run(index + 1)
            }, function (error) {
              failures.push({
                sessionId: target.sessionId,
                title: target.displayTitle || target.sessionId,
                code: (error && error.code) || 'trash-failed',
              })
              run(index + 1)
            })
          }
          run(0)
        },
        loadTrash: function (loadOptions) {
          const preserveError = loadOptions !== undefined && loadOptions !== null && loadOptions.preserveError === true
          const token = (ui._token || 0) + 1
          ui._token = token
          store.set(preserveError ? { loading: true } : { loading: true, error: '' })
          requestTrashJson(TRASH_URL, { method: 'GET' }).then(function (payload) {
            if (ui._token !== token) return
            const entries = Array.isArray(payload.entries) ? payload.entries : []
            const patch = preserveError ? { entries: entries, loading: false } : { entries: entries, loading: false, error: '' }
            if (Number.isInteger(payload.retentionDays)) patch.retentionDays = normalizeRetentionDays(payload.retentionDays)
            store.set(patch)
          }).catch(function (error) {
            if (ui._token !== token) return
            store.set({ loading: false, error: (error && error.code) || 'request-failed' })
          })
        },
        toggleSelect: function (entryId) {
          const state = store.getSnapshot()
          const selected = state.selected.slice()
          const index = selected.indexOf(entryId)
          if (index >= 0) selected.splice(index, 1)
          else selected.push(entryId)
          store.set({ selected: selected })
        },
        selectAll: function (entryIds) {
          const state = store.getSnapshot()
          const all = Array.isArray(entryIds) ? entryIds : []
          const hasAll = all.length > 0 && all.every(function (id) { return state.selected.indexOf(id) >= 0 })
          store.set({ selected: hasAll ? [] : all })
        },
        restoreSelected: function () {
          const state = store.getSnapshot()
          if (state.selected.length === 0 || state.busy === true) return
          store.set({ busy: true, error: '' })
          requestTrashJson(TRASH_RESTORE_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ entryIds: state.selected }),
          }).then(function (payload) {
            const failed = Array.isArray(payload.failed) && payload.failed.length > 0
            const restoredIds = Array.isArray(payload.restored)
              ? payload.restored
                .map(function (item) { return item.sessionId })
                .filter(function (id) { return typeof id === 'string' })
              : []
            if (restoredIds.length > 0 && typeof options.forgetPurged === 'function') {
              try { options.forgetPurged(restoredIds) } catch (error) { /* best effort */ }
            }
            store.set({ busy: false, selected: [], error: failed ? 'restore-partial' : '' })
            // Re-pull the list before lifting the filter, then verify the rows
            // really landed (a reload here used to race the web boot).
            loadTrashAfterRefresh(function () {
              if (restoredIds.length > 0 && typeof options.ensureSessions === 'function') {
                try {
                  options.ensureSessions(restoredIds, function () {
                    store.set({ notice: 'noticeHidden' })
                  })
                } catch (error) { /* best effort */ }
              }
            }, failed)
          }).catch(function (error) {
            store.set({ busy: false, error: (error && error.code) || 'restore-failed' })
          })
        },
        askPurge: function () {
          const state = store.getSnapshot()
          if (state.selected.length === 0) return
          setDialog({ type: 'purge', entryIds: state.selected.slice(), busy: false, error: '' })
        },
        confirmPurge: function () {
          const current = dialog()
          if (current === null || current.busy === true) return
          const knownEntries = Array.isArray(store.getSnapshot().entries) ? store.getSnapshot().entries.slice() : []
          patchDialog({ busy: true, error: '' })
          requestTrashJson(TRASH_PURGE_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ entryIds: current.entryIds }),
          }).then(function (payload) {
            const failed = Array.isArray(payload.failed) && payload.failed.length > 0
            let removedIds = Array.isArray(payload.removedSessionIds) ? normalizeIdArray(payload.removedSessionIds) : null
            if (removedIds === null) {
              const purgedEntryIds = new Set(Array.isArray(payload.purged)
                ? payload.purged
                  .map(function (item) { return item !== null && typeof item === 'object' ? item.entryId : undefined })
                  .filter(function (id) { return typeof id === 'string' })
                : [])
              const derived = []
              if (Array.isArray(payload.purged)) {
                for (const item of payload.purged) if (item !== null && typeof item.sessionId === 'string') derived.push(item.sessionId)
              }
              for (const entry of knownEntries) if (purgedEntryIds.has(entry.parentEntryId)) derived.push(entry.sessionId)
              removedIds = normalizeIdArray(derived)
            }
            if (removedIds.length > 0 && typeof options.rememberPurged === 'function') {
              try { options.rememberPurged(removedIds) } catch (error) { /* best effort */ }
            }
            setDialog(null)
            store.set({ selected: [], busy: false, error: failed ? 'purge-partial' : '' })
            // Re-pull first, THEN drop the entries: dropping them lifts the
            // projection while the snapshot may still hold the dead rows, and
            // they would surface under "Ungrouped".
            loadTrashAfterRefresh(undefined, failed)
          }).catch(function (error) {
            patchDialog({ busy: false, error: (error && error.code) || 'purge-failed' })
          })
        },
        askEmpty: function () {
          const state = store.getSnapshot()
          setDialog({ type: 'empty', count: state.entries.filter(function (entry) { return entry.parentEntryId === undefined || entry.parentEntryId === null }).length, busy: false, error: '' })
        },
        confirmEmpty: function () {
          const current = dialog()
          if (current === null || current.busy === true) return
          const knownEntries = Array.isArray(store.getSnapshot().entries) ? store.getSnapshot().entries.slice() : []
          patchDialog({ busy: true, error: '' })
          requestTrashJson(TRASH_EMPTY_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
            .then(function (payload) {
              const removedIds = Array.isArray(payload.removedSessionIds)
                ? normalizeIdArray(payload.removedSessionIds)
                : normalizeIdArray(knownEntries.map(function (entry) { return entry.sessionId }))
              if (removedIds.length > 0 && typeof options.rememberPurged === 'function') {
                try { options.rememberPurged(removedIds) } catch (error) { /* best effort */ }
              }
              setDialog(null)
              store.set({ selected: [], busy: false, error: '' })
              // Same as purge: emptying the trash removes every filter, so the
              // snapshot has to be re-read first or all those dead rows appear.
              loadTrashAfterRefresh()
            }).catch(function (error) {
              patchDialog({ busy: false, error: (error && error.code) || 'purge-failed' })
            })
        },
        /**
         * Persist the trash retention (whole days, >= 1). The Host sweeps
         * immediately when it shortens, so the list is reloaded on success.
         */
        setRetentionDays: function (days) {
          const current = store.getSnapshot()
          if (current.savingRetention === true) return Promise.resolve(false)
          if (!Number.isInteger(days) || days < 1 || days > MAX_RETENTION_DAYS) {
            store.set({ retentionError: 'retention-invalid' })
            return Promise.resolve(false)
          }
          if (current.retentionDays === days) {
            store.set({ retentionError: '' })
            return Promise.resolve(true)
          }
          store.set({ savingRetention: true, retentionError: '' })
          return requestTrashJson(MUTATE_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ type: 'setTrashRetentionDays', days: days }),
          }, { acceptPlainState: true }).then(function (payload) {
            const saved = normalizeRetentionDays(payload !== null && payload !== undefined ? payload.trashRetentionDays : undefined)
            store.set({ retentionDays: saved, savingRetention: false, retentionError: '' })
            if (typeof options.applyState === 'function') {
              try { options.applyState(payload) } catch (error) { /* visibility state is optional */ }
            }
            ui.loadTrash()
            return true
          }).catch(function (error) {
            store.set({ savingRetention: false, retentionError: (error && error.code) || 'request-failed' })
            return false
          })
        },
        _token: 0,
      }
      return ui
    }

    /** Subscribe one slot component to the shared trash store. */
    function useTrashState(ui) {
      return useSyncExternalStore(ui.store.subscribe, ui.store.getSnapshot)
    }

    /** One localized line for a batch preflight issue. */
    function batchIssueText(t, issue) {
      const title = issue !== null && issue !== undefined && typeof issue.title === 'string' && issue.title !== ''
        ? issue.title
        : t('common.untitled')
      if (issue !== null && issue !== undefined && issue.reason === 'child-running') return t('dialog.batchChildRunning', { name: title })
      if (issue !== null && issue !== undefined && issue.reason === 'running') return title + ' — ' + t('error.session-running')
      if (issue !== null && issue !== undefined && issue.reason === 'session-not-found') return title + ' — ' + t('error.session-not-found')
      return title + ' — ' + t('error.inspect-failed')
    }

    /** The Session row menu entry: "Move to Trash". */
    function TrashMenuItem(props) {
      const ui = props.ui
      const t = props.t
      if (ui === null || ui === undefined) return null
      return h('button', {
        type: 'button',
        role: 'menuitem',
        className: 'dsh-enh-menu-item dsh-enh-menu-item-danger',
        onClick: function (event) {
          if (event && typeof event.preventDefault === 'function') event.preventDefault()
          if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
          ui.beginDelete(props.sessionId, props.displayTitle)
          if (typeof props.closeMenu === 'function') props.closeMenu()
        },
      }, h('span', {
        className: 'dsh-enh-menu-icon dsh-enh-menu-danger-color',
        'aria-hidden': 'true',
        dangerouslySetInnerHTML: { __html: TRASH_SVG },
      }), h('span', { className: 'dsh-enh-menu-label dsh-enh-menu-danger-color' }, t('menu.trash')))
    }

    /**
     * "Trash retention" setting: whole days, default 30. The permanent-delete
     * consequence is spelled out directly under the control and always shows
     * the currently effective Host value; the draft only changes after Save.
     */
    function RetentionSetting(props) {
      const ui = props.ui
      const t = props.t
      const days = normalizeRetentionDays(props.days)
      const saved = String(days)
      const state = React.useState(saved)
      const draft = state[0]
      const setDraft = state[1]
      React.useEffect(function () { setDraft(String(days)) }, [days])
      const trimmed = String(draft === undefined || draft === null ? '' : draft).trim()
      const parsed = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN
      const valid = Number.isInteger(parsed) && parsed >= 1 && parsed <= MAX_RETENTION_DAYS
      const dirty = valid && parsed !== days
      const saving = props.saving === true
      const error = typeof props.error === 'string' ? props.error : ''
      return h('div', { className: 'dsh-enh-retention' },
        h('div', { className: 'dsh-enh-retention-row' },
          h('label', { className: 'dsh-enh-retention-label' },
            t('retention.label'),
            h('input', {
              className: 'dsh-enh-retention-input',
              type: 'number',
              min: 1,
              step: 1,
              inputMode: 'numeric',
              value: draft,
              disabled: saving,
              'aria-label': t('retention.label'),
              'aria-invalid': valid ? 'false' : 'true',
              onChange: function (event) {
                setDraft(event !== null && event !== undefined && event.target !== undefined ? event.target.value : '')
              },
              onKeyDown: function (event) {
                if (event !== null && event !== undefined && event.key === 'Enter' && dirty && !saving) ui.setRetentionDays(parsed)
              },
            })),
          h('span', { className: 'dsh-enh-retention-unit' }, t('retention.unit')),
          h('button', {
            type: 'button',
            className: 'dsh-enh-btn',
            disabled: saving || !valid || !dirty,
            onClick: function () { if (valid && dirty && !saving) ui.setRetentionDays(parsed) },
          }, saving ? t('retention.saving') : t('retention.save')),
          dirty ? h('span', { className: 'dsh-enh-retention-dirty' }, t('retention.dirty')) : null),
        h('div', { className: 'dsh-enh-retention-hint', 'data-dsh-enh-retention-hint': '' }, t('retention.hint', { days: days })),
        !valid ? h('div', { className: 'dsh-enh-dialog-error', role: 'alert' }, t('retention.invalid')) : null,
        error !== '' ? h('div', { className: 'dsh-enh-dialog-error', role: 'alert' }, t('error.' + error)) : null)
    }

    /** One row of the trash list. */
    function TrashRow(props) {
      const entry = props.entry
      const t = props.t
      const children = Array.isArray(entry.children) ? entry.children.length : 0
      const remaining = retentionRemainingDays(entry.deletedAt, props.retentionDays)
      return h('label', { className: 'dsh-enh-trash-row', style: { cursor: 'pointer' } },
        h('input', {
          type: 'checkbox',
          className: 'dsh-enh-trash-check',
          checked: props.selected === true,
          disabled: props.disabled === true,
          onChange: function () { props.onToggle(entry.entryId) },
        }),
        h('div', { className: 'dsh-enh-trash-main' },
          h('div', { className: 'dsh-enh-trash-name' }, entry.title || t('common.untitled')),
          h('div', { className: 'dsh-enh-trash-meta' },
            h('span', { className: 'dsh-enh-trash-ws' }, t('trash.workspace', { name: entry.workspaceTitle || t('common.noWorkspace') })),
            h('span', null, relativeTimeText(t, entry.deletedAt)),
            remaining !== null ? h('span', { className: 'dsh-enh-trash-remaining' }, remaining <= 0 ? t('trash.expiringSoon') : t('trash.daysLeft', { n: remaining })) : null,
            h('span', null, formatBytes(entry.sizeBytes)),
            children > 0 ? h('span', null, t('trash.childrenCount', { n: children })) : null)))
    }

    /** Settings → Plugins → Trash: multi-select, restore, purge, empty. */
    function TrashPanel(props) {
      const ui = props.ui
      const t = props.t
      const state = useTrashState(ui)
      const diagnostics = typeof ui.getDiagnostics === 'function' && typeof ui.subscribeDiagnostics === 'function'
        ? useSyncExternalStore(ui.subscribeDiagnostics, ui.getDiagnostics)
        : []
      React.useEffect(function () { ui.loadTrash() }, [])
      const roots = state.entries.filter(function (entry) {
        return entry.parentEntryId === undefined || entry.parentEntryId === null
      })
      const rootIds = roots.map(function (entry) { return entry.entryId })
      const selectedSet = new Set(state.selected)
      const selectedCount = rootIds.filter(function (id) { return selectedSet.has(id) }).length
      const allSelected = rootIds.length > 0 && selectedCount === rootIds.length
      const busy = state.busy === true
      const notice = typeof state.notice === 'string' ? state.notice : ''
      const retentionDays = normalizeRetentionDays(state.retentionDays)
      return h('div', { className: 'dsh-enh-trash-panel' },
        notice !== '' ? h('div', { className: 'dsh-enh-notice' },
          h('span', null, t('trash.' + notice)),
          h('button', {
            type: 'button',
            className: 'dsh-enh-icon-button',
            title: t('common.close'),
            'aria-label': t('common.close'),
            onClick: function () { ui.dismissNotice() },
          }, '×')) : null,
        h('div', { className: 'dsh-enh-trash-head' },
          h('div', { className: 'dsh-enh-trash-head-title' }, t('trash.title')),
          h('div', { className: 'dsh-enh-trash-hint' }, t('trash.hint')),
          h('div', { className: 'dsh-enh-trash-actions' },
            h('button', {
              type: 'button',
              className: 'dsh-enh-btn',
              disabled: selectedCount === 0 || busy,
              onClick: ui.restoreSelected,
            }, selectedCount > 0 ? t('trash.restoreCount', { n: selectedCount }) : t('trash.restore')),
            h('button', {
              type: 'button',
              className: 'dsh-enh-btn dsh-enh-btn-danger',
              disabled: selectedCount === 0 || busy,
              onClick: ui.askPurge,
            }, selectedCount > 0 ? t('trash.purgeCount', { n: selectedCount }) : t('trash.purge')),
            h('button', {
              type: 'button',
              className: 'dsh-enh-btn',
              disabled: state.loading === true,
              onClick: ui.loadTrash,
            }, t('trash.refresh')))),
        h(RetentionSetting, {
          key: 'retention',
          ui: ui,
          t: t,
          days: retentionDays,
          saving: state.savingRetention === true,
          error: state.retentionError,
        }),
        state.error !== '' ? h('div', { className: 'dsh-enh-dialog-error' }, t('error.' + state.error)) : null,
        h('div', { className: 'dsh-enh-trash-list' },
          roots.length === 0
            ? h('div', { className: 'dsh-enh-trash-empty' }, state.loading === true ? t('trash.loading') : t('trash.empty'))
            : [
              h('label', { key: 'select-all', className: 'dsh-enh-trash-row', style: { cursor: 'pointer' } },
                h('input', {
                  type: 'checkbox',
                  className: 'dsh-enh-trash-check',
                  checked: allSelected,
                  disabled: busy,
                  onChange: function () { ui.selectAll(rootIds) },
                }),
                h('div', { className: 'dsh-enh-trash-main' },
                  h('div', { className: 'dsh-enh-trash-name' }, t('trash.selectAll')))),
              roots.map(function (entry) {
                return h(TrashRow, {
                  key: entry.entryId,
                  entry: entry,
                  t: t,
                  selected: selectedSet.has(entry.entryId),
                  disabled: busy,
                  retentionDays: retentionDays,
                  onToggle: ui.toggleSelect,
                })
              }),
            ]),
        h('div', { className: 'dsh-enh-trash-foot' },
          h('button', {
            type: 'button',
            className: 'dsh-enh-btn dsh-enh-btn-danger',
            disabled: roots.length === 0 || busy,
            onClick: ui.askEmpty,
          }, t('trash.emptyTrash', { n: roots.length }))),
        Array.isArray(diagnostics) && diagnostics.length > 0 ? h('div', { className: 'dsh-enh-diagnostics', role: 'status' },
          h('div', { className: 'dsh-enh-diagnostics-title' }, t('diagnostics.title')),
          h('div', { className: 'dsh-enh-diagnostics-hint' }, t('diagnostics.hint')),
          h('ul', { className: 'dsh-enh-diagnostics-list' }, diagnostics.map(function (message, index) {
            return h('li', { key: 'diagnostic-' + index }, String(message))
          }))) : null)
    }

    /** Confirmation overlay for delete / purge / empty. */
    function TrashDialog(props) {
      const ui = props.ui
      const t = props.t
      const state = useTrashState(ui)
      const dialog = state.dialog
      if (dialog === null) return null
      const retentionDays = normalizeRetentionDays(state.retentionDays)
      let title = ''
      let body = null
      const actions = []
      if (dialog.type === 'trash') {
        const inspect = dialog.inspect
        const name = dialog.displayTitle || t('common.untitled')
        title = t('dialog.trashTitle')
        if (dialog.loading === true) {
          body = h('div', null, t('dialog.inspecting'))
        } else if (inspect === null || inspect === undefined) {
          body = h('div', null, t('dialog.trashFailedHint'))
        } else if (inspect.running === true) {
          body = h('div', null, t('dialog.running', { name: name }))
          actions.push(h('button', { key: 'close', type: 'button', className: 'dsh-enh-btn', onClick: ui.closeDialog }, t('common.close')))
        } else {
          const children = Array.isArray(inspect.children) ? inspect.children : []
          body = h('div', null,
            h('div', null, t('dialog.trashBody', { name: name, days: retentionDays })),
            h('div', { className: 'dsh-enh-dialog-note' }, t('dialog.workspace', { name: inspect.workspaceTitle || t('common.noWorkspace') })),
            children.length > 0 ? h('div', { className: 'dsh-enh-dialog-note' }, t('dialog.childrenAsk', { n: children.length })) : null)
          actions.push(h('button', { key: 'cancel', type: 'button', className: 'dsh-enh-btn', disabled: dialog.busy === true, onClick: ui.closeDialog }, t('common.cancel')))
          if (children.length > 0) {
            actions.push(h('button', {
              key: 'parent', type: 'button', className: 'dsh-enh-btn', disabled: dialog.busy === true,
              onClick: function () { ui.confirmDelete(false) },
            }, t('dialog.trashOnlyParent')))
            actions.push(h('button', {
              key: 'cascade', type: 'button', className: 'dsh-enh-btn dsh-enh-btn-danger', disabled: dialog.busy === true,
              onClick: function () { ui.confirmDelete(true) },
            }, t('dialog.trashWithChildren', { n: children.length })))
          } else {
            actions.push(h('button', {
              key: 'confirm', type: 'button', className: 'dsh-enh-btn dsh-enh-btn-danger', disabled: dialog.busy === true,
              onClick: function () { ui.confirmDelete(false) },
            }, t('dialog.trashConfirm')))
          }
        }
      } else if (dialog.type === 'batch-trash') {
        title = t('dialog.batchTitle')
        const busy = dialog.busy === true
        const failures = Array.isArray(dialog.failures) ? dialog.failures : []
        const issues = Array.isArray(dialog.issues) ? dialog.issues : []
        const sessionIds = Array.isArray(dialog.sessionIds) ? dialog.sessionIds : []
        const titles = dialog.titles !== null && typeof dialog.titles === 'object' ? dialog.titles : {}
        const titleOf = function (id) {
          const value = titles[id]
          return typeof value === 'string' && value.trim() !== '' ? value.trim() : t('common.untitled')
        }
        if (dialog.loading === true) {
          body = h('div', null, t('dialog.inspecting'))
        } else if (failures.length > 0) {
          body = h('div', null,
            h('div', null, t('dialog.batchPartial', { succeeded: dialog.succeededCount || 0, failed: failures.length })),
            h('ul', { className: 'dsh-enh-batch-list' }, failures.map(function (item, index) {
              const name = typeof item.title === 'string' && item.title !== '' ? item.title : t('common.untitled')
              return h('li', { key: item.sessionId + ':' + index }, name + ' — ' + t('error.' + item.code))
            })))
          actions.push(h('button', { key: 'close', type: 'button', className: 'dsh-enh-btn', onClick: ui.closeDialog }, t('common.close')))
        } else if (issues.length > 0) {
          body = h('div', null,
            h('div', null, t('dialog.batchBlocked')),
            h('ul', { className: 'dsh-enh-batch-list' }, issues.map(function (issue, index) {
              return h('li', { key: issue.sessionId + ':' + index }, batchIssueText(t, issue))
            })))
          actions.push(h('button', { key: 'back', type: 'button', className: 'dsh-enh-btn', onClick: ui.closeDialog }, t('dialog.batchBack')))
        } else {
          const childCount = typeof dialog.childCount === 'number' ? dialog.childCount : 0
          body = h('div', null,
            h('div', null, t('dialog.batchBody', { n: sessionIds.length, days: retentionDays })),
            h('ul', { className: 'dsh-enh-batch-list' }, sessionIds.map(function (id) {
              return h('li', { key: id }, titleOf(id))
            })),
            childCount > 0 ? h('div', { className: 'dsh-enh-dialog-note' }, t('dialog.batchChildrenAsk', { n: childCount })) : null)
          actions.push(h('button', { key: 'cancel', type: 'button', className: 'dsh-enh-btn', disabled: busy, onClick: ui.closeDialog }, t('common.cancel')))
          if (childCount > 0) {
            actions.push(h('button', {
              key: 'selected', type: 'button', className: 'dsh-enh-btn', disabled: busy,
              onClick: function () { ui.confirmBatchDelete(false) },
            }, t('dialog.batchOnlySelected', { n: sessionIds.length })))
            actions.push(h('button', {
              key: 'cascade', type: 'button', className: 'dsh-enh-btn dsh-enh-btn-danger', disabled: busy,
              onClick: function () { ui.confirmBatchDelete(true) },
            }, t('dialog.batchWithChildren')))
          } else {
            actions.push(h('button', {
              key: 'confirm', type: 'button', className: 'dsh-enh-btn dsh-enh-btn-danger', disabled: busy,
              onClick: function () { ui.confirmBatchDelete(false) },
            }, t('dialog.batchConfirm')))
          }
        }
      } else if (dialog.type === 'purge') {
        title = t('dialog.purgeTitle')
        body = h('div', null, t('dialog.purgeBody', { n: dialog.entryIds.length }))
        actions.push(h('button', { key: 'cancel', type: 'button', className: 'dsh-enh-btn', disabled: dialog.busy === true, onClick: ui.closeDialog }, t('common.cancel')))
        actions.push(h('button', {
          key: 'confirm', type: 'button', className: 'dsh-enh-btn dsh-enh-btn-danger', disabled: dialog.busy === true,
          onClick: ui.confirmPurge,
        }, t('dialog.purgeConfirm')))
      } else {
        title = t('dialog.emptyTitle')
        body = h('div', null, t('dialog.emptyBody', { n: dialog.count }))
        actions.push(h('button', { key: 'cancel', type: 'button', className: 'dsh-enh-btn', disabled: dialog.busy === true, onClick: ui.closeDialog }, t('common.cancel')))
        actions.push(h('button', {
          key: 'confirm', type: 'button', className: 'dsh-enh-btn dsh-enh-btn-danger', disabled: dialog.busy === true,
          onClick: ui.confirmEmpty,
        }, t('dialog.emptyConfirm')))
      }
      return h('div', {
        className: 'dsh-enh-overlay dsh-enh-overlay-top',
        onClick: function (event) {
          if (event && event.target === event.currentTarget && dialog.busy !== true) ui.closeDialog()
        },
      }, h('div', { className: 'dsh-enh-dialog', role: 'dialog', 'aria-modal': 'true' },
        h('div', { className: 'dsh-enh-dialog-title' }, title),
        h('div', { className: 'dsh-enh-dialog-body' }, body),
        dialog.error !== '' ? h('div', { className: 'dsh-enh-dialog-error' }, t('error.' + dialog.error)) : null,
        h('div', { className: 'dsh-enh-dialog-actions' }, actions)))
    }

    /** Sidebar foot entry beside Settings: opens the trash panel. */
    function TrashSidebarButton(props) {
      const ui = props.ui
      const t = props.t
      const state = useTrashState(ui)
      const count = state.entries.filter(function (entry) {
        return entry.parentEntryId === undefined || entry.parentEntryId === null
      }).length
      return h('button', {
        type: 'button',
        className: 'dsh-enh-footer-button',
        title: t('trash.open'),
        'aria-label': t('trash.open'),
        'aria-pressed': state.panelOpen === true ? 'true' : 'false',
        onClick: function () { ui.togglePanel() },
      },
      h('span', { 'aria-hidden': 'true', dangerouslySetInnerHTML: { __html: TRASH_SVG } }),
      count > 0 ? h('span', { className: 'dsh-enh-footer-badge' }, String(count)) : null)
    }

    /** Floating trash panel opened from the sidebar foot entry. */
    function TrashPanelOverlay(props) {
      const ui = props.ui
      const t = props.t
      const state = useTrashState(ui)
      if (state.panelOpen !== true) return null
      return h('div', {
        className: 'dsh-enh-overlay',
        onClick: function (event) {
          if (event && event.target === event.currentTarget) ui.closePanel()
        },
      }, h('div', { className: 'dsh-enh-dialog dsh-enh-trash-modal', role: 'dialog', 'aria-modal': 'true' },
        h('div', { className: 'dsh-enh-dialog-head' },
          h('div', { className: 'dsh-enh-dialog-title' }, t('trash.title')),
          h('button', {
            type: 'button',
            className: 'dsh-enh-icon-button',
            title: t('common.close'),
            'aria-label': t('common.close'),
            onClick: function () { ui.closePanel() },
          }, '×')),
        h(TrashPanel, { ui: ui, t: t })))
    }

    /** Register the slot surfaces; a host without them keeps the rest. */
    function installTrashSlots(ctx, ui, bindLocale, options) {
      const opts = options === undefined ? {} : options
      const warn = typeof opts.warn === 'function' ? opts.warn : function () {}
      let slots = null
      // `slots` is an injected service: the context exposes it as a property,
      // and a Cordis proxy throws when it was not injected, so probe safely.
      try {
        slots = typeof ctx.slots === 'undefined' ? null : ctx.slots
      } catch (error) { slots = null }
      if (slots === null || slots === undefined) {
        try { slots = typeof ctx.get === 'function' ? ctx.get('slots') : null } catch (error) { slots = null }
      }
      if (slots === null || slots === undefined
        || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
        warn('slots 不可用，会话回收站 UI 未启用 / slots unavailable; trash UI is off')
        return function () {}
      }
      const translate = function () {
        return typeof bindLocale === 'function' ? makeT(bindLocale()) : makeT(function (key) { return key })
      }
      /** Close the shipped menu the way its own keyboard handling does. */
      function closeMenu() {
        try {
          const doc = typeof document === 'undefined' ? null : document
          if (doc === null) return
          const target = (doc.activeElement !== null && doc.activeElement !== undefined) ? doc.activeElement : doc.body
          if (target === null || target === undefined || typeof target.dispatchEvent !== 'function') return
          const KeyboardEventCtor = (typeof window !== 'undefined' && typeof window.KeyboardEvent === 'function')
            ? window.KeyboardEvent
            : (typeof KeyboardEvent === 'function' ? KeyboardEvent : null)
          if (KeyboardEventCtor === null) return
          target.dispatchEvent(new KeyboardEventCtor('keydown', {
            key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
          }))
        } catch (error) { /* the menu closes on the next outside click anyway */ }
      }
      const disposers = []
      function register(slotName, registration, Component) {
        const dispose = slots.inject(slotName, function () {
          return slots.register(Object.assign({ name: slotName }, registration), Component)
        })
        if (typeof dispose === 'function') disposers.push(dispose)
      }
      register('sidebar.workspaces.session.menu.item', {
        id: NS + '-trash',
        order: 420,
        label: function () { return translate()('menu.trash') },
        locale: NS,
        inject: function () { return { ui: ui, t: translate(), closeMenu: closeMenu } },
      }, TrashMenuItem)
      // The confirmation dialog must sit ABOVE the trash panel, which is a
      // sibling occupant of the same overlay slot: a higher `order` (DOM after
      // the panel) plus a dedicated z-index in the CSS.
      register('shell.overlay', {
        id: NS + '-trash-dialog',
        order: 80,
        label: function () { return 'dsh-enhancer' },
        locale: NS,
        inject: function () { return { ui: ui, t: translate() } },
      }, TrashDialog)
      // DSH 0.3.0-rc.2 removed `settings.plugins.tab`; contributed Plugins-page
      // tabs now live in `plugins.tab` (the slot Connectors and Discover use).
      register('plugins.tab', {
        id: NS + '-trash',
        order: 80,
        label: function () { return translate()('trash.tab') },
        locale: NS,
        inject: function () { return { ui: ui, t: translate() } },
      }, TrashPanel)
      // Sidebar foot: one icon beside Settings, opening the trash panel.
      register('sidebar.footer.action', {
        id: NS + '-trash',
        order: 50,
        label: function () { return translate()('trash.open') },
        locale: NS,
        inject: function () { return { ui: ui, t: translate() } },
      }, TrashSidebarButton)
      register('shell.overlay', {
        id: NS + '-trash-panel',
        order: 60,
        label: function () { return 'dsh-enhancer' },
        locale: NS,
        inject: function () { return { ui: ui, t: translate() } },
      }, TrashPanelOverlay)
      return function () {
        for (const dispose of disposers) {
          try { dispose() } catch (error) { /* already gone */ }
        }
      }
    }

    /* ------------------------------------------------------------------ *
     * Plugin apply                                                       *
     * ------------------------------------------------------------------ */
    function apply(ctx) {
      const doc = typeof document === 'undefined' ? null : document
      const win = typeof window === 'undefined' ? null : window
      const warnOnce = function (message) {
        try { console.warn('[dsh-enhancer] ' + message) } catch (error) { /* ignore */ }
        try { if (trashUi !== undefined && typeof trashUi.noteDiagnostic === 'function') trashUi.noteDiagnostic(message) } catch (error) { /* ignore */ }
      }

      ctx.effect(function () { return ctx.locale.register(NS, { zh: zh, en: en }) }, 'dsh-enhancer: dictionaries')
      const bindLocale = function () { return ctx.locale.bind(NS) }
      /**
       * Reading is optional: the dots live in a child scope that waits for
       * uiSession + uiSession.sessionStatus. The base plugin (menus,
       * multi-select, trash) never waits for that pair. The signal below lets
       * a later appearance/replacement of the reading table repaint the DOM.
       */
      let unreadService = null
      const unreadListeners = new Set()
      const notifyUnread = function () {
        for (const listener of Array.from(unreadListeners)) {
          try { listener() } catch (error) { /* ignore */ }
        }
      }
      const subscribeUnread = function (listener) {
        if (typeof listener !== 'function') return function () {}
        unreadListeners.add(listener)
        return function () { unreadListeners.delete(listener) }
      }
      if (typeof ctx.inject === 'function') {
        ctx.inject(['uiSession', 'uiSession.sessionStatus'], function (scope) {
          scope.effect(function () {
            let service = null
            try { service = scope.uiSession.sessionStatus } catch (error) { service = null }
            if (service === null || service === undefined
              || typeof service.subscribe !== 'function' || typeof service.getSnapshot !== 'function') {
              warnOnce('uiSession.sessionStatus 不可用：工作区状态徽标未启用 / uiSession.sessionStatus unavailable; workspace status badges are off')
              return function () {}
            }
            unreadService = service
            const off = service.subscribe(notifyUnread)
            notifyUnread()
            return function () {
              if (typeof off === 'function') { try { off() } catch (error) { /* ignore */ } }
              if (unreadService === service) unreadService = null
              notifyUnread()
            }
          }, 'dsh-enhancer: unread status')
        })
      }

      const store = createStore()
      const trashStore = createTrashStore()
      const selectionStore = createSelectionStore()
      const trashUi = createTrashController(trashStore, bindLocale, {
        refreshSessions: function () {
          try {
            const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : null
            if (sessions === null || sessions === undefined) return null
            // refresh() reuses a pull already in flight, which may predate our
            // file-level mutation. A second pull is started only after the
            // first settles, so it is guaranteed to read the post-mutation Host
            // state and cannot duplicate the single-flight stale request.
            return refreshClientSessionsFresh(sessions)
          } catch (error) {
            return null
          }
        },
        rememberPurged: function (sessionIds) { store.addPurged(sessionIds) },
        forgetPurged: function (sessionIds) { store.removePurged(sessionIds) },
        applyState: function (payload) { store.applyRemoteState(payload) },
        /**
         * Post-restore verification WITHOUT reloading the page: wait for the
         * pull to land, retry once when the rows are still missing, and hand a
         * notice to the UI after that. A `location.reload()` here used to race
         * the web boot and abort the plugin import, so the page is never
         * reloaded from this code path.
         */
        ensureSessions: function (sessionIds, onMissing) {
          const sessionsOf = function () {
            try {
              const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : null
              return sessions !== null && sessions !== undefined ? sessions : null
            } catch (error) { return null }
          }
          const presentNow = function () {
            try {
              const sessions = sessionsOf()
              const model = sessions !== null ? sessions.list : null
              const snapshot = model !== null && typeof model.getSnapshot === 'function' ? model.getSnapshot() : null
              const byId = snapshot !== null && typeof snapshot === 'object' ? snapshot.byId : null
              if (byId === null || typeof byId !== 'object') return false
              return sessionIds.every(function (id) { return byId[id] !== undefined })
            } catch (error) { return false }
          }
          const schedule = function (fn, delay) {
            try { setTimeout(fn, delay) } catch (error) { /* no timer available */ }
          }
          schedule(function () {
            if (presentNow()) return
            const sessions = sessionsOf()
            refreshClientSessions(sessions)
            schedule(function () {
              if (presentNow()) return
              if (typeof onMissing === 'function') {
                try { onMissing() } catch (error) { /* notice is optional */ }
              }
            }, 1500)
          }, 900)
        },
        onBatchFinished: function (result) {
          if (result === null || typeof result !== 'object') return
          if (selectionStore.activeWorkspaceId() !== result.workspaceId) return
          if (Array.isArray(result.failed) && result.failed.length === 0) selectionStore.exit()
          else selectionStore.removeIds(result.succeeded)
        },
      })

      // Keep the trash UI in step with the authoritative Host state: the
      // retention value follows the visibility store (SSE included), and a
      // changed tombstone set means a purge/restore happened somewhere else or
      // on the sweep timer, so the entry list and its count badge refresh.
      ctx.effect(function () {
        let lastSignature = null
        const syncTrashState = function () {
          const snapshot = store.getState()
          const days = normalizeRetentionDays(snapshot.trashRetentionDays)
          const purged = snapshot.purged !== undefined && snapshot.purged !== null ? Array.from(snapshot.purged) : []
          const signature = days + '|' + purged.join('\u0000')
          if (trashStore.getSnapshot().retentionDays !== days) trashStore.set({ retentionDays: days })
          if (lastSignature !== null && lastSignature !== signature) trashUi.loadTrash()
          lastSignature = signature
        }
        const off = store.subscribe(syncTrashState)
        syncTrashState()
        return off
      }, 'dsh-enhancer: trash state sync')

      ctx.effect(function () { return installStyles(doc) }, 'dsh-enhancer: styles')
      ctx.effect(function () { return installWorkspaceProjection(ctx, store, { warn: warnOnce }) }, 'dsh-enhancer: projection')
      ctx.effect(function () { return installTrashProjection(ctx, trashStore, { warn: warnOnce, purgedStore: store }) }, 'dsh-enhancer: trash projection')
      ctx.effect(function () {
        return installDomBridge(doc, win, store, bindLocale, {
          warn: warnOnce,
          selection: selectionStore,
          beginBulkDelete: function (ids, workspaceId) { trashUi.beginBatchDelete(ids, workspaceId) },
          /** Sessions owned by this visible workspace, or null once it is gone. */
          getWorkspaceSessionIds: function (workspaceId) {
            try {
              const workspaces = typeof ctx.get === 'function' ? ctx.get('workspaces') : null
              const model = workspaces !== null && workspaces !== undefined ? workspaces.list : null
              const snapshot = model !== null && model !== undefined && typeof model.getSnapshot === 'function' ? model.getSnapshot() : null
              const items = snapshot !== null && snapshot !== undefined && Array.isArray(snapshot.items) ? snapshot.items : []
              for (const item of items) {
                if (item !== null && item !== undefined && item.workspaceId === workspaceId) {
                  return Array.isArray(item.sessionIds) ? item.sessionIds.slice() : []
                }
              }
            } catch (error) { /* workspace model unavailable */ }
            return null
          },
          /** `blank` is the shipped "New session" row; main is false for subagent/side rows. */
          getSessionInfo: function (sessionId) {
            try {
              const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : null
              const model = sessions !== null && sessions !== undefined ? sessions.list : null
              const snapshot = model !== null && model !== undefined && typeof model.getSnapshot === 'function' ? model.getSnapshot() : null
              const byId = snapshot !== null && snapshot !== undefined ? snapshot.byId : null
              const row = byId !== null && byId !== undefined && typeof byId === 'object' ? byId[sessionId] : null
              if (row === null || row === undefined) return null
              return {
                blank: row.blank === true,
                title: typeof row.title === 'string' ? row.title : '',
                main: row.origin !== 'subagent' && row.origin !== 'side',
              }
            } catch (error) { return null }
          },
          subscribeSessions: function (listener) {
            try {
              const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : null
              const model = sessions !== null && sessions !== undefined ? sessions.list : null
              if (model !== null && model !== undefined && typeof model.subscribe === 'function') return model.subscribe(listener)
            } catch (error) { /* session model unavailable */ }
            return function () {}
          },
          getArchivedSessionIds: function () {
            try {
              const workspaces = typeof ctx.get === 'function' ? ctx.get('workspaces') : null
              const model = workspaces !== null && workspaces !== undefined ? workspaces.list : null
              const snapshot = model !== null && model !== undefined && typeof model.getSnapshot === 'function' ? model.getSnapshot() : null
              return snapshot !== null && snapshot !== undefined && Array.isArray(snapshot.archivedSessionIds) ? snapshot.archivedSessionIds.slice() : []
            } catch (error) { return [] }
          },
          subscribeWorkspaces: function (listener) {
            try {
              const workspaces = typeof ctx.get === 'function' ? ctx.get('workspaces') : null
              const model = workspaces !== null && workspaces !== undefined ? workspaces.list : null
              if (model !== null && model !== undefined && typeof model.subscribe === 'function') return model.subscribe(listener)
            } catch (error) { /* workspace model unavailable */ }
            return function () {}
          },
          getSessionStatusSnapshot: function () {
            if (unreadService === null) return null
            try { return unreadService.getSnapshot() } catch (error) { return null }
          },
          subscribeSessionStatus: subscribeUnread,
        })
      }, 'dsh-enhancer: menus')
      ctx.effect(function () { return installSync(ctx, store, { warn: warnOnce }) }, 'dsh-enhancer: host sync')
      ctx.effect(function () { return installTrashSlots(ctx, trashUi, bindLocale, { warn: warnOnce }) }, 'dsh-enhancer: trash slots')
      // One boot fetch so the projection already knows the trashed ids before
      // the first sidebar paint.
      ctx.effect(function () {
        trashUi.loadTrash()
        return function () {}
      }, 'dsh-enhancer: trash bootstrap')

      ctx.effect(function () { return function () { store.dispose() } }, 'dsh-enhancer: store')
      ctx.effect(function () { return function () { trashStore.dispose() } }, 'dsh-enhancer: trash store')
      ctx.effect(function () { return function () { selectionStore.dispose() } }, 'dsh-enhancer: selection store')
    }

    exports.apply = apply
    exports.inject = ['locale', 'workspaces', 'sessions', 'slots']
    exports.__test = {
      createStore: createStore,
      normalizeRemoteState: normalizeRemoteState,
      filterProjection: filterProjection,
      mergeArchived: mergeArchived,
      menuKindFromText: menuKindFromText,
      showHiddenLabelText: showHiddenLabelText,
      installWorkspaceProjection: installWorkspaceProjection,
      installDomBridge: installDomBridge,
      createSelectionStore: createSelectionStore,
      installSync: installSync,
      createTrashStore: createTrashStore,
      createTrashController: createTrashController,
      installTrashSlots: installTrashSlots,
      installTrashProjection: installTrashProjection,
      TrashMenuItem: TrashMenuItem,
      TrashDialog: TrashDialog,
      TrashPanel: TrashPanel,
      TrashRow: TrashRow,
      RetentionSetting: RetentionSetting,
      TrashPanelOverlay: TrashPanelOverlay,
      TrashSidebarButton: TrashSidebarButton,
      refreshClientSessions: refreshClientSessions,
      refreshClientSessionsFresh: refreshClientSessionsFresh,
      formatBytes: formatBytes,
      relativeTimeText: relativeTimeText,
      normalizeRetentionDays: normalizeRetentionDays,
      retentionRemainingDays: retentionRemainingDays,
      pendingKindOf: pendingKindOf,
      summarizeWorkspaceStatus: summarizeWorkspaceStatus,
    }
    return module.exports
  },
  })
} catch (error) {
  const message = String((error !== null && error !== undefined && error.message) || error)
  if (!/duplicate factory registration/.test(message)) throw error
}
