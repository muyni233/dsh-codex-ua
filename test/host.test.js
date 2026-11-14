import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getGlobalDispatcher } from 'undici';
import { apply, Config, DEFAULT_USER_AGENT } from '../index.js';

function host(t) {
  const state = { providers: {}, userAgent: DEFAULT_USER_AGENT };
  const disposers = [];
  const events = new Map();
  const writes = [];
  let tool;
  let rejection;
  const ctx = {
    fiber: { entry: { options: { id: 'codex-user-agent' } } },
    effect: fn => { const dispose = fn(); if (dispose) disposers.push(dispose); },
    on: (name, listener) => { events.set(name, listener); disposers.push(() => events.delete(name)); },
    inject: (_names, fn) => fn(ctx),
    settings: {
      configure: policy => { assert.deepEqual(policy, { auto: false }); return () => {}; },
      describe: options => { assert.equal(options.redactSecrets, true); return [{ ns: 'codex-user-agent', revision: 42 }]; },
      mutate: async (ns, ops, revision) => {
        if (rejection) throw rejection;
        writes.push({ ns, ops, revision });
        for (const op of ops) state.providers[op.path[1]] = op.value;
      },
    },
    llm: {
      listConfigurableProviders: () => [
        { provider: 'a', settingsNs: 'llm-pi-ai' },
        { provider: 'b', settingsNs: 'llm-pi-ai' },
        { provider: 'direct', settingsNs: 'llm-deepseek' },
      ],
      listProviders: () => [{ id: 'a' }, { id: 'b' }, { id: 'direct' }],
    },
    tools: { register: definition => { tool = definition; return () => { tool = undefined; }; } },
  };
  const previous = getGlobalDispatcher();
  apply(ctx, { providers: { get: () => state.providers }, userAgent: { get: () => state.userAgent } });
  t.after(() => {
    for (const dispose of disposers.reverse()) dispose();
    assert.equal(getGlobalDispatcher(), previous);
    assert.equal(events.size, 0);
    assert.equal(tool, undefined);
  });
  return { state, writes, events, tool, reject: error => { rejection = error; } };
}

test('configuration defaults are opt-in and invalid UA is rejected', () => {
  const value = Config({});
  assert.deepEqual(value.providers.get(), {});
  assert.equal(value.userAgent.get(), DEFAULT_USER_AGENT);
  assert.equal(DEFAULT_USER_AGENT, 'codex_cli_rs/0.169.0');
  for (const userAgent of ['', ' ', ' bad', 'bad ', 'bad\r\nInjected: yes', '中文']) {
    assert.throws(() => Config({ userAgent }));
  }
  assert.equal(Config({ userAgent: 'codex_cli_rs/custom' }).userAgent.get(), 'codex_cli_rs/custom');
});

test('tool reads defaults and writes a single provider through revision-fenced settings', async t => {
  const h = host(t);
  assert.deepEqual((await h.tool.execute({})).providers, [{ provider: 'a', enabled: false }, { provider: 'b', enabled: false }]);
  const written = await h.tool.execute({ provider: 'a', enabled: true });
  assert.deepEqual(written.providers, [{ provider: 'a', enabled: true }]);
  assert.deepEqual(h.writes[0], { ns: 'codex-user-agent', ops: [{ op: 'set', path: ['providers', 'a'], value: true }], revision: 42 });
  await h.tool.execute({ provider: 'b', enabled: true });
  await h.tool.execute({ provider: 'a', enabled: false });
  assert.deepEqual(h.state.providers, { a: false, b: true });
});

test('refused settings writes propagate and never report success', async t => {
  const h = host(t);
  const conflict = new Error('settings/conflict');
  h.reject(conflict);
  await assert.rejects(h.tool.execute({ provider: 'a', enabled: true }), error => error === conflict);
  assert.deepEqual(h.state.providers, {});
  await assert.rejects(h.tool.execute({ provider: 'direct', enabled: true }), /Unknown pi-ai/);
  await assert.rejects(h.tool.execute({ enabled: true }), /provider and enabled/);
});

test('header listener always continues and does not rewrite or retain profile headers', t => {
  const h = host(t);
  const headers = new Headers({ 'User-Agent': 'untouched' });
  let called = 0;
  const result = h.events.get('llm-pi-ai/request-headers')({ provider: 'a', baseURL: 'http://127.0.0.1/v1' }, headers, () => { called += 1; return headers; });
  assert.equal(result, headers);
  assert.equal(called, 1);
  assert.equal(headers.get('user-agent'), 'untouched');
});
