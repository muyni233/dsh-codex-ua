import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = name => readFileSync(join(root, name), 'utf8');
const manifest = JSON.parse(read('package.json'));

test('bundle uses an independent namespace and declared host compatibility', () => {
  assert.equal(manifest.name, 'dsh-codex-ua');
  assert.equal(manifest.engines.dsh, '^0.3.0-rc.3');
  assert.equal(manifest.dependencies['@deepseek-ai/schemastery'], '~3.20.1');
  assert.equal(manifest.dependencies.undici, '~8.12.4');
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  assert.match(read('cordis.patch.yml'), /id: codex-user-agent/);
  assert.doesNotMatch(read('cordis.patch.yml'), /(?:override|azure-history-compat|providers:)/);
  assert.doesNotMatch(JSON.stringify(manifest.scripts), /(?:preinstall|postinstall|prepare)/);
});

test('every runtime resource is distributed; metadata is bilingual and complete', () => {
  for (const name of ['index.js', 'transport.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md']) {
    assert.ok(existsSync(join(root, name)), name);
    assert.ok(manifest.files.includes(name), `${name} must be packed`);
  }
  assert.ok(manifest.files.includes('locale/*.json'));
  assert.equal(manifest.exports['./locale/*.json'], './locale/*.json');
  assert.equal(manifest.exports['./icon'], './icon.svg');
  for (const locale of ['en', 'zh']) {
    const { meta } = JSON.parse(read(`locale/${locale}.json`));
    assert.ok(meta.title && meta.description);
    assert.ok(meta.description.includes(manifest.engines.dsh), 'localized version matches the manifest');
    assert.equal(meta.detail, undefined, 'intentional README fallback, no missing image details');
  }
});

test('original icon is bounded, self-contained SVG with no executable or external content', () => {
  const icon = read('icon.svg');
  assert.ok(Buffer.byteLength(icon) < 256 * 1024);
  assert.match(icon, /viewBox="0 0 36 36"/);
  assert.match(icon, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.doesNotMatch(icon, /<(?:script|style|image|text|foreignObject)\b|\bon\w+=|href=/i);
});

test('client bundle keeps its own ID, compose marker and native switch semantics', () => {
  const client = read('client.js');
  assert.match(client, /id: 'dsh-codex-ua'/);
  assert.match(client, /Symbol\.for\('dsh-codex-ua\.provider-card'\)/);
  assert.match(client, /role: 'switch'/);
  assert.match(client, /'aria-checked': checked/);
  assert.match(client, /form\.mutate\(/);
  assert.doesNotMatch(client, /require\(['"]@deepseek-ai\/dsh-client/);
  assert.doesNotMatch(client, /(?:document\.body|__reactFiber|__reactProps|\._core|localStorage)/);
  const readme = read('README.md').replace(/\r\n/g, '\n');
  assert.ok(readme.startsWith('# ![](icon.svg) dsh-codex-ua\n\n[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)'));
});
