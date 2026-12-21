import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientSource = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8');

let passed = 0;
async function test(label, fn) {
	try {
		await fn();
		passed += 1;
		console.log(`PASS ${label}`);
	} catch (error) {
		console.error(`FAIL ${label}`);
		console.error(error);
		process.exitCode = 1;
	}
}

/** Tiny deterministic React hook harness for exercising client components in Node. */
function createMiniReact() {
	let currentInstance = null;
	const createElement = (type, props, ...children) => ({
		type,
		props: { ...(props ?? {}), children: children.flat().filter((c) => c !== null && c !== undefined && c !== false) },
	});

	const useState = (init) => {
		const inst = currentInstance;
		const idx = inst.cursor++;
		if (!(idx in inst.hooks)) {
			inst.hooks[idx] = typeof init === 'function' ? init() : init;
		}
		const setState = (next) => {
			const prev = inst.hooks[idx];
			const val = typeof next === 'function' ? next(prev) : next;
			if (!Object.is(prev, val)) {
				inst.hooks[idx] = val;
				inst.render();
			}
		};
		return [inst.hooks[idx], setState];
	};

	const useRef = (init) => {
		const inst = currentInstance;
		const idx = inst.cursor++;
		if (!(idx in inst.hooks)) inst.hooks[idx] = { current: init };
		return inst.hooks[idx];
	};

	const depsChanged = (prev, next) => {
		if (!prev || !next || prev.length !== next.length) return true;
		for (let i = 0; i < prev.length; i += 1) {
			if (!Object.is(prev[i], next[i])) return true;
		}
		return false;
	};

	const useCallback = (fn, deps) => {
		const inst = currentInstance;
		const idx = inst.cursor++;
		const prev = inst.hooks[idx];
		if (!prev || depsChanged(prev.deps, deps)) {
			inst.hooks[idx] = { fn, deps };
		}
		return inst.hooks[idx].fn;
	};

	const useEffect = (fn, deps) => {
		const inst = currentInstance;
		const idx = inst.cursor++;
		const prev = inst.hooks[idx];
		if (!prev || depsChanged(prev.deps, deps)) {
			inst.pendingEffects.push({ idx, fn, deps, cleanup: prev?.cleanup });
		}
	};

	const mount = (Component, initialProps) => {
		let props = initialProps;
		let tree = null;
		const inst = {
			hooks: [],
			cursor: 0,
			pendingEffects: [],
			render() {
				const prev = currentInstance;
				currentInstance = inst;
				inst.cursor = 0;
				inst.pendingEffects = [];
				try {
					let out = Component(props);
					while (out && typeof out.type === 'function') out = out.type(out.props);
					tree = out;
				} finally {
					currentInstance = prev;
				}
				const effects = inst.pendingEffects;
				inst.pendingEffects = [];
				for (const eff of effects) {
					if (typeof eff.cleanup === 'function') eff.cleanup();
					const cleanup = eff.fn();
					inst.hooks[eff.idx] = { deps: eff.deps, cleanup };
				}
				return tree;
			},
		};
		inst.render();
		return {
			get tree() { return tree; },
			update(nextProps) {
				props = { ...props, ...nextProps };
				inst.render();
			},
			unmount() {
				for (const hook of inst.hooks) {
					if (hook && typeof hook.cleanup === 'function') hook.cleanup();
				}
			},
		};
	};

	return { React: { createElement, useState, useRef, useCallback, useEffect }, mount };
}

