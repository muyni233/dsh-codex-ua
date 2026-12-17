import { AsyncLocalStorage } from 'node:async_hooks';
import { getGlobalDispatcher, setGlobalDispatcher } from 'undici';

// Preserve unrelated headers, including duplicate values and their spelling.
export function withUserAgent(headers, userAgent) {
  let pairs;
  if (Array.isArray(headers) && !Array.isArray(headers[0])) {
    pairs = [];
    for (let i = 0; i < headers.length; i += 2) pairs.push([headers[i], headers[i + 1]]);
  } else {
    pairs = headers?.[Symbol.iterator] ? headers : Object.entries(headers ?? {});
  }
  const result = [];
  for (const [name, value] of pairs) {
    if (String(name).toLowerCase() === 'user-agent' || value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) result.push(name, item);
  }
  return [...result, 'user-agent', userAgent];
}

export function createTransport(readConfig) {
  const scope = new AsyncLocalStorage();
  let active = false;

  return {
    install() {
      const previous = getGlobalDispatcher();
      if (typeof previous.compose !== 'function') {
        throw new Error('Codex UA requires an Undici dispatcher with compose().');
      }
      const dispatcher = previous.compose(dispatch => (options, handler) => {
        const call = scope.getStore();
        const target = call?.target;
        if (!active || !target || options.method !== 'POST') return dispatch(options, handler);
        try {
          if (new URL(options.origin).origin !== target.origin) return dispatch(options, handler);
        } catch { return dispatch(options, handler); }
        const path = options.path.split('?')[0];
        const prefix = target.pathname.replace(/\/+$/, '');
        if (path !== prefix && !path.startsWith(`${prefix}/`)) return dispatch(options, handler);
        return dispatch({ ...options, headers: withUserAgent(options.headers, call.userAgent) }, handler);
      });
      setGlobalDispatcher(dispatcher);
      active = true;
      return () => {
        active = false;
        scope.disable();
        // Do not overwrite a later plugin's dispatcher or close shared pools.
        if (getGlobalDispatcher() === dispatcher) setGlobalDispatcher(previous);
      };
    },

    prepare(request) {
      const call = scope.getStore();
      if (call?.enabled && call.provider === request.provider) {
        try { call.target = new URL(request.baseURL); }
        catch { throw new Error('Codex UA received an invalid provider endpoint.'); }
      }
    },

    stream(options, next) {
      const { providers, userAgent } = readConfig();
      const call = { provider: options.provider, enabled: providers?.[options.provider] === true, userAgent };
      // An async generator does its work in next()/return()/throw(), not at construction.
      // Bind all three operations, including disabled nested calls, to their own scope.
      return {
        [Symbol.asyncIterator]() {
          const iterator = scope.run(call, () => next()[Symbol.asyncIterator]());
          return {
            [Symbol.asyncIterator]() { return this; },
            next(value) { return scope.run(call, () => iterator.next(value)); },
            return(value) {
              return scope.run(call, () => iterator.return?.(value) ?? Promise.resolve({ done: true, value }));
            },
            throw(error) {
              return scope.run(call, () => iterator.throw?.(error) ?? Promise.reject(error));
            },
          };
        },
      };
    },
  };
}
