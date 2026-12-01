/*
 * ArchTrace V4：浏览器中的流程与哈希演示引擎。
 * 文件原始字节 → 文件指纹 → 模块指纹 → 下一模块 → 独立操作记录链。
 * 它模拟角色审批，没有钱包签名，也没有把记录提交到区块链。
 * 导出的 JSON 可以编辑；校验能发现未重新计算的篡改，不能阻止攻击者重写整个历史。
 */
(function (root) {
  'use strict';

  // 所有链都使用 SHA-256；0x 只是十六进制显示前缀，并不是哈希的一部分。
  const ZERO_HASH = '0x' + '0'.repeat(64);
  const VERSION = 'archtrace-workflow-v4/1';
  const clone = (value) => JSON.parse(JSON.stringify(value));

  // 同一对象无论键的书写顺序如何，都按同一种规则变成字符串。
  function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value !== null && typeof value === 'object') {
      return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
    }
    return JSON.stringify(value);
  }

  // 字符串先编码为 UTF-8；文件必须传原始 Uint8Array，不能只哈希文件名。
  async function digest(input) {
    const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
    if (!(bytes instanceof Uint8Array)) throw new Error('哈希输入必须是文字或文件原始字节。');
    if (root.crypto && root.crypto.subtle) {
      const result = new Uint8Array(await root.crypto.subtle.digest('SHA-256', bytes));
      return '0x' + Array.from(result, (byte) => byte.toString(16).padStart(2, '0')).join('');
    }
    // 单文件离线版使用已捆绑的 @noble/hashes；引擎不自行发明加密算法。
    if (typeof root.ArchTraceSHA256 === 'function') return normalizeHash(root.ArchTraceSHA256(bytes));
    throw new Error('当前环境缺少 SHA-256，请加载离线哈希库或使用支持 WebCrypto 的浏览器。');
  }

  // 文件导入时统一哈希显示方式，同时拒绝不是 SHA-256 的短字符串。
  function normalizeHash(hash) {
    const text = String(hash || '').toLowerCase().replace(/^0x/, '');
    if (!/^[0-9a-f]{64}$/.test(text)) throw new Error('文件指纹应为完整的 SHA-256。');
    return '0x' + text;
  }

  // UUID 是项目、模块、附件的固定身份；拖动位置变化不会改变身份。
  function uid(prefix) {
    if (root.crypto && root.crypto.randomUUID) return prefix + '-' + root.crypto.randomUUID();
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  }

  function nonempty(value, label) {
    if (typeof value !== 'string' || !value.trim()) throw new Error(label + '不能为空。');
    return value.trim();
  }

  // 先验证操作人，再改项目，避免失败操作把数据改一半。
  function actorName(value) {
    return nonempty(value === undefined ? '创建人' : value, '操作人');
  }

  // 三种模板是可修改的演示流程，不能当成全国统一的行政结构或法定审批程序。
  const templates = {
    construction: {
      title: '施工协作', subtitle: '建议流程：交底、变更、报验与验收', accent: '#58a6ff',
      roles: ['建设单位', '勘察单位', '设计单位', '施工单位', '监理单位'],
      modules: [
        { name: '勘察与设计交底', description: '上传勘察资料、交底记录，明确施工依据。', requiredRoles: ['勘察单位', '设计单位'], requiredFiles: 1, color: '#578bff' },
        { name: '方案与进场', description: '施工单位提交施工方案，监理核对进场条件。', requiredRoles: ['施工单位', '监理单位'], requiredFiles: 1, color: '#8b73ff' },
        { name: '设计变更签审', description: '绑定新图纸和影响范围。按项目适用性另启用改图前外部批准、改图后原图审复审节点。', requiredRoles: ['设计单位', '建设单位', '监理单位'], requiredFiles: 1, color: '#b078ff' },
        { name: '工序自检与报验', description: '上传自检记录、现场照片和报验资料。', requiredRoles: ['施工单位'], requiredFiles: 1, color: '#39bfc1' },
        { name: '监理与建设验收', description: '核对前序资料与施工结果。监理不等于政府质监，本模块完成不等于工程法定验收通过。', requiredRoles: ['监理单位', '建设单位'], requiredFiles: 1, color: '#b5d85f' }
      ]
    },
    design: {
      title: '设计院改图', subtitle: '建议校审链：设计、校核、审核、授权审定与发图', accent: '#b090ff',
      roles: ['项目负责人', '专业设计人', '校核人', '审核人', '授权审定人', '文控'],
      modules: [
        { name: '任务与版本登记', description: '登记改图理由、旧版本和任务范围。', requiredRoles: ['项目负责人'], requiredFiles: 1, color: '#7187ff' },
        { name: '专业设计改图', description: '由项目授权的专业设计人上传改图、计算资料与变更说明。', requiredRoles: ['专业设计人'], requiredFiles: 1, color: '#9c74ff' },
        { name: '校核', description: '逐项核对表达、尺寸、计算和专业协调问题。', requiredRoles: ['校核人'], requiredFiles: 1, color: '#c382ea' },
        { name: '审核', description: '审核设计依据与主要技术内容，记录意见。', requiredRoles: ['审核人'], requiredFiles: 1, color: '#56c7d0' },
        { name: '授权技术审定', description: '授权审定人核对校审包与专业协调意见。行政职位不自动获得图纸技术批准权。', requiredRoles: ['授权审定人', '项目负责人'], requiredFiles: 1, color: '#d4da6b' },
        { name: '正式发图与归档', description: '文控登记发图单和分发清单，文控权限不等于技术审定权限。', requiredRoles: ['文控'], requiredFiles: 1, color: '#d7a875' }
      ]
    },
    landscape: {
      title: '园林苗木接力', subtitle: '建议流程：清单封样、采购、检疫调运、到场与养护', accent: '#b8df67',
      roles: ['设计单位', '采购负责人', '供应商', '监理单位', '施工单位', '养护单位', '建设单位'],
      modules: [
        { name: '设计清单与封样', description: '绑定设计版本、品种、规格、数量及适用的封样资料，由设计与建设方演示确认。', requiredRoles: ['设计单位', '建设单位'], requiredFiles: 1, color: '#b4d967' },
        { name: '采购选苗与锁批', description: '采购与供应方核对苗源、选苗清单、批次以及运输计划；替代原物种需另发设计变更。', requiredRoles: ['采购负责人', '供应商'], requiredFiles: 1, color: '#6ac58c' },
        { name: '调运前检疫资料', description: '核对调运前适用的检疫证明，并非仅跨省才需要。本模块记录外部资料，不代替机关检疫或签发证明。', requiredRoles: ['采购负责人', '监理单位'], requiredFiles: 1, color: '#5abfc2' },
        { name: '到场验收', description: '记录实际到场数量、规格、质量和退换苗意见。', requiredRoles: ['施工单位', '监理单位'], requiredFiles: 1, color: '#64a7e1' },
        { name: '栽植施工', description: '绑定位置、施工照片、自检与施工记录。', requiredRoles: ['施工单位', '监理单位'], requiredFiles: 1, color: '#9587dc' },
        { name: '养护与移交', description: '上传养护记录及移交清单，约定后续责任。', requiredRoles: ['养护单位', '建设单位'], requiredFiles: 1, color: '#cbbe76' }
      ]
    },
    custom: {
      title: '自由编排', subtitle: '自己定义文件、角色与审批阶段', accent: '#ffae84',
      roles: ['创建人', '审核人'], modules: []
    }
  };

  // 模块仓库给 UI 拖动使用；每次加入项目时必须 makeModule，不能共用同一个对象。
  const catalog = ['construction', 'design', 'landscape'].flatMap((templateId) =>
    templates[templateId].modules.map((item) => ({ ...clone(item), templateId }))
  );
  // 两个条件闸门分别置于正式改图前和改图后；角色负责核验外部回执，不扮演机关。
  catalog.push(
    { name: '改图前外部批准', description: '条件启用：适用重大修改时，先登记原审批机关批准文件，再开始正式修改。项目负责人只核验外部回执。', requiredRoles: ['项目负责人'], requiredFiles: 1, color: '#efab73', templateId: 'construction' },
    { name: '改图后原图审复审', description: '条件启用：修改涉及法定审查内容时，将修改后的图纸送原审查机构，登记其正式复审文件。', requiredRoles: ['项目负责人'], requiredFiles: 1, color: '#df8fbb', templateId: 'construction' },
    { name: '景观与排水会签', description: '树穴、管线、雨水花园等变更涉及多个专业时，核对同一版资料。具体会签专业由项目配置。', requiredRoles: ['景观专业负责人', '排水专业负责人'], requiredFiles: 1, color: '#56a7aa', templateId: 'design' }
  );

  // 配置中的名字和角色是规则；files、approvals 是后来产生的业务记录。
  function makeModule(config) {
    if (!config || typeof config !== 'object') throw new Error('请先填写模块配置。');
    const name = nonempty(config.name, '模块名称');
    if (!Array.isArray(config.requiredRoles) || !config.requiredRoles.length) throw new Error('模块至少需要一个签审角色。');
    const requiredRoles = config.requiredRoles.map((role) => nonempty(role, '签审角色'));
    if (new Set(requiredRoles).size !== requiredRoles.length) throw new Error('签审角色不能重复。');
    const requiredFiles = config.requiredFiles === undefined ? 1 : config.requiredFiles;
    if (!Number.isInteger(requiredFiles) || requiredFiles < 0) throw new Error('所需文件数必须是大于或等于零的整数。');
    return {
      id: uid('module'), name, description: typeof config.description === 'string' ? config.description.trim() : '',
      requiredRoles, requiredFiles, color: typeof config.color === 'string' ? config.color : '#9587ff',
      files: [], approvals: [], inHash: null, outHash: null, status: 'pending', rejection: null
    };
  }

  // 新项目是独立的 JSON；不同项目从来不共享模块、附件或审批数组。
  function createProject(templateId, name) {
    if (!Object.prototype.hasOwnProperty.call(templates, templateId)) throw new Error('没有找到这个流程模板。');
    const template = templates[templateId];
    return {
      id: uid('project'), name: nonempty(name, '项目名称'), templateId, version: VERSION,
      createdAt: new Date().toISOString(), modules: template.modules.map(makeModule), audit: [], messages: []
    };
  }

  function projectCheck(project) {
    if (!project || !Array.isArray(project.modules) || !Array.isArray(project.audit)) throw new Error('项目数据不完整。');
    nonempty(project.id, '项目编号');
    nonempty(project.name, '项目名称');
    if (new Set(project.modules.map((item) => item.id)).size !== project.modules.length) throw new Error('项目中出现了重复模块编号。');
  }

  function at(project, index) {
    projectCheck(project);
    if (!Number.isInteger(index) || index < 0 || index >= project.modules.length) throw new Error('没有找到指定模块。');
    return project.modules[index];
  }

  // 项目根包含项目 ID；即便两项目上传同一个文件，模块链也不能相互冒充。
  async function rootHash(project) {
    return digest(canonical({ schema: VERSION, projectId: project.id, templateId: project.templateId }));
  }

  // 文件按固定 ID 排序，所以附件列表的展示顺序不影响内容承诺。
  function commitment(project, item, prevHash) {
    return {
      schema: VERSION, projectId: project.id, moduleId: item.id, name: item.name,
      description: item.description, requiredRoles: [...item.requiredRoles].sort(), requiredFiles: item.requiredFiles,
      files: item.files.map((file) => ({ id: file.id, name: file.name, size: file.size, type: file.type, hash: file.hash }))
        .sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
      prevHash
    };
  }

  // “签审完成”不只看颜色：角色齐全、签的是当前指纹、前序也完成才算通过。
  function statusFor(item, previousApproved) {
    if (item.rejection && item.rejection.hash === item.outHash) return 'rejected';
    if (!previousApproved || item.files.length < item.requiredFiles) return 'pending';
    const roles = new Set(item.approvals.filter((entry) => entry.hash === item.outHash).map((entry) => entry.role));
    return item.requiredRoles.every((role) => roles.has(role)) ? 'approved' : 'ready';
  }

  // 上游附件变化会改变所有后续 prevHash，因此后面的旧审批自动失效。
  async function refresh(project) {
    projectCheck(project);
    let previousHash = await rootHash(project);
    let previousApproved = true;
    let changed = false;
    for (const item of project.modules) {
      const nextHash = await digest(canonical(commitment(project, item, previousHash)));
      if (item.outHash && item.outHash !== nextHash) changed = true;
      if (changed || item.approvals.some((entry) => entry.hash !== nextHash)) {
        item.approvals = [];
        item.rejection = null;
      }
      item.inHash = previousHash;
      item.outHash = nextHash;
      item.status = statusFor(item, previousApproved);
      previousHash = nextHash;
      previousApproved = item.status === 'approved';
    }
    return project;
  }

  // 审批和退回也进入状态指纹；聊天内容与颜色纯属展示，不在审批内容承诺内。
  function stateData(project) {
    return {
      id: project.id, name: project.name, templateId: project.templateId, version: project.version,
      modules: project.modules.map((item) => ({
        ...commitment(project, item, item.inHash), outHash: item.outHash,
        approvals: item.approvals, rejection: item.rejection, status: item.status
      }))
    };
  }

  // 每个事件指向上一事件，并记录操作后的整个流程状态指纹。
  async function record(project, action, actor, detail) {
    const previous = project.audit[project.audit.length - 1];
    const event = {
      seq: project.audit.length + 1, prevHash: previous ? previous.hash : ZERO_HASH,
      action, actor: actorName(actor),
      payload: { ...detail, stateHash: await digest(canonical(stateData(project))) },
      timestamp: new Date().toISOString()
    };
    event.hash = await digest(canonical(event));
    project.audit.push(event);
    return event;
  }

  // 这里故意不保留旧审批为有效记录；历史事件仍留在 audit 中供追溯。
  function clearFrom(project, index) {
    for (const item of project.modules.slice(index)) {
      item.approvals = [];
      item.rejection = null;
      item.status = 'pending';
    }
  }

  async function insertModule(project, module, index, actor) {
    actor = actorName(actor);
    projectCheck(project);
    if (!Number.isInteger(index) || index < 0 || index > project.modules.length) throw new Error('插入位置无效。');
    // 外部配置即使带审批，也只使用配置创建新模块，避免复制别人项目的签审。
    const item = makeModule(module);
    if (module.id && !project.modules.some((entry) => entry.id === module.id)) item.id = module.id;
    project.modules.splice(index, 0, item);
    clearFrom(project, index);
    await refresh(project);
    await record(project, 'insertModule', actor, { moduleId: item.id, index });
    return item;
  }

  async function moveModule(project, from, to, actor) {
    actor = actorName(actor);
    const item = at(project, from);
    at(project, to);
    if (from === to) return project;
    project.modules.splice(from, 1);
    project.modules.splice(to, 0, item);
    clearFrom(project, Math.min(from, to));
    await refresh(project);
    await record(project, 'moveModule', actor, { moduleId: item.id, from, to });
    return project;
  }

  // 编辑阶段规则时保留该阶段身份与已有附件，避免“删掉再加入”丢失上传资料。
  async function updateModule(project, index, config, actor) {
    actor = actorName(actor);
    const original = at(project, index);
    // 所有配置先验证；验证失败时尚未修改项目中的任何字段。
    const validated = makeModule(config);
    const files = clone(original.files);
    Object.assign(original, {
      name: validated.name, description: validated.description,
      requiredRoles: validated.requiredRoles, requiredFiles: validated.requiredFiles,
      color: validated.color, files
    });
    clearFrom(project, index);
    await refresh(project);
    await record(project, 'updateModule', actor, {
      moduleId: original.id, index,
      config: { name: original.name, description: original.description, requiredRoles: [...original.requiredRoles], requiredFiles: original.requiredFiles, color: original.color }
    });
    return original;
  }

  async function removeModule(project, index, actor) {
    actor = actorName(actor);
    const item = at(project, index);
    project.modules.splice(index, 1);
    clearFrom(project, index);
    await refresh(project);
    await record(project, 'removeModule', actor, { moduleId: item.id, index });
    return item;
  }

  // 浏览器负责读取文件并计算原始字节哈希；本引擎只保存摘要，不保存文件正文。
  async function addFile(project, index, input, actor) {
    actor = actorName(actor);
    const item = at(project, index);
    if (!input || typeof input !== 'object') throw new Error('请先选择需要上传的文件。');
    const file = {
      id: input.id ? nonempty(input.id, '附件编号') : uid('file'), name: nonempty(input.name, '文件名称'),
      size: input.size, type: typeof input.type === 'string' ? input.type : '', hash: normalizeHash(input.hash)
    };
    if (!Number.isSafeInteger(file.size) || file.size < 0) throw new Error('文件大小无效。');
    if (project.modules.some((entry) => entry.files.some((known) => known.id === file.id))) throw new Error('附件编号不能重复；更新版本请先删除旧附件。');
    item.files.push(file);
    clearFrom(project, index);
    await refresh(project);
    await record(project, 'addFile', actor, { moduleId: item.id, file: clone(file) });
    return file;
  }

  async function removeFile(project, index, fileId, actor) {
    actor = actorName(actor);
    const item = at(project, index);
    const position = item.files.findIndex((file) => file.id === fileId);
    if (position < 0) throw new Error('没有找到该附件。');
    const file = item.files.splice(position, 1)[0];
    clearFrom(project, index);
    await refresh(project);
    await record(project, 'removeFile', actor, { moduleId: item.id, fileId: file.id });
    return file;
  }

  function authorized(item, role) {
    const actor = nonempty(role, '签审角色');
    if (!item.requiredRoles.includes(actor)) throw new Error('当前角色无权签审这个模块。');
    return actor;
  }

  async function approve(project, index, role) {
    const item = at(project, index);
    const actor = authorized(item, role);
    await refresh(project);
    if (index > 0 && project.modules[index - 1].status !== 'approved') throw new Error('前一个模块尚未通过，请先处理上游问题。');
    if (item.files.length < item.requiredFiles) throw new Error('附件数量不足，请先上传这个模块所需的文件。');
    if (item.rejection) throw new Error('模块已退回，请更新附件或流程后重新提交。');
    if (item.approvals.some((entry) => entry.role === actor)) throw new Error('这个角色已经签审，不能重复签审。');
    const entry = { role: actor, hash: item.outHash, timestamp: new Date().toISOString() };
    item.approvals.push(entry);
    await refresh(project);
    await record(project, 'approve', actor, { moduleId: item.id, approval: clone(entry) });
    return entry;
  }

  async function reject(project, index, role, reason) {
    const item = at(project, index);
    const actor = authorized(item, role);
    const comment = nonempty(reason, '退回理由');
    await refresh(project);
    if (index > 0 && project.modules[index - 1].status !== 'approved') throw new Error('前一个模块尚未通过，当前模块还未进入审理。');
    clearFrom(project, index);
    item.rejection = { role: actor, reason: comment, hash: item.outHash, timestamp: new Date().toISOString() };
    await refresh(project);
    await record(project, 'reject', actor, { moduleId: item.id, rejection: clone(item.rejection) });
    return item.rejection;
  }

  // 只读导出校验，不能先 refresh：那会把篡改后的数据重新计算成看似正常的状态。
  async function verifyExport(project) {
    try {
      projectCheck(project);
      if (project.version !== VERSION) return { ok: false, reason: '项目规则版本不匹配。', index: -1 };
      let auditPrevious = ZERO_HASH;
      // 保留事件序号，以便当前有效审批不仅有出处，而且没有抢在上游审批之前发生。
      const signingEvents = new Map();
      for (let index = 0; index < project.audit.length; index++) {
        const event = project.audit[index];
        const { hash, ...body } = event;
        if (event.seq !== index + 1 || event.prevHash !== auditPrevious || hash !== await digest(canonical(body))) {
          return { ok: false, reason: '操作记录链断开或记录被修改。', index };
        }
        if (event.action === 'approve') {
          const entry = event.payload.approval;
          if (!entry || entry.role !== event.actor) return { ok: false, reason: '审批事件与操作角色不一致。', index };
          signingEvents.set(canonical({ moduleId: event.payload.moduleId, ...entry }), event.seq);
        }
        auditPrevious = hash;
      }
      let previousHash = await rootHash(project);
      let previousApproved = true;
      let previousApprovalSequence = 0;
      const fileIds = new Set();
      for (let index = 0; index < project.modules.length; index++) {
        const item = project.modules[index];
        // 复用配置验证，但只验证字段，绝不拿新对象替换现有模块。
        makeModule(item);
        if (!Array.isArray(item.files) || !Array.isArray(item.approvals)) return { ok: false, reason: '附件或审批记录格式错误。', index };
        for (const file of item.files) {
          if (!file.id || fileIds.has(file.id) || !file.name || !Number.isSafeInteger(file.size) || file.size < 0 || normalizeHash(file.hash) !== file.hash) {
            return { ok: false, reason: '附件元数据无效或编号重复。', index };
          }
          fileIds.add(file.id);
        }
        const expected = await digest(canonical(commitment(project, item, previousHash)));
        if (item.inHash !== previousHash || item.outHash !== expected) return { ok: false, reason: '模块内容指纹与前序链不匹配。', index };
        const roles = new Set();
        let latestApprovalSequence = 0;
        for (const approval of item.approvals) {
          if (!previousApproved || item.files.length < item.requiredFiles || !item.requiredRoles.includes(approval.role) || roles.has(approval.role) || approval.hash !== expected) {
            return { ok: false, reason: '审批绑定了旧指纹、越权角色或未通过的前序模块。', index };
          }
          const sequence = signingEvents.get(canonical({ moduleId: item.id, ...approval }));
          if (!sequence) return { ok: false, reason: '审批缺少相应操作记录。', index };
          if (sequence <= previousApprovalSequence) return { ok: false, reason: '下游审批发生在前序审批完成之前。', index };
          latestApprovalSequence = Math.max(latestApprovalSequence, sequence);
          roles.add(approval.role);
        }
        if (item.rejection && (!item.requiredRoles.includes(item.rejection.role) || item.rejection.hash !== expected || !item.rejection.reason || item.approvals.length)) {
          return { ok: false, reason: '退回记录与当前模块不一致。', index };
        }
        if (item.status !== statusFor(item, previousApproved)) return { ok: false, reason: '模块状态与实际签审情况不一致。', index };
        previousHash = expected;
        previousApproved = item.status === 'approved';
        previousApprovalSequence = Math.max(previousApprovalSequence, latestApprovalSequence);
      }
      const last = project.audit[project.audit.length - 1];
      if (last && last.payload.stateHash !== await digest(canonical(stateData(project)))) return { ok: false, reason: '当前流程与最后一次操作记录不一致。', index: project.modules.length - 1 };
      return { ok: true, reason: '记录链、模块内容与审批绑定校验通过。待审状态不等于错误。', index: -1 };
    } catch (error) {
      return { ok: false, reason: error.message || '导出格式无法校验。', index: -1 };
    }
  }

  const api = { templates, catalog, createProject, makeModule, digest, canonical, refresh, insertModule, moveModule, updateModule, removeModule, addFile, removeFile, approve, reject, verifyExport, ZERO_HASH, VERSION };
  root.ArchTraceV4 = api;
  // 普通脚本用于浏览器；CommonJS 环境也能直接取得同一套 API。
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
