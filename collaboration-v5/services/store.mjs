import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export class AppError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

export function requireText(value, label, max = 200) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new AppError(400, 'INVALID_INPUT', `${label}不能为空，且不得超过${max}个字符。`);
  }
  return value.trim();
}

export async function openStore(dataDir) {
  await mkdir(dataDir, { recursive: true });
  const filename = join(dataDir, 'workgroup.json');
  let state;
  try { state = JSON.parse(await readFile(filename, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw new Error('本地数据文件无法读取；请保留文件并检查备份。', { cause: error });
    state = { version: 1, users: [], messages: [], files: [] };
  }
  if (state.version !== 1 || !['users', 'messages', 'files'].every(key => Array.isArray(state[key]))) {
    throw new Error('本地数据版本无法识别；为保护记录，服务已停止。');
  }
  let pending = Promise.resolve();
  return {
    read: () => structuredClone(state),
    transact(change) {
      const operation = pending.then(async () => {
        const draft = structuredClone(state);
        const result = await change(draft);
        const temporary = `${filename}.${randomUUID()}.tmp`;
        await writeFile(temporary, JSON.stringify(draft), { mode: 0o600 });
        await rename(temporary, filename);
        state = draft;
        return result;
      });
      pending = operation.catch(() => {});
      return operation;
    }
  };
}
