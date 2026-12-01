const MiB = 1024 * 1024;
const MAX_FILE = 25 * MiB;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SCOPE = 'shared-public-demo-workgroup';
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' };
const json = (data, status = 200) => Response.json(data, { status, headers: privateHeaders });

class GroupError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const unavailable = () => new GroupError(404, 'FILE_NOT_FOUND', '未找到文件，或原件仍是其他成员的私人草稿。');
const fileKey = id => 'workgroup-originals/' + id;
const publicFile = row => ({
  id: row.id, name: row.name, size: row.size, mime: row.mime, sha256: row.sha256,
  createdAt: row.created_at, url: '/api/files/' + row.id
});
const digest = bytes => crypto.subtle.digest('SHA-256', bytes);
const hex = hash => Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');

async function boundedBody(request, limit, tooLarge) {
  const length = request.headers.get('content-length');
  const declared = length !== null && /^\d+$/.test(length) ? Number(length) : null;
  if (declared !== null && declared > limit) throw tooLarge;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  let used = 0;
  let buffer = new Uint8Array(declared ?? Math.min(limit, 65536));
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const end = used + value.byteLength;
      if (end > limit || (declared !== null && end > declared)) {
        await reader.cancel();
        throw tooLarge;
      }
      if (end > buffer.length) {
        const larger = new Uint8Array(Math.min(limit, Math.max(end, buffer.length * 2)));
        larger.set(buffer.subarray(0, used));
        buffer = larger;
      }
      buffer.set(value, used);
      used = end;
    }
  } finally { reader.releaseLock(); }
  if (declared !== null && used !== declared) throw new GroupError(400, 'INCOMPLETE_BODY', '上传传输不完整，请重试。');
  return buffer.subarray(0, used);
}

function filename(request) {
  let name;
  try { name = decodeURIComponent(request.headers.get('x-file-name') || '未命名文件'); }
  catch { throw new GroupError(400, 'INVALID_FILENAME', '文件名编码不正确。'); }
  name = [...name.split(/[\\/]/).at(-1).replace(/[\u0000-\u001f\u007f]/g, '').trim()].slice(0, 180).join('');
  if (!name) throw new GroupError(400, 'INVALID_FILENAME', '文件名不能为空。');
  return name;
}