function makeNode(tag, attrs = {}) {
	const node = {
		tagName: tag.toUpperCase(),
		attrs: { ...attrs },
		children: [],
		parentElement: null,
		style: {},
		dataset: {},
		listeners: new Map(),
		isConnected: true,
		className: '',
		textContent: '',
		getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
		setAttribute(k, v) { this.attrs[k] = String(v); },
		removeAttribute(k) { delete this.attrs[k]; },
		appendChild(child) {
			child.parentElement = this;
			child.isConnected = true;
			this.children.push(child);
			return child;
		},
		append(...nodes) {
			for (const n of nodes) this.appendChild(n);
		},
		remove() {
			if (this.parentElement) {
				this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
			}
			this.isConnected = false;
		},
		contains(other) {
			let cur = other;
			while (cur) {
				if (cur === this) return true;
				cur = cur.parentElement;
			}
			return false;
		},
		closest(selector) {
			let cur = this;
			while (cur) {
				if (matchesSelector(cur, selector)) return cur;
				cur = cur.parentElement;
			}
			return null;
		},
		querySelector(selector) {
			for (const child of this.children ?? []) {
				if (matchesSelector(child, selector)) return child;
				if (typeof child.querySelector === 'function') {
					const deep = child.querySelector(selector);
					if (deep) return deep;
				}
			}
			return null;
		},
		querySelectorAll(selector) {
			const out = [];
			const walk = (n) => {
				for (const child of n.children ?? []) {
					if (matchesSelector(child, selector)) out.push(child);
					walk(child);
				}
			};
			walk(this);
			return out;
		},
		addEventListener(type, fn) {
			if (!this.listeners.has(type)) this.listeners.set(type, new Set());
			this.listeners.get(type).add(fn);
		},
		removeEventListener(type, fn) {
			this.listeners.get(type)?.delete(fn);
		},
		dispatch(type, event) {
			for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
		},
		focus() {},
	};
	return node;
}

function matchesSelector(node, selector) {
	if (!node || typeof node.getAttribute !== 'function') return false;
	if (selector.includes(',')) return selector.split(',').some((part) => matchesSelector(node, part.trim()));
	if (selector.includes(' ')) {
		const [anc, desc] = selector.split(/\s+/u);
		return matchesSelector(node, desc) && node.parentElement?.closest(anc) !== null;
	}
	const attrMatch = /^\[([^=\]]+)(?:="([^"]*)")?\]$/u.exec(selector);
	if (attrMatch) {
		const val = node.getAttribute(attrMatch[1]);
		return attrMatch[2] === undefined ? val !== null : val === attrMatch[2];
	}
	if (selector.startsWith('.')) return node.className.split(/\s+/u).includes(selector.slice(1));
	return node.tagName.toLowerCase() === selector.toLowerCase();
}

