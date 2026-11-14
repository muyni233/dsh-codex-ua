import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { getGlobalDispatcher, setGlobalDispatcher, Agent, fetch as undiciFetch } from 'undici';
import { createTransport, withUserAgent } from '../transport.js';

const UA = 'codex_cli_rs/0.169.0 (Windows test; x86_64) unknown';
const ORIGINAL = 'deepseek-harness/test';

async function fixture(t) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const body = [];
    for await (const chunk of req) body.push(chunk);
    requests.push({ url: req.url, headers: req.headers, raw: req.rawHeaders, body: Buffer.concat(body).toString() });
    if (req.url === '/v1/redirect') {
      res.writeHead(307, { location: '/outside' });
    } else if (req.url === '/v1/cross-origin') {
      res.writeHead(307, { location: `http://localhost:${server.address().port}/v1/target` });
    }
    res.end('ok');
  });
  server.listen(0, '0.0.0.0');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
  const baseURL = `http://127.0.0.1:${server.address().port}/v1`;
  let config = { providers: { enabled: true }, userAgent: UA };
  const originalFetch = globalThis.fetch;
  const originalDispatcher = getGlobalDispatcher();
  const transport = createTransport(() => config);
  const dispose = transport.install();
  t.after(() => { dispose(); assert.equal(globalThis.fetch, originalFetch); setGlobalDispatcher(originalDispatcher); });
  const send = (path = '/chat/completions', options = {}) => fetch(`${baseURL}${path}`, {
    method: 'POST', headers: { 'User-Agent': ORIGINAL, Authorization: 'Bearer fixture-only', 'X-Keep': 'yes' },
    body: 'unchanged', signal: AbortSignal.timeout(5000), ...options,
  }).then(response => response.text());
  const run = async (provider, operation = () => send()) => {
    const chunks = [];
    for await (const chunk of transport.stream({ provider }, async function* () {
      await Promise.resolve();
      transport.prepare({ provider, baseURL });
      yield await operation();
    })) chunks.push(chunk);
    return chunks;
  };
  return { requests, baseURL, transport, run, send, dispose, originalDispatcher, configure: next => { config = next; } };
}

test('replace only UA across every documented headers representation', () => {
  const inputs = [
    { 'User-Agent': 'a', 'USER-AGENT': 'b', 'X-Keep': ['one', 'two'] },
    ['User-Agent', 'a', 'X-Keep', 'one', 'USER-AGENT', 'b', 'X-Keep', 'two'],
    new Map([['User-Agent', 'a'], ['X-Keep', ['one', 'two']]]),
    [['User-Agent', 'a'], ['X-Keep', ['one', 'two']]],
  ];
  for (const input of inputs) {
    const before = structuredClone(input);
    assert.deepEqual(withUserAgent(input, UA), ['X-Keep', 'one', 'X-Keep', 'two', 'user-agent', UA]);
    assert.deepEqual(input, before);
  }
  assert.deepEqual(withUserAgent(undefined, UA), ['user-agent', UA]);
  assert.deepEqual(withUserAgent(new Headers({ 'User-Agent': 'old', 'X-Keep': 'yes' }), UA), ['x-keep', 'yes', 'user-agent', UA]);
});

test('actual wire UA, credentials, body, unrelated traffic, and concurrent providers', async t => {
  const f = await fixture(t);
  await Promise.all(Array.from({ length: 12 }, (_, i) => f.run(i % 2 ? 'disabled' : 'enabled', () => f.send(`/${i}`))));
  await f.send('/unscoped');
  for (const req of f.requests) {
    const enabled = req.url !== '/v1/unscoped' && Number(req.url.split('/').at(-1)) % 2 === 0;
    assert.equal(req.headers['user-agent'], enabled ? UA : ORIGINAL);
    assert.equal(req.raw.filter((_, i) => i % 2 === 0).filter(name => name.toLowerCase() === 'user-agent').length, 1);
    assert.equal(req.headers.authorization, 'Bearer fixture-only');
    assert.equal(req.headers['x-keep'], 'yes');
    assert.equal(req.body, 'unchanged');
  }
});

