import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { AppError } from './store.mjs';

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const publicFile = file => ({
  id: file.id, name: file.name, size: file.size, mime: file.mime, sha256: file.sha256,
  createdAt: file.createdAt, url: `/api/files/${file.id}`
});

function contentType(bytes, name) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (/^GIF8[79]a/.test(bytes.subarray(0, 6).toString('ascii'))) return 'image/gif';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (bytes.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  const extension = extname(name).toLowerCase();
  if (['.txt', '.md', '.csv', '.json', '.log'].includes(extension) && !bytes.subarray(0, 16384).includes(0)) return 'text/plain';
  return 'application/octet-stream';
}

export async function createWorkgroup(store, dataDir, { now = Date.now } = {}) {
  const directory = join(dataDir, 'files');
  await mkdir(directory, { recursive: true });
  const getFile = (id, userId) => {
    const state = store.read();
    const file = state.files.find(item => item.id === id);
    const shared = state.messages.some(message => message.attachmentIds.includes(id));
    if (!file || (file.ownerId !== userId && !shared)) throw new AppError(404, 'FILE_NOT_FOUND', '文件不存在，或尚未分享到这个工作组。');
    return file;
  };
  const messageView = (message, state) => ({
    id: message.id, text: message.text, author: message.author, createdAt: message.createdAt,
    replyTo: message.replyTo, attachments: message.attachmentIds.map(id => state.files.find(item => item.id === id)).filter(Boolean).map(publicFile)
  });
  return {
    async upload(user, bytes, encodedName) {
      if (bytes.length > MAX_FILE_BYTES) throw new AppError(413, 'FILE_TOO_LARGE', '单个文件不得超过25 MB。');
      let name;
      try { name = decodeURIComponent(encodedName || '未命名文件'); }
      catch { throw new AppError(400, 'INVALID_FILENAME', '文件名编码不正确。'); }
      name = name.split(/[\\/]/).at(-1).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 180);
      if (!name) throw new AppError(400, 'INVALID_FILENAME', '文件名不能为空。');
      const file = { id: randomUUID(), ownerId: user.id, name, size: bytes.length, mime: contentType(bytes, name), sha256: sha256(bytes), createdAt: new Date(now()).toISOString() };
      const filename = join(directory, file.id);
      await writeFile(filename, bytes, { flag: 'wx', mode: 0o600 });
      try {
        await store.transact(state => {
          const ownedBytes = state.files.filter(item => item.ownerId === user.id).reduce((sum, item) => sum + item.size, 0);
          const totalBytes = state.files.reduce((sum, item) => sum + item.size, 0);
          if (ownedBytes + file.size > 250 * 1024 * 1024 || totalBytes + file.size > 1024 * 1024 * 1024) throw new AppError(413, 'STORAGE_LIMIT', '本地演示文件柜已达配额，请备份后由维护者清理。');
          state.files.push(file);
        });
      } catch (error) { await unlink(filename).catch(() => {}); throw error; }
      return publicFile(file);
    },
    async readFile(id, userId) {
      const file = getFile(id, userId);
      const bytes = await readFile(join(directory, file.id));
      if (sha256(bytes) !== file.sha256) throw new AppError(409, 'FILE_INTEGRITY_FAILED', '原件摘要与保存记录不一致，已停止交付该文件。');
      return { file: publicFile(file), bytes };
    },
    async analyze(id, userId) {
      const file = getFile(id, userId);
      const bytes = await readFile(join(directory, file.id));
      const actual = sha256(bytes);
      const result = {
        file: publicFile(file), method: 'local-structural', integrity: actual === file.sha256 ? 'match' : 'mismatch',
        sha256: actual, expectedSha256: file.sha256, bytes: bytes.length, mime: file.mime,
        notice: '本地结构核对，不是AI判断、资质认证或工程质量结论。'
      };
      if (file.mime === 'text/plain') {
        const sample = bytes.subarray(0, 200_000);
        const text = new TextDecoder('utf-8', { fatal: false }).decode(sample);
        result.text = text.slice(0, 12_000);
        result.previewTruncated = sample.length < bytes.length || text.length > 12_000;
        result.linesInSample = text.split(/\r?\n/).length;
        result.charactersInSample = text.length;
        if (extname(file.name).toLowerCase() === '.json' && bytes.length <= 200_000) {
          try {
            const parsed = JSON.parse(text);
            result.json = { valid: true, type: Array.isArray(parsed) ? 'array' : typeof parsed, entries: Array.isArray(parsed) ? parsed.length : parsed && typeof parsed === 'object' ? Object.keys(parsed).length : 1 };
          } catch { result.json = { valid: false }; }
        }
      } else if (file.mime === 'application/pdf') result.notice += ' PDF正文提取未接入，可下载原件核对。';
      return result;
    },
    messages() {
      const state = store.read();
      return state.messages.slice(-300).map(message => messageView(message, state));
    },
    async post(user, input) {
      if (typeof input.text !== 'string' && input.text !== undefined) throw new AppError(400, 'INVALID_MESSAGE', '消息必须是文字。');
      const text = (input.text || '').trim();
      const attachmentIds = input.attachmentIds ?? [];
      if (text.length > 5000 || !Array.isArray(attachmentIds) || attachmentIds.length > 10 || attachmentIds.some(id => typeof id !== 'string')) throw new AppError(400, 'INVALID_MESSAGE', '每条消息最多5000字、10个附件。');
      if (!text && attachmentIds.length === 0) throw new AppError(400, 'EMPTY_MESSAGE', '请填写文字或选择附件。');
      if (new Set(attachmentIds).size !== attachmentIds.length) throw new AppError(400, 'DUPLICATE_ATTACHMENT', '同一附件无需重复添加。');
      const { clientMessageId } = input;
      const replyTo = input.replyTo || null;
      if (clientMessageId !== undefined && (typeof clientMessageId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(clientMessageId))) {
        throw new AppError(400, 'INVALID_MESSAGE_ID', '发送编号格式不正确。');
      }
      return store.transact(state => {
        const previous = clientMessageId && state.messages.find(m => m.clientMessageId === clientMessageId && m.author.id === user.id);
        if (previous) {
          if (previous.text !== text || previous.replyTo !== replyTo || JSON.stringify(previous.attachmentIds) !== JSON.stringify(attachmentIds)) {
            throw new AppError(409, 'MESSAGE_CHANGED', '该次发送已完成，修改后的内容需要另发。');
          }
          return { message: messageView(previous, state), created: false };
        }
        for (const id of attachmentIds) {
          const file = state.files.find(item => item.id === id);
          if (!file || file.ownerId !== user.id) throw new AppError(403, 'ATTACHMENT_NOT_OWNED', '只能发送由当前账号上传的附件。');
        }
        if (replyTo && !state.messages.some(message => message.id === replyTo)) throw new AppError(400, 'REPLY_NOT_FOUND', '引用的消息不存在。');
        const message = {
          id: randomUUID(), clientMessageId, text, attachmentIds, replyTo,
          author: { id: user.id, name: user.name, roleRequested: user.roleRequested || '设计单位', roleStatus: 'self-declared' },
          createdAt: new Date(now()).toISOString()
        };
        state.messages.push(message);
        return { message: messageView(message, state), created: true };
      });
    }
  };
}