function loadClientPlugin({ fetchImpl, catalogResponse }) {
	const { React, mount } = createMiniReact();
	const windowListeners = new Map();
	const body = makeNode('body');
	const head = makeNode('head');
	const root = makeNode('html');
	root.appendChild(head);
	root.appendChild(body);

	const sessionEl = makeNode('div', { 'data-conversation-session': 's1' });
	const cardEl = makeNode('div', { 'data-composer-card': 'true' });
	const growEl = makeNode('div');
	const editorEl = makeNode('div', { 'data-composer-input': 'true' });
	editorEl.isContentEditable = true;
	const placeholderEl = makeNode('div', { 'data-composer-placeholder': 'true' });
	const toolbarBtn = makeNode('button');
	growEl.appendChild(editorEl);
	growEl.appendChild(placeholderEl);
	cardEl.appendChild(growEl);
	cardEl.appendChild(toolbarBtn);
	sessionEl.appendChild(cardEl);
	body.appendChild(sessionEl);

	const otherSession = makeNode('div', { 'data-conversation-session': 's2' });
	const otherBody = makeNode('div');
	otherSession.appendChild(otherBody);
	body.appendChild(otherSession);

	const doc = {
		head,
		body,
		activeElement: editorEl,
		createElement: (tag) => makeNode(tag),
		createTextNode: (text) => ({ nodeValue: text, remove() {} }),
		querySelector: (sel) => root.querySelector(sel),
		querySelectorAll: (sel) => root.querySelectorAll(sel),
	};

	const win = {
		addEventListener(type, fn) {
			if (!windowListeners.has(type)) windowListeners.set(type, new Set());
			windowListeners.get(type).add(fn);
		},
		removeEventListener(type, fn) {
			windowListeners.get(type)?.delete(fn);
		},
		dispatch(type, event) {
			for (const fn of [...(windowListeners.get(type) ?? [])]) fn(event);
		},
		__ModuleLoader__: {
			loaded: null,
			load(mod) { this.loaded = mod; },
		},
	};

	const sandbox = {
		window: win,
		document: doc,
		fetch: fetchImpl,
		AbortController,
		setTimeout,
		clearTimeout,
		console,
		CSS: { escape: (s) => s },
		getComputedStyle: () => ({
			paddingLeft: '12px', paddingRight: '12px', paddingTop: '4px', paddingBottom: '4px',
			borderLeftWidth: '0px', borderTopWidth: '0px', borderBottomWidth: '0px',
			fontFamily: 'sans-serif', fontSize: '14px', fontWeight: '400', fontStyle: 'normal',
			lineHeight: '22px', letterSpacing: 'normal', textAlign: 'start', direction: 'ltr',
			minHeight: '36px', position: 'relative', boxSizing: 'border-box',
		}),
	};

	vm.runInNewContext(clientSource, sandbox, { filename: 'client.js' });
	const plugin = win.__ModuleLoader__.loaded.factory((id) => {
		if (id === 'react') return React;
		throw new Error(`unexpected require: ${id}`);
	});

	const slots = new Map();
	const dicts = {};
	const ctx = {
		effect(fn) { fn(); },
		inject(deps, cb) {
			if (deps.includes('remote.models')) {
				cb({ remote: { models: { catalog: async () => catalogResponse } } });
			}
		},
		locale: {
			register(ns, map) { dicts[ns] = map; return () => {}; },
			bind(ns) { return (key) => dicts[ns]?.zh?.[key] ?? key; },
		},
		slots: {
			inject(_name, cb) { cb(); },
			register(meta, Component) { slots.set(meta.name, { meta, Component }); return () => slots.delete(meta.name); },
		},
		remote: {
			models: { catalog: async () => catalogResponse },
			session: { modelCatalog: async () => catalogResponse },
		},
	};

	plugin.apply(ctx);
	const t = ctx.locale.bind('prompt-predictor');

	return {
		plugin,
		slots,
		t,
		mount,
		win,
		doc,
		dom: { body, head, sessionEl, cardEl, growEl, editorEl, placeholderEl, toolbarBtn, otherBody },
	};
}

function findNodes(tree, predicate, out = []) {
	if (!tree || typeof tree !== 'object') return out;
	if (predicate(tree)) out.push(tree);
	const children = tree.props?.children;
	if (Array.isArray(children)) {
		for (const c of children) findNodes(c, predicate, out);
	}
	return out;
}

const flush = (ms = 240) => new Promise((resolve) => setTimeout(resolve, ms));

await test('registers conversation.composer.dock and settings.section cleanly', () => {
	const env = loadClientPlugin({ fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, values: { enabled: true } }) }) });
	assert.equal(env.plugin.name, 'dsh-prompt-predictor');
	assert.ok(env.slots.has('conversation.composer.dock'));
	assert.ok(env.slots.has('settings.section'));
	assert.equal(env.slots.has('conversation.input.right'), false);
});

