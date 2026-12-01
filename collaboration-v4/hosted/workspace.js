/* ArchTrace 共建工作台：界面像接待员，engine.js 才是判断材料和签审顺序的办事员。 */
(function () {
  'use strict';
  // E 是业务引擎的简称；本文件负责把用户点击转成 E 的操作。
  const E = globalThis.ArchTraceV4;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  let storageKey;
  const memoryFiles = new Map(); // 原文件的临时副本；浏览器不允许持久保存时仍能在本次会话下载。
  const modal = $('#modal');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let state; // 项目、消息、模块库和当前选择都保存在一个工作区中。
  let activeRole = '';
  let uploadTarget = null;
  let openedModule = null;
  let busy = false; // 同一时刻只处理一个业务操作，避免两次签审同时改写链。
  let toastTimer;
  let dbPromise;
  let drag = null;
  let clickSuppressedUntil = 0;
  const timeText = () => new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  const current = () => state.projects.find(project => project.id === state.activeId);
  // 用户消息和文件名只能当作文字，绝不能当作 HTML 代码插入页面。
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const shortHash = hash => hash ? `${hash.slice(0, 8)}…${hash.slice(-4)}` : '准备计算';
  const group = createClassicWorkgroup({ showModal, scrollMessages, render, esc });
  const makeId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const projectRoles = project => [...new Set(project.modules.flatMap(module => module.requiredRoles))];
  const templateEntries = () => Object.entries(E.templates);
  const templateTitle = id => E.templates[id]?.title || '自定义流程';
  const symbols = { design: '↗', construction: '▧', landscape: '✳', custom: '⌘' };
  const statusText = { pending: '待处理', ready: '待签审', approved: '已通过', rejected: '已退回' };
  function displayStatus(module) {
    if (module.status !== 'pending') return statusText[module.status] || '待确认';
    return module.files.length < module.requiredFiles ? '待补资料' : '等前序通过';
  }
  // 文件类别是给使用者的准备清单；演示引擎核对数量与指纹，不自动鉴定文件正文。
  function documentHints(module) {
    const suggestions = {
      '任务与版本登记': ['原图与版本目录', '变更任务书', '现场问题记录'],
      '专业设计改图': ['新版图纸', '变更说明', '适用计算资料'],
      '校核': ['校核批注', '问题落实记录'], '审核': ['审核意见', '专业协调资料'],
      '授权技术审定': ['完整校审包', '项目授权与会签'], '正式发图与归档': ['发图单', '分发与归档清单'],
      '苗木采购计划': ['苗木规格数量表', '设计版本与封样资料'], '供应与起苗确认': ['苗圃与批次清单', '选苗与出库资料'],
      '设计清单与封样': ['种植设计与版本', '苗木规格数量表', '适用封样照片'], '采购选苗与锁批': ['采购清单与苗源', '批次选苗照片', '出库与运输计划'],
      '景观与排水会签': ['同版本景观与排水图', '冲突部位记录', '跨专业会签意见'],
      '调运前检疫资料': ['适用检疫文书', '证号批次目的地', '人工核验记录'], '到场验收': ['进场报验单', '实物照片', '规格数量检查'],
      '栽植施工': ['定位与施工记录', '自检及检查照片'], '养护与移交': ['养护台账', '缺陷清单', '责任移交记录'],
      '勘察与设计交底': ['勘察资料', '图纸与交底纪要'], '方案与进场': ['施工方案', '进场计划'],
      '设计变更签审': ['新图纸与变更说明', '适用外部文件'], '工序自检与报验': ['自检单', '现场照片', '报验资料'],
      '监理与建设验收': ['检查与整改资料', '项目适用验收记录'], '改图前外部批准': ['适用批准回执', '范围与核验记录'],
      '改图后原图审复审': ['原图审机构复审文书', '问题回复记录']
    };
    return suggestions[module.name] || ['本步骤要求的文件', '检查或决定依据'];
  }

  // 本机文件柜用 IndexedDB；localStorage 只存文件指纹，不把大文件塞进聊天记录。
  function fileDatabase() {
    if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) { reject(new Error('这个浏览器不支持本机文件柜')); return; }
      const request = indexedDB.open(`ArchTraceFilesV4:${group.scope}`, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('files');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return dbPromise;
  }
  async function saveFileBytes(id, file) {
    memoryFiles.set(id, file);
    try {
      const database = await fileDatabase();
      await new Promise((resolve, reject) => {
        const transaction = database.transaction('files', 'readwrite');
        transaction.objectStore('files').put(file, id);
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
      return true;
    } catch { return false; } // 保存失败会在上传结果中明确告知，不能假称已永久保存。
  }
  async function getFileBytes(id) {
    if (memoryFiles.has(id)) return memoryFiles.get(id);
    try {
      const database = await fileDatabase();
      return await new Promise((resolve, reject) => {
        const request = database.transaction('files').objectStore('files').get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } catch { return null; }
  }
  async function deleteFileBytes(id) {
    memoryFiles.delete(id);
    try {
      const database = await fileDatabase();
      await new Promise((resolve, reject) => {
        const transaction = database.transaction('files', 'readwrite');
        transaction.objectStore('files').delete(id);
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error);
      });
    } catch { /* 元数据删除仍成立；本机文件柜清理失败不会把文件重新签成通过。 */ }
  }
  function saveWorkspace() {
    try { localStorage.setItem(storageKey, JSON.stringify(state)); }
    catch { toast('浏览器未允许保存工作区；请导出证据包，避免关闭后丢失。', true); }
  }
  function toast(message, error = false) {
    const element = $('#toast');
    element.textContent = message;
    element.className = `toast show${error ? ' error' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('show'), 3900);
  }
  function notify(text, kind = 'change') {
    state.notices.unshift({ id: makeId(), text, kind, time: timeText() });
    state.notices = state.notices.slice(0, 40);
  }
  function message(entry) {
    state.messages.push({ id: makeId(), time: timeText(), ...entry });
    state.messages = state.messages.slice(-150);
  }
  // 所有异步业务动作走同一入口；错误会指出原因，并在模块上产生红色反馈。
  async function runAction(action, successMessage, moduleId) {
    if (busy) { toast('正在处理上一项操作，请稍等。'); return; }
    busy = true;
    try {
      await action();
      saveWorkspace();
      render();
      if (successMessage) toast(successMessage);
      if (moduleId) flashModule(moduleId, true);
    } catch (error) {
      toast(error.message || '操作未完成，请检查输入。', true);
      if (moduleId) flashModule(moduleId, false);
      if (modal.open && !reduceMotion) modal.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(0)' }], { duration: 350 });
    } finally { busy = false; }
  }
  function flashModule(id, success) {
    const node = $$('.flow-node').find(element => element.dataset.id === id);
    if (!node) return;
    node.classList.remove('flow-success', 'flow-error');
    void node.offsetWidth; // 让连续两次反馈也会重新播放，而不是只改一个已经存在的 class。
    node.classList.add(success ? 'flow-success' : 'flow-error');
    if (success) {
      const rect = node.getBoundingClientRect();
      burst(rect.left + rect.width * .7, rect.top + 22);
    }
    setTimeout(() => node.classList.remove('flow-success', 'flow-error'), 1100);
  }

  // 三个示范项目使用明确标注为“虚构”的文字资料，绝不冒充真实图纸或检疫证明。
  async function seedWorkspace() {
    const design = E.createProject('design', '河畔公园 · 设计变更');
    const construction = E.createProject('construction', '雨水花园 · 现场监督');
    const landscape = E.createProject('landscape', '银杏 T-016 · 苗木接力');
    state = { schema: 'archtrace-workspace/v4.1', projects: [design, construction, landscape], activeId: design.id, customModules: [], modulePreferences: {}, notices: [], messages: [] };
    for (const project of state.projects) await E.refresh(project);
    if (design.modules.length) {
      const file = new File(['【虚构教学资料】\n河畔公园 A-031 变更输入\n树池深度从 900 mm 调整为 1100 mm，正式影响由专业人员判断。\n本文件仅用于演示上传和哈希。'], 'A-031_变更输入_虚构示例.txt', { type: 'text/plain' });
      const id = makeId();
      await saveFileBytes(id, file);
      await E.addFile(design, 0, { id, name: file.name, size: file.size, type: file.type, hash: await E.digest(new Uint8Array(await file.arrayBuffer())) }, '项目负责人');
      for (const role of design.modules[0].requiredRoles) await E.approve(design, 0, role);
    }
    notify('设计变更输入已登记，等待下一步接力。');
    notify('新增苗木工作流：检疫资料与进场验收分开记录。');
    message({ author: '林 · 项目负责人', role: '项目负责人', avatar: '林', color: 'blue', text: '树池这次调整会影响景观和排水。先把改图流程拼好，大家对同一版文件确认。以下成员与对话是虚构演示。' });
    message({ author: '周 · 专业设计', role: '专业设计人', avatar: '周', color: 'peach', text: '已把变更输入放到项目空间。打开这张卡片，就能看到当前接到哪一步。', type: 'project', projectId: design.id });
    message({ author: '资料助手 · 预置参考', avatar: '↗', color: 'mint', text: '设计院的行政部门和图纸签审岗位要分开。公开组织架构可以作参考，实际权限要按项目授权配置。', type: 'source', title: '设计院组织架构 · 原始参考', url: 'https://www.aatu.com.cn/about/organization/', description: '天津大学建筑设计规划研究总院 · 管理部门与业务板块', sourceVerified: true });
    message({ author: '许 · 园林协作', role: '养护负责人', avatar: '许', color: 'mint', text: '园林项目也在这里：清单封样 → 采购锁批 → 检疫调运 → 进场验收 → 栽植养护 → 移交归档。不会把扫描件的指纹当成官方证件真伪。', type: 'project', projectId: landscape.id });
    saveWorkspace();
  }
  async function initialize() {
    if (new URLSearchParams(location.search).get('mobile') === '1') document.body.dataset.mobile = 'true';
    await group.identify();
    storageKey = `archtrace-collaboration-v4.1:${group.scope}`;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (saved?.schema === 'archtrace-workspace/v4.1' && Array.isArray(saved.projects) && saved.projects.length) {
        state = saved;
        state.modulePreferences ||= {}; // 通知偏好只属于本模块，不按同名模块混用。
        // 恢复时先验证已保存承诺；不能刷新重算后掩盖原来的损坏。
        for (const project of state.projects) {
          const result = await E.verifyExport(project);
          if (!result.ok) throw new Error(`项目“${project.name}”的本机数据未通过核验：${result.reason}`);
        }
      } else await seedWorkspace();
      document.body.dataset.view = 'chat';
      if (document.body.dataset.mobile === 'true' && innerWidth > 760) document.body.classList.add('phone-preview');
      render();
      bindEvents();
    } catch (error) {
      // 损坏记录先让用户下载，不能一发现错误就悄悄清空用户工程资料。
      $('#modalBody').innerHTML = `<h2>这份工作区需要检查</h2><p>${esc(error.message)}</p><p>可以下载原始记录留底，再建立新的演示工作区。</p><div class="form-actions"><button class="secondary-button" id="downloadBroken">下载原始记录</button><button class="primary-button" id="newWorkspace">新建演示工作区</button></div>`;
      $('#downloadBroken').onclick = () => downloadBlob(new Blob([localStorage.getItem(storageKey) || ''], { type: 'application/json' }), 'ArchTrace_原始工作区.json');
      $('#newWorkspace').onclick = async () => { await seedWorkspace(); modal.close(); render(); bindEvents(); };
      modal.showModal();
    }
  }

  function render() {
    const project = current() || state.projects[0];
    state.activeId = project.id;
    renderActivity();
    renderLibrary();
    renderProjects(project);
    renderMessages();
    const roles = projectRoles(project);
    if (!roles.includes(activeRole)) activeRole = roles[0] || '项目负责人';
    $('#roleSelect').innerHTML = [...new Set([activeRole, ...roles])].map(role => `<option${role === activeRole ? ' selected' : ''}>${esc(role)}</option>`).join('');
    $('#chatRoleLabel').textContent = group.shared ? group.user.name : activeRole;
    $('#phoneButton').textContent = document.body.classList.contains('phone-preview') ? '返回电脑' : '手机预览';
  }
  function renderActivity() {
    $('#noticeCount').textContent = state.notices.length;
    $('#activityTotal').textContent = state.notices.length;
    $('#projectCount').textContent = state.projects.length;
    $('#activityList').innerHTML = state.notices.slice(0, 6).map(notice => `<div class="activity-item ${notice.kind === 'reject' ? 'error' : ''}">${esc(notice.text)}<small>${esc(notice.time)} · 本机记录</small></div>`).join('');
  }
  function libraryItems() {
    const templateId = current()?.templateId;
    // 当前项目的积木优先展示；其他专业的模块仍可跨模板组合。
    const ordered = [...E.catalog].sort((left, right) => Number(right.templateId === templateId) - Number(left.templateId === templateId));
    return [...ordered, ...state.customModules];
  }
  function renderLibrary() {
    $('#moduleLibrary').innerHTML = libraryItems().map((item, index) => `<div class="library-module" data-library="${index}" style="--module-color:${safeColor(item.color)}"><span class="module-icon">${esc(item.icon || '⌘')}</span><span>${esc(item.name)}<small>${esc((item.requiredRoles || []).join(' / '))}</small></span><button class="library-add" data-add-library="${index}" aria-label="添加${esc(item.name)}">＋</button></div>`).join('');
  }
  function safeColor(color) { return /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#6884c6'; }
  function renderProjects(project) {
    $('#projectShelf').innerHTML = state.projects.map(item => `<button class="project-chip${item.id === project.id ? ' active' : ''}" data-project="${esc(item.id)}">${esc(symbols[item.templateId] || '⌘')} ${esc(item.name.split(' · ')[0])}</button>`).join('');
    const done = project.modules.filter(module => module.status === 'approved').length;
    const total = project.modules.length;
    const templateId = project.templateId;
    $('#projectHero').innerHTML = `<span class="eyebrow">${esc(templateTitle(templateId))} / LOCAL DEMO</span><h3>${esc(project.name)}</h3><p>${esc(E.templates[templateId]?.subtitle || '自己定义角色与材料，把业务步骤拼成一条接力链。')}</p><div class="project-progress"><span class="progress-track"><i style="width:${total ? done / total * 100 : 0}%"></i></span><span>${done} / ${total} 完成</span></div>`;
    $('#flowCount').textContent = total;
    const positions = new Map($$('.flow-node').map(element => [element.dataset.id, element.getBoundingClientRect()]));
    $('#workflow').innerHTML = total ? project.modules.map((module, index) => `<div class="flow-node ${esc(module.status)}" data-id="${esc(module.id)}" data-index="${index}"><span class="flow-index">${module.status === 'approved' ? '✓' : String(index + 1).padStart(2, '0')}</span><article class="flow-card" data-open-module="${index}" tabindex="0" role="button" aria-label="打开${esc(module.name)}"><div class="flow-top"><span class="drag-handle" data-drag-index="${index}" role="button" tabindex="0" aria-label="拖动${esc(module.name)}，或按 Alt 加方向键调整顺序">⋮⋮</span><span class="flow-title">${esc(module.name)}</span><span class="status-chip ${esc(module.status)}">${displayStatus(module)}</span></div><div class="flow-detail"><span>${esc(module.requiredRoles.join(' / '))}</span><span class="file-count">▱ ${module.files.length}/${module.requiredFiles}</span></div><div class="hash-link"><span>${shortHash(module.inHash)}</span><b>→</b><span class="hash-out">${shortHash(module.outHash)}</span></div></article></div>`).join('') : '<div class="empty-flow"><strong>每个项目，都能从空白开始。</strong>从左侧拖入模块，或自己定义一个步骤。</div>';
    // FLIP：记录旧位置，更新 DOM 后从旧位置平滑走到新位置。
    if (!reduceMotion) $$('.flow-node').forEach(element => {
      const oldRect = positions.get(element.dataset.id);
      if (!oldRect) return;
      const rect = element.getBoundingClientRect();
      const offset = oldRect.top - rect.top;
      if (Math.abs(offset) > 2) element.animate([{ transform: `translateY(${offset}px)` }, { transform: 'translateY(0)' }], { duration: 600, easing: 'cubic-bezier(.22,1,.36,1)' });
    });
    $('#proofLabel').textContent = total && done === total ? '本项目接力已完成' : `已形成 ${project.audit.length} 条操作记录`;
  }
  function renderMessages() {
    if (group.shared) { group.renderMessages(); return; }
    $('#messages').innerHTML = state.messages.map(entry => {
      let card = '';
      if (entry.type === 'project') {
        const project = state.projects.find(item => item.id === entry.projectId);
        if (project) card = projectCard(project);
      } else if (entry.type === 'source' && validWebUrl(entry.url)) {
        card = `<a class="message-card citation-card" href="${esc(entry.url)}" target="_blank" rel="noopener noreferrer"><span class="citation-icon">↗</span><div><strong>${esc(entry.title || new URL(entry.url).hostname)}</strong><p>${esc(entry.description || '用户引用 · 未抓取页面正文')}<br>${esc(new URL(entry.url).hostname)} · ${entry.sourceVerified ? '研究来源' : '用户分享链接'}</p></div></a>`;
      } else if (entry.type === 'module') {
        const project = state.projects.find(item => item.id === entry.projectId);
        const module = project?.modules.find(item => item.id === entry.moduleId);
        if (module) card = `<div class="message-card"><div class="card-info"><div><strong>${esc(module.name)}</strong><p>${esc(project.name)} · ${displayStatus(module)} · ${module.files.length} 份文件</p></div><button data-jump-module="${esc(module.id)}" data-jump-project="${esc(project.id)}">打开步骤 ↗</button></div></div>`;
      }
      return `<article class="message${entry.own ? ' own' : ''}"><span class="avatar ${esc(entry.color || 'blue')}">${esc(entry.avatar || 'K')}</span><div class="message-body"><div class="message-meta">${esc(entry.author || 'K · 本机用户')}<span>${esc(entry.time)}</span></div>${entry.text ? `<div class="bubble">${esc(entry.text)}</div>` : ''}${card}</div></article>`;
    }).join('');
  }
  function projectCard(project) {
    const done = project.modules.filter(module => module.status === 'approved').length;
    return `<div class="message-card"><div class="card-art ${esc(project.templateId)}"><span class="eyebrow">ARCHTRACE / PROJECT REFERENCE</span><h3>${esc(project.name)}</h3><div class="chain-mini">${project.modules.map((module, index) => `<i class="${module.status === 'approved' ? 'done' : ''}"></i>${index < project.modules.length - 1 ? '<span>→</span>' : ''}`).join('')}</div></div><div class="card-info"><div>一份资料，接到下一步。<p>${done}/${project.modules.length} 完成 · ${esc(templateTitle(project.templateId))}</p></div><button data-project="${esc(project.id)}">打开项目 ↗</button></div></div>`;
  }
  function validWebUrl(url) { try { return ['https:', 'http:'].includes(new URL(url).protocol); } catch { return false; } }
  function scrollMessages() { const scroller = $('#chatScroll'); scroller.scrollTo({ top: scroller.scrollHeight, behavior: reduceMotion ? 'instant' : 'smooth' }); }
  function switchView(view) {
    document.body.dataset.view = view;
    $$('.mobile-nav button').forEach(button => button.classList.toggle('active', button.dataset.mobile === view));
    $$('.side-nav button').forEach(button => button.classList.toggle('active', button.dataset.nav === view));
    if (innerWidth > 760 && !document.body.classList.contains('phone-preview')) {
      const pane = view === 'projects' ? $('#projectPane') : view === 'activity' ? $('#activityPane') : $('#chatPane');
      if (!reduceMotion) pane.animate([{ opacity: .7, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 500, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
  }
  function selectProject(id) {
    if (!state.projects.some(project => project.id === id)) return;
    state.activeId = id;
    activeRole = '';
    saveWorkspace();
    render();
    switchView('projects');
    $('#projectScroll').scrollTop = 0;
  }
  function showModal(html, eyebrow = 'ARCHTRACE / WORKSPACE') {
    $('#modalEyebrow').textContent = eyebrow;
    $('#modalBody').innerHTML = html;
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
  }

  // 一个步骤的资料室：上传、核对本机原文件、签审、退回、分享、移动全部在这里。
  function openModule(index) {
    const project = current();
    const module = project.modules[index];
    if (!module) return;
    openedModule = { projectId: project.id, moduleId: module.id };
    const hasPrior = index === 0 || project.modules[index - 1].status === 'approved';
    const approvedRoles = new Set(module.approvals.map(approval => approval.role));
    showModal(`<span class="engine-legend"><span>步骤 ${index + 1} / ${project.modules.length}</span><span>${esc(displayStatus(module))}</span><span>身份：${esc(activeRole)}</span></span><h2>${esc(module.name)}</h2><p>${esc(module.description)}</p><div class="hint">${hasPrior ? '前序已就绪。' : '前一步尚未通过，这一步可以先整理文件，签审要等前序完成。'} 至少 ${module.requiredFiles} 份文件。上传仅证明保存了这份材料，不会自动判断图纸质量、证件真伪。</div><h3>01 / 把文件交给这个模块</h3><div class="upload-checklist">${documentHints(module).map(hint => `<span>${esc(hint)}</span>`).join('')}</div><div class="file-upload"><div><strong>上传真实文件，计算真实指纹</strong><p>PDF / 图纸 / 图片 / 表格等 · 每份最多 25 MB<br>原文件留在本机；导出的证据包只有元数据与摘要。</p></div><button id="uploadModuleFile" class="primary-button">选文件 ＋</button></div><div class="file-list">${module.files.map(file => `<div class="file-item"><span>▱</span><div class="file-name">${esc(file.name)}<small>${(file.size / 1024).toFixed(1)} KB · ${shortHash(file.hash)}</small><details class="file-fingerprint"><summary>展开文件指纹</summary><code>${esc(file.hash)}</code></details></div><button data-download-file="${esc(file.id)}">原件</button><button data-check-file="${esc(file.id)}">核对</button><button data-remove-file="${esc(file.id)}" aria-label="移除${esc(file.name)}">×</button></div>`).join('') || '<p>还没有文件。也可以点“放入虚构示例”，先理解流程。</p>'}</div><h3>02 / 谁要对这份资料包确认</h3><div class="role-bar"><span>切换模拟身份</span><select id="moduleRoleSelect" aria-label="模块演示身份">${[...new Set([activeRole, ...projectRoles(project)])].map(role => `<option${role === activeRole ? ' selected' : ''}>${esc(role)}</option>`).join('')}</select></div>${module.requiredRoles.map(role => `<div class="approval-person${approvedRoles.has(role) ? ' done' : ''}"><span>${esc(role)}</span><span>${approvedRoles.has(role) ? '✓ 已确认当前哈希' : '等待确认'}</span></div>`).join('')}<div class="module-actions"><button id="approveModule" class="primary-button">以 ${esc(activeRole)} 确认</button><button id="rejectModule" class="danger-button">退回补充</button><button id="shareModule" class="secondary-button">发到群聊 ↗</button></div><p class="modal-notice">切换身份可体验其他角色；这里尚未验证真实身份或生成电子签名。</p><h3>03 / 哈希怎样接力</h3><div class="hash-explainer"><p>接收前序指纹 · inHash</p><code>${esc(module.inHash)}</code><div class="hash-arrow">↓ ＋ 本项目、本模块、角色要求、文件指纹</div><p>本资料包指纹 · outHash</p><code>${esc(module.outHash)}</code></div><p>后一步引用这个 outHash。更换文件、模块要求或顺序后，这一步和所有后续步骤的旧确认都会失效。这里显示的是候选资料包，只有通过前一步后才允许签审。</p><div class="module-actions"><button id="sampleModuleFile" class="secondary-button">放入虚构示例</button><button id="editModule" class="secondary-button">修改要求</button><button id="moveEarlier" class="secondary-button">↑ 前移</button><button id="moveLater" class="secondary-button">↓ 后移</button><button id="deleteModule" class="danger-button">移除步骤</button></div>`, 'FILE → HASH → REVIEW');
    $('#moduleRoleSelect').onchange = event => { activeRole = event.target.value; $('#roleSelect').value = activeRole; if (!group.shared) $('#chatRoleLabel').textContent = activeRole; openModule(index); };
    $('#uploadModuleFile').onclick = () => { uploadTarget = { projectId: project.id, moduleId: module.id }; $('#filePicker').value = ''; $('#filePicker').click(); };
    $('#approveModule').onclick = () => runAction(async () => {
      await E.approve(project, index, activeRole);
      notify(`${module.name}：${activeRole} 已确认当前资料包。`, 'approve');
      if (watches(module, 'approve')) message({ author: '流程通知 · 本机', avatar: '✓', color: 'mint', text: notificationMessage(module, "确认当前资料包", `${activeRole} 确认了“${module.name}”的当前版本。`), type: 'module', projectId: project.id, moduleId: module.id });
      openModule(index);
    }, `${activeRole} 的确认已绑定这份资料包。`, module.id);
    $('#rejectModule').onclick = () => showReject(project, index);
    if (group.shared) $('#shareModule').textContent = '分享至演练群聊 ↗';
    $('#shareModule').onclick = () => {
      if (!group.setShared(false)) { toast('当前工作组操作完成后，可以分享至演练群聊。'); return; }
      message({ own: true, author: `K · ${activeRole}`, text: '请一起看看这个步骤，材料与指纹都在这里。', type: 'module', projectId: project.id, moduleId: module.id });
      saveWorkspace(); renderMessages(); modal.close(); switchView('chat'); scrollMessages();
    };
    $('#sampleModuleFile').onclick = () => runAction(async () => {
      await sampleFile(project, index);
      notify(`${module.name}：放入一份虚构教学材料。`);
      openModule(index);
    }, '虚构示例已上传。可以下载原件核对字节。');
    $('#editModule').onclick = () => showModuleForm(module, index);
    $('#deleteModule').onclick = () => showDeleteModule(project, index);
    $('#moveEarlier').disabled = index === 0;
    $('#moveLater').disabled = index === project.modules.length - 1;
    $('#moveEarlier').onclick = () => moveStep(index, index - 1, true);
    $('#moveLater').onclick = () => moveStep(index, index + 1, true);
    $$('[data-remove-file]', modal).forEach(button => button.onclick = () => runAction(async () => {
      const id = button.dataset.removeFile;
      await E.removeFile(project, index, id, activeRole);
      await deleteFileBytes(id);
      notify(`${module.name} 移除了文件；本步骤及后续需重新确认。`);
      openModule(index);
    }, '文件已移除，受影响签审已撤销。'));
    $$('[data-download-file]', modal).forEach(button => button.onclick = () => downloadFile(project, module, button.dataset.downloadFile));
    $$('[data-check-file]', modal).forEach(button => button.onclick = () => checkFile(module, button.dataset.checkFile));
  }
  function watches(module, event) {
    const preference = state.modulePreferences[module.id];
    return !preference || preference.watchEvents.includes(event);
  }
  function notificationMessage(module, action, fallback, role = activeRole) {
    // 这里只替换三种文字占位符，不使用 eval，也不把自定义文字当作 HTML。
    const template = state.modulePreferences[module.id]?.messageTemplate;
    return template ? template.replaceAll('{模块}', module.name).replaceAll('{动作}', action).replaceAll('{角色}', role) : fallback;
  }
  async function sampleFile(project, index) {
    const module = project.modules[index];
    const file = new File([`【虚构教学资料，不可用于工程或审批】\n项目：${project.name}\n步骤：${module.name}\n版本：${Date.now()}\n本文件只演示真实字节计算 SHA-256 和资料接力。`], `${module.name}_虚构示例.txt`, { type: 'text/plain' });
    const id = makeId();
    await saveFileBytes(id, file);
    await E.addFile(project, index, { id, name: file.name, size: file.size, type: file.type, hash: await E.digest(new Uint8Array(await file.arrayBuffer())) }, activeRole);
  }
  async function uploadFiles(files) {
    const target = uploadTarget;
    if (!target || !files.length) return;
    const project = state.projects.find(item => item.id === target.projectId);
    const index = project?.modules.findIndex(item => item.id === target.moduleId);
    if (!project || index < 0) { toast('上传对应的模块已不存在。', true); return; }
    const module = project.modules[index];
    await runAction(async () => {
      let count = 0;
      let allDurable = true;
      // 先检查大小，避免先写入一个大文件后才告诉用户整批不合要求。
      for (const file of files) if (file.size > 25 * 1024 * 1024) throw new Error(`“${file.name}”超过 25 MB，本次请选择较小文件。`);
      for (const file of files) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const hash = await E.digest(bytes); // 对实际字节算指纹，不对文件名算指纹。
        const id = makeId();
        allDurable = await saveFileBytes(id, file) && allDurable;
        await E.addFile(project, index, { id, name: file.name, size: file.size, type: file.type || 'application/octet-stream', hash }, activeRole);
        count++;
      }
      notify(`${module.name} 上传 ${count} 份文件，后续旧签审已撤销。`);
      if (watches(module, 'change')) message({ author: '文件通知 · 本机', avatar: '▱', color: 'blue', text: notificationMessage(module, `上传 ${count} 份文件`, `${module.name} 收到 ${count} 份新文件。指纹已重新计算，请重新确认受影响步骤。`), type: 'module', projectId: project.id, moduleId: module.id });
      openModule(index);
      if (!allDurable) toast('文件指纹已登记，原件只保留在本次会话；浏览器拒绝持久保存。', true);
    }, null);
  }
  async function downloadFile(project, module, id) {
    const metadata = module.files.find(file => file.id === id);
    const blob = await getFileBytes(id);
    if (!blob || !metadata) { toast('本机原件不在文件柜中。证据包保存的是摘要，请重新选择原文件核对。', true); return; }
    downloadBlob(blob, metadata.name);
  }
  async function checkFile(module, id) {
    const file = module.files.find(item => item.id === id);
    const blob = await getFileBytes(id);
    if (!blob || !file) { toast('本机没有原件；请重新上传后比较摘要。', true); return; }
    const actual = await E.digest(new Uint8Array(await blob.arrayBuffer()));
    toast(actual === file.hash ? '本机原文件与记录的 SHA-256 一致。' : '原文件内容与登记指纹不一致，需要核对！', actual !== file.hash);
  }
  function showReject(project, index) {
    const module = project.modules[index];
    showModal(`<h2>把问题说清楚。</h2><p>${esc(module.name)} · ${esc(activeRole)}</p><form id="rejectForm"><label class="field">退回原因<textarea name="reason" required placeholder="例如：请补充对应 R2 图纸的现场照片。"></textarea></label><div class="form-actions"><button class="danger-button" type="submit">退回并通知</button></div></form>`);
    $('#rejectForm').onsubmit = event => {
      event.preventDefault();
      const reason = new FormData(event.target).get('reason').trim();
      runAction(async () => {
        await E.reject(project, index, activeRole, reason);
        notify(`${module.name} 被退回：${reason}`, 'reject');
        if (watches(module, 'reject')) message({ author: '审理通知 · 本机', avatar: '!', color: 'peach', text: notificationMessage(module, `退回补充：${reason}`, `${activeRole} 退回“${module.name}”：${reason}`), type: 'module', projectId: project.id, moduleId: module.id });
        modal.close();
      }, '已退回；这个步骤和后续确认需重新完成。', module.id);
    };
  }
  function showDeleteModule(project, index) {
    const module = project.modules[index];
    showModal(`<h2>移除这个步骤？</h2><p>“${esc(module.name)}”将退出当前流程。操作记录会保留；后续旧确认会撤销。原始文件仍在本机文件柜，不会删除你电脑上的文件。</p><div class="form-actions"><button class="secondary-button" id="cancelDelete">返回步骤</button><button class="danger-button" id="confirmDelete">移除步骤</button></div>`);
    $('#cancelDelete').onclick = () => openModule(index);
    $('#confirmDelete').onclick = () => runAction(async () => { await E.removeModule(project, index, activeRole); notify(`移除了“${module.name}”，后续需重审。`); modal.close(); }, '模块已移除，操作记录仍保留。');
  }

  // 创建项目时选模板，只复制模板，不会修改其他项目的配置。
  function showProjectForm() {
    let selected = 'design';
    showModal(`<h2>新项目，新的一条链。</h2><p>选择真实业务的起点，再按项目制度调整。三个模板是建议流程，自定义可以从空白搭建。</p><form id="projectForm"><label class="field">项目名称<input name="name" required maxlength="60" placeholder="例如：滨水公园 · 树池改图"></label><div class="template-grid">${templateEntries().map(([id, template]) => `<button type="button" class="template-option${id === selected ? ' selected' : ''}" data-template="${id}"><span class="template-symbol">${symbols[id]}</span><strong>${esc(template.title)}</strong><p>${esc(template.subtitle)}</p></button>`).join('')}</div><div class="hint" id="templateDetails"></div><div class="form-actions"><button class="primary-button" type="submit">创建项目 ↗</button></div></form>`, 'CHOOSE A STARTING POINT');
    const details = () => { $('#templateDetails').textContent = selected === 'custom' ? '空白画布：自己定义模块、所需文件与审理角色。添加后才能签审。' : `${E.templates[selected].modules.map(module => module.name).join(' → ')}。角色和签审仅为演示；外部审批、图审、检疫文书需要按实际项目另外核验。`; };
    details();
    $$('[data-template]', modal).forEach(button => button.onclick = () => { selected = button.dataset.template; $$('[data-template]', modal).forEach(item => item.classList.toggle('selected', item === button)); details(); });
    $('#projectForm').onsubmit = event => {
      event.preventDefault();
      const name = new FormData(event.target).get('name').trim();
      runAction(async () => {
        const project = E.createProject(selected, name);
        await E.refresh(project);
        state.projects.push(project); state.activeId = project.id; activeRole = '';
        notify(`创建项目“${name}”，采用${templateTitle(selected)}。`);
        message({ own: true, text: '新项目已经建好，大家可以从这张卡进入流程。', type: 'project', projectId: project.id });
        modal.close(); switchView('projects');
      }, '新项目已创建。可以开始拼入步骤。');
    };
  }
  // 用户自己定义一个模块，也能定义哪些变动自动生成群聊通知。
  function showModuleForm(existing = null, index = null) {
    const project = current();
    const roles = [...new Set([...projectRoles(project), '项目负责人', '专业设计人', '专业校核人', '专业审核人', '监理工程师', '施工负责人', '采购负责人', '供应商', '养护负责人', '文控归档员'])];
    const config = existing ? state.modulePreferences[existing.id] : null;
    showModal(`<h2>${existing ? '让规则更贴合这个项目。' : '自己创造一块积木。'}</h2><p>明确谁确认、交什么材料、哪些变动需要发消息。这里的设置是项目规则，不会赋予真实行政审批资格。</p><form id="moduleForm"><label class="field">模块名称<input name="name" maxlength="40" value="${esc(existing?.name || '')}" required placeholder="例如：灌溉管线与树穴会签"></label><label class="field">这个步骤负责什么<textarea name="description" required placeholder="说清楚需核对的文件、范围和问题。">${esc(existing?.description || '')}</textarea></label><label class="field">所需文件数量<input name="requiredFiles" type="number" min="1" max="20" value="${existing?.requiredFiles || 1}" required></label><div class="field">需要哪些演示角色确认<div class="role-chips">${roles.map(role => `<label class="role-check"><input name="role" type="checkbox" value="${esc(role)}"${(existing?.requiredRoles || ['项目负责人']).includes(role) ? ' checked' : ''}>${esc(role)}</label>`).join('')}</div></div><label class="field">补充自定义岗位（多个用逗号分开）<input name="extraRoles" placeholder="如：排水专业负责人, 景观负责人"></label><div class="field">生成哪几类群聊通知<div class="notification-type">${[['change', '文件变更'], ['reject', '审理退回'], ['approve', '角色确认']].map(([id, title]) => `<label><input type="checkbox" name="watch" value="${id}"${(!config || config.watchEvents.includes(id)) ? ' checked' : ''}>${title}</label>`).join('')}</div></div><label class="field">自定义通知文字（可留空）<input name="messageTemplate" maxlength="200" value="${esc(config?.messageTemplate || '')}" placeholder="{角色} 在 {模块} 完成了 {动作}，请查看。"><small>支持 {模块}、{动作}、{角色}，仅替换文字。</small></label><div class="form-actions"><button class="primary-button" type="submit">${existing ? '更新本步骤要求' : '保存模块并加入项目'} ↗</button></div></form>`);
    $('#moduleForm').onsubmit = event => {
      event.preventDefault();
      const values = new FormData(event.target);
      const extra = values.get('extraRoles').split(/[,，]/).map(role => role.trim()).filter(Boolean);
      const requiredRoles = [...new Set([...values.getAll('role'), ...extra])];
      const configuration = { name: values.get('name').trim(), description: values.get('description').trim(), requiredRoles, requiredFiles: Number(values.get('requiredFiles')), color: '#8d7fc5' };
      runAction(async () => {
        const module = E.makeModule(configuration); // 引擎再次验证，不只相信表单的 required。
        const preference = { ...configuration, watchEvents: values.getAll('watch'), messageTemplate: values.get('messageTemplate').trim(), icon: '⌘' };
        if (existing) {
          // 更新入口保留稳定 ID 与原文件，同时撤销受影响的旧签审。
          await E.updateModule(project, index, configuration, activeRole);
        } else await E.insertModule(project, module, project.modules.length, activeRole);
        state.modulePreferences[existing?.id || module.id] = { watchEvents: values.getAll('watch'), messageTemplate: values.get('messageTemplate').trim() };
        const previous = state.customModules.findIndex(item => item.name === preference.name);
        if (previous >= 0) state.customModules[previous] = preference; else state.customModules.push(preference);
        notify(`${existing ? '修改' : '添加'}自定义模块“${module.name}”；受影响步骤需重审。`);
        modal.close(); switchView('projects');
      }, '模块已保存；可以在模块库里再次使用。');
    };
  }
  function showLibrary() {
    showModal(`<h2>选一块，拼进项目。</h2><p>点一下添加到末尾，然后拖动调整位置。你也可以创建自己的模块。</p><div class="module-library">${libraryItems().map((item, index) => `<button class="library-module" data-modal-add="${index}" style="--module-color:${safeColor(item.color)}"><span class="module-icon">${esc(item.icon || '⌘')}</span><span>${esc(item.name)}<small>${esc(item.requiredRoles.join(' / '))}</small></span><span>＋</span></button>`).join('')}</div><div class="form-actions"><button class="secondary-button" id="createFromLibrary">自定义模块 ＋</button></div>`);
    $$('[data-modal-add]', modal).forEach(button => button.onclick = () => addLibraryModule(Number(button.dataset.modalAdd), current().modules.length, true));
    $('#createFromLibrary').onclick = () => showModuleForm();
  }
  async function addLibraryModule(libraryIndex, index, close = false) {
    const config = libraryItems()[libraryIndex];
    await runAction(async () => {
      const module = E.makeModule(config);
      await E.insertModule(current(), module, index, activeRole);
      state.modulePreferences[module.id] = { watchEvents: config.watchEvents || ['change', 'reject', 'approve'], messageTemplate: config.messageTemplate || '' };
      notify(`“${module.name}”加入流程第 ${index + 1} 步。`);
      if (close) modal.close();
      switchView('projects');
    }, '新积木已拼入。拖动可以改变位置。');
  }
  async function moveStep(from, to, reopen = false) {
    const project = current();
    const module = project.modules[from];
    if (from === to) return;
    await runAction(async () => {
      await E.moveModule(project, from, to, activeRole);
      notify(`“${module.name}”移动到第 ${to + 1} 步，受影响签审需重审。`);
      if (reopen) openModule(to);
    }, '顺序已调整，受影响旧确认已撤销。', module.id);
  }

  // 指针拖动适配鼠标和触屏；只抓把手，不拦截手机正常滚动。
  function startDrag(event) {
    if (event.button !== 0 || busy || modal.open) return;
    const handle = event.target.closest('[data-drag-index]');
    const library = event.target.closest('[data-library]');
    if (!handle && (!library || event.target.closest('[data-add-library]'))) return;
    if (library && (innerWidth <= 760 || document.body.classList.contains('phone-preview'))) return; // 手机库用 ＋，避免跨页面拖动。
    drag = { source: handle ? 'flow' : 'library', projectId: current().id, from: handle ? Number(handle.dataset.dragIndex) : Number(library.dataset.library), startX: event.clientX, startY: event.clientY, started: false, target: null, pointerId: event.pointerId };
    if (handle) event.preventDefault();
  }
  function updateDrag(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.started && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 7) return;
    if (!drag.started) {
      drag.started = true;
      const item = drag.source === 'flow' ? current().modules[drag.from] : libraryItems()[drag.from];
      drag.ghost = document.createElement('div');
      drag.ghost.className = 'drag-ghost';
      drag.ghost.innerHTML = `${esc(item.name)}<small>把这份责任，交给下一步。${drag.source === 'flow' ? '改序会撤销受影响确认。' : ''}</small>`;
      document.body.append(drag.ghost); document.body.classList.add('dragging');
    }
    event.preventDefault();
    drag.ghost.style.left = `${event.clientX + 12}px`;
    drag.ghost.style.top = `${event.clientY + 10}px`;
    drag.ghost.style.setProperty('--ghost-tilt', `${Math.max(-12, Math.min(12, (event.clientX - drag.startX) / 25))}deg`);
    const x = event.clientX / innerWidth * 100;
    const y = event.clientY / innerHeight * 100;
    document.documentElement.style.setProperty('--drag-x-num', x);
    document.documentElement.style.setProperty('--drag-y-num', y);
    document.documentElement.style.setProperty('--drag-hue', Math.round(175 + x * .65 + y * .35));
    const projectRect = $('#projectPane').getBoundingClientRect();
    drag.target = null;
    $$('.flow-node').forEach(node => node.classList.remove('is-over'));
    if (event.clientX >= projectRect.left && event.clientX <= projectRect.right && event.clientY >= projectRect.top && event.clientY <= projectRect.bottom) {
      const nodes = $$('.flow-node');
      const targetNode = nodes.find(node => event.clientY < node.getBoundingClientRect().bottom - 8);
      drag.target = targetNode ? Number(targetNode.dataset.index) : current().modules.length;
      if (targetNode) targetNode.classList.add('is-over');
      const scroll = $('#projectScroll');
      const rect = scroll.getBoundingClientRect();
      if (event.clientY > rect.bottom - 65) scroll.scrollTop += 9;
      else if (event.clientY < rect.top + 90) scroll.scrollTop -= 9;
    }
  }
  function endDrag(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const ended = drag;
    drag = null;
    document.body.classList.remove('dragging');
    $$('.flow-node').forEach(node => node.classList.remove('is-over'));
    ended.ghost?.remove();
    if (!ended.started) return;
    clickSuppressedUntil = Date.now() + 300;
    if (ended.projectId !== current().id) { toast('项目已切换，请在当前项目重新拖入模块。'); return; }
    if (ended.target === null) { toast('松开到项目流程里，才能放下这块积木。'); return; }
    if (ended.source === 'library') addLibraryModule(ended.from, ended.target);
    else {
      const target = Math.min(current().modules.length - 1, ended.target > ended.from ? ended.target - 1 : ended.target);
      moveStep(ended.from, target);
    }
  }

  // 演示一次完整接力：逐步骤放入虚构文件，再用各演示角色确认。
  async function demoRound() {
    const project = current();
    if (!project.modules.length) { toast('先添加一个模块，再体验接力。'); showLibrary(); return; }
    await runAction(async () => {
      toast('开始虚构资料接力。角色由本机模拟，真实项目不能一人替所有人签字。');
      for (let index = 0; index < project.modules.length; index++) {
        const module = project.modules[index];
        if (module.status === 'rejected') await sampleFile(project, index); // 新资料使退回步骤回到待审。
        while (module.files.length < module.requiredFiles) await sampleFile(project, index);
        for (const role of module.requiredRoles) if (!module.approvals.some(approval => approval.role === role)) await E.approve(project, index, role);
        renderProjects(project); flashModule(module.id, true);
        const element = $$('.flow-node').find(node => node.dataset.id === module.id);
        element?.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'instant' : 'smooth' });
        if (!reduceMotion) await new Promise(resolve => setTimeout(resolve, 280));
      }
      notify(`“${project.name}”完成一轮虚构教学接力。`, 'approve');
      message({ author: '接力演示 · 本机模拟', avatar: '✓', color: 'mint', text: '本轮虚构资料已经接到终点。试试重新上传第 2 步的文件，你会看到后续旧确认失效，而前一步仍保留。', type: 'project', projectId: project.id });
    }, '演示接力完成。修改上游文件，可以观察下游重审。');
  }
  async function verifyCurrent() {
    const result = await E.verifyExport(current());
    showModal(`<h2>${result.ok ? '这条接力，当前对得上。' : '找到一个需要检查的地方。'}</h2><div class="verify-result${result.ok ? '' : ' bad'}">${esc(result.ok ? `事件链、模块内容与审批绑定一致。已核查 ${current().audit.length} 条操作记录。` : result.reason)}</div><p>核验可以发现当前记录里的摘要、链路或旧确认不匹配。它不能证明上传证件是真件、现场照片属实，也不能防止一个人重写整条本地链。未来需要多人真实签名或把头部摘要提交到链上。</p><div class="form-actions"><button class="primary-button" id="exportFromVerify">导出当前证据包 ↗</button></div>`);
    $('#exportFromVerify').onclick = exportProject;
  }
  function exportProject() {
    const project = current();
    downloadBlob(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }), `${project.name}_证据包.json`);
    toast('已导出当前项目 JSON。包含摘要和操作记录，不包含原文件字节。');
  }
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = filename; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  function showGuide() {
    showModal(`<h2>像搭积木一样，搭好责任。</h2><div class="guide-steps">${[
      ['建一个项目', '右侧 ＋，选择施工监督、设计院改图、园林苗木或自定义模板。不同项目的文件、流程和哈希分开。'],
      ['把模块拼进去', '电脑从左侧拖到右侧；手机切到“项目”，点“添加模块”。抓 ⋮⋮ 调整顺序，也可用模块里的前移/后移按钮。'],
      ['上传每一步的文件', '打开步骤，点“选文件”。浏览器读实际字节并计算 SHA-256，原件存本机文件柜。点击“核对”可以重新计算原件。'],
      ['针对当前资料包确认', '切换右侧演示身份，再确认。需要的角色齐全、文件数量满足、前序通过，当前模块才显示通过。没有真实账号认证。'],
      ['观察变更影响', '换文件、修改模块要求或顺序，会撤销受影响步骤及后续旧确认。新的指纹接下去，旧动作仍在事件链里。'],
      ['让讨论接到步骤', '演练群聊里的项目卡片和步骤留在当前浏览器。登录本机工作组后，可以分享文字与原件，其他成员可在附件卡片打开责任接力。']
    ].map(([title, text], index) => `<div class="guide-step"><b>${index + 1}</b><div><strong>${title}</strong><p>${text}</p></div></div>`).join('')}</div><h3>文件、资料包、事件链是三件事</h3><div class="code-note">文件指纹 = SHA256(文件真实字节)\n步骤指纹 = SHA256(项目 + 本模块要求 + 文件指纹 + 前一步指纹)\n事件指纹 = SHA256(序号 + 前条事件 + 动作 + 当前状态承诺)\n\n改了第 2 步的文件 → 第 2 步和后面都重新确认\n第 1 步没有被改动 → 第 1 步确认仍保留</div><p>本版是桌面与手机网页，手机可以用同样功能，但不会自动同步电脑本机数据。单文件可以离线打开，不需要服务器；文件关联选择 Edge 或 Chrome。</p><div class="form-actions"><button class="secondary-button" id="readBook">阅读完整白话手册 ↗</button><button class="primary-button" id="openTemplateInfo">查看模板研究 ↗</button></div>`, 'START HERE / 6 STEPS');
    group.addAccountLinks();
    $('#readBook').onclick = () => showBook();
    $('#openTemplateInfo').onclick = showResearch;
  }
  function showBook() {
    showModal(globalThis.ARCHTRACE_V4_DOCS?.guide || '<h2>白话手册</h2><p>请打开交付目录中的“新版协作台_白话使用与架构.md”。离线构建时会把完整手册放到这里。</p>', 'THE PLAIN LANGUAGE GUIDE');
    const entry = document.createElement('button');
    entry.className = 'primary-button'; entry.textContent = '逐语句注释代码 · 打开阅读器 ↗'; entry.onclick = showCodeReader;
    $('#modalBody').prepend(entry);
  }
  function showCodeReader() {
    const roles = {
      'engine.js': '业务办事员：模板、文件指纹、哈希传递、权限和重审规则。',
      'workspace.js': '界面接待员：点击、上传、聊天、拖动以及本机保存。',
      'workspace.css': '舞台灯光师：玻璃亮边、反射、渐变和双端布局。',
      'index.html': '房间结构图：左侧动态、中间聊天、右侧项目。',
      'build.mjs': '打包员：把代码和手册装进可离线打开的 HTML。',
      'preview.mjs': '测试时的值班员：仅用于本机 HTTP 预览，日常双击不需要它。'
    };
    let selected = 'engine.js';
    showModal(`<h2>每个模块，各干各的活。</h2><p>下面是带中文注释的教学副本。注释不会改变程序含义，JavaScript 语法树已经核对。</p><label class="field">选择要读的代码<select id="codeFile">${Object.keys(roles).map(file => `<option>${file}</option>`).join('')}</select></label><p id="codePurpose"></p><div class="form-actions"><button class="secondary-button" id="backToBook">回到白话手册</button><button class="primary-button" id="downloadCode">下载当前代码 ↗</button></div><pre class="code-note code-reader" id="codeContent"></pre>`, 'READ THE CODE / CHINESE NOTES');
    const update = () => {
      $('#codePurpose').textContent = roles[selected];
      $('#codeContent').textContent = globalThis.ARCHTRACE_V4_DOCS?.sources?.[selected] || '开发预览尚未嵌入此文件，请打开交付目录的对应源码。';
      modal.scrollTop = 0;
    };
    $('#codeFile').onchange = event => { selected = event.target.value; update(); };
    $('#backToBook').onclick = showBook;
    $('#downloadCode').onclick = () => downloadBlob(new Blob([globalThis.ARCHTRACE_V4_DOCS?.sources?.[selected] || ''], { type: 'text/plain;charset=utf-8' }), selected);
    update();
  }
  function showResearch() {
    const docs = globalThis.ARCHTRACE_V4_DOCS;
    showModal(`<h2>把真实分工，变成可配置流程。</h2><p>模板是应用建议，简化为易展示的步骤；请按项目所在地、合同、制度与人员授权调整。</p><div class="source-links"><a href="https://www.samr.gov.cn/zw/zfxxgk/fdzdgknr/bgt/art/2023/art_e42ecef60e9146af83cf9846821fac6c.html" target="_blank" rel="noopener">施工单位分工 · 建设工程质量管理条例 ↗</a><a href="https://www.aatu.com.cn/about/organization/" target="_blank" rel="noopener">设计院管理部门和业务板块 · 天津大学设计总院 ↗</a><a href="https://xzfg.moj.gov.cn/front/law/detail?LawID=1802" target="_blank" rel="noopener">苗木调运检疫 · 2026 年现行植物检疫条例 ↗</a></div><h3>施工与设计院研究</h3><div class="research-prose">${docs?.construction || '<p>完整来源和模板请看研究文档。</p>'}</div><h3>园林苗木研究</h3><div class="research-prose">${docs?.landscape || '<p>完整来源和模板请看研究文档。</p>'}</div>`, 'RESEARCH → WORKFLOW');
  }

  function bindEvents() {
    $('#closeModal').onclick = () => modal.close();
    modal.addEventListener('click', event => { if (event.target === modal) { const rect = modal.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) modal.close(); } });
    $('#addProject').onclick = showProjectForm;
    $('#createModule').onclick = () => showModuleForm();
    $('#newFlowModule').onclick = () => showModuleForm();
    $('#libraryButton').onclick = showLibrary;
    $('#guideButton').onclick = showGuide;
    $('#tourButton').onclick = showGuide;
    $('#verifyButton').onclick = verifyCurrent;
    $('#exportButton').onclick = exportProject;
    $('#autoDemo').onclick = demoRound;
    $('#phoneButton').onclick = () => { document.body.classList.toggle('phone-preview'); switchView('chat'); render(); };
    $('#membersButton').onclick = () => {
      if (group.shared) group.showMembers();
      else showModal('<h2>六个岗位，一起接力。</h2><p>项目负责人、专业设计、专业校审、施工协作、监理协作、园林养护。这些是虚构示范成员；真实应用需独立账号、授权和签名。</p><div class="hint">设计院行政部门不等于图纸批准岗位。任何演示身份都不能代表官方图审、行政审批或植物检疫机关。</div>');
      group.addAccountLinks();
    };
    $('#roleSelect').onchange = event => { activeRole = event.target.value; if (!group.shared) $('#chatRoleLabel').textContent = activeRole; };
    const shareProject = () => { message({ own: true, author: `K · ${activeRole}`, text: '当前项目进展，分享给工作组。', type: 'project', projectId: current().id }); saveWorkspace(); renderMessages(); scrollMessages(); };
    $('#shareButton').onclick = () => group.user ? group.showShare(shareProject) : shareProject();
    $('#filePicker').onchange = event => uploadFiles([...event.target.files]);
    $('#chatForm').onsubmit = event => {
      event.preventDefault();
      if (group.shared) { group.send(); return; }
      const input = $('#chatInput');
      const text = input.value.trim();
      if (!text) return;
      if (text.length > 6000) { toast('这条消息较长，请控制在 6000 字以内。', true); return; }
      const match = text.match(/https?:\/\/[^\s<>"']+/);
      const entry = { own: true, author: `K · ${activeRole}`, role: activeRole, text, avatar: 'K', color: 'blue' };
      if (match && validWebUrl(match[0])) Object.assign(entry, { type: 'source', url: match[0], title: new URL(match[0]).hostname, description: '用户引用 · 点击打开原网页；本机未抓取内容' });
      message(entry); input.value = ''; input.style.height = 'auto'; group.saveDraft(); saveWorkspace(); renderMessages(); scrollMessages();
    };
    $('#chatInput').addEventListener('input', event => { event.target.style.height = 'auto'; event.target.style.height = `${Math.min(event.target.scrollHeight, 100)}px`; });
    $('#chatInput').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); $('#chatForm').requestSubmit(); } });
    document.addEventListener('click', event => {
      if (Date.now() < clickSuppressedUntil) return;
      const nav = event.target.closest('[data-nav]');
      if (nav) switchView(nav.dataset.nav);
      // body 的 data-mobile="true" 标记手机版入口；只有导航按钮才有切页权限。
      const mobile = event.target.closest('button[data-mobile]');
      if (mobile) switchView(mobile.dataset.mobile);
      const project = event.target.closest('[data-project]');
      if (project) selectProject(project.dataset.project);
      const node = event.target.closest('[data-open-module]');
      if (node && !event.target.closest('.drag-handle')) openModule(Number(node.dataset.openModule));
      const add = event.target.closest('[data-add-library]');
      if (add) addLibraryModule(Number(add.dataset.addLibrary), current().modules.length);
      const jump = event.target.closest('[data-jump-module]');
      if (jump) { selectProject(jump.dataset.jumpProject); const index = current().modules.findIndex(module => module.id === jump.dataset.jumpModule); if (index >= 0) openModule(index); }
    });
    document.addEventListener('keydown', event => {
      const handle = event.target.closest('[data-drag-index]');
      if (handle && event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        const index = Number(handle.dataset.dragIndex);
        const target = Math.max(0, Math.min(current().modules.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1)));
        moveStep(index, target);
      } else if (['Enter', ' '].includes(event.key) && event.target.matches('[data-open-module]')) { event.preventDefault(); openModule(Number(event.target.dataset.openModule)); }
    });
    group.bind();
    document.addEventListener('pointerdown', startDrag);
    document.addEventListener('pointermove', updateDrag, { passive: false });
    // 高光位置跟随指针，但只写 CSS 光学参数，不改业务数据或哈希。
    const mouseLight = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    let activePane = null;
    function releaseLight() {
      if (!activePane) return;
      activePane.style.removeProperty('--glass-x');
      activePane.style.removeProperty('--glass-y');
      activePane = null;
    }
    document.addEventListener('pointermove', event => {
      if (!mouseLight.matches || event.pointerType !== 'mouse' || !CSS.registerProperty) return;
      const pane = event.target.closest('.pane');
      if (pane !== activePane) {
        releaseLight();
        activePane = pane;
      }
      if (!pane) return;
      const bounds = pane.getBoundingClientRect();
      pane.style.setProperty('--glass-x', (event.clientX - bounds.left) / bounds.width * 100 + '%');
      pane.style.setProperty('--glass-y', (event.clientY - bounds.top) / bounds.height * 100 + '%');
    }, { passive: true });
    mouseLight.addEventListener('change', releaseLight);
    document.documentElement.addEventListener('pointerleave', releaseLight);
    document.addEventListener('pointercancel', releaseLight);
    document.addEventListener('visibilitychange', () => { if (document.hidden) releaseLight(); });
    window.addEventListener('blur', releaseLight);
    document.addEventListener('pointerup', endDrag);
    document.addEventListener('pointercancel', event => { if (drag) { drag.target = null; endDrag(event); } });
  }

  // 只在成功时短暂绘制纸片光点；没有操作时停止动画帧，手机不白白耗电。
  const canvas = $('#effects');
  const ctx = canvas.getContext('2d');
  let particles = [];
  let animationFrame = 0;
  function burst(x, y) {
    if (reduceMotion || !ctx) return;
    canvas.width = innerWidth; canvas.height = innerHeight;
    for (let index = 0; index < 20; index++) particles.push({ x, y, vx: (Math.random() - .5) * 5, vy: -Math.random() * 4 - 1, life: 1, color: ['#85b1ef', '#abc995', '#eee0af', '#c3ace6'][index % 4], size: 2 + Math.random() * 3 });
    if (!animationFrame) animationFrame = requestAnimationFrame(paintParticles);
  }
  function paintParticles() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    particles = particles.filter(particle => particle.life > 0);
    for (const particle of particles) {
      particle.x += particle.vx; particle.y += particle.vy; particle.vy += .06; particle.life -= .018;
      ctx.globalAlpha = Math.max(0, particle.life); ctx.fillStyle = particle.color; ctx.fillRect(particle.x, particle.y, particle.size, particle.size);
    }
    ctx.globalAlpha = 1;
    animationFrame = particles.length ? requestAnimationFrame(paintParticles) : 0;
  }
  initialize();
})();
