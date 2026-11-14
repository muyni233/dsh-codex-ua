import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { once } from 'node:events';
import { getGlobalDispatcher, setGlobalDispatcher, ProxyAgent } from 'undici';
import { createTransport } from '../transport.js';

// The fake proxy routes a deliberately unresolvable host exclusively to a loopback receiver.
for (const proxyTunnel of [false, true]) test(`preserves HTTP proxy (tunnel=${proxyTunnel}), retries, aborts and unload`, { timeout: 10000 }, async () => {
  const seen = [];
  const sockets = new Set();
  const receiver = createServer((req, res) => {
    seen.push(req.headers['user-agent']);
    res.writeHead(seen.length === 1 ? 503 : 200);
    res.end('fixture');
  });
  receiver.listen(0, '127.0.0.1');
  await once(receiver, 'listening');
  let tunnels = 0;
  const proxy = createServer((req, res) => {
    tunnels += 1;
    const upstream = request({
      hostname: '127.0.0.1', port: receiver.address().port,
      method: req.method, path: new URL(req.url).pathname, headers: req.headers,
    }, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  proxy.on('connect', (_req, socket, head) => {
    tunnels += 1;
    const upstream = connect(receiver.address().port, '127.0.0.1');
    for (const stream of [socket, upstream]) {
      sockets.add(stream);
      stream.on('close', () => sockets.delete(stream));
      stream.on('error', () => { socket.destroy(); upstream.destroy(); });
    }
    upstream.on('connect', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const previous = getGlobalDispatcher();
  const proxyDispatcher = new ProxyAgent({ uri: `http://127.0.0.1:${proxy.address().port}`, proxyTunnel });
  setGlobalDispatcher(proxyDispatcher);
  const transport = createTransport(() => ({ providers: { fixture: true }, userAgent: 'codex_cli_rs/proxy-test' }));
  const dispose = transport.install();
  const baseURL = 'http://fixture.invalid/v1';
  const send = (signal = AbortSignal.timeout(3000)) => fetch(`${baseURL}/chat/completions`, {
    method: 'POST', headers: { 'User-Agent': 'original' }, body: 'fixture', signal,
  });
  const run = operation => transport.stream({ provider: 'fixture' }, async function* () {
    transport.prepare({ provider: 'fixture', baseURL });
    yield await operation();
  });
  try {
    for await (const _ of run(async () => {
      const first = await send();
      assert.equal(first.status, 503);
      await first.text();
      const retry = await send();
      assert.equal(retry.status, 200);
      await retry.text();
    })) {}
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(async () => { for await (const _ of run(() => send(aborted.signal))) {} }, { name: 'AbortError' });
    dispose();
    assert.equal(getGlobalDispatcher(), proxyDispatcher);
    await (await send()).text();
    assert.deepEqual(seen, ['codex_cli_rs/proxy-test', 'codex_cli_rs/proxy-test', 'original']);
    assert.ok(tunnels > 0);
  } finally {
    dispose();
    setGlobalDispatcher(previous);
    await proxyDispatcher.close();
    for (const socket of sockets) socket.destroy();
    receiver.closeAllConnections();
    await Promise.all([receiver, proxy].map(server => new Promise(resolve => server.close(resolve))));
  }
});
