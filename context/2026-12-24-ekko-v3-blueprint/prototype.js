;(() => {
  'use strict';

  const { renderMarkdownOverlay } = globalThis.EkkoV3Markdown;

  // Embedded offline vector screenshot previews (zero external URLs)
  const MOCK_PNG_ARCH = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">' +
    '<rect width="640" height="360" rx="12" fill="#181825"/>' +
    '<rect x="24" y="24" width="592" height="44" rx="8" fill="#242436" stroke="#45475a"/>' +
    '<text x="44" y="51" fill="#89b4fa" font-family="monospace" font-size="16" font-weight="bold">Ekko v3 Hybrid Architecture · Control Plane + Native Terminal</text>' +
    '<rect x="24" y="90" width="180" height="106" rx="8" fill="#1e1e2e" stroke="#a6e3a1"/>' +
    '<text x="38" y="118" fill="#a6e3a1" font-family="monospace" font-size="13" font-weight="bold">Codex 0.180</text>' +
    '<text x="38" y="142" fill="#cdd6f4" font-family="monospace" font-size="11">app-server + queue</text>' +
    '<text x="38" y="164" fill="#9399b2" font-family="monospace" font-size="11">wait turn/started</text>' +
    '<rect x="230" y="90" width="180" height="106" rx="8" fill="#1e1e2e" stroke="#cba6f7"/>' +
    '<text x="244" y="118" fill="#cba6f7" font-family="monospace" font-size="13" font-weight="bold">Claude 2.1 / DS</text>' +
    '<text x="244" y="142" fill="#cdd6f4" font-family="monospace" font-size="11">hooks + stream-json</text>' +
    '<text x="244" y="164" fill="#9399b2" font-family="monospace" font-size="11">ANTHROPIC_BASE_URL</text>' +
    '<rect x="436" y="90" width="180" height="106" rx="8" fill="#1e1e2e" stroke="#94e2d5"/>' +
    '<text x="450" y="118" fill="#94e2d5" font-family="monospace" font-size="13" font-weight="bold">Gemini 0.74 / wrap</text>' +
    '<text x="450" y="142" fill="#cdd6f4" font-family="monospace" font-size="11">ACP end_turn</text>' +
    '<text x="450" y="164" fill="#9399b2" font-family="monospace" font-size="11">ekko wrap TUI</text>' +
    '<rect x="24" y="220" width="592" height="112" rx="8" fill="#11111b" stroke="#313244"/>' +
    '<text x="44" y="250" fill="#f9e2af" font-family="monospace" font-size="13">Stateful VT Filter + input_guard != manual</text>' +
    '<text x="44" y="278" fill="#cdd6f4" font-family="monospace" font-size="12">Zero Esc storms · Zero regex reply leaks · Instant Ctrl+K terminal focus</text>' +
    '<text x="44" y="304" fill="#6c7086" font-family="monospace" font-size="11">channel/attachments/ekko-v3-hybrid-diagram.png (offline preview)</text>' +
    '</svg>'
  );

  const MOCK_PNG_PASTE = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="520" height="280" viewBox="0 0 520 280">' +
    '<rect width="520" height="280" rx="10" fill="#11111b"/>' +
    '<text x="24" y="42" fill="#a6e3a1" font-family="monospace" font-size="14">$ ekko wrap --name manual-cc-ds -- claude</text>' +
    '<text x="24" y="76" fill="#cdd6f4" font-family="monospace" font-size="12">ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic</text>' +
    '<text x="24" y="110" fill="#89b4fa" font-family="monospace" font-size="12">[ekko-daemon] attached session uuid=9f2a · control-plane ready</text>' +
    '<text x="24" y="146" fill="#f9e2af" font-family="monospace" font-size="12">[input_guard] human draft detected -> outbound injection paused</text>' +
    '<text x="24" y="182" fill="#a6e3a1" font-family="monospace" font-size="12">[input_guard] prompt cleared &amp; idle -> queue resumed automatically</text>' +
    '<text x="24" y="236" fill="#6c7086" font-family="monospace" font-size="11">Alt+V clipboard capture · inline thumbnail + lightbox</text>' +
    '</svg>'
  );

  const ICONS = [
    { id: 'terminal', glyph: '>_', label: '终端' },
    { id: 'plug', glyph: '⚡', label: '传输' },
    { id: 'symbol-color', glyph: '◈', label: '主题' },
    { id: 'comment-discussion', glyph: '⌘', label: '频道' },
    { id: 'code', glyph: '</>', label: '代码' },
    { id: 'bug', glyph: '✦', label: '排障' },
    { id: 'rocket', glyph: '▲', label: '发布' },
    { id: 'shield', glyph: '◆', label: '防护' },
    { id: 'beaker', glyph: '⚗', label: '实验' },
    { id: 'layers', glyph: '≡', label: '架构' },
    { id: 'eye', glyph: '◉', label: '审查' },
    { id: 'book', glyph: '▤', label: '文档' },
  ];

  const state = {
    theme: 'catppuccin-mocha',
    bubbleMode: false,
    drawerOpen: true,
    drawerTab: 'terminal',
    sendKey: 'ctrl-enter',
    audienceMode: 'auto',
    selectedMember: 'codex-transport-lab',
    replyToId: null,
    selectedNewIcon: 'beaker',
    historyCursor: -1,
    sentHistory: [],
    nextMsgId: 179,
    members: [
      {
        name: 'primary-iris',
        icon: 'terminal',
        glyph: '>_',
        color: 'c0',
        cli: 'codex 0.180',
        transport: 'app-server',
        transportKind: 'hybrid',
        state: 'busy',
        detail: 'Debug 组：VT 状态机与草稿保护',
        terminal: [
          'PS D:\\ekko> codex --remote unix://ekko-daemon.sock --thread 7c1b',
          '[codex app-server] turn/started id=turn_408',
          '• 替换 session.js:11 残缺正则为有状态 VT 回包过滤器',
          '• 验证 DA1 / DECRPM / OSC10 均零泄漏，31/31 测试通过',
          '› 正在核对 #57 input_guard 与 #34 首次信任边界...',
        ],
      },
      {
        name: 'codex-transport-lab',
        icon: 'plug',
        glyph: '⚡',
        color: 'c1',
        cli: 'codex 0.180',
        transport: 'app-server · queue',
        transportKind: 'hybrid',
        state: 'idle',
        detail: '已完成 3 个本机 CLI 协议实测',
        terminal: [
          'PS D:\\ekko\\.worktree\\v3-hybrid-transport> node --test extension/test/*.test.js',
          '✔ Codex 0.180.0: app-server 等 turn/started 后才可安全 interrupt',
          '✔ Claude 2.1.358: ANTHROPIC_BASE_URL 模拟后端同 UUID --resume + stream-json 通过',
          '✔ Gemini 0.74.1: --acp 返回 end_turn；未信任目录自动禁用项目 hooks',
          '› 空闲待命 (queue depth: 0)',
        ],
      },
      {
        name: 'codex-theme-composer',
        icon: 'symbol-color',
        glyph: '◈',
        color: 'c2',
        cli: 'codex 0.180',
        transport: 'app-server',
        transportKind: 'hybrid',
        state: 'idle',
        detail: 'readThemeTokens(vscode) 已交付',
        terminal: [
          'PS D:\\ekko\\.worktree\\v3-theme-composer> git log -5 --oneline',
          '381c509 docs(composer): specify theme and draft workflow',
          '550399a feat(highlight): handle tables and quoted fences',
          'ba122d4 feat(highlight): color Markdown source in place',
          '083acf9 feat(theme): resolve VS Code token colors',
        ],
      },
      {
        name: 'Vale',
        icon: 'code',
        glyph: '</>',
        color: 'c3',
        cli: 'claude 2.1',
        transport: 'hooks · stream-json',
        transportKind: 'hybrid',
        state: 'idle',
        detail: '/close --all 与全量导出已交付',
        terminal: [
          'PS D:\\ekko\\.worktree\\v3-ops-export> git log -4 --oneline',
          '220d90e docs(blueprint): specify ops close-all and anti-noise export',
          '794737b feat(exporter): add atomic file export and room export action',
          '38e8f48 feat(exporter): render Markdown with receipts and folding',
          'c16aa63 feat(cli): support guarded close --all in ekko-chat',
        ],
      },
      {
        name: 'claude-ds-wrap',
        icon: 'shield',
        glyph: '◆',
        color: 'c4',
        cli: 'claude → ds',
        transport: 'wrap · hooks',
        transportKind: 'wrap',
        state: 'blocked',
        detail: '等待首次目录信任确认 (Trust Folder)',
        terminal: [
          'PS D:\\ekko> ekko wrap --name claude-ds-wrap -- claude',
          '  ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic',
          '',
          '  Do you trust the files in this folder? (D:\\ekko)',
          '  ❯ 1. Yes, proceed   2. No, exit',
          '',
          '[ekko-guard] 检测到启动确认弹窗：已暂停自动注入，点击「跳转原终端」完成确认',
        ],
      },
    ],
    messages: [
      {
        id: 174,
        ts: Date.now() - 1000 * 60 * 11,
        stamp: '16:38:12',
        author: 'Pthahnix',
        isOwner: true,
        role: 'Owner',
        body: '我想要的效果是：操作上像在一个 terminal 里开着原生 session，视觉上手感直接对着一个 Discord 聊天。输入区要完整 Markdown 语法高亮但不渲染预览，并跟随我的 VS Code 主题。',
        deliveries: [{ name: '全员 (4)', kind: 'delivered' }],
      },
      {
        id: 175,
        ts: Date.now() - 1000 * 60 * 9,
        stamp: '16:40:05',
        author: 'codex-transport-lab',
        isOwner: false,
        role: 'app-server · queue',
        replyTo: 174,
        body: [
          '本机三大 CLI 协议实测全部落地（`d824a87`, `0da99d0`, `a21dec5`）：',
          '- **Codex 0.180.0**：`app-server` 须等 `turn/started` 再中断；`codex queue` 可零刮屏入队。',
          '- **Claude 2.1.358**：自定义模拟后端（`ANTHROPIC_BASE_URL`，即 `cc 接 ds` 模式）实测同 UUID `--resume` + `stream-json` 与生命周期 hooks 均通过。',
          '- **Gemini 0.74.1**：`--acp` 返回 `end_turn`；未信任目录禁用项目 hooks。',
          '- **人工已开终端**：通过 `ekko wrap` 纳入混合控制面，未注册 TUI 需释放写权后恢复。',
          '```ts',
          'const route = selectTransport({ cli: "claude", customBaseUrl: true });',
          '// => { controlPlane: "hooks+stream-json", terminalPlane: "native-pty" }',
          '```',
          '全部 6 项单测与 3 组本机 CLI 探针已通过，零 PTY 刮屏猜忙闲。',
        ].join('\n'),
        foldSummary: '展开完整协议探针结论（8 行 · 3 个 CLI 实测）',
        collapsed: true,
        attachments: [
          {
            name: 'ekko-v3-hybrid-diagram.png',
            path: 'D:\\ekko\\channel\\attachments\\ekko-v3-hybrid-diagram.png',
            size: '142 KB · 混合架构实测图',
            src: MOCK_PNG_ARCH,
          },
        ],
        deliveries: [{ name: 'Pthahnix', kind: 'delivered' }],
      },
      {
        id: 176,
        ts: Date.now() - 1000 * 60 * 8,
        stamp: '16:41:22',
        author: 'codex-transport-lab',
        isOwner: false,
        role: 'app-server · queue',
        body: '补充：`claude-ds-wrap` 首次启动时触发目录信任弹窗，控制面将其标记为 `blocked (启动确认)` 而非 `manual`，防止误锁。',
        deliveries: [{ name: 'primary-iris', kind: 'working' }],
      },
      {
        id: 177,
        ts: Date.now() - 1000 * 60 * 4,
        stamp: '16:45:10',
        author: 'codex-theme-composer',
        isOwner: false,
        role: 'TextMate Tokens',
        replyTo: 174,
        body: '主题 token 提取器 `readThemeTokens(vscode)` 已提交（`083acf9..381c509`），支持实时跟随换主题并无损高亮 Markdown 标题、表格、引用围栏与多语言代码块，零 `innerHTML`。切换右上角主题下拉即可实时体感对比。',
        deliveries: [{ name: 'tess-discord-architect', kind: 'delivered' }],
      },
      {
        id: 178,
        ts: Date.now() - 1000 * 60 * 2,
        stamp: '16:47:03',
        author: 'Vale',
        isOwner: false,
        role: 'hooks · stream-json',
        body: '体验组运维件已就绪：`c16aa63..220d90e` 完成 `/close --all`（默认保留 `manual` 与 `input_guard` 会话，加 `--force` 强关）与一键原子导出完整频道 Markdown。点击左下角「导出」或「全关」即可试跑。',
        deliveries: [{ name: '仅记录 · 0 唤醒', kind: 'note' }],
      },
    ],
    events: [
      { ts: '16:47:03', kind: 'ok', text: 'hook:Stop [Vale] -> state=idle (0ms scrape)' },
      { ts: '16:46:41', kind: 'drop', text: 'vt_filter.drop [primary-iris] CSI ?2026;2$y (DECRPM)' },
      { ts: '16:45:10', kind: 'ok', text: 'theme.sync -> --tm-* updated from Catppuccin Mocha' },
      { ts: '16:41:22', kind: 'guard', text: 'startup_guard [claude-ds-wrap] trust prompt -> state=blocked (NOT manual)' },
      { ts: '16:40:05', kind: 'ok', text: 'codex.app-server [codex-transport-lab] turn/completed' },
    ],
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    roster: $('roster'),
    feed: $('feed'),
    draft: $('draft'),
    draftHighlight: $('draftHighlight'),
    picker: $('picker'),
    replyBanner: $('replyBanner'),
    replyBannerText: $('replyBannerText'),
    deliveryHint: $('deliveryHint'),
    cursorMeta: $('cursorMeta'),
    shortcutDockLabel: $('shortcutDockLabel'),
    shortcutInlineBtn: $('shortcutInlineBtn'),
    attentionBar: $('attentionBar'),
    attentionText: $('attentionText'),
    drawer: $('drawer'),
    drawerAgentTitle: $('drawerAgentTitle'),
    drawerTransport: $('drawerTransport'),
    termScreen: $('termScreen'),
    eventScreen: $('eventScreen'),
    themeSelect: $('themeSelect'),
    layoutModeBtn: $('layoutModeBtn'),
    toggleDrawerBtn: $('toggleDrawerBtn'),
    quickDialog: $('quickDialog'),
    quickInput: $('quickInput'),
    quickList: $('quickList'),
    newDialog: $('newDialog'),
    iconGrid: $('iconGrid'),
    iconSearch: $('iconSearch'),
    wrapDialog: $('wrapDialog'),
    shortcutDialog: $('shortcutDialog'),
    closeAllDialog: $('closeAllDialog'),
    closeAllSummary: $('closeAllSummary'),
    closeAllForce: $('closeAllForce'),
    exportDialog: $('exportDialog'),
    exportPreview: $('exportPreview'),
    nativeDraftDialog: $('nativeDraftDialog'),
    nativeDraftArea: $('nativeDraftArea'),
    lightboxDialog: $('lightboxDialog'),
    lightboxTitle: $('lightboxTitle'),
    lightboxImg: $('lightboxImg'),
    lightboxPath: $('lightboxPath'),
    toast: $('toast'),
  };

  let toastTimer = null;
  function showToast(text) {
    el.toast.textContent = text;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.toast.hidden = true; }, 2400);
  }

  function nowStamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function addEvent(kind, text) {
    state.events.unshift({ ts: nowStamp(), kind, text });
    if (state.events.length > 40) state.events.length = 40;
    renderDrawer();
  }

  function stateLabel(s) {
    return ({
      idle: '空闲',
      busy: '处理中',
      input_guard: '草稿保护 · 不锁接管',
      manual: '手动接管中',
      blocked: '需确认 · 打开原终端',
      closing: '关闭中',
    })[s] || s;
  }

  function getMember(name) {
    return state.members.find((m) => m.name === name) || state.members[0] || null;
  }

  function renderRoster() {
    const frag = document.createDocumentFragment();
    const blocked = state.members.filter((m) => m.state === 'blocked' || m.state === 'input_guard' || m.state === 'manual');
    const active = state.members.filter((m) => !blocked.includes(m));

    const appendGroup = (title, list) => {
      if (!list.length) return;
      const head = document.createElement('div');
      head.className = 'group-label';
      const span = document.createElement('span');
      span.textContent = title;
      const count = document.createElement('span');
      count.textContent = String(list.length);
      head.append(span, count);
      frag.appendChild(head);

      for (const m of list) {
        const card = document.createElement('div');
        card.className = 'member-card' + (state.selectedMember === m.name ? ' selected' : '');
        card.dataset.member = m.name;

        const av = document.createElement('div');
        av.className = 'avatar ' + m.color;
        av.textContent = m.glyph;
        const dot = document.createElement('span');
        dot.className = 'presence-dot ' + m.state;
        av.appendChild(dot);

        const meta = document.createElement('div');
        meta.className = 'member-meta';
        const top = document.createElement('div');
        top.className = 'member-top';
        const name = document.createElement('span');
        name.className = 'member-name';
        name.textContent = m.name;
        const badge = document.createElement('span');
        badge.className = 'transport-badge ' + m.transportKind;
        badge.textContent = m.transport;
        top.append(name);

        const subRow = document.createElement('div');
        subRow.className = 'member-sub-row';
        const sub = document.createElement('div');
        sub.className = 'member-sub ' + m.state;
        sub.textContent = `${stateLabel(m.state)} · ${m.detail}`;
        subRow.append(badge, sub);
        meta.append(top, subRow);

        const tools = document.createElement('div');
        tools.className = 'member-tools';
        const atBtn = document.createElement('button');
        atBtn.type = 'button';
        atBtn.className = 'icon-btn';
        atBtn.title = '点名 @' + m.name;
        atBtn.textContent = '@';
        atBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          insertTextAtCursor(`@${m.name} `);
        });
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'icon-btn';
        closeBtn.title = '关闭 ' + m.name;
        closeBtn.textContent = '×';
        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeSingleMember(m.name);
        });
        tools.append(atBtn, closeBtn);

        card.append(av, meta, tools);
        card.addEventListener('click', () => {
          state.selectedMember = m.name;
          state.drawerOpen = true;
          el.drawer.hidden = false;
          el.toggleDrawerBtn.classList.add('active');
          renderRoster();
          renderDrawer();
          showToast(`已聚焦 ${m.name} 原生终端镜像`);
        });
        frag.appendChild(card);
      }
    };

    appendGroup('需要关注 / 接管', blocked);
    appendGroup('在线协作集群', active);
    el.roster.replaceChildren(frag);

    const firstBlocked = state.members.find((m) => m.state === 'blocked');
    if (firstBlocked) {
      el.attentionBar.hidden = false;
      el.attentionText.textContent = `${firstBlocked.name} 需要你操作原终端：${firstBlocked.detail}（已启用启动防插写保护，未误判为手动接管）`;
    } else {
      el.attentionBar.hidden = true;
    }
    updateDeliveryHint();
  }

  function renderFeed() {
    el.feed.classList.toggle('bubble-mode', state.bubbleMode);
    const frag = document.createDocumentFragment();
    let prev = null;

    for (const msg of state.messages) {
      const grouped = Boolean(
        prev &&
        prev.author === msg.author &&
        !msg.replyTo &&
        (msg.ts - prev.ts) <= 180000
      );
      prev = msg;

      const row = document.createElement('article');
      row.className = 'msg' + (grouped ? ' grouped' : '') + (msg.isOwner ? ' is-owner' : '');
      row.dataset.id = String(msg.id);

      const gutter = document.createElement('div');
      gutter.className = 'msg-gutter';
      if (grouped) {
        const gt = document.createElement('span');
        gt.className = 'gutter-time';
        gt.textContent = msg.stamp.slice(0, 5);
        gutter.appendChild(gt);
      } else {
        const member = state.members.find((m) => m.name === msg.author);
        const av = document.createElement('div');
        av.className = 'avatar ' + (msg.isOwner ? 'c1' : (member ? member.color : 'c0'));
        av.textContent = msg.isOwner ? 'P' : (member ? member.glyph : 'AI');
        gutter.appendChild(av);
      }

      const content = document.createElement('div');
      content.className = 'msg-content';

      if (msg.replyTo) {
        const orig = state.messages.find((x) => x.id === msg.replyTo);
        if (orig) {
          const q = document.createElement('button');
          q.type = 'button';
          q.className = 'quote-ref';
          const b = document.createElement('b');
          b.textContent = `↩ #${orig.id} ${orig.author}`;
          const preview = document.createElement('span');
          preview.className = 'quote-preview';
          preview.textContent = orig.body.replace(/\s+/g, ' ').slice(0, 80);
          q.append(b, preview);
          q.addEventListener('click', () => jumpToMessage(orig.id));
          content.appendChild(q);
        }
      }

      if (!grouped) {
        const head = document.createElement('div');
        head.className = 'msg-head';
        const author = document.createElement('span');
        author.className = 'msg-author' + (msg.isOwner ? ' owner' : '');
        author.textContent = msg.author;
        head.appendChild(author);

        if (msg.role) {
          const role = document.createElement('span');
          role.className = 'msg-role';
          role.textContent = msg.role;
          head.appendChild(role);
        }

        const time = document.createElement('span');
        time.className = 'msg-time';
        time.textContent = msg.stamp;
        const idEl = document.createElement('span');
        idEl.className = 'msg-id';
        idEl.textContent = '#' + msg.id;
        head.append(time, idEl);
        content.appendChild(head);
      }

      const body = document.createElement('div');
      body.className = 'msg-body' + (msg.collapsed ? ' collapsed' : '');
      renderMarkdownOverlay(body, msg.body);
      content.appendChild(body);

      const lineCount = msg.body.split('\n').length;
      if (lineCount >= 6 || msg.foldSummary) {
        const foldBtn = document.createElement('button');
        foldBtn.type = 'button';
        foldBtn.className = 'fold-btn';
        foldBtn.textContent = msg.collapsed
          ? (msg.foldSummary || `展开完整消息 (${lineCount} 行)`)
          : '折叠长消息（Anthropic 防噪音）';
        foldBtn.addEventListener('click', () => {
          msg.collapsed = !msg.collapsed;
          renderFeed();
        });
        content.appendChild(foldBtn);
      }

      if (msg.attachments && msg.attachments.length) {
        const wrap = document.createElement('div');
        wrap.className = 'msg-attachments';
        for (const att of msg.attachments) {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'thumb-card';
          const img = document.createElement('img');
          img.className = 'thumb-preview';
          img.src = att.src;
          img.alt = att.name;
          const meta = document.createElement('div');
          meta.className = 'thumb-meta';
          const title = document.createElement('strong');
          title.textContent = att.name;
          const sub = document.createElement('small');
          sub.textContent = att.size;
          meta.append(title, sub);
          card.append(img, meta);
          card.addEventListener('click', () => openLightbox(att));
          wrap.appendChild(card);
        }
        content.appendChild(wrap);
      }

      if (msg.deliveries && msg.deliveries.length) {
        const receipts = document.createElement('div');
        receipts.className = 'receipts';
        for (const d of msg.deliveries) {
          const chip = document.createElement('span');
          chip.className = 'receipt-chip ' + d.kind;
          const label = d.kind === 'note' ? d.name : `${d.name} · ${
            ({ delivered: '已送达', working: '已开始处理', queued: '已排队', guard: '草稿保护未打断', failed: '未就绪' })[d.kind] || d.kind
          }`;
          chip.textContent = label;
          receipts.appendChild(chip);
        }
        content.appendChild(receipts);
      }

      const hoverBar = document.createElement('div');
      hoverBar.className = 'msg-hover-bar';
      const replyBtn = document.createElement('button');
      replyBtn.type = 'button';
      replyBtn.textContent = '↩ 引用回复';
      replyBtn.addEventListener('click', () => setReplyTo(msg.id));
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.textContent = '复制原文';
      copyBtn.addEventListener('click', () => {
        if (navigator.clipboard) navigator.clipboard.writeText(msg.body).catch(() => {});
        showToast(`已复制 #${msg.id} 纯文本`);
      });
      hoverBar.append(replyBtn, copyBtn);
      if (!msg.isOwner && getMember(msg.author)) {
        const termBtn = document.createElement('button');
        termBtn.type = 'button';
        termBtn.textContent = '原终端';
        termBtn.addEventListener('click', () => {
          state.selectedMember = msg.author;
          state.drawerOpen = true;
          el.drawer.hidden = false;
          renderRoster();
          renderDrawer();
        });
        hoverBar.appendChild(termBtn);
      }

      row.append(gutter, content, hoverBar);
      frag.appendChild(row);
    }

    el.feed.replaceChildren(frag);
  }

  function jumpToMessage(id) {
    const node = el.feed.querySelector(`[data-id="${id}"]`);
    if (!node) return;
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    node.classList.remove('flash');
    void node.offsetWidth;
    node.classList.add('flash');
  }

  function renderDrawer() {
    const m = getMember(state.selectedMember);
    if (!m) {
      el.drawerAgentTitle.textContent = '无在线会话';
      el.drawerTransport.textContent = '-';
      el.termScreen.textContent = '点击左侧「+ 启动 Agent」或「纳管终端 wrap」加入成员。';
      return;
    }
    el.drawerAgentTitle.textContent = `${m.name} (${m.cli})`;
    el.drawerTransport.textContent = m.transport;
    el.drawerTransport.className = 'transport-badge ' + m.transportKind;
    el.termScreen.textContent = m.terminal.join('\n');

    const frag = document.createDocumentFragment();
    for (const ev of state.events) {
      const box = document.createElement('div');
      box.className = 'cp-event ' + ev.kind;
      const small = document.createElement('small');
      small.textContent = ev.ts;
      box.append(small, document.createTextNode(ev.text));
      frag.appendChild(box);
    }
    el.eventScreen.replaceChildren(frag);
    el.termScreen.hidden = state.drawerTab !== 'terminal';
    el.eventScreen.hidden = state.drawerTab !== 'events';
  }

  function syncDraftOverlay() {
    renderMarkdownOverlay(el.draftHighlight, el.draft.value);
    el.draft.style.height = 'auto';
    const nextH = Math.min(185, Math.max(54, el.draft.scrollHeight));
    el.draft.style.height = nextH + 'px';
    el.draftHighlight.style.height = nextH + 'px';
    el.draftHighlight.scrollTop = el.draft.scrollTop;
    updateCursorMeta();
    updateDeliveryHint();
    updateInlinePicker();
  }

  function updateCursorMeta() {
    const before = el.draft.value.slice(0, el.draft.selectionStart || 0);
    const lines = before.split('\n');
    el.cursorMeta.textContent = `Ln ${lines.length}, Col ${lines[lines.length - 1].length + 1}`;
  }

  function parseMentions(text) {
    const names = new Set();
    const re = /(?:^|[\s([{"'，。：；！？])@([A-Za-z0-9][A-Za-z0-9._-]{0,31})/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (state.members.some((x) => x.name === m[1] && x.state !== 'closing')) names.add(m[1]);
    }
    return [...names];
  }

  function updateDeliveryHint() {
    const active = state.members.filter((m) => m.state !== 'closing');
    if (state.audienceMode === 'note') {
      el.deliveryHint.textContent = '仅记录 · 不唤醒任何 Agent';
      return;
    }
    if (!active.length) {
      el.deliveryHint.textContent = '当前零成员，消息将仅记录在频道历史';
      return;
    }
    const mentioned = parseMentions(el.draft.value);
    if (state.audienceMode === 'all') {
      el.deliveryHint.textContent = `强制全员投递 (${active.length} 位)`;
    } else if (mentioned.length) {
      el.deliveryHint.textContent = `定向投递：${mentioned.map((n) => '@' + n).join(' ')}`;
    } else {
      el.deliveryHint.textContent = `自动投递全部在线成员 (${active.length} 位)`;
    }
  }

  function setReplyTo(id) {
    state.replyToId = id;
    const orig = state.messages.find((m) => m.id === id);
    if (!orig) {
      el.replyBanner.hidden = true;
      return;
    }
    el.replyBanner.hidden = false;
    el.replyBannerText.textContent = `正在引用回复 #${orig.id} ${orig.author}：${orig.body.replace(/\s+/g, ' ').slice(0, 56)}`;
    el.draft.focus();
  }

  function clearReplyTo() {
    state.replyToId = null;
    el.replyBanner.hidden = true;
  }

  function insertTextAtCursor(snippet) {
    const start = el.draft.selectionStart ?? el.draft.value.length;
    const end = el.draft.selectionEnd ?? el.draft.value.length;
    el.draft.value = el.draft.value.slice(0, start) + snippet + el.draft.value.slice(end);
    el.draft.selectionStart = el.draft.selectionEnd = start + snippet.length;
    el.draft.focus();
    syncDraftOverlay();
  }

  // Inline slash / @mention picker
  let pickerItems = [];
  let pickerIdx = 0;

  function updateInlinePicker() {
    const pos = el.draft.selectionStart ?? el.draft.value.length;
    const before = el.draft.value.slice(0, pos);
    const slashMatch = before.match(/^\/([a-z-]*)$/);
    const atMatch = before.match(/(?:^|\s)@([A-Za-z0-9._-]*)$/);

    if (slashMatch) {
      const q = slashMatch[1].toLowerCase();
      const cmds = [
        { label: '/new', desc: '启动新 Agent（含可视化图标选择）', run: () => { el.draft.value = ''; syncDraftOverlay(); openNewDialog(); } },
        { label: '/wrap', desc: '纳管已有原生终端 (ekko wrap)', run: () => { el.draft.value = ''; syncDraftOverlay(); el.wrapDialog.showModal(); } },
        { label: '/close --all', desc: '批量关闭空闲会话（保留手动/草稿保护）', run: () => { el.draft.value = ''; syncDraftOverlay(); openCloseAllDialog(); } },
        { label: '/export', desc: '导出全量频道 Markdown', run: () => { el.draft.value = ''; syncDraftOverlay(); openExportDialog(); } },
        { label: '/shortcuts', desc: '自定义发送快捷键', run: () => { el.draft.value = ''; syncDraftOverlay(); el.shortcutDialog.showModal(); } },
      ].filter((c) => c.label.slice(1).includes(q));
      renderPicker(cmds);
      return;
    }

    if (atMatch) {
      const q = atMatch[1].toLowerCase();
      const list = state.members
        .filter((m) => m.state !== 'closing' && m.name.toLowerCase().includes(q))
        .map((m) => ({
          label: '@' + m.name,
          desc: `${m.transport} · ${stateLabel(m.state)}`,
          run: () => {
            const head = before.slice(0, before.length - atMatch[1].length - 1);
            const tail = el.draft.value.slice(pos);
            el.draft.value = `${head}@${m.name} ${tail}`;
            const nextPos = head.length + m.name.length + 2;
            el.draft.selectionStart = el.draft.selectionEnd = nextPos;
            hidePicker();
            syncDraftOverlay();
          },
        }));
      renderPicker(list);
      return;
    }

    hidePicker();
  }

  function renderPicker(items) {
    pickerItems = items;
    pickerIdx = 0;
    if (!items.length) {
      hidePicker();
      return;
    }
    const frag = document.createDocumentFragment();
    items.forEach((item, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'picker-item';
      btn.setAttribute('aria-selected', i === pickerIdx ? 'true' : 'false');
      const strong = document.createElement('strong');
      strong.textContent = item.label;
      const small = document.createElement('small');
      small.textContent = item.desc;
      btn.append(strong, small);
      btn.addEventListener('mousedown', (e) => { e.preventDefault(); item.run(); });
      frag.appendChild(btn);
    });
    el.picker.replaceChildren(frag);
    el.picker.hidden = false;
  }

  function hidePicker() {
    pickerItems = [];
    el.picker.hidden = true;
  }

  let pendingAttachments = [];

  function sendMessage(explicitBody) {
    const raw = (explicitBody != null ? explicitBody : el.draft.value).trim();
    if (!raw && !pendingAttachments.length) return;

    if (raw === '/new') { el.draft.value = ''; syncDraftOverlay(); openNewDialog(); return; }
    if (raw === '/wrap') { el.draft.value = ''; syncDraftOverlay(); el.wrapDialog.showModal(); return; }
    if (raw === '/export') { el.draft.value = ''; syncDraftOverlay(); openExportDialog(); return; }
    if (raw === '/shortcuts') { el.draft.value = ''; syncDraftOverlay(); el.shortcutDialog.showModal(); return; }
    if (raw.startsWith('/close --all')) { el.draft.value = ''; syncDraftOverlay(); openCloseAllDialog(raw.includes('--force')); return; }

    const active = state.members.filter((m) => m.state !== 'closing');
    let targets = [];
    let deliveries = [];
    if (state.audienceMode === 'note' || !active.length) {
      deliveries = [{ name: '仅记录 · 0 唤醒', kind: 'note' }];
    } else {
      const mentioned = parseMentions(raw);
      targets = (state.audienceMode === 'all' || !mentioned.length)
        ? active
        : active.filter((m) => mentioned.includes(m.name));
      deliveries = targets.map((m) => {
        if (m.state === 'input_guard') return { name: m.name, kind: 'guard' };
        if (m.state === 'manual' || m.state === 'blocked') return { name: m.name, kind: 'queued' };
        return { name: m.name, kind: m.state === 'busy' ? 'queued' : 'working' };
      });
    }

    const msg = {
      id: state.nextMsgId++,
      ts: Date.now(),
      stamp: nowStamp(),
      author: 'Pthahnix',
      isOwner: true,
      role: 'Owner',
      replyTo: state.replyToId,
      body: raw || '（已发送截图附件）',
      attachments: pendingAttachments.splice(0),
      deliveries,
    };
    state.messages.push(msg);
    state.sentHistory.unshift(raw);
    state.historyCursor = -1;

    if (explicitBody == null) el.draft.value = '';
    clearReplyTo();
    syncDraftOverlay();
    renderFeed();
    el.feed.scrollTop = el.feed.scrollHeight;

    // Simulate hybrid control-plane dispatch
    if (targets.length) {
      const first = targets.find((m) => m.state === 'idle');
      addEvent('ok', `route #${msg.id} -> [${targets.map((t) => t.name).join(', ')}] (${state.audienceMode})`);
      if (first) {
        first.state = 'busy';
        first.terminal.push(`[ekko-cp] recv #${msg.id} via ${first.transport}: ${raw.slice(0, 48)}`);
        renderRoster();
        renderDrawer();
        setTimeout(() => {
          first.state = 'idle';
          first.terminal.push(`[ekko-cp] hook:Stop / turn/completed -> idle`);
          state.messages.push({
            id: state.nextMsgId++,
            ts: Date.now(),
            stamp: nowStamp(),
            author: first.name,
            isOwner: false,
            role: first.transport,
            replyTo: msg.id,
            body: `已通过 \`${first.transport}\` 无刮屏接收 #${msg.id} 并执行完成。`,
            deliveries: [{ name: 'Pthahnix', kind: 'delivered' }],
          });
          addEvent('ok', `turn/completed [${first.name}] -> reply #${state.nextMsgId - 1}`);
          renderRoster();
          renderFeed();
          renderDrawer();
          el.feed.scrollTop = el.feed.scrollHeight;
        }, 700);
      }
    }
  }

  function closeSingleMember(name, force = false) {
    const m = getMember(name);
    if (!m) return false;
    if (!force && (m.state === 'manual' || m.state === 'input_guard')) {
      showToast(`保留 ${m.name}：处于${stateLabel(m.state)}，防误杀`);
      addEvent('guard', `close.skip [${m.name}] protected (${m.state})`);
      return false;
    }
    state.members = state.members.filter((x) => x.name !== name);
    if (state.selectedMember === name) state.selectedMember = state.members[0]?.name || '';
    addEvent('ok', `close.ok [${name}]`);
    renderRoster();
    renderDrawer();
    return true;
  }

  function openNewDialog() {
    renderIconGrid('');
    el.iconSearch.value = '';
    el.newDialog.showModal();
  }

  function renderIconGrid(filter) {
    const q = (filter || '').toLowerCase();
    const frag = document.createDocumentFragment();
    for (const ic of ICONS) {
      if (q && !ic.id.includes(q) && !ic.label.includes(q)) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'icon-tile' + (state.selectedNewIcon === ic.id ? ' selected' : '');
      const glyph = document.createElement('span');
      glyph.textContent = ic.glyph;
      const lbl = document.createElement('div');
      lbl.textContent = ic.id;
      btn.append(glyph, lbl);
      btn.addEventListener('click', () => {
        state.selectedNewIcon = ic.id;
        renderIconGrid(el.iconSearch.value);
      });
      frag.appendChild(btn);
    }
    el.iconGrid.replaceChildren(frag);
  }

  function openCloseAllDialog(defaultForce = false) {
    const protectedCount = state.members.filter((m) => m.state === 'manual' || m.state === 'input_guard').length;
    el.closeAllForce.checked = Boolean(defaultForce);
    el.closeAllSummary.textContent = `当前在线 ${state.members.length} 位成员，其中 ${protectedCount} 位处于手动接管或草稿保护状态（默认保留，与 Vale 的 /close --all 守卫一致）。`;
    el.closeAllDialog.showModal();
  }

  function buildExportMarkdown() {
    const lines = [
      '# Ekko Channel Export — #ekko-main',
      '',
      `- Exported: ${new Date().toISOString()}`,
      `- Active Members: ${state.members.map((m) => `${m.name} (${m.transport})`).join(', ') || 'none'}`,
      `- Messages: ${state.messages.length}`,
      '',
      '---',
      '',
    ];
    for (const m of state.messages) {
      lines.push(`## #${m.id} · ${m.author} (${m.stamp})`);
      if (m.replyTo) lines.push(`> ↩ 回复 #${m.replyTo}`);
      lines.push('', m.body, '');
      if (m.attachments && m.attachments.length) {
        for (const a of m.attachments) lines.push(`- 附件: \`${a.path}\``);
        lines.push('');
      }
      if (m.deliveries && m.deliveries.length) {
        lines.push(`_投递回执: ${m.deliveries.map((d) => `${d.name}(${d.kind})`).join(', ')}_`, '');
      }
    }
    return lines.join('\n');
  }

  function openExportDialog() {
    el.exportPreview.textContent = buildExportMarkdown();
    el.exportDialog.showModal();
  }

  function openLightbox(att) {
    el.lightboxTitle.textContent = att.name;
    el.lightboxImg.src = att.src;
    el.lightboxPath.textContent = att.path;
    el.lightboxDialog.showModal();
  }

  // Ctrl+K Quick Switcher
  let quickItems = [];
  let quickIdx = 0;

  function openQuickSwitcher() {
    el.quickInput.value = '';
    renderQuickList('');
    el.quickDialog.showModal();
    el.quickInput.focus();
  }

  function renderQuickList(query) {
    const q = (query || '').trim().toLowerCase();
    const all = [
      ...state.members.map((m) => ({
        title: `聚焦原终端：${m.name}`,
        meta: `${m.transport} · ${stateLabel(m.state)}`,
        run: () => {
          state.selectedMember = m.name;
          state.drawerOpen = true;
          el.drawer.hidden = false;
          renderRoster();
          renderDrawer();
          showToast(`已直达 ${m.name} 原生终端`);
        },
      })),
      {
        title: '纳管人工启动终端 (ekko wrap)',
        meta: '命令 · 兼容 cc 接 ds',
        run: () => el.wrapDialog.showModal(),
      },
      {
        title: '导出全量频道记录为 Markdown',
        meta: '命令 · /export',
        run: () => openExportDialog(),
      },
      {
        title: '批量关闭会话 (/close --all)',
        meta: '命令 · 保留手动保护',
        run: () => openCloseAllDialog(),
      },
      ...['catppuccin-mocha', 'vscode-dark-plus', 'tokyo-night', 'one-dark-pro', 'vscode-light-plus'].map((t) => ({
        title: `切换主题：${t}`,
        meta: 'VS Code TextMate tokenColors',
        run: () => applyTheme(t),
      })),
      ...state.messages.slice(-8).reverse().map((m) => ({
        title: `跳转消息 #${m.id} (${m.author})：${m.body.replace(/\s+/g, ' ').slice(0, 34)}`,
        meta: m.stamp,
        run: () => jumpToMessage(m.id),
      })),
    ];

    quickItems = q ? all.filter((x) => (x.title + ' ' + x.meta).toLowerCase().includes(q)) : all;
    quickIdx = 0;
    const frag = document.createDocumentFragment();
    quickItems.forEach((item, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quick-item' + (i === quickIdx ? ' active' : '');
      const span = document.createElement('span');
      span.textContent = item.title;
      const small = document.createElement('small');
      small.textContent = item.meta;
      btn.append(span, small);
      btn.addEventListener('click', () => {
        el.quickDialog.close();
        item.run();
      });
      frag.appendChild(btn);
    });
    el.quickList.replaceChildren(frag);
  }

  function applyTheme(themeId) {
    state.theme = themeId;
    document.documentElement.dataset.theme = themeId;
    el.themeSelect.value = themeId;
    addEvent('ok', `theme.sync -> ${themeId} TextMate tokenColors applied`);
    showToast(`已切换主题：${themeId}`);
  }

  function updateShortcutLabels() {
    const labelMap = {
      'ctrl-enter': ['Ctrl+Enter 发送', 'Ctrl+Enter 发送 · Enter 换行'],
      'enter': ['Enter 发送', 'Enter 发送 · Shift+Enter 换行'],
      'alt-enter': ['Alt+Enter 发送', 'Alt+Enter 发送 · Enter 换行'],
    };
    const [short, full] = labelMap[state.sendKey] || labelMap['ctrl-enter'];
    el.shortcutDockLabel.textContent = short;
    el.shortcutInlineBtn.textContent = full;
  }

  // Event Bindings
  el.draft.addEventListener('input', syncDraftOverlay);
  el.draft.addEventListener('scroll', () => { el.draftHighlight.scrollTop = el.draft.scrollTop; });
  el.draft.addEventListener('click', updateCursorMeta);
  el.draft.addEventListener('keyup', updateCursorMeta);

  el.draft.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;

    if (!el.picker.hidden && pickerItems.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        pickerIdx = (pickerIdx + (e.key === 'ArrowDown' ? 1 : -1) + pickerItems.length) % pickerItems.length;
        [...el.picker.children].forEach((n, i) => n.setAttribute('aria-selected', i === pickerIdx ? 'true' : 'false'));
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.ctrlKey && !e.altKey)) {
        e.preventDefault();
        pickerItems[pickerIdx].run();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        hidePicker();
        return;
      }
    }

    if (e.key === 'Escape' && state.replyToId) {
      clearReplyTo();
      return;
    }

    // Alt+V image paste shortcut
    if (e.altKey && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      attachSimulatedImage();
      return;
    }

    // History recall when on single-line draft
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !el.draft.value.includes('\n') && state.sentHistory.length) {
      if (e.key === 'ArrowUp' && state.historyCursor < state.sentHistory.length - 1) {
        e.preventDefault();
        state.historyCursor += 1;
        el.draft.value = state.sentHistory[state.historyCursor];
        syncDraftOverlay();
        return;
      }
      if (e.key === 'ArrowDown' && state.historyCursor >= 0) {
        e.preventDefault();
        state.historyCursor -= 1;
        el.draft.value = state.historyCursor >= 0 ? state.sentHistory[state.historyCursor] : '';
        syncDraftOverlay();
        return;
      }
    }

    const shouldSend =
      (state.sendKey === 'ctrl-enter' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ||
      (state.sendKey === 'enter' && e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey) ||
      (state.sendKey === 'alt-enter' && e.key === 'Enter' && e.altKey);

    if (shouldSend) {
      e.preventDefault();
      sendMessage();
    }
  });

  function attachSimulatedImage() {
    const idx = Date.now().toString().slice(-4);
    pendingAttachments.push({
      name: `paste-${idx}.png`,
      path: `D:\\ekko\\channel\\attachments\\paste-${idx}.png`,
      size: '96 KB · Alt+V 剪贴板截图',
      src: MOCK_PNG_PASTE,
    });
    insertTextAtCursor(`"D:\\ekko\\channel\\attachments\\paste-${idx}.png" `);
    showToast(`已通过 Alt+V 挂载截图 paste-${idx}.png（发送后内联缩略图预览）`);
  }

  // Global Ctrl+K & Ctrl+Shift+E shortcuts
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openQuickSwitcher();
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      el.nativeDraftArea.value = el.draft.value;
      el.nativeDraftDialog.showModal();
    }
  });

  el.quickInput.addEventListener('input', () => renderQuickList(el.quickInput.value));
  el.quickInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!quickItems.length) return;
      quickIdx = (quickIdx + (e.key === 'ArrowDown' ? 1 : -1) + quickItems.length) % quickItems.length;
      [...el.quickList.children].forEach((n, i) => n.classList.toggle('active', i === quickIdx));
    } else if (e.key === 'Enter' && quickItems[quickIdx]) {
      e.preventDefault();
      el.quickDialog.close();
      quickItems[quickIdx].run();
    }
  });

  $('sendBtn').addEventListener('click', () => sendMessage());
  $('clearReplyBtn').addEventListener('click', clearReplyTo);
  $('cmdBtn').addEventListener('click', () => { el.draft.value = '/'; el.draft.focus(); syncDraftOverlay(); });
  $('mentionBtn').addEventListener('click', () => insertTextAtCursor('@'));
  $('fileBtn').addEventListener('click', () => insertTextAtCursor('"D:\\ekko\\extension\\panel.js" '));
  $('imgBtn').addEventListener('click', attachSimulatedImage);
  $('nativeDraftBtn').addEventListener('click', () => {
    el.nativeDraftArea.value = el.draft.value;
    el.nativeDraftDialog.showModal();
  });
  $('syncDraftBackBtn').addEventListener('click', () => {
    el.draft.value = el.nativeDraftArea.value;
    el.nativeDraftDialog.close();
    syncDraftOverlay();
    el.draft.focus();
  });
  $('sendNativeDraftBtn').addEventListener('click', () => {
    const body = el.nativeDraftArea.value;
    el.nativeDraftDialog.close();
    sendMessage(body);
  });

  document.querySelectorAll('.audience-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.audienceMode = btn.dataset.mode;
      document.querySelectorAll('.audience-btn').forEach((b) => b.classList.toggle('active', b === btn));
      updateDeliveryHint();
    });
  });

  el.themeSelect.addEventListener('change', () => applyTheme(el.themeSelect.value));
  el.layoutModeBtn.addEventListener('click', () => {
    state.bubbleMode = !state.bubbleMode;
    el.layoutModeBtn.textContent = state.bubbleMode ? '气泡对照' : 'Discord 流';
    el.layoutModeBtn.classList.toggle('active', state.bubbleMode);
    renderFeed();
  });
  el.toggleDrawerBtn.addEventListener('click', () => {
    state.drawerOpen = !state.drawerOpen;
    el.drawer.hidden = !state.drawerOpen;
    el.toggleDrawerBtn.classList.toggle('active', state.drawerOpen);
  });

  document.querySelectorAll('.drawer-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.drawerTab = tab.dataset.tab;
      document.querySelectorAll('.drawer-tab').forEach((t) => t.classList.toggle('active', t === tab));
      renderDrawer();
    });
  });

  $('popNativeBtn').addEventListener('click', () => {
    const m = getMember(state.selectedMember);
    if (m) showToast(`VS Code terminal.show() -> 已切到 ${m.name} 原生终端标签页`);
  });

  $('simDraftBtn').addEventListener('click', () => {
    const m = getMember(state.selectedMember);
    if (!m) return;
    m.state = 'input_guard';
    m.detail = '检测到草稿未回车 · 暂停自动插写';
    m.terminal.push('› [草稿未回车] 正在输入局部修改...');
    addEvent('guard', `input_guard.enter [${m.name}] draft detected (manual=false)`);
    renderRoster();
    renderDrawer();
  });
  $('simSubmitBtn').addEventListener('click', () => {
    const m = getMember(state.selectedMember);
    if (!m) return;
    m.state = 'manual';
    m.detail = '真人已回车提交 · 保护至交还';
    m.terminal.push('› [真人回车提交] 已升级为 manual，跳过 /close --all');
    addEvent('guard', `hook:UserPromptSubmit [${m.name}] -> state=manual`);
    renderRoster();
    renderDrawer();
  });
  $('simHandbackBtn').addEventListener('click', () => {
    const m = getMember(state.selectedMember);
    if (!m) return;
    m.state = 'idle';
    m.detail = '空框空闲 · 已恢复自动调度';
    m.terminal.push('[ekko-cp] 空框空闲校验通过 -> 交还自动控制面');
    addEvent('ok', `handback.ok [${m.name}] -> state=idle`);
    renderRoster();
    renderDrawer();
  });
  $('simVtNoiseBtn').addEventListener('click', () => {
    const m = getMember(state.selectedMember);
    if (!m) return;
    addEvent('drop', `vt_filter.drop [${m.name}] CSI ?1;2c + OSC 11;rgb:1e/1e/2e BEL`);
    showToast('已拦截模拟 ConPTY 协议回包，未污染输入框或触发接管');
  });

  $('jumpAttentionBtn').addEventListener('click', () => {
    const b = state.members.find((m) => m.state === 'blocked');
    if (!b) return;
    state.selectedMember = b.name;
    state.drawerOpen = true;
    el.drawer.hidden = false;
    renderRoster();
    renderDrawer();
  });
  $('resolveAttentionBtn').addEventListener('click', () => {
    const b = state.members.find((m) => m.state === 'blocked');
    if (!b) return;
    b.state = 'idle';
    b.detail = '已确认目录信任 · hooks 在线';
    b.terminal.push('✔ Folder trusted -> Claude hooks + stream-json ready');
    addEvent('ok', `startup_guard.resolved [${b.name}] -> state=idle`);
    renderRoster();
    renderDrawer();
  });

  $('openQuickBtn').addEventListener('click', openQuickSwitcher);
  $('openNewBtn').addEventListener('click', openNewDialog);
  $('openWrapBtn').addEventListener('click', () => el.wrapDialog.showModal());
  $('openShortcutBtn').addEventListener('click', () => el.shortcutDialog.showModal());
  $('shortcutInlineBtn').addEventListener('click', () => el.shortcutDialog.showModal());
  $('openExportBtn').addEventListener('click', openExportDialog);
  $('openCloseAllBtn').addEventListener('click', () => openCloseAllDialog(false));

  el.iconSearch.addEventListener('input', () => renderIconGrid(el.iconSearch.value));

  $('confirmNewBtn').addEventListener('click', () => {
    const name = $('newName').value.trim();
    const cliVal = $('newCli').value;
    if (!name || state.members.some((m) => m.name === name)) {
      showToast('名称不能为空或与现有成员重名');
      return;
    }
    const ic = ICONS.find((x) => x.id === state.selectedNewIcon) || ICONS[0];
    const map = {
      codex: { cli: 'codex 0.180', transport: 'app-server · queue', kind: 'hybrid' },
      claude: { cli: 'claude 2.1', transport: 'hooks · stream-json', kind: 'hybrid' },
      'claude-ds': { cli: 'claude → ds', transport: 'hooks · custom-url', kind: 'wrap' },
      gemini: { cli: 'gemini 0.74', transport: 'ACP · hooks', kind: 'hybrid' },
    };
    const meta = map[cliVal] || map.codex;
    state.members.push({
      name,
      icon: ic.id,
      glyph: ic.glyph,
      color: 'c' + (state.members.length % 5),
      cli: meta.cli,
      transport: meta.transport,
      transportKind: meta.kind,
      state: 'idle',
      detail: '新会话就绪',
      terminal: [`PS D:\\ekko> ekko launch --name ${name} --cli ${cliVal}`, `[ekko-cp] ${meta.transport} connected -> idle`],
    });
    state.selectedMember = name;
    el.newDialog.close();
    addEvent('ok', `launch [${name}] via ${meta.transport}`);
    renderRoster();
    renderDrawer();
    showToast(`已启动 ${name}（${meta.transport}）`);
  });

  $('confirmWrapBtn').addEventListener('click', () => {
    const name = $('wrapName').value.trim();
    const cmd = $('wrapCmd').value.trim();
    if (!name || state.members.some((m) => m.name === name)) {
      showToast('请输入未占用的会话名称');
      return;
    }
    state.members.push({
      name,
      icon: 'plug',
      glyph: '⚡',
      color: 'c4',
      cli: 'wrapped tui',
      transport: 'ekko wrap',
      transportKind: 'wrap',
      state: 'idle',
      detail: '已纳管外部原生终端',
      terminal: [`PS D:\\ekko> ekko wrap --name ${name} -- ${cmd}`, '[ekko-wrap] 控制面代理已附着，保留原生 TUI 体验'],
    });
    state.selectedMember = name;
    el.wrapDialog.close();
    addEvent('ok', `ekko.wrap [${name}] adopted native terminal`);
    renderRoster();
    renderDrawer();
    showToast(`已纳管 ${name} 进入 #ekko-main`);
  });

  document.querySelectorAll('input[name="sendKey"]').forEach((r) => {
    r.addEventListener('change', () => {
      if (r.checked) {
        state.sendKey = r.value;
        updateShortcutLabels();
        showToast(`发送键已更新：${el.shortcutDockLabel.textContent}`);
      }
    });
  });

  $('confirmCloseAllBtn').addEventListener('click', () => {
    const force = el.closeAllForce.checked;
    const names = state.members.map((m) => m.name);
    let closed = 0;
    let skipped = 0;
    for (const n of names) {
      if (closeSingleMember(n, force)) closed += 1;
      else skipped += 1;
    }
    el.closeAllDialog.close();
    showToast(`批量关闭完成：关闭 ${closed} 位，保护跳过 ${skipped} 位`);
  });

  $('copyExportBtn').addEventListener('click', () => {
    if (navigator.clipboard) navigator.clipboard.writeText(el.exportPreview.textContent).catch(() => {});
    showToast('已复制全量频道 Markdown');
  });

  $('downloadExportBtn').addEventListener('click', () => {
    const blob = new Blob([el.exportPreview.textContent], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ekko-main-export.md';
    a.click();
    URL.revokeObjectURL(url);
    showToast('已触发导出 ekko-main-export.md');
  });

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dlg = $(btn.dataset.close);
      if (dlg) dlg.close();
    });
  });

  // Seed composer with rich Markdown sample so Pthahnix immediately sees live non-preview highlighting
  el.draft.value = [
    '## v3 体验验证清单',
    '- 点名 @codex-transport-lab 确认 **非预览 Markdown 高亮** 与 `tokenColors` 同步',
    '```ts',
    'const transport = "app-server + hooks + ekko wrap"; // zero Esc storms',
    '```',
  ].join('\n');

  updateShortcutLabels();
  renderRoster();
  renderFeed();
  renderDrawer();
  syncDraftOverlay();
})();
