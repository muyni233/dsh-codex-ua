import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getGlobalDispatcher } from 'undici';
import { apply, Config, DEFAULT_USER_AGENT, inject } from '../index.js';

function host(t) {
  const disposers = [];
  const events = new Map();
  const ctx = {
    effect: callback => { const dispose = callback(); if (dispose) disposers.push(dispose); },
    on: (name, listener) => { events.set(name, listener); disposers.push(() => events.delete(name)); },
    inject: () => assert.fail('No optional Agent services should be injected'),
    get tools() { assert.fail('No model-callable tools should be registered'); },
    settings: {
      configure: policy => { assert.deepEqual(policy, { auto: false }); return () => {}; },
      mutate: () => assert.fail('The transport does not write provider settings'),
    },
  };
  const previous = getGlobalDispatcher();
  apply(ctx, Config({}));
  t.after(() => {
    for (const dispose of disposers.reverse()) dispose();
    assert.equal(getGlobalDispatcher(), previous);
    assert.equal(events.size, 0);
  });
  return events;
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

test('activation attaches only transport hooks, not tools or prompt hooks', t => {
  assert.deepEqual(inject, ['llm', 'settings']);
  assert.deepEqual([...host(t).keys()], ['llm/stream', 'llm-pi-ai/request-headers']);
});

test('header listener always continues and does not rewrite or retain profile headers', t => {
  const events = host(t);
  const headers = new Headers({ 'User-Agent': 'untouched' });
  let called = 0;
  const result = events.get('llm-pi-ai/request-headers')({ provider: 'a', baseURL: 'http://127.0.0.1/v1' }, headers, () => { called += 1; return headers; });
  assert.equal(result, headers);
  assert.equal(called, 1);
  assert.equal(headers.get('user-agent'), 'untouched');
});
