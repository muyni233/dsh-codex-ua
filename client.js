window.__ModuleLoader__.load({
  id: 'dsh-codex-ua',
  factory(require) {
    const React = require('react');
    const { createPortal } = require('react-dom');
    const h = React.createElement;
    const NS = 'codex-user-agent'; // Stable settings ID preserves existing provider choices.
    const CARD = 'settings.models.provider-card';
    const COMPOSE = Symbol.for('dsh-codex-ua.provider-card');
    const styles = `
      .codex-ua-field { display: flex; flex-direction: column; gap: 6px; }
      .codex-ua-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
      .codex-ua-label { font-size: 12px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
      .codex-ua-note { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); overflow-wrap: anywhere; }
      .codex-ua-error { color: var(--dsw-alias-state-error-primary); }
      .codex-ua-switch { position: relative; flex: none; box-sizing: border-box; width: 40px; height: 24px; padding: 4px; border: 0; border-radius: 12px; background: var(--dsw-alias-state-idle-primary); cursor: pointer; }
      .codex-ua-switch[aria-checked="true"] { background: var(--dsw-alias-brand-primary); }
      .codex-ua-switch::after { content: ''; display: block; width: 16px; height: 16px; border-radius: 50%; background: var(--dsw-alias-switch-thumb); }
      .codex-ua-switch[aria-checked="true"]::after { transform: translateX(16px); }
      .codex-ua-switch:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 3px; }
      .codex-ua-switch:disabled { opacity: .4; cursor: default; }
    `;

    // DSH ^0.3.0-rc.3's saved provider row renders ProviderEditor as a direct
    // child with two FoldSection elements (Models, Customized settings) and an
    // EditorFooter. Bind only to its native customized fold and footer; nested
    // model/extension controls are not an editor. The slot supplies the route ID.
    function observeEditor(anchor, callbacks) {
      const card = anchor?.closest(`[data-slot="${CARD}"]`)?.parentElement;
      const section = card?.parentElement?.parentElement;
      if (card?.tagName !== 'LI' || !section) return () => {};
      const mount = anchor.ownerDocument.createElement('div');
      mount.dataset.codexUserAgent = '';
      let current = null;
      let attempt = null;
      const locate = () => {
        const editors = [...card.querySelectorAll(':scope > div:not([data-slot])')].filter(el =>
          el.querySelectorAll(':scope > section[aria-label]').length === 2);
        if (editors.length !== 1) return null;
        const editor = editors[0];
        const customized = editor.querySelectorAll(':scope > section[aria-label]')[1];
        const toggle = customized?.querySelector(':scope > div > button[type="button"][aria-expanded][aria-controls]');
        const bodyId = toggle?.getAttribute('aria-controls');
        const body = bodyId ? customized.lastElementChild : null;
        if (!body || body.tagName !== 'DIV' || body.id !== bodyId) return null;
        const footer = editor.lastElementChild;
        const actions = footer?.tagName === 'DIV' ? footer.lastElementChild : null;
        const buttons = actions?.tagName === 'DIV' ? [...actions.children] : [];
        if (buttons.length !== 2 || buttons.some(button => !button.matches('button[type="button"]'))) return null;
        return { body, editor, cancel: buttons[0], apply: buttons[1] };
      };
      const scan = () => {
        if (!card.isConnected) return;
        const next = locate();
        if (current?.editor !== next?.editor) {
          const finished = current && !next && !card.contains(current.editor)
            && attempt?.editor === current.editor;
          const value = attempt?.value;
          attempt = null;
          if (current) {
            if (finished) callbacks.current.applied(value);
            else callbacks.current.discard();
          }
          current = next;
        } else if (attempt && current) {
          if (current.cancel.disabled) attempt.busy = true;
          else if (attempt.busy) attempt = null; // Native save failed; retain the draft.
        }
        if (next && mount.parentElement !== next.body) {
          next.body.appendChild(mount);
        } else if (!next) mount.remove();
        callbacks.current.seat(next ? mount : null, next?.cancel.disabled ?? false);
      };
      const click = event => {
        const button = event.target.closest?.('button');
        if (!current || !button) return;
        if (button === current.apply && !button.disabled) {
          attempt = { editor: current.editor, value: callbacks.current.capture(), busy: false };
        } else if (button === current.cancel) {
          attempt = null;
          callbacks.current.discard();
        } else if (!current.editor.contains(button)) {
          attempt = null; // Switching provider/add mode is not a successful Apply.
        }
      };
      const observer = new MutationObserver(scan);
      observer.observe(card, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
      section.addEventListener('click', click, true);
      scan();
      return () => {
        attempt = null;
        observer.disconnect();
        section.removeEventListener('click', click, true);
        mount.remove();
      };
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, {
          en: {
            label: 'Use Codex User-Agent',
            hint: 'Use the Codex User-Agent for this provider’s HTTP inference requests.',
            loading: 'Loading…', unavailable: 'Settings unavailable.', readOnly: 'Settings are read-only.',
            createFirst: 'Save the new provider first, then edit it to enable Codex User-Agent.',
            failed: 'Provider settings were saved, but the Codex UA change was not. Edit this provider and apply again.',
          },
          zh: {
            label: '使用 Codex User-Agent',
            hint: '将此供应商的 HTTP 推理请求标识替换为 Codex User-Agent。',
            loading: '正在加载…', unavailable: '配置暂不可用。', readOnly: '当前配置只读。',
            createFirst: '新供应商请先保存，再编辑以启用 Codex User-Agent。',
            failed: '供应商设置已保存，但 Codex UA 修改未保存。请重新编辑此供应商后应用。',
          },
        }));
        const t = ctx.locale.bind(NS);
        const form = ctx.configForms.get(NS);
        const subscribe = listener => form.subscribe(listener);
        const snapshot = () => form.getSnapshot();
        const subscribeLocale = listener => ctx.locale.subscribe(listener);
        const localeSnapshot = () => ctx.locale.getSnapshot();

        function ProviderSwitch({ provider, configured }) {
          const state = React.useSyncExternalStore(subscribe, snapshot);
          React.useSyncExternalStore(subscribeLocale, localeSnapshot);
          const [seat, setSeat] = React.useState({ body: null, busy: false });
          const [draft, setDraft] = React.useState(null);
          const [status, setStatus] = React.useState('');
          const anchor = React.useRef(null);
          const pending = React.useRef(false);
          const mounted = React.useRef(true);
          const callbacks = React.useRef({});
          const id = React.useId();
          const enabled = state.value?.providers?.[provider.provider] === true;
          const checked = draft?.enabled ?? enabled;
          const ready = state.status === 'ready';
          const disabled = !configured || !ready || !state.writable || seat.busy || status === 'saving';
          const message = !ready ? state.status === 'loading' ? 'loading' : 'unavailable'
            : !state.writable ? 'readOnly' : '';

          async function persist(value) {
            if (!value || pending.current) return;
            pending.current = true;
            setStatus('saving');
            try {
              const saved = await form.mutate([
                { op: 'set', path: ['providers', provider.provider], value: value.enabled },
              ], value.revision);
              if (!saved) throw new Error('Settings write refused');
              if (mounted.current) {
                setDraft(null);
                setStatus('');
              }
            } catch {
              if (mounted.current) {
                setDraft({ ...value, revision: form.getSnapshot().revision });
                setStatus('failed');
              }
            } finally {
              pending.current = false;
            }
          }

          callbacks.current = {
            capture: () => draft && draft.enabled !== enabled ? { ...draft } : null,
            applied: value => {
              if (value) void persist(value);
              else { setDraft(null); setStatus(''); }
            },
            discard: () => { if (!pending.current) { setDraft(null); setStatus(''); } },
            seat: (body, busy) => setSeat(current => current.body === body && current.busy === busy ? current : { body, busy }),
          };
          React.useLayoutEffect(() => {
            mounted.current = true;
            const dispose = observeEditor(anchor.current, callbacks);
            return () => { mounted.current = false; dispose(); };
          }, []);

          const field = h('div', { className: 'codex-ua-field' },
            h('div', { className: 'codex-ua-row' },
              h('label', { className: 'codex-ua-label', htmlFor: id }, t('label')),
              h('button', {
                id, type: 'button', role: 'switch', className: 'codex-ua-switch',
                'aria-checked': checked, 'aria-label': `${t('label')} · ${provider.displayName}`,
                'aria-describedby': `${id}-hint`, disabled,
                onClick: () => {
                  if (disabled) return;
                  setDraft({ enabled: !checked, revision: draft?.revision ?? state.revision });
                  setStatus('');
                },
              })),
            h('p', { id: `${id}-hint`, className: 'codex-ua-note' }, t('hint')),
            checked && h('p', { className: 'codex-ua-note' }, state.value?.userAgent),
            message && h('p', { role: 'status', className: 'codex-ua-note' }, t(message)));
          return h(React.Fragment, null,
            h('span', { ref: anchor, hidden: true }, h('style', null, styles)),
            seat.body && createPortal(field, seat.body),
            !configured && !seat.body && h('p', { role: 'status', className: 'codex-ua-note' }, t('createFirst')),
            status === 'failed' && h('p', {
              role: 'alert', className: 'codex-ua-note codex-ua-error',
            }, t('failed')));
        }

        const providerCard = props => h(ProviderSwitch, { ...props, key: props.provider.provider });
        // The Azure plugin can compose this plain component in the keyed slot.
        providerCard[COMPOSE] = true;
        ctx.effect(() => ctx.configForms.whileServed([NS], () =>
          ctx.slots.inject(CARD, () => ctx.slots.register({
            name: CARD, key: 'llm-pi-ai',
          }, providerCard))));
      },
    };
  },
});
