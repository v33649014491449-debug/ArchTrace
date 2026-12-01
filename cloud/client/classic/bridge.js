function createClassicWorkgroup(ui) {
  'use strict';
  const { showModal, scrollMessages, render, esc } = ui;
  const el = id => document.getElementById(id);
  const input = el('chatInput');
  const form = el('chatForm');
  const members = el('membersButton');
  const memberExamples = members.innerHTML;
  const composerHint = form.querySelector('small');
  const sampleHint = composerHint.textContent;
  const sessionHeaders = () => ({ 'X-Expected-User': user.id });
  const filePath = id => `/api/files/${encodeURIComponent(id)}`;
  const relayPath = id => `/?attachment=${encodeURIComponent(id)}`;
  const isFile = value => typeof value?.id === 'string' && /^[\da-f-]{36}$/i.test(value.id) && typeof value.name === 'string' && /^[\da-f]{64}$/i.test(value.sha256);
  const initial = name => Array.from(name || '组')[0];
  const readable = size => size < 1024 ? `${size} B` : size < 1048576 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1048576).toFixed(1)} MB`;
  const draftKey = () => `archtrace-classic-chat:${user?.id || 'guest'}:${shared ? 'group' : 'demo'}`;
  let user = null;
  let shared = false;
  let switching = false;
  let doing = false;
  let history = [];
  let historyLoaded = false;
  let readNumber = 0;
  let stream = null;
  let attachments = [];
  let pendingFiles = [];
  let lastAttempt = null;
  let error = '';
  let connection = '';
  let nodes;

  async function json(path, options) {
    let response;
    try { response = await fetch(path, { cache: 'no-store', ...options }); }
    catch { throw Error('连接工作室失败，草稿已保留。请检查连接后重试。'); }
    const data = await response.json();
    if (!response.ok) {
      if (user && (response.status === 401 || data.error?.code === 'SESSION_CHANGED')) changeAccount();
      throw Error(data.error?.message || '工作室暂时无法完成操作。');
    }
    return data;
  }

  async function identify() {
    try { user = (await json('/api/session')).user; }
    catch { error = '暂时无法连接公开演示工作组。当前可以继续本机演练。'; }
    shared = Boolean(user);
  }

  function changeAccount() {
    if (switching) return;
    switching = true;
    saveDraft();
    stream?.close();
    form.inert = true;
    document.body.hidden = true;
    location.reload();
  }

  async function checkAccount() {
    if (switching) throw Error('正在切换账号…');
    const { user: current } = await json('/api/session');
    if ((current?.id || null) !== (user?.id || null)) {
      changeAccount();
      throw Error('登录账号已切换，草稿已按原账号保留。');
    }
  }

  function saveDraft() {
    if (!nodes) return;
    const draft = { text: input.value, attachments: shared ? attachments : [], attempt: shared ? lastAttempt : null };
    try {
      if (draft.text || draft.attachments.length) sessionStorage.setItem(draftKey(), JSON.stringify(draft));
      else sessionStorage.removeItem(draftKey());
    } catch { /* The current page still holds the draft. */ }
  }

  function restoreDraft() {
    let saved = {};
    try { saved = JSON.parse(sessionStorage.getItem(draftKey()) || '{}') || {}; } catch {}
    input.value = typeof saved.text === 'string' ? saved.text : '';
    input.style.height = 'auto';
    if (input.value) input.style.height = `${Math.min(input.scrollHeight, 100)}px`;
    attachments = shared && Array.isArray(saved.attachments) ? saved.attachments.filter(isFile).slice(0, 10) : [];
    lastAttempt = shared ? saved.attempt || null : null;
  }

  function setShared(next) {
    if (shared === next) return true;
    if (doing || !user) return false;
    saveDraft();
    shared = next;
    error = '';
    restoreDraft();
    refreshChrome();
    render();
    return true;
  }

  function addAccountLinks() {
    const box = document.createElement('div');
    box.className = 'form-actions workgroup-links';
    if (!user) {
      const mobile = new URLSearchParams(location.search).get('mobile') === '1';
      const href = mobile ? '/?return=classic&amp;mobile=1' : '/?return=classic';
      box.innerHTML = `<a class="secondary-button" href="${href}">登录公开演示工作组</a>`;
    }
    box.insertAdjacentHTML('beforeend', '<a class="primary-button" href="/?view=journal" target="_blank" rel="noopener">打开信任工作室 ↗</a>');
    el('modalBody').prepend(box);
  }

  function participants() {
    const people = new Map([[user.id, user]]);
    for (const message of history) people.set(message.author.id, message.author);
    return [...people.values()];
  }

  function showMembers() {
    showModal(`<h2>公开演示工作组</h2><p>当前登录为 ${esc(user.name)}。下列账号来自本次登录和最近的工作组发言记录。</p>${participants().map(person => `<div class="approval-person"><span>${esc(person.name)}</span><span>${person.id === user.id ? '当前账号' : '工作组发言人'}</span></div>`).join('')}`, 'WORKGROUP / MEMBERS');
  }

  function showShare(shareProject) {
    if (doing) return;
    if (!shared) {
      showModal('<h2>分享演练项目</h2><div class="form-actions"><button id="shareDemoProject" class="secondary-button">分享本机项目卡片</button><button id="backToGroup" class="primary-button">返回公开演示工作组</button></div>');
      el('shareDemoProject').onclick = () => { el('modal').close(); shareProject(); };
      el('backToGroup').onclick = () => { el('modal').close(); setShared(true); };
      return;
    }
    showModal('<h2>分享给工作组</h2><p>选择原件添加到这条消息。未发送的附件仅自己可见。发送后，所有注册成员都能下载。每份上限 25 MB，每条消息最多 10 份。</p><div class="form-actions"><button id="chooseWorkgroupFile" class="primary-button">选择工作组附件 ＋</button><button id="openDemoChat" class="secondary-button">打开本机演练群聊</button></div>', 'WORKGROUP / SHARE');
    el('chooseWorkgroupFile').onclick = () => {
      el('modal').close();
      const picker = el('workgroupFilePicker');
      picker.value = '';
      picker.click();
    };
    el('openDemoChat').onclick = () => { el('modal').close(); setShared(false); };
  }

  function refreshChrome() {
    if (!nodes) return;
    const title = shared ? '分享工作组附件' : user ? '分享本机项目或返回工作组' : '分享当前项目卡片';
    el('shareButton').title = title;
    el('shareButton').setAttribute('aria-label', title);
    members.title = shared ? '查看公开演示工作组成员' : '查看演示成员';
    members.setAttribute('aria-label', members.title);
    el('chatPane').querySelector('h1').firstChild.textContent = shared ? '公开演示工作组 ' : '河畔公园 · 共建组 ';
    if (shared) {
      const people = participants();
      members.innerHTML = people.slice(0,3).map((person, i) => `<span class="avatar ${['blue','mint','peach'][i]}">${esc(initial(person.name))}</span>`).join('') + (people.length > 3 ? `<span class="member-count">+${people.length - 3}</span>` : '');
    } else members.innerHTML = memberExamples;
    document.querySelector('.user-avatar').textContent = user ? initial(user.name) : 'K';
    form.querySelector('.local-pill').textContent = shared ? '公开演示工作组' : '本地演示群聊';
    composerHint.textContent = shared ? connection || '发送的消息和附件对所有注册成员可见。' : sampleHint;
    nodes.returnButton.hidden = !user || shared;
    refreshComposer();
  }

  function refreshComposer() {
    if (!nodes) return;
    input.readOnly = doing && shared;
    const pending = shared && pendingFiles.length > 0;
    form.querySelector('[type="submit"]').disabled = doing || pending;
    el('shareButton').disabled = doing || pending;
    nodes.error.textContent = error;
    nodes.error.hidden = !error;
    nodes.files.innerHTML = shared ? attachments.map(file => `<span class="workgroup-chip"><span>${esc(file.name)}</span><button type="button" data-remove-draft="${esc(file.id)}" aria-label="移除 ${esc(file.name)}"${doing ? ' disabled' : ''}>×</button></span>`).join('') : '';
    if (pending) {
      const names = pendingFiles.map(file => esc(file.name)).join('、');
      const actions = doing ? '' : '<button type="button" data-retry-files>重试添加</button><button type="button" data-drop-files>移除待添加文件</button>';
      nodes.files.insertAdjacentHTML('beforeend', `<div class="workgroup-pending"><span>${doing ? '正在添加' : '待添加'} · ${names}</span>${actions}</div>`);
    }
    nodes.files.hidden = !shared || (!attachments.length && !pending);
  }

  function attachmentCard(file) {
    const path = filePath(file.id);
    return `<div class="message-card workgroup-attachment" data-workgroup-file="${esc(file.id)}"><strong>${esc(file.name)}</strong><small>${readable(file.size)} · SHA-256 ${esc(file.sha256.slice(0,12))}…</small><div class="workgroup-actions"><a href="${path}?download=1" download>下载原件</a><button type="button" data-check-workgroup-file="${esc(file.id)}">核对原件</button><a href="${relayPath(file.id)}" target="_blank" rel="noopener">在责任接力中使用 ↗</a></div></div>`;
  }

  function renderMessages() {
    if (!shared) return;
    const target = el('messages');
    const ids = new Set(history.map(message => message.id));
    const visible = new Map();
    for (const element of Array.from(target.children)) {
      const id = element.dataset.workgroupMessage;
      if (ids.has(id)) visible.set(id,element);
      else element.remove();
    }
    history.forEach((message, index) => {
      const next = target.children[index];
      const existing = visible.get(message.id);
      if (existing) {
        if (existing !== next) target.insertBefore(existing, next || null);
        return;
      }
      const author = message.author;
      const when = new Date(message.createdAt).toLocaleString('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' });
      const article = `<article class="message${author.id === user.id ? ' own' : ''}" data-workgroup-message="${esc(message.id)}"><span class="avatar blue">${esc(initial(author.name))}</span><div class="message-body"><div class="message-meta">${esc(author.name)}<span>${esc(when)}</span></div>${message.text ? `<div class="bubble">${esc(message.text)}</div>` : ''}${message.attachments.filter(isFile).map(attachmentCard).join('')}</div></article>`;
      if (next) next.insertAdjacentHTML('beforebegin', article);
      else target.insertAdjacentHTML('beforeend', article);
    });
    if (!history.length) {
      const note = document.createElement('p');
      note.className = 'side-hint';
      note.textContent = historyLoaded ? '工作组还没有发言。可以发第一条消息或分享一份原件。' : '正在读取公开演示工作组消息…';
      target.append(note);
    }
  }

  async function loadHistory() {
    const seq = ++readNumber;
    try {
      const data = await json('/api/messages', { headers: sessionHeaders() });
      if (seq !== readNumber || switching) return;
      const scroller = el('chatScroll');
      const atBottom = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 48;
      history = data.messages;
      historyLoaded = true;
      renderMessages();
      refreshChrome();
      if (shared && atBottom) scroller.scrollTop = scroller.scrollHeight;
    } catch {
      if (seq !== readNumber || switching) return;
      connection = '暂时无法读取消息，正在等待重新连接。';
      refreshChrome();
    }
  }

  function startEvents() {
    stream = new EventSource('/api/events');
    let lastOpen = Date.now();
    stream.onopen = () => {
      lastOpen = Date.now();
      connection = '发送的消息和附件对所有注册成员可见。';
      refreshChrome();
    };
    stream.addEventListener('ready', () => {
      connection = '发送的消息和附件对所有注册成员可见。';
      loadHistory();
    });
    stream.addEventListener('message', loadHistory);
    stream.onerror = () => {
      if (navigator.onLine && Date.now() - lastOpen <= 12000) return;
      connection = '实时连接中断，正在重连。';
      refreshChrome();
      checkAccount().catch(() => {});
    };
    loadHistory();
  }

  async function perform(action) {
    if (doing || switching || !shared) return;
    doing = true;
    error = '';
    refreshComposer();
    try {
      await checkAccount();
      await action();
    } catch (e) {
      error = e.message || '操作未完成，草稿已保留。';
    } finally {
      doing = false;
      refreshComposer();
    }
  }

  function upload() {
    return perform(async () => {
      if (attachments.length + pendingFiles.length > 10) throw Error('每条消息最多添加 10 份附件。请移除待添加文件后重新选择。');
      if (pendingFiles.some(file => file.size > 25 * 1024 * 1024)) throw Error('单个附件上限 25 MB。请移除待添加文件后重新选择。');
      while (pendingFiles.length) {
        const file = pendingFiles[0];
        const bytes = new Uint8Array(await file.arrayBuffer());
        const expected = (await ArchTraceV4.digest(bytes)).slice(2);
        const headers = { ...sessionHeaders(), 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) };
        const { file: uploaded } = await json('/api/files', { method:'POST', headers, body:bytes });
        if (expected !== uploaded.sha256 || uploaded.size !== bytes.length) throw Error('收到的原件摘要与所选文件不一致，请重新选择。');
        attachments.push(uploaded);
        pendingFiles.shift();
        saveDraft();
        refreshComposer();
      }
    });
  }

  function send() {
    const text = input.value.trim();
    if (pendingFiles.length || (!text && !attachments.length)) return;
    return perform(async () => {
      if (text.length > 5000) throw Error('每条工作组消息最多 5000 字。');
      const attachmentIds = attachments.map(file => file.id);
      const signature = JSON.stringify([text, attachmentIds]);
      if (lastAttempt?.signature !== signature) lastAttempt = { signature, id:crypto.randomUUID() };
      saveDraft();
      const body = JSON.stringify({ text, attachmentIds, clientMessageId:lastAttempt.id });
      const { message } = await json('/api/messages', { method:'POST', headers:{ ...sessionHeaders(), 'Content-Type':'application/json' }, body });
      if (switching) return;
      lastAttempt = null;
      input.value = '';
      input.style.height = 'auto';
      attachments = [];
      saveDraft();
      if (!history.some(item => item.id === message.id)) history.push(message);
      renderMessages();
      scrollMessages();
    });
  }

  async function checkFile(button) {
    const file = history.flatMap(message => message.attachments).find(item => item.id === button.dataset.checkWorkgroupFile);
    if (!file || switching) return;
    showModal(`<h2>核对原件</h2><p>${esc(file.name)}</p><div class="hint" id="workgroupCheckResult" role="status">正在重新读取原件并计算 SHA-256…</div><div class="code-note">${esc(file.sha256)}</div>`, 'FILE / SHA-256');
    const result = el('workgroupCheckResult');
    try {
      await checkAccount();
      const response = await fetch(filePath(file.id), { headers:sessionHeaders(), cache:'no-store' });
      if (!response.ok) throw Error('原件读取失败，请稍后重试。');
      const bytes = new Uint8Array(await response.arrayBuffer());
      const hash = (await ArchTraceV4.digest(bytes)).slice(2);
      result.textContent = hash === file.sha256 && bytes.length === file.size ? '核对通过。原件字节与工作组保存的摘要一致。' : '核对未通过。原件字节或大小与保存记录不一致。';
    } catch (e) { result.textContent = e.message; }
  }

  function bind() {
    const files = document.createElement('div');
    files.className = 'workgroup-drafts';
    files.id = 'workgroupDraftFiles';
    const errorNode = document.createElement('div');
    errorNode.id = 'workgroupError';
    errorNode.className = 'workgroup-error';
    errorNode.setAttribute('role', 'alert');
    const returnButton = document.createElement('button');
    returnButton.type = 'button';
    returnButton.className = 'workgroup-return';
    returnButton.textContent = '返回公开演示工作组';
    returnButton.onclick = () => setShared(true);
    form.querySelector('.composer-tools').append(returnButton);
    form.querySelector('.composer-input').before(files, errorNode);
    nodes = { files, error:errorNode, returnButton };
    input.addEventListener('input', saveDraft);
    el('workgroupFilePicker').onchange = event => {
      if (!shared || doing || !event.target.files.length) return;
      pendingFiles = Array.from(event.target.files);
      upload();
    };
    files.onclick = event => {
      if (doing || !shared) return;
      if (event.target.closest('[data-retry-files]')) { upload(); return; }
      if (event.target.closest('[data-drop-files]')) {
        pendingFiles = [];
        error = '';
        refreshComposer();
        return;
      }
      const button = event.target.closest('[data-remove-draft]');
      if (!button) return;
      attachments = attachments.filter(file => file.id !== button.dataset.removeDraft);
      saveDraft();
      refreshComposer();
    };
    el('messages').addEventListener('click', event => {
      const button = event.target.closest('[data-check-workgroup-file]');
      if (button) checkFile(button);
    });
    const checkVisible = () => { if (!document.hidden) checkAccount().catch(() => {}); };
    window.addEventListener('focus', checkVisible);
    window.addEventListener('pageshow', checkVisible);
    document.addEventListener('visibilitychange', checkVisible);
    setInterval(checkVisible, 15000);
    restoreDraft();
    refreshChrome();
    if (user) startEvents();
  }

  return { identify, bind, get scope() { return user?.id || 'guest'; }, get shared() { return shared; }, get user() { return user; },
    renderMessages, addAccountLinks, showMembers, showShare, send, setShared, saveDraft };
}