await test('renders ghost overlay after assistant reply, accepts via Tab without sending, dismisses on Esc', async () => {
	const requests = [];
	const inserted = [];
	const env = loadClientPlugin({
		fetchImpl: async (url, opts) => {
			requests.push({ url, opts });
			if (String(url).includes('/settings')) {
				return { ok: true, json: async () => ({ ok: true, values: { enabled: true } }) };
			}
			const body = JSON.parse(opts.body);
			return {
				ok: true,
				json: async () => ({
					ok: true,
					roundKey: 'r1',
					mode: 'fork-prefix',
					usage: { inputTokens: 4200, cacheReadTokens: 3900, outputTokens: 12 },
					suggestion: body.reroll ? '把测试覆盖率也补上' : '现在运行 npm test 验证一下',
				}),
			};
		},
	});

	let running = true;
	let draft = '';
	const Comp = env.slots.get('conversation.composer.dock').Component;
	const mounted = env.mount(Comp, {
		sessionId: 's1',
		t: env.t,
		useSession: (sel) => sel({ running, blank: false, removed: false }),
		useInput: (sel) => sel({ draft, attachmentIds: [], occurrences: [], claim: null }),
		inputActions: { insertText: (text) => { inserted.push(text); draft = text; return true; } },
	});

	running = false;
	mounted.update({});
	await flush(250);

	const predictReqs = requests.filter((r) => r.url === '/api/prompt-predict');
	assert.equal(predictReqs.length, 1);
	assert.equal(env.dom.placeholderEl.getAttribute('data-pp-hidden'), 'true');
	assert.ok(env.dom.growEl.querySelector('[data-pp-layer="true"]'));

	// Typing hides ghost; clearing restores from cache with 0 extra requests.
	draft = 'x';
	env.dom.editorEl.textContent = 'x';
	mounted.update({});
	assert.equal(env.dom.growEl.querySelector('[data-pp-layer="true"]'), null);

	draft = '';
	env.dom.editorEl.textContent = '';
	mounted.update({});
	assert.ok(env.dom.growEl.querySelector('[data-pp-layer="true"]'));
	assert.equal(requests.filter((r) => r.url === '/api/prompt-predict').length, 1);

	// Reroll via Alt+ArrowDown fetches a new suggestion.
	let prevented = false;
	env.win.dispatch('keydown', {
		key: 'ArrowDown', altKey: true, shiftKey: false, ctrlKey: false, metaKey: false,
		target: env.dom.editorEl, preventDefault() { prevented = true; }, stopPropagation() {},
	});
	assert.equal(prevented, true);
	await flush(40);
	assert.equal(requests.filter((r) => r.url === '/api/prompt-predict').length, 2);

	// Tab inserts editable draft without sending.
	let tabPrevented = false;
	env.win.dispatch('keydown', {
		key: 'Tab', altKey: false, shiftKey: false, ctrlKey: false, metaKey: false,
		target: env.dom.editorEl, preventDefault() { tabPrevented = true; }, stopPropagation() {},
	});
	assert.equal(tabPrevented, true);
	assert.deepEqual(inserted, ['把测试覆盖率也补上']);
	assert.equal(env.dom.placeholderEl.getAttribute('data-pp-hidden'), null);
	mounted.unmount();
});

await test('strict focus isolation ignores Tab/Esc on document.body, other session, and toolbar buttons', async () => {
	const inserted = [];
	const env = loadClientPlugin({
		fetchImpl: async (url) => {
			if (String(url).includes('/settings')) {
				return { ok: true, json: async () => ({ ok: true, values: { enabled: true } }) };
			}
			return { ok: true, json: async () => ({ ok: true, roundKey: 'r2', suggestion: '提交当前改动' }) };
		},
	});

	let running = true;
	const Comp = env.slots.get('conversation.composer.dock').Component;
	const mounted = env.mount(Comp, {
		sessionId: 's1',
		t: env.t,
		useSession: (sel) => sel({ running, blank: false, removed: false }),
		useInput: (sel) => sel({ draft: '', attachmentIds: [], occurrences: [], claim: null }),
		inputActions: { insertText: (text) => { inserted.push(text); return true; } },
	});

	running = false;
	mounted.update({});
	await flush(250);
	assert.ok(env.dom.growEl.querySelector('[data-pp-layer="true"]'));

	for (const outsideTarget of [env.dom.body, env.dom.otherBody, env.dom.toolbarBtn]) {
		env.doc.activeElement = outsideTarget;
		let prevented = false;
		env.win.dispatch('keydown', {
			key: 'Tab', altKey: false, shiftKey: false, ctrlKey: false, metaKey: false,
			target: outsideTarget, preventDefault() { prevented = true; }, stopPropagation() {},
		});
		assert.equal(prevented, false, 'Tab outside composer must not be intercepted');
		env.win.dispatch('keydown', {
			key: 'Escape', altKey: false, shiftKey: false, ctrlKey: false, metaKey: false,
			target: outsideTarget, preventDefault() { prevented = true; }, stopPropagation() {},
		});
		assert.equal(prevented, false, 'Escape outside composer must not be intercepted');
	}
	assert.equal(inserted.length, 0);
	assert.ok(env.dom.growEl.querySelector('[data-pp-layer="true"]'));

	// Focus inside composer card non-interactive area still allows Escape dismiss.
	env.doc.activeElement = env.dom.cardEl;
	let escPrevented = false;
	env.win.dispatch('keydown', {
		key: 'Escape', altKey: false, shiftKey: false, ctrlKey: false, metaKey: false,
		target: env.dom.cardEl, preventDefault() { escPrevented = true; }, stopPropagation() {},
	});
	assert.equal(escPrevented, true);
	assert.equal(env.dom.growEl.querySelector('[data-pp-layer="true"]'), null);
	mounted.unmount();
});

