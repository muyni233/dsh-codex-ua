import Schema from '@deepseek-ai/schemastery';
import { createTransport } from './transport.js';

const NS = 'codex-user-agent';
// A compatibility product token, not fabricated OS or terminal identity.
export const DEFAULT_USER_AGENT = 'codex_cli_rs/0.169.0';

export const Config = Schema.object({
  providers: Schema.dict(Schema.boolean()).default({}).volatile(),
  userAgent: Schema.string().pattern(/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/).default(DEFAULT_USER_AGENT).volatile(),
});

export const inject = ['llm', 'settings'];

export function apply(ctx, config) {
  const ns = ctx.fiber.entry?.options.id ?? NS;
  const readConfig = () => ({ providers: config.providers.get(), userAgent: config.userAgent.get() });
  const transport = createTransport(readConfig);
  ctx.effect(() => ctx.settings.configure({ auto: false }));
  ctx.effect(() => transport.install());
  ctx.on('llm/stream', (options, next) => transport.stream(options, next));
  ctx.on('llm-pi-ai/request-headers', (request, _headers, next) => {
    transport.prepare(request);
    return next();
  });

  // UI and tool both use the existing settings.mutate operation, not a second persistence path.
  ctx.inject(['tools'], child => {
    child.effect(() => child.tools.register({
      name: 'codex_user_agent',
      description: 'Read or set provider-scoped Codex User-Agent overrides for HTTP inference. Changes are shared by all sessions in this profile.',
      parameters: {
        type: 'object',
        properties: {
          provider: { type: 'string', description: 'Provider route ID. Omit to list configured providers.' },
          enabled: { type: 'boolean', description: 'Set this provider’s override; omit to read. Requires provider.' },
        },
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object' },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      async execute(args) {
        const { provider, enabled } = args;
        const directory = ctx.llm.listConfigurableProviders().filter(row => row.settingsNs === 'llm-pi-ai');
        if (provider !== undefined && !directory.some(row => row.provider === provider)) {
          throw new Error('Unknown pi-ai provider route.');
        }
        if (enabled !== undefined) {
          if (typeof provider !== 'string' || typeof enabled !== 'boolean') throw new Error('provider and enabled are required to write.');
          const current = ctx.settings.describe({ redactSecrets: true }).find(row => row.ns === ns);
          if (!current) throw new Error('Codex UA settings are unavailable.');
          await ctx.settings.mutate(ns, [{ op: 'set', path: ['providers', provider], value: enabled }], current.revision);
        }
        const { providers, userAgent } = readConfig();
        const live = new Set(ctx.llm.listProviders().map(row => row.id));
        return {
          userAgent,
          transport: 'pi-ai HTTP inference via the global Undici dispatcher',
          providers: directory.filter(row => provider ? row.provider === provider : live.has(row.provider))
            .map(row => ({ provider: row.provider, enabled: providers[row.provider] === true })),
        };
      },
    }));
  });
}
