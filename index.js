import Schema from '@deepseek-ai/schemastery';
import { createTransport } from './transport.js';

// A compatibility product token, not fabricated OS or terminal identity.
export const DEFAULT_USER_AGENT = 'codex_cli_rs/0.169.0';

export const Config = Schema.object({
  providers: Schema.dict(Schema.boolean()).default({}).volatile(),
  userAgent: Schema.string().pattern(/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/).default(DEFAULT_USER_AGENT).volatile(),
});

export const inject = ['llm', 'settings'];

export function apply(ctx, config) {
  const transport = createTransport(() => ({ providers: config.providers.get(), userAgent: config.userAgent.get() }));
  ctx.effect(() => ctx.settings.configure({ auto: false }));
  ctx.effect(() => transport.install());
  ctx.on('llm/stream', (options, next) => transport.stream(options, next));
  ctx.on('llm-pi-ai/request-headers', (request, _headers, next) => {
    transport.prepare(request);
    return next();
  });
}
