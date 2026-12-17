/*
 * Sanitized README media fixture.
 *
 * This is a standalone demo page, not part of the plugin runtime. Every
 * workspace, session title and count below is fictional. The status glyphs and
 * status/ranking rules mirror lib/client.js, and the plugin's real stylesheet
 * is inlined next to this file by build.mjs.
 */
(() => {
  'use strict'

  const params = new URLSearchParams(window.location.search)
  const lang = params.get('lang') === 'zh' ? 'zh' : 'en'
  const scene = params.get('scene') || 'hero'

  const L = {
    en: {
      brand: 'dsh-enhancer',
      demoTag: 'SYNTHETIC DEMO DATA',
      brandName: 'DeepSeek Harness',
      brandVersion: 'demo',
      search: 'Search workspaces…',
      workspaces: 'Workspaces',
      heroTitle: 'A calmer sidebar for DeepSeek Harness.',
      heroSub: 'Workspace status at a glance, a trash you can trust, and multi-select that stays in its lane.',
      heroKicker: 'dsh-enhancer · quality-of-life for DSH',
      heroCards: [
        { icon: 'spinner', tone: 'ongoing', title: 'Workspace status badges', desc: 'Running, waiting, failed and unread counts on every workspace — even when collapsed.' },
        { icon: 'folder', tone: 'ongoing', title: 'Open folder', desc: 'Open any workspace’s folder in Finder, Explorer or your file manager.' },
        { icon: 'eye', tone: 'warning', title: 'Hide & restore workspaces', desc: 'Hide noisy workspaces; bring them back from View options whenever you like.' },
        { icon: 'trash', tone: 'neutral', title: 'Trash panel & floating entry', desc: 'Restore, permanently delete or empty trash from the Trash tab or floating panel.' },
        { icon: 'clock', tone: 'ongoing', title: 'Trash retention', desc: '30 days by default. Change it in the Trash tab; expired entries are deleted automatically.' },
        { icon: 'select', tone: 'ongoing', title: 'Workspace-scoped multi-select', desc: 'Select all, select archived only, or Shift-click a range. Other workspaces stay locked.' },
        { icon: 'archive', tone: 'danger', title: 'Move & batch delete', desc: 'Move one session or a checked batch to Trash, with child-session choices and running guards.' },
        { icon: 'info', tone: 'warning', title: 'Compatibility diagnostics', desc: 'Missing optional slots or services are named in the Trash panel, not silently ignored.' },
      ],
      menu: {
        title: 'Workspace menu & hidden workspaces',
        workspaceCard: 'Workspace row menu',
        viewCard: 'View options',
        open: 'Open folder',
        hide: 'Hide workspace',
        select: 'Select sessions',
        showHidden: 'Show hidden workspaces (2)',
        hiddenTag: 'Hidden',
        unhide: 'Unhide workspace',
        note: 'Hidden workspaces return to the sidebar; their row menu then offers Unhide workspace.',
      },
      legend: { running: 'Running', waiting: 'Waiting for you', failed: 'Failed, unread', done: 'Successful, unread' },
      statusTitle: 'Workspace status badges',
      phaseRunning: 'Running — the blue spinner rotates, while an older unread session keeps ✓ at 1.',
      phaseDone: 'Turn finished — the spinner is gone and ✓ becomes 2 (successful unread).',
      ws: { dashboard: 'acme-dashboard', notes: 'notes-service', billing: 'billing-worker', docs: 'docs-site', mobile: 'mobile-client' },
      ms: {
        title: 'Workspace-scoped multi-select',
        selecting: 'Selecting',
        rows: ['Add retry budget', 'Refactor cache layer', 'Update API reference'],
        archived: 'Archived',
        blank: 'New session',
        open: 'Open folder',
        hide: 'Hide workspace',
        selectAll: 'Select all in this workspace',
        selectArchived: 'Select archived only',
        bulk: (n) => `Delete selected sessions (${n})`,
        cancel: 'Cancel selection',
        note: 'Only acme-dashboard can be selected while selecting. Other workspaces stay disabled.',
        hintPlain: 'Plain-click row 1',
        hintShift: 'Shift',
        hintShiftClick: '+ click row 3',
        anchorTag: 'anchor',
        steps: [
          'Open the workspace menu → Select sessions. Checkboxes appear only on this workspace’s visible rows.',
          '1. Plain-click the first checkbox: it is selected and becomes the anchor for Shift range selection.',
          '2. Hold Shift and click the third checkbox: every visible row from the anchor to it is selected.',
          'Select archived only: a preset replaces the whole selection and clears the anchor.',
          'Select all in this workspace: every eligible main session, archived included.',
          'The selection never leaves this workspace; other workspaces stay disabled.',
        ],
      },
      trash: {
        title: 'Trash & retention',
        panelTitle: 'Trash',
        hint: 'Deleted sessions wait here and can be restored within the retention period.',
        restore: 'Restore',
        purge: 'Delete permanently',
        refresh: 'Refresh',
        empty: (n) => `Empty trash (${n})`,
        selectAll: 'Select all',
        retentionLabel: 'Trash retention',
        unit: 'days',
        save: 'Save',
        saving: 'Saving…',
        dirty: 'Applies after saving',
        retentionHint: (d) => `Items kept in the trash for more than ${d} days are permanently deleted automatically and cannot be recovered.`,
        workspace: (w) => `Workspace: ${w}`,
        ageHours: (n) => `${n} hours ago`,
        ageDays: (n) => `${n} days ago`,
        daysLeft: (n) => `${n} days left`,
        children: (n) => `${n} child session${n === 1 ? '' : 's'}`,
        sessions: { retry: 'Add retry budget to webhook worker', refactor: 'Refactor cache layer', docs: 'Update API reference' },
        staticRows: [
          { key: 'retry', age: 2, unit: 'hours', left: 30, size: '1.4 MB', childCount: 0 },
          { key: 'refactor', age: 8, unit: 'days', left: 22, size: '2.1 MB', childCount: 0 },
          { key: 'docs', age: 18, unit: 'days', left: 12, size: '860 KB', childCount: 1 },
        ],
        gifSteps: {
          default: 'Default: entries stay in the trash for 30 days.',
          edit: 'Type 7 days — nothing changes until you press Save.',
          saving: 'Saving… the Host sweeps expired entries before it answers.',
          saved: 'Saved as 7 days — the 10-day-old entry is permanently deleted right now.',
        },
      },
    },
    zh: {
      brand: 'dsh-enhancer',
      demoTag: '脱敏演示数据',
      brandName: 'DeepSeek Harness',
      brandVersion: '演示',
      search: '搜索工作区…',
      workspaces: '工作区',
      heroTitle: '让 DSH 侧栏更安静、更顺手。',
      heroSub: '工作区状态一眼可见，回收站可恢复也有期限，多选只待在本工作区里。',
      heroKicker: 'dsh-enhancer · DSH 日常体验增强',
      heroCards: [
        { icon: 'spinner', tone: 'ongoing', title: '工作区状态徽标', desc: '每个工作区都显示运行中、等待处理、失败未读、成功未读的计数，折叠时也可见。' },
        { icon: 'folder', tone: 'ongoing', title: '打开工作区文件夹', desc: '从工作区菜单用 Finder、资源管理器或系统文件管理器打开目录。' },
        { icon: 'eye', tone: 'warning', title: '隐藏与恢复工作区', desc: '隐藏暂时不用的工作区；需要时在视图选项里重新显示。' },
        { icon: 'trash', tone: 'neutral', title: '回收站面板与浮动入口', desc: '在回收站标签页或侧栏底部的浮动面板里恢复、永久删除或清空会话。' },
        { icon: 'clock', tone: 'ongoing', title: '回收站保留期', desc: '默认保留 30 天；在回收站按天修改，到期条目自动彻底删除。' },
        { icon: 'select', tone: 'ongoing', title: '工作区级多选', desc: '全选本工作区、只选已归档或 Shift 连选；其他工作区保持禁用。' },
        { icon: 'archive', tone: 'danger', title: '移到回收站与批量删除', desc: '单删或批量移到回收站；可选子会话处理，并拦截运行中的会话。' },
        { icon: 'info', tone: 'warning', title: '兼容性诊断', desc: '缺失的可选插槽或服务会在回收站面板中明确指出，不再静默失效。' },
      ],
      menu: {
        title: '工作区菜单与隐藏工作区',
        workspaceCard: '工作区行菜单',
        viewCard: '视图选项',
        open: '打开文件夹',
        hide: '隐藏工作区',
        select: '多选会话',
        showHidden: '显示隐藏工作区 (2)',
        hiddenTag: '已隐藏',
        unhide: '取消隐藏工作区',
        note: '隐藏的工作区会回到侧栏，行菜单随后显示「取消隐藏工作区」。',
      },
      legend: { running: '运行中', waiting: '等待你处理', failed: '失败未读', done: '成功未读' },
      statusTitle: '工作区状态徽标',
      phaseRunning: '运行中——蓝色圆环持续旋转；另一个未读会话的 ✓ 保持 1。',
      phaseDone: '本轮完成——spinner 消失，✓ 变为 2（成功未读）。',
      ws: { dashboard: 'acme-dashboard', notes: 'notes-service', billing: 'billing-worker', docs: 'docs-site', mobile: 'mobile-client' },
      ms: {
        title: '工作区级多选',
        selecting: '多选模式',
        rows: ['增加重试预算', '重构缓存层', '更新 API 参考'],
        archived: '已归档',
        blank: '新会话',
        open: '打开文件夹',
        hide: '隐藏工作区',
        selectAll: '全选本工作区',
        selectArchived: '只选已归档',
        bulk: (n) => `删除所选(${n})会话`,
        cancel: '取消多选会话',
        note: '多选期间只有 acme-dashboard 可以勾选，其他工作区的多选保持禁用。',
        hintPlain: '单击第 1 行',
        hintShift: 'Shift',
        hintShiftClick: '+ 点击第 3 行',
        anchorTag: '锚点',
        steps: [
          '打开工作区菜单 → 多选会话，只有本工作区可见的会话行出现勾选框。',
          '1. 普通点击第一个勾选框：选中它，并把它设为 Shift 连选的起点（锚点）。',
          '2. 按住 Shift 点击第三个勾选框：从锚点到这一行之间的可见行全部选中。',
          '只选已归档：预设会替换整个选择并清除锚点。',
          '全选本工作区：选中全部可选主会话，包含已归档。',
          '选择不会跨出本工作区；其他工作区保持禁用。',
        ],
      },
      trash: {
        title: '回收站与保留期',
        panelTitle: '回收站',
        hint: '删除的会话先放在这里，可在保留期内恢复。',
        restore: '恢复',
        purge: '永久删除',
        refresh: '刷新',
        empty: (n) => `清空回收站 (${n})`,
        selectAll: '全选',
        retentionLabel: '回收站保留期',
        unit: '天',
        save: '保存',
        saving: '保存中…',
        dirty: '保存后生效',
        retentionHint: (d) => `移入回收站超过 ${d} 天的项目会自动彻底删除，之后不再保留。`,
        workspace: (w) => `工作区：${w}`,
        ageHours: (n) => `${n} 小时前`,
        ageDays: (n) => `${n} 天前`,
        daysLeft: (n) => `还剩 ${n} 天`,
        children: (n) => `含 ${n} 个子会话`,
        sessions: { retry: '为 webhook worker 增加重试预算', refactor: '重构缓存层', docs: '更新 API 参考' },
        staticRows: [
          { key: 'retry', age: 2, unit: 'hours', left: 30, size: '1.4 MB', childCount: 0 },
          { key: 'refactor', age: 8, unit: 'days', left: 22, size: '2.1 MB', childCount: 0 },
          { key: 'docs', age: 18, unit: 'days', left: 12, size: '860 KB', childCount: 1 },
        ],
        gifSteps: {
          default: '默认：项目在回收站里保留 30 天。',
          edit: '输入 7 天——按下「保存」之前不会生效。',
          saving: '保存中……Host 会先清理到期条目，再返回保存结果。',
          saved: '已保存为 7 天——移入回收站 10 天的条目现在被立即彻底删除。',
        },
      },
    },
  }[lang]

  const ICONS = {
    spinner: '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true" focusable="false"><path d="M9.81 3.8A4.4 4.4 0 1 1 6 1.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    exclamation: '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true" focusable="false" stroke="currentColor" stroke-width="1.2"><circle cx="6" cy="6" r="4.6"/><path d="M6 3.3v3.3" stroke-width="1.5" stroke-linecap="round"/><circle cx="6" cy="8.45" r=".75" fill="currentColor" stroke="none"/></svg>',
    cross: '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true" focusable="false" stroke="currentColor" stroke-width="1.2"><circle cx="6" cy="6" r="4.6"/><path d="m4.25 4.25 3.5 3.5m0-3.5-3.5 3.5" stroke-linecap="round"/></svg>',
    check: '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true" focusable="false" stroke="currentColor" stroke-width="1.2"><circle cx="6" cy="6" r="4.6"/><path d="m3.7 6.15 1.6 1.6 3-3.35" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    folder: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><path d="M1.8 4.2c0-.6.5-1.1 1.1-1.1h2.9l1.3 1.4h5.9c.6 0 1.1.5 1.1 1.1v5.8c0 .6-.5 1.1-1.1 1.1H2.9c-.6 0-1.1-.5-1.1-1.1V4.2Z"/><path d="M1.8 6.2h12.4"/></svg>',
    eye: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><path d="M8 3.5c-2.9 0-5.3 2.1-6.3 4.5 1 2.4 3.4 4.5 6.3 4.5s5.3-2.1 6.3-4.5C13.3 5.6 10.9 3.5 8 3.5Z"/><circle cx="8" cy="8" r="1.9"/><path d="M2.5 13.5 13.5 2.5"/></svg>',
    select: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.2"/><path d="m5 8.3 2.1 2.1 3.9-4.6"/></svg>',
    checkBox: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.6"><path d="m3.5 8.5 3 3 6-7"/></svg>',
    cancel: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.3"><path d="m4 4 8 8M12 4l-8 8"/></svg>',
    archive: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><rect x="2" y="2.8" width="12" height="3" rx=".8"/><path d="M3.2 5.8v6.4c0 .6.4 1 1 1h7.6c.6 0 1-.4 1-1V5.8M6.3 8.6h3.4"/></svg>',
    trash: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><path d="M2.8 4.2h10.4M6.3 2.5h3.4M4.2 4.2l.6 8.2c.05.6.55 1.1 1.15 1.1h4.1c.6 0 1.1-.5 1.15-1.1l.6-8.2"/><path d="M6.6 6.6v4.2M9.4 6.6v4.2"/></svg>',
    search: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.3"><circle cx="7" cy="7" r="4.2"/><path d="m10.2 10.2 3 3"/></svg>',
    gear: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><circle cx="8" cy="8" r="2.2"/><path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1"/></svg>',
    clock: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><circle cx="8" cy="8" r="5.6"/><path d="M8 4.8V8l2.1 1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    info: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><circle cx="8" cy="8" r="5.6"/><path d="M8 7.4v3.4" stroke-linecap="round" stroke-width="1.5"/><circle cx="8" cy="5.1" r=".8" fill="currentColor" stroke="none"/></svg>',
  }

  /** Same ordering as WORKSPACE_STATUS_DEFS in lib/client.js. */
  const STATE = {
    waiting: { state: 'warning', glyph: 'exclamation' },
    failed: { state: 'error', glyph: 'cross' },
    running: { state: 'ongoing', glyph: 'spinner' },
    done: { state: 'done', glyph: 'check' },
  }

  const badge = (kind, count) => {
    const def = STATE[kind]
    return `<span class="dsh-enh-ws-status-badge" data-state="${def.state}">`
      + `<span class="dsh-enh-ws-status-icon" data-state="${def.state}" data-glyph="${def.glyph}" aria-hidden="true">${ICONS[def.glyph]}</span>`
      + `<span class="dsh-enh-ws-status-count" aria-hidden="true">${count}</span></span>`
  }

  const cluster = (badges) => `<span class="dsh-enh-ws-status">${badges.map(([kind, count]) => badge(kind, count)).join('')}</span>`

  const wsRow = ({ title, badges = [], current = false, expanded = false, extra = '' }) => `
    <div class="demo-ws-row${current ? ' is-current' : ''}">
      <span class="demo-caret">${expanded ? '▾' : '▸'}</span>
      <span class="demo-folder">${ICONS.folder}</span>
      <span class="demo-ws-title">${title}</span>
      ${extra}
      ${badges.length > 0 ? cluster(badges) : ''}
    </div>`

  function renderHero() {
    const cards = L.heroCards.map((card) => `
      <div class="demo-feature">
        <span class="demo-feature-icon icon-${card.tone}">${ICONS[card.icon]}</span>
        <div><p class="demo-feature-title">${card.title}</p><p class="demo-feature-desc">${card.desc}</p></div>
      </div>`).join('')
    const legend = `<span class="demo-legend-item"><span class="dsh-enh-ws-status-icon" data-state="ongoing">${ICONS.spinner}</span>${L.legend.running}</span>`
      + `<span class="demo-legend-item"><span class="dsh-enh-ws-status-icon" data-state="warning">${ICONS.exclamation}</span>${L.legend.waiting}</span>`
      + `<span class="demo-legend-item"><span class="dsh-enh-ws-status-icon" data-state="error">${ICONS.cross}</span>${L.legend.failed}</span>`
      + `<span class="demo-legend-item"><span class="dsh-enh-ws-status-icon" data-state="done">${ICONS.check}</span>${L.legend.done}</span>`
    return `
      <div class="demo-hero">
        <div class="demo-window">
          <aside class="demo-hero-sidebar">
            <div class="demo-brand"><span class="demo-logo">DS</span><span class="demo-brand-name">${L.brandName}</span><span class="demo-brand-ver">${L.brandVersion}</span></div>
            <div class="demo-search">${ICONS.search}<span>${L.search}</span></div>
            <div class="demo-section-label">${L.workspaces}</div>
            ${wsRow({ title: L.ws.dashboard, badges: [['running', 1], ['done', 2]], current: true })}
            ${wsRow({ title: L.ws.notes, badges: [['waiting', 1]] })}
            ${wsRow({ title: L.ws.billing, badges: [['failed', 1]] })}
            ${wsRow({ title: L.ws.docs, badges: [['done', 3]] })}
            ${wsRow({ title: L.ws.mobile, badges: [['waiting', 1], ['done', 1]] })}
            <div class="demo-sidebar-spacer"></div>
            <div class="demo-sidebar-footer">
              <button class="dsh-enh-footer-button" type="button">${ICONS.trash}<span class="dsh-enh-footer-badge">2</span></button>
              <span class="demo-gear">${ICONS.gear}</span>
            </div>
          </aside>
          <main class="demo-hero-main">
            <span class="demo-kicker"><span class="dot"></span>${L.heroKicker}</span>
            <h1>${L.heroTitle}</h1>
            <p class="demo-hero-sub">${L.heroSub}</p>
            <div class="demo-feature-grid">${cards}</div>
            <div class="demo-hero-legend">${legend}</div>
          </main>
        </div>
      </div>`
  }

  function renderStatus(frame) {
    const running = frame < 16
    return `
      <div class="demo-status">
        <div class="demo-gif-top"><span class="demo-chip">${L.brand}</span><span class="demo-gif-title">${L.statusTitle}</span></div>
        <div class="demo-sidebar-panel">
          <div class="demo-section-label">${L.workspaces}</div>
          ${wsRow({ title: L.ws.dashboard, badges: running ? [['running', 1], ['done', 1]] : [['done', 2]], current: true })}
          ${wsRow({ title: L.ws.notes, badges: [['waiting', 1]] })}
          ${wsRow({ title: L.ws.billing, badges: [['failed', 1]] })}
        </div>
        <div class="demo-phase">${running ? L.phaseRunning : L.phaseDone}</div>
      </div>`
  }

  function msState(frame) {
    if (frame < 5) return { selected: [], step: 0 }
    if (frame < 10) return { selected: [0], step: 1 }
    if (frame < 15) return { selected: [0, 1, 2], step: 2 }
    if (frame < 20) return { selected: [2], step: 3 }
    if (frame < 25) return { selected: [0, 1, 2], step: 4 }
    return { selected: [0, 1, 2], step: 5 }
  }

  function renderMultiSelect(frame) {
    const state = msState(frame)
    const has = (index) => state.selected.includes(index)
    const tasks = [L.ms.rows[0], L.ms.rows[1], L.ms.rows[2]]
    const plainClick = state.step === 1
    const shiftClick = state.step === 2
    const sessionRow = (index, tag = '', extra = '') => {
      const target = (plainClick && index === 0) || (shiftClick && index === 2)
      return `
      <div class="demo-session-row${target ? ' is-click-target' : ''}"${has(index) ? ' data-dsh-enh-selected' : ''}>
        <input class="dsh-enh-row-check" type="checkbox" ${has(index) ? 'checked' : ''}>
        <span class="demo-session-title">${tasks[index]}</span>${extra}${tag}
      </div>`
    }
    const hint = plainClick
      ? `<div class="demo-ms-hint"><span class="demo-hint-dot"></span>${L.ms.hintPlain}</div>`
      : (shiftClick ? `<div class="demo-ms-hint"><kbd class="demo-key">${L.ms.hintShift}</kbd><span>${L.ms.hintShiftClick}</span></div>` : '')
    const n = state.selected.length
    return `
      <div class="demo-multiselect">
        <div class="demo-gif-top"><span class="demo-chip">${L.brand}</span><span class="demo-gif-title">${L.ms.title}</span></div>
        <div class="demo-ms-body">
          <div class="demo-sidebar-panel demo-ms-sidebar">
            <div class="demo-section-label">${L.workspaces}</div>
            <div class="demo-ws-row" data-dsh-enh-multi-active>
              <span class="demo-caret">▾</span><span class="demo-folder">${ICONS.folder}</span><span class="demo-ws-title">${L.ws.dashboard}</span>
              <span class="dsh-enh-ws-badge">${L.ms.selecting}</span>
            </div>
            ${sessionRow(0, '', plainClick || shiftClick ? `<span class="demo-anchor-tag">${L.ms.anchorTag}</span>` : '')}
            ${sessionRow(1)}
            ${sessionRow(2, `<span class="demo-tag">${L.ms.archived}</span>`)}
            <div class="demo-session-row is-blank">${L.ms.blank}</div>
            ${wsRow({ title: L.ws.notes, badges: [['done', 1]] })}
          </div>
          <div class="demo-ms-menu-col">
            ${hint}
            <div class="demo-menu">
              <button class="dsh-enh-menu-item" type="button"><span class="dsh-enh-menu-icon">${ICONS.folder}</span><span class="dsh-enh-menu-label">${L.ms.open}</span></button>
              <button class="dsh-enh-menu-item" type="button"><span class="dsh-enh-menu-icon">${ICONS.eye}</span><span class="dsh-enh-menu-label">${L.ms.hide}</span></button>
              <button class="dsh-enh-menu-item" type="button"><span class="dsh-enh-menu-icon">${ICONS.checkBox}</span><span class="dsh-enh-menu-label">${L.ms.selectAll}</span></button>
              <button class="dsh-enh-menu-item" type="button"><span class="dsh-enh-menu-icon">${ICONS.archive}</span><span class="dsh-enh-menu-label">${L.ms.selectArchived}</span></button>
              <button class="dsh-enh-menu-item dsh-enh-menu-item-danger" type="button" ${n === 0 ? 'disabled' : ''}><span class="dsh-enh-menu-icon dsh-enh-menu-danger-color">${ICONS.trash}</span><span class="dsh-enh-menu-label dsh-enh-menu-danger-color">${L.ms.bulk(n)}</span></button>
              <button class="dsh-enh-menu-item" type="button"><span class="dsh-enh-menu-icon">${ICONS.cancel}</span><span class="dsh-enh-menu-label">${L.ms.cancel}</span></button>
            </div>
            <p class="demo-menu-note">${L.ms.note}</p>
          </div>
        </div>
        <div class="demo-phase">${L.ms.steps[state.step]}</div>
      </div>`
  }

  function trashRowHtml(row, saved) {
    const title = L.trash.sessions[row.key]
    const age = row.unit === 'hours' ? L.trash.ageHours(row.age) : L.trash.ageDays(row.age)
    return `
      <label class="dsh-enh-trash-row">
        <input class="dsh-enh-trash-check" type="checkbox">
        <div class="dsh-enh-trash-main">
          <div class="dsh-enh-trash-name">${title}</div>
          <div class="dsh-enh-trash-meta">
            <span class="dsh-enh-trash-ws">${L.trash.workspace(L.ws[row.ws])}</span>
            <span>${age}</span>
            <span class="dsh-enh-trash-remaining">${L.trash.daysLeft(row.left(saved))}</span>
            <span>${row.size}</span>
            ${row.childCount > 0 ? `<span>${L.trash.children(row.childCount)}</span>` : ''}
          </div>
        </div>
      </label>`
  }

  function trashCard({ draft, saved, dirty, saving, rows }) {
    const valid = /^\d+$/.test(String(draft)) && Number(draft) >= 1
    const canSave = valid && dirty && !saving
    return `
      <div class="dsh-enh-trash-panel">
        <div class="dsh-enh-trash-head">
          <div class="dsh-enh-trash-head-title">${L.trash.panelTitle}</div>
          <div class="dsh-enh-trash-hint">${L.trash.hint}</div>
          <div class="dsh-enh-trash-actions">
            <button class="dsh-enh-btn" type="button" disabled>${L.trash.restore}</button>
            <button class="dsh-enh-btn dsh-enh-btn-danger" type="button" disabled>${L.trash.purge}</button>
            <button class="dsh-enh-btn" type="button"${saving ? ' disabled' : ''}>${L.trash.refresh}</button>
          </div>
        </div>
        <div class="dsh-enh-retention">
          <div class="dsh-enh-retention-row">
            <label class="dsh-enh-retention-label">${L.trash.retentionLabel}<input class="dsh-enh-retention-input" type="number" value="${draft}"${saving ? ' disabled' : ''}></label>
            <span class="dsh-enh-retention-unit">${L.trash.unit}</span>
            <button class="dsh-enh-btn" type="button"${canSave ? '' : ' disabled'}>${saving ? L.trash.saving : L.trash.save}</button>
            ${dirty ? `<span class="dsh-enh-retention-dirty">${L.trash.dirty}</span>` : ''}
          </div>
          <div class="dsh-enh-retention-hint">${L.trash.retentionHint(saved)}</div>
        </div>
        <div class="dsh-enh-trash-list">
          <label class="dsh-enh-trash-row">
            <input class="dsh-enh-trash-check" type="checkbox"${saving ? ' disabled' : ''}>
            <div class="dsh-enh-trash-main"><div class="dsh-enh-trash-name">${L.trash.selectAll}</div></div>
          </label>
          ${rows.map((row) => trashRowHtml(row, saved)).join('')}
        </div>
        <div class="dsh-enh-trash-foot">
          <button class="dsh-enh-btn dsh-enh-btn-danger" type="button"${saving ? ' disabled' : ''}>${L.trash.empty(rows.length)}</button>
        </div>
      </div>`
  }

  const staticRows = L.trash.staticRows.map((row) => Object.assign({}, row, {
    ws: row.key === 'retry' ? 'dashboard' : (row.key === 'refactor' ? 'notes' : 'docs'),
    left: () => row.left,
  }))

  function renderTrashStatic() {
    return `
      <div class="demo-trash">
        <div class="demo-gif-top"><span class="demo-chip">${L.brand}</span><span class="demo-gif-title">${L.trash.title}</span></div>
        <div class="demo-trash-card">
          ${trashCard({ draft: '30', saved: 30, dirty: false, saving: false, rows: staticRows })}
        </div>
      </div>`
  }

  function renderTrashGif(frame) {
    const before = [
      { key: 'retry', ws: 'dashboard', unit: 'days', age: 10, size: '1.4 MB', childCount: 0, left: (saved) => Math.max(0, saved - 10) },
      { key: 'refactor', ws: 'notes', unit: 'days', age: 1, size: '2.1 MB', childCount: 0, left: (saved) => Math.max(0, saved - 1) },
      { key: 'docs', ws: 'docs', unit: 'days', age: 3, size: '860 KB', childCount: 1, left: (saved) => Math.max(0, saved - 3) },
    ]
    let draft = '30'
    let saved = 30
    let dirty = false
    let saving = false
    let rows = before
    let phase = L.trash.gifSteps.default
    if (frame >= 6 && frame <= 10) {
      draft = '7'
      dirty = true
      phase = L.trash.gifSteps.edit
    } else if (frame === 11) {
      draft = '7'
      dirty = true
      saving = true
      phase = L.trash.gifSteps.saving
    } else if (frame >= 12) {
      draft = '7'
      saved = 7
      rows = before.filter((row) => row.age < saved)
      phase = L.trash.gifSteps.saved
    }
    return `
      <div class="demo-trash is-gif">
        <div class="demo-gif-top"><span class="demo-chip">${L.brand}</span><span class="demo-gif-title">${L.trash.title}</span></div>
        <div class="demo-trash-card">
          ${trashCard({ draft, saved, dirty, saving, rows })}
        </div>
        <div class="demo-phase">${phase}</div>
      </div>`
  }

  function renderWorkspaceMenu() {
    return `
      <div class="demo-workspace-menu">
        <div class="demo-gif-top"><span class="demo-chip">${L.brand}</span><span class="demo-gif-title">${L.menu.title}</span></div>
        <div class="demo-menu-scene-body">
          <div class="demo-sidebar-panel demo-menu-panel">
            <div class="demo-section-label">${L.workspaces}</div>
            <div class="demo-ws-row is-current">
              <span class="demo-caret">▾</span><span class="demo-folder">${ICONS.folder}</span><span class="demo-ws-title">${L.ws.dashboard}</span>
              ${cluster([['running', 1], ['done', 2]])}
              <span class="demo-dots">…</span>
            </div>
            <div class="demo-menu demo-ws-menu">
              <button class="dsh-enh-menu-item" type="button"><span class="dsh-enh-menu-icon">${ICONS.folder}</span><span class="dsh-enh-menu-label">${L.menu.open}</span></button>
              <button class="dsh-enh-menu-item" type="button"><span class="dsh-enh-menu-icon">${ICONS.eye}</span><span class="dsh-enh-menu-label">${L.menu.hide}</span></button>
              <button class="dsh-enh-menu-item" type="button"><span class="dsh-enh-menu-icon">${ICONS.select}</span><span class="dsh-enh-menu-label">${L.menu.select}</span></button>
            </div>
            ${wsRow({ title: L.ws.notes, badges: [['done', 1]] })}
            ${wsRow({ title: L.ws.billing, badges: [['failed', 1]] })}
          </div>
          <div class="demo-side-panel demo-view-panel">
            <div class="demo-section-label">${L.menu.viewCard}</div>
            <div class="demo-view-toggle">
              <span class="demo-view-icon">${ICONS.eye}</span><span>${L.menu.showHidden}</span><span class="demo-switch" aria-hidden="true"></span>
            </div>
            <p class="demo-view-note">${L.menu.note}</p>
            <div class="demo-hidden-example">
              <div class="demo-ws-row"><span class="demo-caret">▸</span><span class="demo-folder">${ICONS.folder}</span><span class="demo-ws-title">old-prototype</span><span class="demo-tag">${L.menu.hiddenTag}</span></div>
              <div class="demo-menu">
                <button class="dsh-enh-menu-item" type="button"><span class="dsh-enh-menu-icon">${ICONS.eye}</span><span class="dsh-enh-menu-label">${L.menu.unhide}</span></button>
              </div>
            </div>
          </div>
        </div>
      </div>`
  }

  const root = document.getElementById('stage')

  window.__renderFrame = function renderFrame(frame, total) {
    if (scene === 'hero') root.innerHTML = renderHero()
    else if (scene === 'workspace-menu') root.innerHTML = renderWorkspaceMenu()
    else if (scene === 'status') root.innerHTML = renderStatus(frame)
    else if (scene === 'multiselect') root.innerHTML = renderMultiSelect(frame)
    else if (scene === 'trash') root.innerHTML = renderTrashStatic()
    else if (scene === 'trash-gif') root.innerHTML = renderTrashGif(frame)
    else root.innerHTML = ''

    // Deterministic spinner orientation: real CSS animation is disabled in the
    // captured frames, and each GIF frame rotates the icon 30°. 24 frames at
    // 100 ms reproduce the plugin's 1.2 s-per-turn spinner.
    const angle = scene === 'status' ? (frame * 30) % 360 : 35
    for (const icon of root.querySelectorAll('.dsh-enh-ws-status-icon[data-state="ongoing"]')) {
      icon.style.animation = 'none'
      icon.style.transform = `rotate(${angle}deg)`
    }
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))
  }

  window.__renderFrame(0, 1).then(() => { window.__READY__ = true })
})()