function contentType(bytes, name) {
  const header = String.fromCharCode(...bytes.subarray(0, 12));
  if (header.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (header.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (/^GIF8[79]a/.test(header)) return 'image/gif';
  if (header.startsWith('RIFF') && header.slice(8) === 'WEBP') return 'image/webp';
  if (header.startsWith('%PDF-')) return 'application/pdf';
  if (/\.(txt|md|csv|json|log)$/i.test(name) && !bytes.subarray(0, 16384).includes(0)) return 'text/plain';
  return 'application/octet-stream';
}

async function reapInterruptedUploads(env) {
  const cutoff = new Date(Date.now() - 3600000).toISOString();
  const { results } = await env.DB.prepare('SELECT id FROM workgroup_files WHERE ready = 0 AND created_at < ? ORDER BY created_at LIMIT 4').bind(cutoff).all();
  for (const file of results) {
    await env.BUCKET.delete(fileKey(file.id));
    await env.DB.prepare('DELETE FROM workgroup_files WHERE id = ? AND ready = 0').bind(file.id).run();
  }
}

async function upload(request, env, user) {
  const name = filename(request);
  const bytes = await boundedBody(request, MAX_FILE, new GroupError(413, 'FILE_TOO_LARGE', '单个文件上限为 25 MiB。'));
  await reapInterruptedUploads(env);
  const sha = await digest(bytes);
  const file = { id: crypto.randomUUID(), name, size: bytes.length, mime: contentType(bytes, name), sha256: hex(sha), created_at: new Date().toISOString() };
  // Reserve both bytes and file count atomically before writing R2. Count pending uploads too.
  const reserved = await env.DB.prepare(
    'INSERT INTO workgroup_files (id, owner_id, name, size, mime, sha256, created_at) ' +
    'SELECT ?, ?, ?, ?, ?, ?, ? WHERE ' +
    '(SELECT COUNT(*) FROM workgroup_files WHERE owner_id = ?) < 100 AND ' +
    '(SELECT COALESCE(SUM(size), 0) FROM workgroup_files WHERE owner_id = ?) + ? <= ? AND ' +
    '(SELECT COUNT(*) FROM workgroup_files) < 3000 AND ' +
    '(SELECT COALESCE(SUM(size), 0) FROM workgroup_files) + ? <= ?'
  ).bind(file.id, user.id, name, file.size, file.mime, file.sha256, file.created_at,
    user.id, user.id, file.size, 100 * MiB, file.size, 512 * MiB).run();
  if (!reserved.meta.changes) throw new GroupError(413, 'STORAGE_LIMIT', '公开演示工作组的个人或全组附件配额已满。');
  await env.BUCKET.put(fileKey(file.id), bytes, { sha256: sha });
  await env.DB.prepare('UPDATE workgroup_files SET ready = 1 WHERE id = ?').bind(file.id).run();
  return json({ file: publicFile(file) }, 201);
}

function analysisFor(file, bytes, actual) {
  const data = {
    file: publicFile(file), method: 'server-structural', integrity: file.sha256 === actual && file.size === bytes.length ? 'match' : 'mismatch',
    sha256: actual, expectedSha256: file.sha256, bytes: bytes.length, mime: file.mime,
    notice: '服务端重新读取原件并核对字节摘要。专业工程质量需由相应人员审查。'
  };
  if (file.mime === 'text/plain' && data.integrity === 'match') {
    const sample = new TextDecoder().decode(bytes.subarray(0, 200000));
    data.text = sample.slice(0, 12000);
    data.previewTruncated = bytes.length > 200000 || sample.length > data.text.length;
    data.linesInSample = sample.split(/\r?\n/).length;
    data.charactersInSample = sample.length;
    if (/\.json$/i.test(file.name) && bytes.length <= 200000) {
      try {
        const value = JSON.parse(sample);
        const type = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
        data.json = { valid: true, type, entries: type === 'array' ? value.length : type === 'object' ? Object.keys(value).length : 1 };
      } catch { data.json = { valid: false }; }
    }
  }
  return data;
}

async function readFile(env, user, id, analyze, download) {
  const file = await env.DB.prepare('SELECT * FROM workgroup_files WHERE id = ? AND ready = 1 AND (owner_id = ? OR shared = 1)').bind(id, user.id).first();
  if (!file) throw unavailable();
  const object = await env.BUCKET.get(fileKey(id));
  const mismatch = new GroupError(409, 'FILE_INTEGRITY_FAILED', '原件与保存记录不一致，已停止交付文件。');
  if (!object || object.size > MAX_FILE) throw mismatch;
  const bytes = new Uint8Array(await object.arrayBuffer());
  const actual = hex(await digest(bytes));
  if (analyze) return json({ analysis: analysisFor(file, bytes, actual) });
  if (actual !== file.sha256 || bytes.length !== file.size) throw mismatch;
  const inline = !download && (file.mime.startsWith('image/') || file.mime === 'text/plain' || file.mime === 'application/pdf');
  const encoded = encodeURIComponent(file.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return new Response(bytes, { headers: {
    ...privateHeaders, 'Content-Type': file.mime, 'Content-Length': String(bytes.length),
    'Content-Disposition': (inline ? 'inline' : 'attachment') + '; filename="attachment"; filename*=UTF-8\'\'' + encoded,
    'Content-Security-Policy': "sandbox; default-src 'none'"
  } });
}

const messageView = row => ({
  id: row.id, text: row.body, author: JSON.parse(row.author), createdAt: row.created_at,
  replyTo: row.reply_to, attachments: JSON.parse(row.attachments)
});

async function messageInput(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new GroupError(415, 'JSON_REQUIRED', '请以 JSON 提交消息。');
  }
  const bytes = await boundedBody(request, 32768, new GroupError(413, 'BODY_TOO_LARGE', '提交的消息内容过大。'));
  let input;
  try { input = JSON.parse(new TextDecoder().decode(bytes)); } catch {}
  if (!input || Array.isArray(input) || typeof input !== 'object') throw new GroupError(400, 'INVALID_JSON', '请求内容不是有效的 JSON 对象。');
  if (input.text !== undefined && typeof input.text !== 'string') throw new GroupError(400, 'INVALID_MESSAGE', '消息必须是文字。');
  const text = (input.text || '').trim();
  const ids = input.attachmentIds ?? [];
  if (text.length > 5000 || !Array.isArray(ids) || ids.length > 10 || ids.some(id => typeof id !== 'string' || !UUID.test(id))) {
    throw new GroupError(400, 'INVALID_MESSAGE', '每条消息最多 5000 字、10 个有效附件。');
  }
  if (!text && !ids.length) throw new GroupError(400, 'EMPTY_MESSAGE', '请填写文字或选择附件。');
  if (new Set(ids).size !== ids.length) throw new GroupError(400, 'DUPLICATE_ATTACHMENT', '同一附件无需重复添加。');
  if (input.clientMessageId !== undefined && (typeof input.clientMessageId !== 'string' || !UUID.test(input.clientMessageId))) {
    throw new GroupError(400, 'INVALID_MESSAGE_ID', '发送编号格式不正确。');
  }
  const replyTo = input.replyTo || null;
  if (replyTo && (typeof replyTo !== 'string' || !UUID.test(replyTo))) throw new GroupError(400, 'REPLY_NOT_FOUND', '引用的消息不存在。');
  return { text, ids, clientId: input.clientMessageId || crypto.randomUUID(), replyTo };
}

async function postMessage(request, env, user) {
  const { text, ids, clientId, replyTo } = await messageInput(request);
  const db = env.DB;
  const slots = ids.map(() => '?').join(',');
  let attachments = [];
  if (ids.length) {
    const files = await db.prepare('SELECT * FROM workgroup_files WHERE ready = 1 AND owner_id = ? AND id IN (' + slots + ')').bind(user.id, ...ids).all();
    if (files.results.length !== ids.length) throw new GroupError(403, 'ATTACHMENT_NOT_OWNED', '只能发送当前账号上传的附件。');
    const byId = new Map(files.results.map(row => [row.id, publicFile(row)]));
    attachments = ids.map(id => byId.get(id));
  }
  if (replyTo && !await db.prepare('SELECT 1 FROM workgroup_messages WHERE id = ?').bind(replyTo).first()) {
    throw new GroupError(400, 'REPLY_NOT_FOUND', '引用的消息不存在。');
  }
  const id = crypto.randomUUID();
  const author = { id: user.id, name: user.name, roleRequested: user.roleRequested || '设计单位', roleStatus: 'self-declared' };
  const createdAt = new Date().toISOString();
  const commands = [
    db.prepare('INSERT INTO workgroup_messages (id, owner_id, client_id, author, body, reply_to, attachments, created_at) ' +
      'SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM workgroup_messages) < 20000 AND ' +
      '(SELECT COUNT(*) FROM workgroup_messages WHERE owner_id = ? AND created_at >= ?) < 40 ' +
      'ON CONFLICT(owner_id, client_id) DO NOTHING'
    ).bind(id, user.id, clientId, JSON.stringify(author), text, replyTo, JSON.stringify(attachments), createdAt,
      user.id, new Date(Date.now() - 60000).toISOString())
  ];
  // Sharing and the message commit together. A reused client ID can never expose new draft attachments.
  if (ids.length) commands.push(db.prepare('UPDATE workgroup_files SET shared = 1 WHERE owner_id = ? AND id IN (' + slots +
    ') AND EXISTS (SELECT 1 FROM workgroup_messages WHERE id = ?)').bind(user.id, ...ids, id));
  commands.push(db.prepare('SELECT * FROM workgroup_messages WHERE owner_id = ? AND client_id = ?').bind(user.id, clientId));
  const batch = await db.batch(commands);
  const stored = batch.at(-1).results[0];
  if (!stored) throw new GroupError(429, 'MESSAGE_LIMIT', '工作组已达到消息容量或账号发送频率上限。');
  const message = messageView(stored);
  if (message.text !== text || message.replyTo !== replyTo || JSON.stringify(message.attachments.map(f => f.id)) !== JSON.stringify(ids)) {
    throw new GroupError(409, 'MESSAGE_CHANGED', '该次发送已完成，修改后的内容需要另发。');
  }
  return json({ message }, stored.id === id ? 201 : 200);
}

function cursorNumber(value) {
  if (!/^\d{1,16}$/.test(value) || !Number.isSafeInteger(Number(value))) throw new GroupError(400, 'INVALID_CURSOR', '消息游标无效。');
  return Number(value);
}

async function changes(db, cursor) {
  const { results } = await db.prepare('SELECT * FROM workgroup_messages WHERE seq > ? ORDER BY seq LIMIT 51').bind(cursor).all();
  const page = results.slice(0, 50);
  return { scope: SCOPE, messages: page.map(messageView), cursor: page.at(-1)?.seq ?? cursor, hasMore: results.length > page.length };
}

async function history(env, url) {
  if (url.searchParams.has('after')) return json(await changes(env.DB, cursorNumber(url.searchParams.get('after'))));
  const { results } = await env.DB.prepare('SELECT * FROM (SELECT * FROM workgroup_messages ORDER BY seq DESC LIMIT 300) ORDER BY seq').all();
  return json({ scope: SCOPE, messages: results.map(messageView), cursor: results.at(-1)?.seq || 0, hasMore: false });
}

async function events(request, env, url) {
  const last = request.headers.get('Last-Event-ID') ?? url.searchParams.get('after');
  let lines;
  if (last === null) {
    const row = await env.DB.prepare('SELECT COALESCE(MAX(seq),0) AS cursor FROM workgroup_messages').first();
    lines = ['retry: 4500', 'id: ' + row.cursor, 'event: ready', 'data: ' + JSON.stringify({ scope: SCOPE, cursor: row.cursor })];
  } else {
    const update = await changes(env.DB, cursorNumber(last));
    lines = ['retry: ' + (update.hasMore ? 300 : 4500)];
    if (update.messages.length) {
      lines.push('id: ' + update.cursor, 'event: message', 'data: ' + JSON.stringify({ ...update, message: update.messages.at(-1) }));
    } else lines.push(': no changes');
  }
  return new Response(lines.join('\n') + '\n\n', { headers: { ...privateHeaders, 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

export async function workgroup(request, env, url, user) {
  const path = url.pathname;
  const file = path.match(/^\/api\/files\/([a-f0-9-]{36})(\/analyze)?$/i);
  if (!file && !['/api/files', '/api/messages', '/api/events'].includes(path)) return null;
  try {
    if (!user?.id) throw new GroupError(401, 'SESSION_REQUIRED', '请先登录工作组。');
    if (path === '/api/files' && request.method === 'POST') return await upload(request, env, user);
    if (file && request.method === 'GET') return await readFile(env, user, file[1], Boolean(file[2]), url.searchParams.has('download'));
    if (path === '/api/messages' && request.method === 'GET') return await history(env, url);
    if (path === '/api/messages' && request.method === 'POST') return await postMessage(request, env, user);
    if (path === '/api/events' && request.method === 'GET') return await events(request, env, url);
    return null;
  } catch (err) {
    if (!(err instanceof GroupError)) throw err;
    return json({ error: { code: err.code, message: err.message } }, err.status);
  }
}
