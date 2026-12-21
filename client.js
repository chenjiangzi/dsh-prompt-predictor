window.__ModuleLoader__.load({
	id: 'dsh-prompt-predictor',
	factory(require) {
		const React = require('react');
		const h = React.createElement;
		const { useCallback, useEffect, useRef, useState } = React;

		const NS = 'prompt-predictor';
		const PREDICT_PATH = '/api/prompt-predict';
		const SETTINGS_PATH = '/api/prompt-predict/settings';
		const PREDICT_SETTLE_MS = 180;
		const PREDICT_CACHE_LIMIT = 40;

		const CSS = [
			// ---- Inline ghost-text overlay ------------------------------------
			'[data-composer-placeholder][data-pp-hidden="true"]{visibility:hidden!important}',
			'.dsh-pp_layer{position:absolute;inset:0;pointer-events:none;z-index:3;overflow:hidden}',
			'.dsh-pp_text{position:absolute;box-sizing:border-box;white-space:pre-wrap;overflow-wrap:anywhere;',
			'word-break:break-word;color:var(--dsw-alias-label-tertiary,rgba(138,143,152,.78));',
			'opacity:.86;pointer-events:none;user-select:none}',
			'.dsh-pp_actions{display:inline-flex;align-items:center;gap:4px;margin-inline-start:8px;',
			'vertical-align:baseline;pointer-events:none}',
			'.dsh-pp_key{display:inline-flex;align-items:center;padding:0 5px;height:18px;',
			'border:1px solid var(--dsw-alias-border-l2,rgba(138,143,152,.35));border-radius:4px;',
			'font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);',
			'font-size:10px;line-height:16px;letter-spacing:0;',
			'color:var(--dsw-alias-label-secondary,rgba(138,143,152,.9));',
			'background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.08));white-space:nowrap;user-select:none}',
			'.dsh-pp_reroll{pointer-events:auto;box-sizing:border-box;display:inline-flex;',
			'align-items:center;justify-content:center;width:18px;height:18px;padding:0;',
			'border:1px solid var(--dsw-alias-border-l2,rgba(138,143,152,.35));border-radius:4px;',
			'background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.08));',
			'color:var(--dsw-alias-label-secondary,rgba(138,143,152,.9));font-size:11px;line-height:1;',
			'cursor:pointer;vertical-align:middle;',
			'transition:background-color 150ms ease,color 150ms ease,border-color 150ms ease}',
			'.dsh-pp_reroll:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.1));',
			'color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-selected,currentColor)}',
			'.dsh-pp_reroll:focus-visible{outline:2px solid var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6);outline-offset:1px}',
			'.dsh-pp_reroll:disabled{opacity:.5;cursor:progress}',
			'.dsh-pp_sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}',
			// ---- Settings page (host theme tokens for light/dark parity) ------
			'.dsh-pp-settings{display:flex;flex-direction:column;gap:10px;max-width:760px}',
			'.dsh-pp-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 12px;margin:0}',
			'.dsh-pp-intro{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px}',
			'.dsh-pp-link{color:inherit;text-decoration:none;border-radius:var(--dsw-radius-sm)}',
			'.dsh-pp-link:hover{color:var(--dsw-alias-label-primary);text-decoration:underline}',
			'.dsh-pp-link:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6)}',
			'.dsh-pp-version{flex:none;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary);',
			'font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);text-decoration:none;border-radius:var(--dsw-radius-sm)}',
			'a.dsh-pp-version:hover{text-decoration:underline}',
			'.dsh-pp-row{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;',
			'gap:10px 16px;padding:14px 16px;border:1px solid var(--dsw-alias-border-l1);',
			'border-radius:10px;background:var(--dsw-alias-bg-layer-1)}',
			'.dsh-pp-row:hover{border-color:var(--dsw-alias-border-l2)}',
			'.dsh-pp-copy{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 260px}',
			'.dsh-pp-title{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;font-weight:500}',
			'.dsh-pp-hint{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:break-word}',
			'.dsh-pp-control{flex:0 1 auto;display:flex;align-items:center;min-height:24px;margin-left:auto}',
			'.dsh-pp-extra{flex:0 0 100%;display:flex;justify-content:flex-end;min-width:0}',
			'.dsh-pp-select{box-sizing:border-box;width:240px;max-width:100%;height:30px;padding:0 8px;',
			'border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l1);',
			'background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);',
			'font:inherit;font-size:13px;line-height:20px;outline:none;cursor:pointer}',
			'.dsh-pp-select:hover:not(:disabled){border-color:var(--dsw-alias-border-selected,currentColor)}',
			'.dsh-pp-select:focus-visible{border-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6);',
			'box-shadow:0 0 0 2px var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6)}',
			'.dsh-pp-select:disabled{opacity:.55;cursor:default}',
			'.dsh-pp-switch{position:relative;flex:none;width:36px;height:20px;padding:0;border:0;',
			'border-radius:999px;background:var(--dsw-alias-border-l1);cursor:pointer;transition:background-color .15s ease}',
			'.dsh-pp-switch[data-on="true"]{background:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6)}',
			'.dsh-pp-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;',
			'border-radius:50%;background:var(--dsw-alias-bg-layer-1);transition:transform .15s ease}',
			'.dsh-pp-switch[data-on="true"]::after{transform:translateX(16px)}',
			'.dsh-pp-switch:hover{box-shadow:0 0 0 3px var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08))}',
			'.dsh-pp-switch:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6)}',
			'.dsh-pp-switch:disabled{opacity:.55;cursor:default}',
			'@media (prefers-reduced-motion:reduce){.dsh-pp-switch,.dsh-pp-switch::after{transition:none}}',
			'.dsh-pp-keys{display:flex;flex-wrap:wrap;gap:8px 16px;padding:12px 16px;',
			'border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);',
			'color:var(--dsw-alias-label-secondary);font-size:12px;line-height:20px}',
			'.dsh-pp-keyItem{display:inline-flex;align-items:center;gap:6px}',
			'.dsh-pp-kbd{display:inline-flex;align-items:center;padding:0 6px;height:20px;',
			'border:1px solid var(--dsw-alias-border-l2,rgba(138,143,152,.35));border-radius:4px;',
			'font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);',
			'font-size:11px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}',
			'.dsh-pp-error{flex:0 0 100%;margin:4px 0 0;color:var(--dsw-alias-state-error-primary,#d9534f);',
			'font-size:12px;line-height:18px;overflow-wrap:break-word}',
		].join('');

		/** Shared client store syncing the live toggle and per-session turn cache. */
		function createStore() {
			let allowed = true;
			const listeners = new Set();
			const cache = new Map();

			const setEnabled = (next) => {
				const value = next !== false;
				if (allowed === value) return;
				allowed = value;
				for (const listener of [...listeners]) listener(allowed);
			};
			const isEnabled = () => allowed;
			const subscribe = (listener) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			};

			const getPrediction = (sessionId) => (typeof sessionId === 'string' ? cache.get(sessionId) ?? null : null);
			const setPrediction = (sessionId, entry) => {
				if (typeof sessionId !== 'string' || sessionId.length === 0) return;
				if (cache.has(sessionId)) cache.delete(sessionId);
				else if (cache.size >= PREDICT_CACHE_LIMIT) cache.delete(cache.keys().next().value);
				cache.set(sessionId, entry);
			};
			const clearPrediction = (sessionId) => {
				if (typeof sessionId === 'string') cache.delete(sessionId);
			};

			return { setEnabled, isEnabled, subscribe, getPrediction, setPrediction, clearPrediction };
		}

		const store = createStore();

		/** Escape a session id safely for CSS attribute selectors. */
		function escapeAttr(value) {
			if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
			return String(value ?? '').replace(/["\\]/gu, '\\$&');
		}

		/** Locate this session's Lexical composer `[data-composer-input]` element. */
		function findComposerEditor(sessionId, anchorEl) {
			if (typeof document === 'undefined') return null;
			const fromAnchorCard = anchorEl?.closest?.('[data-composer-card]')?.querySelector?.('[data-composer-input]');
			if (fromAnchorCard) return fromAnchorCard;
			const fromAnchorSession = anchorEl?.closest?.('[data-conversation-session]')?.querySelector?.('[data-composer-input]');
			if (fromAnchorSession) return fromAnchorSession;
			if (typeof sessionId === 'string' && sessionId.length > 0 && typeof document.querySelector === 'function') {
				const scoped = document.querySelector(`[data-conversation-session="${escapeAttr(sessionId)}"] [data-composer-input]`);
				if (scoped) return scoped;
			}
			const active = document.activeElement;
			if (active && typeof active.closest === 'function') {
				const activeEditor = active.closest('[data-composer-input]');
				if (activeEditor) return activeEditor;
			}
			if (typeof document.querySelectorAll === 'function') {
				const editors = document.querySelectorAll('[data-composer-input]');
				if (editors.length === 1) return editors[0];
			}
			return null;
		}

		/** True when the live editor DOM has no user text or embedded tokens. */
		function isEditorDomEmpty(editor) {
			if (editor === null || editor === undefined) return false;
			if (typeof editor.querySelector === 'function' && editor.querySelector('img, [data-lexical-decorator="true"]')) {
				return false;
			}
			const raw = typeof editor.textContent === 'string' ? editor.textContent : '';
			return raw.replace(/[\u200B\uFEFF\u00A0\r\n]/gu, '').trim().length === 0;
		}

		/** True when a command/mention menu, modal dialog, or popup owns keyboard navigation. */
		function hasOpenComposerPopup() {
			if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return false;
			const popups = document.querySelectorAll(
				'[role="listbox"], [role="menu"], [role="dialog"], [role="alertdialog"], [data-composer-menu="true"], [data-radix-popper-content-wrapper]',
			);
			for (const node of popups) {
				if (node === null || node === undefined) continue;
				if (node.getAttribute?.('aria-hidden') === 'true') continue;
				if (typeof node.getBoundingClientRect === 'function') {
					const rect = node.getBoundingClientRect();
					if (rect.width === 0 && rect.height === 0) continue;
				}
				return true;
			}
			return false;
		}

		/**
		 * True only when keyboard focus/target resides inside THIS session's
		 * composer editor or non-interactive interior of its composer card.
		 *
		 * Returns false for `document.body`, other sessions, headers/tabs,
		 * sidebars, and interactive controls so `Tab`/`Esc`/`Alt+↓` never
		 * hijack navigation outside the active composer.
		 */
		function isEventInComposer(editor, sessionId, event) {
			if (typeof document === 'undefined' || editor === null || editor === undefined) return false;
			const belongsToOtherSession = (node) => {
				if (node === null || node === undefined || typeof node.closest !== 'function') return false;
				const scope = node.closest('[data-conversation-session]');
				const id = scope?.getAttribute?.('data-conversation-session');
				return typeof id === 'string' && id.length > 0 && id !== sessionId;
			};
			const active = document.activeElement ?? null;
			const target = event?.target ?? null;
			if (belongsToOtherSession(active) || belongsToOtherSession(target)) return false;

			const inEditor = (node) => node !== null
				&& (node === editor || (typeof editor.contains === 'function' && editor.contains(node)));
			if (inEditor(active) || inEditor(target)) return true;

			const isInteractive = (node) => {
				if (node === null || node === undefined) return false;
				const tag = String(node.tagName ?? '').toUpperCase();
				if (/^(BUTTON|INPUT|TEXTAREA|SELECT|A)$/u.test(tag)) return true;
				const role = typeof node.getAttribute === 'function' ? node.getAttribute('role') : null;
				return role === 'button' || role === 'link' || role === 'tab' || role === 'switch' || role === 'menuitem';
			};
			const isTextEntry = (node) => {
				if (node === null || node === undefined) return false;
				const tag = String(node.tagName ?? '').toUpperCase();
				return node.isContentEditable === true || /^(INPUT|TEXTAREA|SELECT)$/u.test(tag);
			};
			if (isInteractive(active) || isInteractive(target)) return false;
			if (isTextEntry(active) || isTextEntry(target)) return false;

			const card = typeof editor.closest === 'function' ? editor.closest('[data-composer-card]') : null;
			if (card !== null && typeof card.contains === 'function') {
				return (active !== null && card.contains(active)) || (target !== null && card.contains(target));
			}
			return false;
		}

		/**
		 * View-only inline ghost layer mounted inside the composer's grow container.
		 *
		 * Never mutates Lexical's DOM children or document state. Mirrors computed
		 * typography and padding from `[data-composer-input]`, hides the sibling
		 * `[data-composer-placeholder]` while active, and restores everything cleanly.
		 */
		function createGhostLayer() {
			let host = null;
			let textEl = null;
			let textNode = null;
			let rerollBtn = null;
			let input = null;
			let container = null;
			let placeholder = null;
			let savedMinHeight = '';
			let appliedMinHeight = '';
			let baseMinHeight = 0;
			let savedPosition = '';
			let positioned = false;
			let rerollCallback = null;

			const clear = () => {
				if (host !== null) {
					try { host.remove(); } catch {}
					host = null;
				}
				textEl = null;
				textNode = null;
				rerollBtn = null;
				if (placeholder !== null) {
					try { placeholder.removeAttribute('data-pp-hidden'); } catch {}
					placeholder = null;
				}
				if (input !== null) {
					try {
						if (input.style && input.style.minHeight === appliedMinHeight) {
							input.style.minHeight = savedMinHeight;
						}
					} catch {}
					input = null;
				}
				if (positioned && container !== null) {
					try {
						if (container.style && container.style.position === 'relative') {
							container.style.position = savedPosition;
						}
					} catch {}
				}
				container = null;
				positioned = false;
				savedMinHeight = '';
				appliedMinHeight = '';
				baseMinHeight = 0;
				rerollCallback = null;
			};

			const hidePlaceholder = () => {
				if (container === null || typeof container.querySelector !== 'function') return;
				const next = container.querySelector('[data-composer-placeholder]');
				if (next !== placeholder) {
					if (placeholder !== null) {
						try { placeholder.removeAttribute('data-pp-hidden'); } catch {}
					}
					placeholder = next;
				}
				if (placeholder !== null && typeof placeholder.setAttribute === 'function') {
					placeholder.setAttribute('data-pp-hidden', 'true');
				}
			};

			const layout = () => {
				if (input === null || textEl === null) return;
				try {
					const cs = typeof getComputedStyle === 'function' ? getComputedStyle(input) : null;
					const px = (value) => Number.parseFloat(value) || 0;
					if (cs !== null && textEl.style) {
						const padLeft = px(cs.paddingLeft);
						const padRight = px(cs.paddingRight);
						const padTop = px(cs.paddingTop);
						const borderLeft = px(cs.borderLeftWidth);
						const borderTop = px(cs.borderTopWidth);
						const width = Math.max(0, (input.clientWidth || 0) - padLeft - padRight);
						Object.assign(textEl.style, {
							left: `${(input.offsetLeft || 0) + borderLeft + padLeft}px`,
							top: `${(input.offsetTop || 0) + borderTop + padTop}px`,
							...(width > 0 ? { width: `${width}px` } : { right: `${padRight}px` }),
							fontFamily: cs.fontFamily,
							fontSize: cs.fontSize,
							fontWeight: cs.fontWeight,
							fontStyle: cs.fontStyle,
							lineHeight: cs.lineHeight,
							letterSpacing: cs.letterSpacing,
							textAlign: cs.textAlign,
							direction: cs.direction,
						});
						if (typeof textEl.getBoundingClientRect === 'function') {
							const rectHeight = textEl.getBoundingClientRect().height;
							if (rectHeight > 0) {
								const padding = cs.boxSizing === 'border-box'
									? padTop + px(cs.paddingBottom) + borderTop + px(cs.borderBottomWidth)
									: 0;
								const needed = Math.ceil(rectHeight + padding);
								appliedMinHeight = `${Math.max(baseMinHeight, needed)}px`;
								if (input.style && input.style.minHeight !== appliedMinHeight) {
									input.style.minHeight = appliedMinHeight;
								}
							}
						}
					}
				} catch {
					// Layout metrics are optional in headless DOM test stubs.
				}
			};

			const show = (target, text, options) => {
				if (target === null || target === undefined || typeof document === 'undefined' || typeof document.createElement !== 'function') {
					clear();
					return false;
				}
				const grow = target.parentElement;
				if (grow === null || grow === undefined || typeof grow.appendChild !== 'function') {
					clear();
					return false;
				}
				rerollCallback = typeof options?.onReroll === 'function' ? options.onReroll : null;
				const sameMount = host !== null && host.isConnected !== false && input === target && container === grow;
				if (sameMount && textNode !== null) {
					if (textNode.nodeValue !== text) textNode.nodeValue = text;
					if (rerollBtn !== null) {
						rerollBtn.disabled = options?.rerolling === true;
						rerollBtn.textContent = options?.rerolling === true ? '…' : '↻';
					}
					hidePlaceholder();
					layout();
					return true;
				}
				clear();
				rerollCallback = typeof options?.onReroll === 'function' ? options.onReroll : null;
				input = target;
				container = grow;
				try {
					const cs = typeof getComputedStyle === 'function' ? getComputedStyle(target) : null;
					savedMinHeight = target.style?.minHeight ?? '';
					baseMinHeight = cs ? (Number.parseFloat(cs.minHeight) || 0) : 0;
					const growCs = typeof getComputedStyle === 'function' ? getComputedStyle(grow) : null;
					savedPosition = grow.style?.position ?? '';
					positioned = growCs !== null && growCs.position === 'static';
					if (positioned && grow.style) grow.style.position = 'relative';
				} catch {
					positioned = false;
				}

				host = document.createElement('div');
				host.className = 'dsh-pp_layer';
				host.setAttribute?.('data-pp-layer', 'true');
				host.setAttribute?.('aria-hidden', 'true');

				textEl = document.createElement('div');
				textEl.className = 'dsh-pp_text';
				textEl.setAttribute?.('data-pp-text', 'true');
				textNode = typeof document.createTextNode === 'function'
					? document.createTextNode(text)
					: { nodeValue: text };
				if (typeof textEl.appendChild === 'function' && typeof document.createTextNode === 'function') {
					textEl.appendChild(textNode);
				} else {
					textEl.textContent = text;
				}

				const actions = document.createElement('span');
				actions.className = 'dsh-pp_actions';

				const keyEl = document.createElement('span');
				keyEl.className = 'dsh-pp_key';
				keyEl.textContent = options?.tabLabel ?? 'Tab';
				actions.appendChild?.(keyEl);

				if (rerollCallback !== null) {
					rerollBtn = document.createElement('button');
					rerollBtn.type = 'button';
					rerollBtn.className = 'dsh-pp_reroll';
					rerollBtn.tabIndex = -1;
					rerollBtn.disabled = options?.rerolling === true;
					rerollBtn.textContent = options?.rerolling === true ? '…' : '↻';
					if (typeof options?.rerollLabel === 'string') {
						rerollBtn.setAttribute?.('aria-label', options.rerollLabel);
						rerollBtn.title = options.rerollLabel;
					}
					rerollBtn.addEventListener?.('mousedown', (event) => {
						event.preventDefault();
						event.stopPropagation();
					});
					rerollBtn.addEventListener?.('click', (event) => {
						event.preventDefault();
						event.stopPropagation();
						if (typeof rerollCallback === 'function') rerollCallback();
					});
					actions.appendChild?.(rerollBtn);
				}

				textEl.appendChild?.(actions);
				host.appendChild?.(textEl);
				grow.appendChild(host);
				hidePlaceholder();
				layout();
				return true;
			};

			return {
				show,
				layout,
				clear,
				isActive: () => host !== null && host.isConnected !== false,
			};
		}

		/** Codex-style composer prediction controller mounted in `conversation.composer.dock`. */
		function PredictionControl(props) {
			const { sessionId, useInput, inputActions, t } = props;
			const useSessionHook = typeof props.useSession === 'function'
				? props.useSession
				: () => props.session ?? null;
			const useStatusHook = typeof props.useSessionStatus === 'function'
				? props.useSessionStatus
				: () => undefined;
			const sessionSnap = useSessionHook((value) => (value === undefined || value === null
				? null
				: { running: value.running === true, blank: value.blank === true, removed: value.removed === true }));
			const statusRunning = useStatusHook((value) => (value && typeof value.get === 'function'
				? value.get(sessionId)?.running === true
				: false));

			const running = sessionSnap?.running === true || statusRunning === true;
			const blank = sessionSnap?.blank === true;
			const removed = sessionSnap?.removed === true;

			const draft = useInput((state) => (typeof state?.draft === 'string' ? state.draft : ''));
			const attachmentCount = useInput((state) => (Array.isArray(state?.attachmentIds) ? state.attachmentIds.length : 0));
			const occurrenceCount = useInput((state) => (Array.isArray(state?.occurrences) ? state.occurrences.length : 0));
			const claimToken = useInput((state) => state?.claim?.token ?? null);

			const [enabled, setEnabled] = useState(() => store.isEnabled());
			const [entry, setEntry] = useState(() => store.getPrediction(sessionId));
			const [rerolling, setRerolling] = useState(false);
			const [typedMask, setTypedMask] = useState(false);
			const [, bumpTick] = useState(0);

			const anchorRef = useRef(null);
			const layerRef = useRef(null);
			if (layerRef.current === null) layerRef.current = createGhostLayer();
			const ghostLayer = layerRef.current;

			const prevRef = useRef({ sessionId, running });
			const controllerRef = useRef(null);
			const settleTimerRef = useRef(null);
			const pendingTurnRef = useRef(false);
			const composingRef = useRef(false);
			const composingAtRef = useRef(0);
			const lastDraftRef = useRef(draft);

			if (lastDraftRef.current !== draft) {
				lastDraftRef.current = draft;
				if (draft === '' && typedMask) setTypedMask(false);
			}

			const isComposing = () => {
				if (!composingRef.current) return false;
				if (Date.now() - composingAtRef.current < 5000) return true;
				composingRef.current = false;
				return false;
			};

			const cancelPending = useCallback(() => {
				if (settleTimerRef.current !== null) {
					clearTimeout(settleTimerRef.current);
					settleTimerRef.current = null;
				}
				if (controllerRef.current !== null) {
					controllerRef.current.abort();
					controllerRef.current = null;
				}
				setRerolling(false);
			}, []);

			useEffect(() => store.subscribe((next) => {
				setEnabled(next);
				if (!next) {
					cancelPending();
					ghostLayer.clear();
				}
			}), [cancelPending, ghostLayer]);

			useEffect(() => {
				let cancelled = false;
				(async () => {
					try {
						const response = await fetch(`${SETTINGS_PATH}?scope=composer`, { credentials: 'same-origin' });
						if (cancelled || !response.ok) return;
						const body = await response.json();
						if (cancelled || body?.ok !== true) return;
						const on = body.values?.enabled !== false;
						store.setEnabled(on);
						setEnabled(on);
					} catch {
						// Keep existing in-memory state on transient fetch errors.
					}
				})();
				return () => { cancelled = true; };
			}, [sessionId]);

			const storeDraftEmpty = draft === '' && attachmentCount === 0 && occurrenceCount === 0 && claimToken === null;

			const latestRef = useRef(null);
			latestRef.current = {
				sessionId, enabled, running, blank, removed,
				storeDraftEmpty, typedMask, entry, rerolling, inputActions,
			};

			const requestPrediction = useCallback(async (isReroll) => {
				const snap = latestRef.current;
				if (!snap || !snap.enabled || !snap.sessionId || snap.running || snap.blank || snap.removed) return;
				const currentEntry = snap.entry;
				const avoid = isReroll && currentEntry !== null && Array.isArray(currentEntry.candidates)
					? currentEntry.candidates.slice(-5)
					: [];

				cancelPending();
				const controller = new AbortController();
				controllerRef.current = controller;
				if (isReroll) setRerolling(true);

				try {
					const response = await fetch(PREDICT_PATH, {
						method: 'POST',
						credentials: 'same-origin',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({
							sessionId: snap.sessionId,
							...(isReroll ? { reroll: true, avoid } : {}),
						}),
						signal: controller.signal,
					});
					if (controllerRef.current !== controller || controller.signal.aborted) return;
					if (!response.ok) return;
					const body = await response.json();
					if (controllerRef.current !== controller || controller.signal.aborted) return;
					controllerRef.current = null;
					setRerolling(false);

					if (body?.ok !== true) return;
					const suggestion = typeof body.suggestion === 'string' ? body.suggestion.trim() : '';
					if (suggestion.length === 0) {
						if (!isReroll) {
							store.clearPrediction(snap.sessionId);
							setEntry(null);
						}
						return;
					}
					const roundKey = typeof body.roundKey === 'string' ? body.roundKey : '';
					const prevCandidates = isReroll && currentEntry !== null && currentEntry.roundKey === roundKey
						&& Array.isArray(currentEntry.candidates)
						? currentEntry.candidates
						: [];
					const candidates = prevCandidates.includes(suggestion)
						? prevCandidates
						: [...prevCandidates, suggestion];
					const nextEntry = { roundKey, suggestion, candidates, dismissed: false };
					store.setPrediction(snap.sessionId, nextEntry);
					setEntry(nextEntry);
				} catch {
					if (controllerRef.current === controller) {
						controllerRef.current = null;
						setRerolling(false);
					}
				}
			}, [cancelPending]);

			// Trigger prediction after a completed assistant turn (running: true -> false).
			useEffect(() => {
				const prior = prevRef.current;
				prevRef.current = { sessionId, running };
				const switched = prior.sessionId !== sessionId;

				if (switched) {
					cancelPending();
					pendingTurnRef.current = false;
					composingRef.current = false;
					setTypedMask(false);
					ghostLayer.clear();
					setEntry(store.getPrediction(sessionId));
					return;
				}
				if (!enabled || removed || blank) {
					cancelPending();
					pendingTurnRef.current = false;
					ghostLayer.clear();
					return;
				}
				if (running) {
					cancelPending();
					pendingTurnRef.current = false;
					store.clearPrediction(sessionId);
					setEntry(null);
					ghostLayer.clear();
					return;
				}
				if (prior.running && !running) {
					store.clearPrediction(sessionId);
					setEntry(null);
					if (!storeDraftEmpty) {
						pendingTurnRef.current = true;
						return;
					}
					pendingTurnRef.current = false;
					cancelPending();
					settleTimerRef.current = setTimeout(() => {
						settleTimerRef.current = null;
						const cur = latestRef.current;
						if (!cur || cur.sessionId !== sessionId || !cur.enabled || cur.running || cur.blank || cur.removed) return;
						if (!cur.storeDraftEmpty || cur.typedMask || isComposing()) return;
						const ed = findComposerEditor(sessionId, anchorRef.current);
						if (!isEditorDomEmpty(ed)) return;
						requestPrediction(false);
					}, PREDICT_SETTLE_MS);
				}
			}, [sessionId, running, blank, removed, enabled, storeDraftEmpty, cancelPending, ghostLayer, requestPrediction]);

			// If a turn finished while a draft existed and the user later clears it, predict once.
			useEffect(() => {
				if (!pendingTurnRef.current || !enabled || running || blank || removed || !storeDraftEmpty || typedMask) return;
				if (isComposing()) return;
				const ed = findComposerEditor(sessionId, anchorRef.current);
				if (!isEditorDomEmpty(ed)) return;
				pendingTurnRef.current = false;
				requestPrediction(false);
			}, [sessionId, enabled, running, blank, removed, storeDraftEmpty, typedMask, requestPrediction]);

			useEffect(() => () => {
				cancelPending();
				ghostLayer.clear();
			}, [cancelPending, ghostLayer]);

			const editorNow = findComposerEditor(sessionId, anchorRef.current);
			const active = enabled
				&& !running
				&& !blank
				&& !removed
				&& storeDraftEmpty
				&& !typedMask
				&& !isComposing()
				&& entry !== null
				&& entry.dismissed !== true
				&& typeof entry.suggestion === 'string'
				&& entry.suggestion.length > 0
				&& isEditorDomEmpty(editorNow);

			const dismissPrediction = useCallback(() => {
				cancelPending();
				ghostLayer.clear();
				const cur = latestRef.current;
				if (cur?.entry !== null && cur?.entry !== undefined && cur.sessionId) {
					const next = { ...cur.entry, dismissed: true };
					store.setPrediction(cur.sessionId, next);
					setEntry(next);
				}
			}, [cancelPending, ghostLayer]);

			const acceptPrediction = useCallback(() => {
				const cur = latestRef.current;
				if (!cur || !cur.entry || cur.entry.dismissed || !cur.entry.suggestion) return false;
				const actions = cur.inputActions;
				const text = String(cur.entry.suggestion ?? '').replace(/[\uE100-\uE11D\uFFFC]/gu, '').trim();
				if (text.length === 0) return false;
				let accepted = false;
				if (typeof actions?.insertText === 'function') {
					const insertion = typeof actions.captureInsertion === 'function' ? actions.captureInsertion() : undefined;
					accepted = actions.insertText(text, insertion) === true;
				}
				if (!accepted && typeof actions?.setDraft === 'function') {
					actions.setDraft(text);
					accepted = true;
				}
				if (!accepted) return false;
				dismissPrediction();
				const ed = findComposerEditor(cur.sessionId, anchorRef.current);
				try { ed?.focus?.(); } catch {}
				return true;
			}, [dismissPrediction]);

			const rerollPrediction = useCallback(() => {
				const cur = latestRef.current;
				if (!cur || cur.rerolling || !cur.enabled || cur.running) return;
				requestPrediction(true);
			}, [requestPrediction]);

			useEffect(() => {
				if (!active) {
					ghostLayer.clear();
					return undefined;
				}
				const target = findComposerEditor(sessionId, anchorRef.current);
				if (target === null) return undefined;
				const renderOptions = {
					tabLabel: t('predict.tab'),
					rerollLabel: t('predict.reroll'),
					rerolling,
					onReroll: rerollPrediction,
				};
				ghostLayer.show(target, entry.suggestion, renderOptions);

				let frame = null;
				const sync = () => {
					if (frame !== null) return;
					const scheduleFn = typeof requestAnimationFrame === 'function'
						? requestAnimationFrame
						: (fn) => setTimeout(fn, 16);
					frame = scheduleFn(() => {
						frame = null;
						const ed = findComposerEditor(sessionId, anchorRef.current);
						if (ed === null || !isEditorDomEmpty(ed) || isComposing()) {
							ghostLayer.clear();
							return;
						}
						ghostLayer.show(ed, entry.suggestion, renderOptions);
					});
				};
				let ro = null;
				if (typeof ResizeObserver === 'function') {
					ro = new ResizeObserver(sync);
					try {
						ro.observe(target);
						if (target.parentElement) ro.observe(target.parentElement);
					} catch {}
				}
				if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
					window.addEventListener('resize', sync);
				}
				return () => {
					if (frame !== null) {
						if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
						else clearTimeout(frame);
					}
					ro?.disconnect();
					if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
						window.removeEventListener('resize', sync);
					}
					ghostLayer.clear();
				};
			}, [active, entry?.suggestion, rerolling, sessionId, t, ghostLayer, rerollPrediction]);

			useEffect(() => {
				if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
				const inEditor = (node) => {
					const ed = findComposerEditor(sessionId, anchorRef.current);
					return ed !== null && node !== null && (node === ed || (typeof ed.contains === 'function' && ed.contains(node)));
				};
				const onCompositionStart = (event) => {
					if (!inEditor(event.target)) return;
					composingRef.current = true;
					composingAtRef.current = Date.now();
					ghostLayer.clear();
					bumpTick((v) => v + 1);
				};
				const onCompositionEnd = (event) => {
					if (!composingRef.current && !inEditor(event.target)) return;
					composingRef.current = false;
					const ed = findComposerEditor(sessionId, anchorRef.current);
					if (isEditorDomEmpty(ed)) setTypedMask(false);
					bumpTick((v) => v + 1);
				};
				const onEdit = (event) => {
					if (!inEditor(event.target)) return;
					const ed = findComposerEditor(sessionId, anchorRef.current);
					if (event.type === 'input') {
						const empty = isEditorDomEmpty(ed);
						setTypedMask(!empty);
						if (!empty) ghostLayer.clear();
						bumpTick((v) => v + 1);
						return;
					}
					setTypedMask(true);
					ghostLayer.clear();
				};
				const onKeyDown = (event) => {
					if (!event || event.defaultPrevented) return;
					if (isComposing() || event.isComposing || event.keyCode === 229) return;
					if (!active) return;
					if (hasOpenComposerPopup()) return;
					const ed = findComposerEditor(sessionId, anchorRef.current);
					if (!isEventInComposer(ed, sessionId, event)) return;
					if (!isEditorDomEmpty(ed)) return;

					if (event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
						if (acceptPrediction()) {
							event.preventDefault();
							if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
							else event.stopPropagation();
						}
						return;
					}
					if (event.key === 'Escape' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
						event.preventDefault();
						event.stopPropagation();
						dismissPrediction();
						return;
					}
					if (event.key === 'ArrowDown' && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
						event.preventDefault();
						event.stopPropagation();
						rerollPrediction();
					}
				};

				window.addEventListener('compositionstart', onCompositionStart, true);
				window.addEventListener('compositionend', onCompositionEnd, true);
				window.addEventListener('beforeinput', onEdit, true);
				window.addEventListener('input', onEdit, true);
				window.addEventListener('paste', onEdit, true);
				window.addEventListener('drop', onEdit, true);
				window.addEventListener('keydown', onKeyDown, true);
				return () => {
					window.removeEventListener('compositionstart', onCompositionStart, true);
					window.removeEventListener('compositionend', onCompositionEnd, true);
					window.removeEventListener('beforeinput', onEdit, true);
					window.removeEventListener('input', onEdit, true);
					window.removeEventListener('paste', onEdit, true);
					window.removeEventListener('drop', onEdit, true);
					window.removeEventListener('keydown', onKeyDown, true);
				};
			}, [active, sessionId, ghostLayer, acceptPrediction, dismissPrediction, rerollPrediction]);

			return h(
				'span',
				{ ref: anchorRef, className: 'dsh-pp_sr', 'data-pp-anchor': 'true' },
				active
					? h('span', { role: 'status', 'aria-live': 'polite', 'data-pp-active': 'true' }, `${entry.suggestion} (${t('predict.hint')})`)
					: null,
			);
		}

		/** Native-styled Settings page for `Settings -> Prompt Predictor`. */
		function SettingsSection({ t, getCatalog }) {
			const [values, setValues] = useState(null);
			const [about, setAbout] = useState(null);
			const [catalog, setCatalog] = useState({ status: 'loading', groups: [] });
			const [saving, setSaving] = useState(null);
			const [error, setError] = useState(null);
			const [errorRow, setErrorRow] = useState(null);

			useEffect(() => {
				(async () => {
					try {
						const loadCatalog = typeof getCatalog === 'function' ? getCatalog() : getCatalog;
						if (typeof loadCatalog !== 'function') throw new Error('no catalog face');
						const response = await loadCatalog();
						if (response?.ok !== true) throw new Error(response?.error?.message ?? 'catalog unavailable');
						const groups = (response.value?.groups ?? []).map((group) => ({
							id: group.id,
							label: group.name ?? group.label ?? group.id,
							models: (group.models ?? []).map((model) => ({ id: model.id, name: model.name ?? model.id })),
						}));
						setCatalog({ status: 'ready', groups });
					} catch {
						setCatalog({ status: 'error', groups: [] });
					}
				})();
			}, []);

			useEffect(() => {
				let cancelled = false;
				(async () => {
					try {
						const response = await fetch(SETTINGS_PATH, { credentials: 'same-origin' });
						const body = await response.json();
						if (cancelled) return;
						if (body?.ok === true && body.values) {
							setValues(body.values);
							setAbout(body.about ?? null);
							store.setEnabled(body.values.enabled !== false);
						} else {
							setError(body?.message ?? t('settings.loadError'));
						}
					} catch {
						if (!cancelled) setError(t('settings.loadError'));
					}
				})();
				return () => { cancelled = true; };
			}, [t]);

			const save = async (patch, rowKey) => {
				setSaving(rowKey);
				setError(null);
				setErrorRow(null);
				try {
					const response = await fetch(SETTINGS_PATH, {
						method: 'POST',
						credentials: 'same-origin',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify(patch),
					});
					const body = await response.json();
					if (body?.ok === true && body.values) {
						setValues(body.values);
						return true;
					}
					setError(body?.message ?? t('settings.saveError'));
					setErrorRow(rowKey);
					return false;
				} catch {
					setError(t('settings.saveError'));
					setErrorRow(rowKey);
					return false;
				} finally {
					setSaving(null);
				}
			};

			if (values === null) {
				return h(
					'div',
					{ className: 'dsh-pp-settings' },
					error !== null
						? h('p', { className: 'dsh-pp-error', role: 'alert' }, error)
						: h('p', { className: 'dsh-pp-intro' }, t('settings.loading')),
				);
			}

			const toggle = (id, checked, onChange) =>
				h('button', {
					type: 'button',
					className: 'dsh-pp-switch',
					role: 'switch',
					'aria-checked': checked ? 'true' : 'false',
					'aria-label': id,
					'data-on': checked ? 'true' : 'false',
					disabled: saving === id,
					onClick: () => onChange(!checked),
				});

			const row = (key, title, hint, control, extra) =>
				h('div', { key, className: 'dsh-pp-row' },
					h('div', { className: 'dsh-pp-copy' },
						h('span', { className: 'dsh-pp-title' }, title),
						h('p', { className: 'dsh-pp-hint' }, hint),
					),
					h('div', { className: 'dsh-pp-control' }, control),
					extra ? h('div', { className: 'dsh-pp-extra' }, extra) : null,
					error !== null && errorRow === key ? h('p', { className: 'dsh-pp-error', role: 'alert' }, error) : null,
				);

			return h(
				'div',
				{ className: 'dsh-pp-settings' },
				h('div', { className: 'dsh-pp-head' },
					h('p', { className: 'dsh-pp-intro' },
						about?.url
							? h('a', {
								className: 'dsh-pp-link',
								href: about.url,
								target: '_blank',
								rel: 'noopener noreferrer',
							}, t('settings.intro'))
							: t('settings.intro'),
					),
					about?.version
						? (about?.url
							? h('a', {
								className: 'dsh-pp-version',
								href: about.url,
								target: '_blank',
								rel: 'noopener noreferrer',
							}, `v${about.version}`)
							: h('span', { className: 'dsh-pp-version' }, `v${about.version}`))
						: null,
				),

				row(
					'enabled',
					t('settings.enabled.title'),
					values.enabled !== false ? t('settings.enabled.on') : t('settings.enabled.off'),
					toggle('settings.enabled', values.enabled !== false, async (next) => {
						const saved = await save({ enabled: next }, 'enabled');
						if (saved === true) store.setEnabled(next);
					}),
				),

				row(
					'model',
					t('settings.model.title'),
					values.useCustomModel === true ? t('settings.model.on') : t('settings.model.off'),
					toggle('settings.useCustomModel', values.useCustomModel === true, (next) =>
						save({ useCustomModel: next }, 'model'),
					),
					h('select', {
						className: 'dsh-pp-select',
						value: (values.predictModel ?? '') === '' ? '' : `${values.predictProvider ?? ''}\u0000${values.predictModel ?? ''}`,
						disabled: saving === 'model' || values.useCustomModel !== true,
						'aria-label': t('settings.model.title'),
						onChange: (event) => {
							const raw = event.target.value;
							if (raw === '') {
								save({ predictProvider: '', predictModel: '' }, 'model');
								return;
							}
							const [provider, model] = raw.split('\u0000');
							save({ predictProvider: provider, predictModel: model }, 'model');
						},
					},
						h('option', { value: '' }, catalog.status === 'loading'
							? t('settings.model.loading')
							: catalog.status === 'error'
								? t('settings.model.loadError')
								: t('settings.model.placeholder')),
						...catalog.groups.flatMap((group) =>
							group.models.length === 0
								? []
								: [h('optgroup', { key: group.id, label: group.label },
									...group.models.map((model) =>
										h('option', { key: `${group.id}/${model.id}`, value: `${group.id}\u0000${model.id}` }, model.name),
									),
								)],
						),
					),
				),

				h('div', { className: 'dsh-pp-keys' },
					h('span', { className: 'dsh-pp-keyItem' }, h('kbd', { className: 'dsh-pp-kbd' }, 'Tab'), t('settings.keys.tab')),
					h('span', { className: 'dsh-pp-keyItem' }, h('kbd', { className: 'dsh-pp-kbd' }, 'Esc'), t('settings.keys.esc')),
					h('span', { className: 'dsh-pp-keyItem' }, h('kbd', { className: 'dsh-pp-kbd' }, 'Alt+↓ / ↻'), t('settings.keys.reroll')),
				),

				error !== null && errorRow === null ? h('p', { className: 'dsh-pp-error', role: 'alert' }, error) : null,
			);
		}

		function installStyles() {
			if (typeof document === 'undefined' || !document.head) return undefined;
			const tag = document.createElement('style');
			tag.dataset.promptPredictor = '1';
			tag.textContent = CSS;
			document.head.append(tag);
			return () => tag.remove();
		}

		return {
			name: 'dsh-prompt-predictor',
			inject: ['slots', 'locale', 'remote', 'remote.session'],
			apply(ctx) {
				let liveModels;
				ctx.inject(['remote.models'], (scope) => {
					liveModels = scope.remote?.models ?? null;
					return () => { liveModels = null; };
				});

				ctx.effect(installStyles, 'dsh-prompt-predictor: styles');
				ctx.effect(
					() =>
						ctx.locale.register(NS, {
							zh: {
								'nav': '提示词预测',
								'predict.tab': 'Tab',
								'predict.hint': '按 Tab 填入草稿，Esc 忽略，Alt+↓ 换一条',
								'predict.reroll': '换一条预测（Alt+↓）',
								'settings.intro': 'Codex 风格输入提示词预测 · GitHub ↗',
								'settings.loading': '正在读取设置…',
								'settings.loadError': '读取设置失败，请刷新重试。',
								'settings.saveError': '保存设置失败，请稍后重试。',
								'settings.enabled.title': '显示输入预测',
								'settings.enabled.on': '开启：助手回复结束后在空输入框原位以灰字预测下一条提示词。跟随会话模型时复用当前会话完整投影前缀（含历史工具输出与已有图片/文件块），争取 Prompt Cache 命中（是否命中取决于服务商）；固定独立模型或回退时只发裁剪后的最近文字与工具名称（最多 12 条 / 4000 token，不读图片与附件）。按 Tab 填入草稿不发送，Esc 忽略，↻ / Alt+↓ 换一条。每次回复通常多一次预测调用，回退、重试或换一条可能多次。',
								'settings.enabled.off': '关闭：不自动预测下一条提示词，不读取历史消息，不发起额外模型请求。',
								'settings.model.title': '用哪个模型预测',
								'settings.model.off': '关闭（推荐）：跟随当前对话的模型，复用完整投影前缀（争取 Prompt Cache 命中，取决于服务商），准确度最高。',
								'settings.model.on': '开启：固定用下面选定的独立模型生成预测（只发送裁剪后的文字与工具名称，跨模型无法共享主会话前缀/缓存）。',
								'settings.model.loading': '正在加载模型列表…',
								'settings.model.loadError': '无法读取模型列表',
								'settings.model.placeholder': '请选择预测模型',
								'settings.keys.tab': '填入可编辑草稿（不发送）',
								'settings.keys.esc': '忽略本回合预测',
								'settings.keys.reroll': '换一条候选建议',
							},
							en: {
								'nav': 'Prompt Predictor',
								'predict.tab': 'Tab',
								'predict.hint': 'Press Tab to insert draft, Esc to dismiss, Alt+↓ for another',
								'predict.reroll': 'Try another prediction (Alt+↓)',
								'settings.intro': 'Codex-style inline composer prompt predictions · GitHub ↗',
								'settings.loading': 'Loading settings…',
								'settings.loadError': 'Could not load settings. Refresh and try again.',
								'settings.saveError': 'Could not save settings. Try again.',
								'settings.enabled.title': 'Show prompt predictions',
								'settings.enabled.on': 'On: after each assistant reply, ghosts your predicted next prompt in the empty composer. Following the session model reuses the current session\'s full projected prefix (including earlier tool outputs and existing image/file blocks), aiming for Prompt Cache hits (whether one hits depends on the provider); pinning a separate model or falling back sends only trimmed recent text and tool names (up to 12 messages / 4,000 tokens; no images, attachments, tool arguments, or tool outputs; those budgets apply to standalone mode only). Press Tab to insert without sending, Esc to dismiss, or ↻ / Alt+↓ for another. Usually one extra model call per reply; fallback, retries, or reroll may make more.',
								'settings.enabled.off': 'Off: no automatic predictions, no history reads, and no extra model calls.',
								'settings.model.title': 'Which model predicts',
								'settings.model.off': 'Off (recommended): follows the current session model and reuses the full projected prefix (Prompt Cache hits depend on the provider) for highest accuracy.',
								'settings.model.on': 'On: always uses the selected model with trimmed text and tool names only (cannot share the parent session prefix/cache).',
								'settings.model.loading': 'Loading models…',
								'settings.model.loadError': 'Could not load models',
								'settings.model.placeholder': 'Select a prediction model',
								'settings.keys.tab': 'Insert editable draft (never sends)',
								'settings.keys.esc': 'Dismiss for this turn',
								'settings.keys.reroll': 'Request another candidate',
							},
						}),
					'dsh-prompt-predictor: dictionaries',
				);

				ctx.slots.inject('conversation.composer.dock', () =>
					ctx.slots.register({ name: 'conversation.composer.dock', id: 'prompt-predictor', order: 20, locale: NS }, PredictionControl),
				);

				const t = ctx.locale.bind(NS);
				const getCatalog = () => {
					const models = liveModels ?? (() => {
						try { return ctx.remote.models; } catch { return undefined; }
					})();
					if (models && typeof models.catalog === 'function') return () => models.catalog();
					try {
						const session = ctx.remote.session;
						if (session && typeof session.modelCatalog === 'function') return () => session.modelCatalog();
					} catch {}
					return null;
				};
				const Section = (props) => h(SettingsSection, { ...props, t, getCatalog });
				ctx.slots.inject('settings.section', () =>
					ctx.slots.register(
						{ name: 'settings.section', id: 'prompt-predictor', order: 55, label: () => t('nav'), locale: NS },
						Section,
					),
				);
			},
		};
	},
});