test('does not affect discovery, foreign origins, foreign paths or the consumer', async t => {
  const f = await fixture(t);
  await f.run('enabled', () => f.send('/models', { method: 'GET', body: undefined }));
  await f.run('enabled', () => fetch(f.baseURL.replace('/v1', '/outside'), { method: 'POST', headers: { 'User-Agent': ORIGINAL } }));
  await f.run('enabled', () => fetch(f.baseURL.replace('127.0.0.1', 'localhost'), { method: 'POST', headers: { 'User-Agent': ORIGINAL } }));
  for await (const _ of f.transport.stream({ provider: 'enabled' }, async function* () {
    f.transport.prepare({ provider: 'enabled', baseURL: f.baseURL });
    yield 'ready';
  })) await f.send('/consumer');
  assert.equal(f.requests.length, 4);
  assert.ok(f.requests.every(req => req.headers['user-agent'] === ORIGINAL));
});

test('disabled nested call shadows the enabled parent without leaking', async t => {
  const f = await fixture(t);
  await f.run('enabled', async () => { await f.run('disabled'); await f.send('/outer'); });
  assert.equal(f.requests[0].headers['user-agent'], ORIGINAL);
  assert.equal(f.requests[1].headers['user-agent'], UA);
});

test('switch changes apply to the next request; disabling restores original UA', async t => {
  const f = await fixture(t);
  await f.run('enabled');
  f.configure({ providers: { enabled: false }, userAgent: UA });
  await f.run('enabled');
  f.configure({ providers: { enabled: true }, userAgent: 'codex_cli_rs/test-next' });
  await f.run('enabled');
  assert.deepEqual(f.requests.map(req => req.headers['user-agent']), [UA, ORIGINAL, 'codex_cli_rs/test-next']);
});

test('redirects outside the prepared endpoint do not inherit the override', async t => {
  const f = await fixture(t);
  await f.run('enabled', () => f.send('/redirect'));
  await f.run('enabled', () => f.send('/cross-origin'));
  assert.deepEqual(f.requests.map(req => req.headers['user-agent']), [UA, ORIGINAL, UA, ORIGINAL]);
});

test('iterator return and throw preserve upstream cleanup and errors', async t => {
  const f = await fixture(t);
  const make = () => f.transport.stream({ provider: 'enabled' }, async function* () {
    f.transport.prepare({ provider: 'enabled', baseURL: f.baseURL });
    try { yield 'first'; } finally { await f.send('/cleanup'); }
  })[Symbol.asyncIterator]();
  const cancelled = make();
  assert.deepEqual(await cancelled.next(), { value: 'first', done: false });
  await cancelled.return();
  const failed = make();
  await failed.next();
  const error = new Error('test-only');
  await assert.rejects(failed.throw(error), candidate => candidate === error);
  assert.deepEqual(f.requests.map(req => req.headers['user-agent']), [UA, UA]);
  await f.send('/after');
  assert.equal(f.requests.at(-1).headers['user-agent'], ORIGINAL);
});

test('unload restores original dispatcher without closing shared pools', async t => {
  const f = await fixture(t);
  await f.run('enabled');
  f.dispose();
  assert.equal(getGlobalDispatcher(), f.originalDispatcher);
  await f.run('enabled');
  assert.equal(f.requests.at(-1).headers['user-agent'], ORIGINAL);
});

test('unload preserves a later interceptor and becomes inert underneath it', async t => {
  const f = await fixture(t);
  let calls = 0;
  const later = getGlobalDispatcher().compose(dispatch => (options, handler) => {
    calls += 1;
    return dispatch(options, handler);
  });
  setGlobalDispatcher(later);
  f.dispose();
  assert.equal(getGlobalDispatcher(), later);
  await f.run('enabled');
  assert.equal(calls, 1);
  assert.equal(f.requests[0].headers['user-agent'], ORIGINAL);
});

test('accepts the documented URL-object origin', async t => {
  const f = await fixture(t);
  await f.run('enabled', async () => {
    const { body } = await getGlobalDispatcher().request({
      origin: new URL(new URL(f.baseURL).origin), path: '/v1/object', method: 'POST',
      headers: { 'User-Agent': ORIGINAL }, body: 'fixture',
    });
    await body.text();
  });
  assert.equal(f.requests[0].headers['user-agent'], UA);
});

test('explicit private dispatcher is outside the supported transport', async t => {
  const f = await fixture(t);
  const privateDispatcher = new Agent();
  t.after(() => privateDispatcher.close());
  await f.run('enabled', () => undiciFetch(`${f.baseURL}/private`, {
    method: 'POST', headers: { 'User-Agent': ORIGINAL }, dispatcher: privateDispatcher,
    signal: AbortSignal.timeout(5000),
  }).then(response => response.text()));
  assert.equal(f.requests[0].headers['user-agent'], ORIGINAL);
});
