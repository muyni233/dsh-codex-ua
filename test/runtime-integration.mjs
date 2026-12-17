// Run with the installed Electron runtime (ELECTRON_RUN_AS_NODE=1).
// Uses the shipped pi-ai adapter and SDKs, but only synthetic local endpoints/credentials.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createTransport } from '../transport.js';
import { DEFAULT_USER_AGENT } from '../index.js';

if (!process.env.DSH_INSTALL_DIR || !process.versions.electron) throw new Error('Use the installed DSH Electron runtime, with DSH_INSTALL_DIR set.');
const requireFromDsh = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'));
const { version: dshVersion } = requireFromDsh('./package.json');
const { evaluatePluginCompatibility } = await import(pathToFileURL(requireFromDsh.resolve('@deepseek-ai/dsh-app-boot')));
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
assert.equal(evaluatePluginCompatibility(manifest, {}, dshVersion), undefined,
  `DSH ${dshVersion} must accept ${manifest.name}@${manifest.version} without an exemption`);
console.log(`PASS DSH ${dshVersion} accepts ${manifest.name}@${manifest.version} without an exemption`);
const pi = await import(pathToFileURL(requireFromDsh.resolve('@deepseek-ai/dsh-llm-pi-ai')));
const requests = [];
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  requests.push({ path: req.url, ua: req.headers['user-agent'], body: Buffer.concat(chunks).toString() });
  if (req.url.endsWith('/chat/completions')) {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const frame = { id: 'test', object: 'chat.completion.chunk', created: 1, model: 'fixture-model', choices: [{ index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: null }] };
    res.write(`data: ${JSON.stringify(frame)}\n\n`);
    res.write(`data: ${JSON.stringify({ ...frame, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
    res.end('data: [DONE]\n\n');
  } else {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { type: 'fixture_error', message: 'Intentional local transport probe.', code: 400 } }));
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
let config = { providers: { 'fixture-on': true }, userAgent: DEFAULT_USER_AGENT };
const transport = createTransport(() => config);
const dispose = transport.install();
let adapter;
const registryHandle = Object.assign(() => {}, { replace() {} });
const fakeCredential = { resolve: async () => ({ value: 'fixture-not-a-secret' }) };
const ctx = {
  fiber: { entry: { options: { id: 'llm-pi-ai' } } },
  reflect: { provide() {} },
  inject() {}, on() {},
  get: name => name === 'credentials' ? fakeCredential : undefined,
  logger: { warn() {}, debug() {}, error() {} },
  waterfall: (_event, request, _headers, next) => { transport.prepare(request); return next(); },
  llm: {
    registerConfigurableProviders: () => registryHandle,
    registerModelDiscovery() {},
    registerAdapter: (_routes, value) => { adapter = value; return registryHandle; },
  },
};
const protocols = ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai'];
try {
  for (const api of protocols) {
    const baseURL = `${origin}/${api}/v1`;
    const profile = { api, baseURL, apiKeyEnv: 'CODEX_UA_FIXTURE', models: [{ id: 'fixture-model', contextWindow: 8192, maxTokens: 512 }] };
    const providers = { 'fixture-on': profile, 'fixture-off': profile };
    pi.apply(ctx, { providers: { get: () => providers } });
    const call = async (provider, scoped = true) => {
      const options = { provider, model: 'fixture-model', messages: [{ role: 'user', content: [{ type: 'text', text: 'local transport test' }] }], signal: AbortSignal.timeout(10000) };
      const chunks = [];
      const stream = scoped ? transport.stream(options, () => adapter.stream(options)) : adapter.stream(options);
      for await (const chunk of stream) chunks.push(chunk);
      return chunks;
    };
    await call('fixture-off', false);
    const baselineUA = requests.at(-1).ua;
    const start = requests.length;
    const [onChunks] = await Promise.all([call('fixture-on'), call('fixture-off')]);
    const observed = requests.slice(start);
    assert.equal(observed.length, 2, `${api}: both calls must reach the receiver`);
    assert.equal(observed.filter(req => req.ua === DEFAULT_USER_AGENT).length, 1, `${api}: only enabled route receives Codex UA`);
    assert.equal(observed.filter(req => req.ua === baselineUA).length, 1, `${api}: disabled route keeps its SDK's original UA`);
    if (api === 'openai-completions') {
      assert.ok(onChunks.some(chunk => chunk.type === 'text-delta' && chunk.text === 'ok'));
      assert.ok(onChunks.some(chunk => chunk.type === 'finish' && chunk.reason.kind === 'stop'));
    }
    console.log(`PASS ${api}: actual shipped adapter → SDK → HTTP receiver; concurrent provider isolation`);
  }
  config = { ...config, providers: {} };
  console.log(`Codex UA: ${DEFAULT_USER_AGENT}`);
  console.log('PASS no production provider or credential accessed');
} finally {
  dispose();
  server.closeAllConnections();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
