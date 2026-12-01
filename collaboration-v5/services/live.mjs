import { AppError } from './store.mjs';

export function createLiveFeed(accounts) {
  const clients = new Map();
  const dispose = accounts.onSessionEnd(key => {
    for (const [response, sessionKey] of clients) if (sessionKey === key) { response.end(); clients.delete(response); }
  });
  const heartbeat = setInterval(() => {
    accounts.prune();
    for (const response of clients.keys()) response.write(': heartbeat\n\n');
  }, 15_000);
  heartbeat.unref();
  return {
    subscribe(request, response) {
      const current = accounts.requireSession(request);
      if ([...clients.values()].filter(key => key === current.key).length >= 8) throw new AppError(429, 'TOO_MANY_VIEWS', '这个账号打开的实时视图过多，请关闭部分页面。');
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store',
        Connection: 'keep-alive', 'X-Accel-Buffering': 'no'
      });
      response.write('event: ready\ndata: {"scope":"shared-local-workgroup"}\n\n');
      clients.set(response, current.key);
      request.on('close', () => clients.delete(response));
    },
    broadcast(event, data) {
      accounts.prune();
      const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      for (const response of clients.keys()) response.write(payload);
    },
    close() {
      clearInterval(heartbeat); dispose();
      for (const response of clients.keys()) response.end();
      clients.clear();
    }
  };
}
