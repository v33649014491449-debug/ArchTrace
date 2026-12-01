import { readDevnet } from './solana-rpc.js';

const field = id => document.getElementById(id);
const refresh = field('refresh');
refresh.addEventListener('click', async () => {
  refresh.disabled = true;
  field('status').textContent = '正在核对 Devnet 并读取最终确认时隙…';
  try {
    const result = await readDevnet();
    field('slot').textContent = result.slot.toLocaleString('zh-CN');
    field('genesis').textContent = result.genesis;
    field('observed').textContent = new Date(result.observedAt).toLocaleString('zh-CN', { hour12: false });
    field('status').textContent = '节点已通过网络核对。可再次采样，比较时隙进度。';
    refresh.textContent = '重新采样';
  } catch (error) {
    field('slot').textContent = '—';
    field('genesis').textContent = '等待读取';
    field('observed').textContent = '—';
    field('status').textContent = error.name === 'TimeoutError' ? '本次读取超时，可重试。'
      : error instanceof TypeError ? '暂时连不上公共节点，请检查网络后重试。' : error.message;
    refresh.textContent = '重试读取';
  } finally {
    refresh.disabled = false;
  }
});