await test('disabled setting sends 0 predict requests and SettingsSection toggles & model select persist', async () => {
	const requests = [];
	const serverValues = { enabled: false, useCustomModel: false, predictProvider: '', predictModel: '' };
	const env = loadClientPlugin({
		catalogResponse: {
			ok: true,
			value: { groups: [{ id: 'deepseek-official', name: 'DeepSeek', models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }] }] },
		},
		fetchImpl: async (url, opts) => {
			requests.push({ url, opts });
			if (String(url).includes('/settings')) {
				if (opts?.method === 'POST') {
					Object.assign(serverValues, JSON.parse(opts.body));
				}
				return { ok: true, json: async () => ({ ok: true, values: { ...serverValues }, about: { version: '1.0.0', url: 'https://github.com/chenjiangzi/dsh-prompt-predictor' } }) };
			}
			return { ok: true, json: async () => ({ ok: true, roundKey: 'r3', suggestion: 'should not fire' }) };
		},
	});

	let running = true;
	const DockComp = env.slots.get('conversation.composer.dock').Component;
	const dock = env.mount(DockComp, {
		sessionId: 's1',
		t: env.t,
		useSession: (sel) => sel({ running, blank: false, removed: false }),
		useInput: (sel) => sel({ draft: '', attachmentIds: [], occurrences: [], claim: null }),
		inputActions: { insertText: () => true },
	});
	await flush(30);
	running = false;
	dock.update({});
	await flush(250);
	assert.equal(requests.filter((r) => r.url === '/api/prompt-predict').length, 0);

	const SettingsComp = env.slots.get('settings.section').Component;
	const settings = env.mount(SettingsComp, {});
	await flush(30);
	const switches = findNodes(settings.tree, (n) => n.props?.role === 'switch');
	assert.equal(switches.length, 2);
	assert.equal(switches[0].props['aria-checked'], 'false');
	assert.equal(switches[1].props['aria-checked'], 'false');

	// Turn enabled ON and useCustomModel ON, then pick deepseek-flash.
	await switches[0].props.onClick();
	await flush(20);
	assert.equal(serverValues.enabled, true);

	const switches2 = findNodes(settings.tree, (n) => n.props?.role === 'switch');
	await switches2[1].props.onClick();
	await flush(20);
	assert.equal(serverValues.useCustomModel, true);

	const select = findNodes(settings.tree, (n) => n.type === 'select')[0];
	assert.equal(select.props.disabled, false);
	await select.props.onChange({ target: { value: 'deepseek-official\u0000deepseek-flash' } });
	await flush(20);
	assert.equal(serverValues.predictProvider, 'deepseek-official');
	assert.equal(serverValues.predictModel, 'deepseek-flash');

	dock.unmount();
	settings.unmount();
});

console.log(`SUMMARY client: ${passed} PASS`);
