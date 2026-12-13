import { randomUUID } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { pathToFileURL } from 'node:url';

const read = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
});
const sorted = (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
const sameMemory = (a, b) => JSON.stringify(a, sorted) === JSON.stringify(b, sorted);

export function createDiaryStandIn({ forwardTo } = {}) {
  const diaries = new Map();
  const log = [];
  const standIn = { diaries, log, fault: () => null, only: () => [...diaries.values()][0] };

  function answer(req, url, body) {
    const path = url.pathname;
    const secret = (req.headers.authorization ?? '').replace('Bearer ', '');
    if (req.method === 'DELETE' && path === '/api/diary') { diaries.delete(secret); return [secret ? 204 : 401]; }
    if (req.headers['x-diary-mode'] !== 'standard') return [403, { detail: 'not available in private mode' }];
    if (req.method === 'POST' && path === '/api/diary') {
      const made = randomUUID();
      diaries.set(made, { memories: new Map(), files: new Map(), versions: 0 });
      return [201, { secret: made }];
    }
    const diary = diaries.get(secret);
    if (!diary) return [401, { detail: 'unknown diary' }];
    const [, , kind, id] = path.split('/').map(decodeURIComponent);
    const forget = (memoryId) => { for (const [f, x] of diary.files) if (x.memoryId === memoryId) diary.files.delete(f); };
    if (kind === 'memories') {
      if (req.method === 'GET') return [200, { memories: [...diary.memories.values()] }];
      if (req.method === 'DELETE') { diary.memories.delete(id); forget(id); return [204]; }
      const { memory, baseVersion } = JSON.parse(body);
      const current = diary.memories.get(id);
      if (memory.id !== id || memory.status === 'hidden') return [422, { detail: 'invalid request' }];
      if (current && sameMemory(current.memory, memory)) return [200, { version: current.version }];
      if (baseVersion !== (current?.version ?? null)) return [409, current ?? null];
      diary.memories.set(id, { memory: JSON.parse(JSON.stringify(memory, sorted)), version: ++diary.versions });
      return [200, { version: diary.versions }];
    }
    if (req.method === 'GET' && !id) return [200, { ids: [...diary.files.keys()] }];
    if (req.method === 'DELETE') { diary.files.delete(id); return [204]; }
    if (req.method === 'PUT') {
      const memoryId = url.searchParams.get('memoryId');
      if (!diary.memories.has(memoryId)) return [404, { detail: 'no such memory' }];
      if (!body.length) return [422, { detail: 'file is empty' }];
      diary.files.set(id, { memoryId, type: req.headers['content-type'], bytes: body });
      return [204];
    }
    const file = diary.files.get(id);
    return file ? [200, file.bytes, file.type] : [404, { detail: 'no such file' }];
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const ours = /^\/api\/(diary|memories|files)(\/|$)/.test(url.pathname);
    log.push({ method: req.method, path: url.pathname, mode: req.headers['x-diary-mode'] ?? null });
    if (!ours && forwardTo) {
      const to = new URL(req.url, forwardTo);
      return req.pipe(httpRequest(to, { method: req.method, headers: { ...req.headers, host: to.host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }).on('error', () => res.writeHead(502).end()));
    }
    const body = await read(req);
    const fault = standIn.fault(req.method, url.pathname);
    if (fault === 'lost request') return req.socket.destroy();
    if (typeof fault === 'number') return res.writeHead(fault).end();
    const [status, out, type] = answer(req, url, body);
    if (fault === 'lost reply') return req.socket.destroy();
    if (out === undefined) return res.writeHead(status).end();
    res.writeHead(status, { 'Content-Type': type ?? 'application/json' }).end(Buffer.isBuffer(out) ? out : JSON.stringify(out));
  });
  return Object.assign(standIn, {
    listen: (port = 0) => new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }),
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [port, forwardTo] = process.argv.slice(2);
  const standIn = createDiaryStandIn({ forwardTo });
  let faultRule = null;
  standIn.fault = (method, path) => (faultRule && method === faultRule.method && path.startsWith(faultRule.path) && faultRule.after-- <= 0 ? faultRule.fault : null);
  createServer(async (req, res) => {
    if (req.method === 'POST') { faultRule = JSON.parse(String(await read(req)) || 'null'); standIn.log.length = 0; return res.end(); }
    const diaries = [...standIn.diaries.values()].map((d) => ({
      memories: [...d.memories.values()], files: [...d.files].map(([id, f]) => ({ id, memoryId: f.memoryId, type: f.type, size: f.bytes.length })),
    }));
    res.end(JSON.stringify({ diaries, log: standIn.log }));
  }).listen(Number(port) + 1, '127.0.0.1');
  console.log(await standIn.listen(Number(port)));
}
