import assert from 'node:assert/strict';
import { Config, apply, inject, name } from '../index.js';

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

function createHostHarness({ initialConfig = {}, messages = [], running = false, modelSelection = { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high' }, streamBehavior } = {}) {
	const routes = new Map();
	const liveRowConfig = { ...initialConfig };
	let deriveReads = 0;
	const llmCalls = [];
	const settingsUpdates = [];

	const session = {
		running,
		deriveMessages() {
			deriveReads += 1;
			return messages;
		},
	};
	const sessions = new Map([['s1', session]]);
	const services = {
		sessions,
		sessionProjections: {
			snapshot() {
				return { values: { modelSelection: { next: modelSelection } } };
			},
		},
		settings: {
			async update(ns, patch) {
				settingsUpdates.push({ ns, patch });
				Object.assign(liveRowConfig, patch);
			},
		},
		llm: {
			listProviders() {
				return [{ id: 'deepseek-official' }, { id: 'openai' }];
			},
			async resolveModelInfo() {
				return { context: { contextWindow: 128000 }, limits: { maxOutputTokens: 4096 } };
			},
			async prepareCall(opts) {
				llmCalls.push({ stage: 'prepare', opts });
				if (typeof streamBehavior?.onPrepare === 'function') {
					await streamBehavior.onPrepare(opts, llmCalls.length);
				}
				return {
					config: { provider: opts.provider, model: opts.model, maxTokens: opts.maxTokens },
					async *stream(params) {
						llmCalls.push({ stage: 'stream', params });
						const chunks = typeof streamBehavior?.chunks === 'function'
							? streamBehavior.chunks(params, llmCalls.length)
							: [{ type: 'text-delta', text: '给这个方法补几个边界用例。' }, { type: 'finish', reason: { kind: 'stop' } }];
						for (const chunk of chunks) yield chunk;
					},
				};
			},
		},
	};

	const ctx = {
		fiber: { entry: { options: { id: 'dsh-prompt-predictor', config: liveRowConfig } } },
		get(key) {
			return services[key];
		},
		connection: {
			fetch: {
				register(def) {
					routes.set(def.path, def);
					return () => routes.delete(def.path);
				},
			},
		},
		effect(fn) {
			fn();
		},
		inject(deps, cb) {
			const scope = Object.create(ctx);
			for (const dep of deps) scope[dep] = services[dep];
			cb(scope);
		},
	};

	apply(ctx, initialConfig);

	const callRoute = async (routePath, { method = 'POST', body } = {}) => {
		const route = routes.get(routePath);
		assert.ok(route, `route ${routePath} should be registered`);
		const req = new Request(`http://localhost${routePath}`, {
			method,
			headers: body === undefined ? {} : { 'content-type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		const res = await route.fetch(req);
		return res.json();
	};

	return {
		callRoute,
		routes,
		liveRowConfig,
		llmCalls,
		settingsUpdates,
		getDeriveReads: () => deriveReads,
		setSessionRunning: (val) => { session.running = val; },
		setMessages: (next) => { messages = next; },
	};
}

await test('exports plugin metadata and volatile Config schema', () => {
	assert.equal(name, 'dsh-prompt-predictor');
	assert.deepEqual(inject, ['connection']);
	for (const key of ['enabled', 'useCustomModel', 'predictProvider', 'predictModel']) {
		assert.ok(Config.dict[key], `Config.${key} exists`);
		assert.equal(Config.dict[key].meta?.volatile, true, `Config.${key} is volatile`);
	}
});

await test('POST /api/prompt-predict generates suggestion with typed content parts and downgraded reasoningEffort', async () => {
	const harness = createHostHarness({
		messages: [
			{ id: 'u1', role: 'user', content: [{ type: 'text', text: '帮我实现 debounce' }] },
			{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: '已经写好最小防抖函数。' }] },
		],
	});
	const res = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(res.ok, true);
	assert.equal(res.suggestion, '给这个方法补几个边界用例');
	assert.equal(res.cached, false);
	assert.match(res.roundKey, /^[0-9a-f]{16}$/u);

	const prepare = harness.llmCalls.find((c) => c.stage === 'prepare');
	const stream = harness.llmCalls.find((c) => c.stage === 'stream');
	assert.equal(prepare.opts.reasoningEffort, 'low');
	assert.ok(Array.isArray(stream.params.messages[0].content), 'content must be an array of parts for DSH adapters');
	assert.equal(stream.params.messages[0].content[0].type, 'text');
});

await test('POST /api/prompt-predict serves per-turn cache on repeat call with 0 extra LLM calls', async () => {
	const harness = createHostHarness({
		messages: [
			{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'Check logs' }] },
			{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'Found a timeout error.' }] },
		],
	});
	const first = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	const countAfterFirst = harness.llmCalls.length;
	const second = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(first.ok, true);
	assert.equal(second.ok, true);
	assert.equal(second.cached, true);
	assert.equal(second.suggestion, first.suggestion);
	assert.equal(harness.llmCalls.length, countAfterFirst);
});

await test('POST /api/prompt-predict reroll avoids prior candidates and retries once on duplicate', async () => {
	let turn = 0;
	const outputs = ['跑一遍测试', '跑一遍测试', '顺便检查一下类型定义'];
	const harness = createHostHarness({
		messages: [
			{ id: 'u1', role: 'user', content: [{ type: 'text', text: '重构了 parser' }] },
			{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: '已更新 parser 实现。' }] },
		],
		streamBehavior: {
			chunks() {
				const text = outputs[turn] ?? 'SKIP';
				turn += 1;
				return [{ type: 'text-delta', text }, { type: 'finish', reason: { kind: 'stop' } }];
			},
		},
	});
	const first = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(first.suggestion, '跑一遍测试');
	const reroll = await harness.callRoute('/api/prompt-predict', {
		body: { sessionId: 's1', reroll: true, avoid: ['跑一遍测试'] },
	});
	assert.equal(reroll.ok, true);
	assert.equal(reroll.dedupRetry, true);
	assert.equal(reroll.suggestion, '顺便检查一下类型定义');
});

await test('POST /api/prompt-predict falls back when adapter rejects reasoningEffort', async () => {
	let rejected = false;
	const harness = createHostHarness({
		messages: [
			{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'Hi' }] },
			{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'Ready to inspect the repo.' }] },
		],
		streamBehavior: {
			onPrepare(opts) {
				if (opts.reasoningEffort !== undefined && !rejected) {
					rejected = true;
					const err = new Error('reasoningEffort not supported');
					err.code = 'UNSUPPORTED_PARAM';
					throw err;
				}
			},
		},
	});
	const res = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(res.ok, true);
	assert.equal(res.suggestion, '给这个方法补几个边界用例');
	assert.equal(rejected, true);
});

await test('POST /api/prompt-predict skips with 0 history reads and 0 LLM calls when enabled=false', async () => {
	const harness = createHostHarness({
		initialConfig: { enabled: false },
		messages: [
			{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'hello' }] },
			{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'hi there' }] },
		],
	});
	const res = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(res.ok, true);
	assert.equal(res.suggestion, null);
	assert.equal(res.reason, 'disabled');
	assert.equal(harness.getDeriveReads(), 0);
	assert.equal(harness.llmCalls.length, 0);
});

await test('POST /api/prompt-predict uses pinned custom model when useCustomModel=true', async () => {
	const harness = createHostHarness({
		initialConfig: { useCustomModel: true, predictProvider: 'openai', predictModel: 'gpt-4o-mini' },
		messages: [
			{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'Explain mutex' }] },
			{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'A mutex synchronizes shared state.' }] },
		],
	});
	const res = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(res.ok, true);
	assert.deepEqual(res.model, { provider: 'openai', model: 'gpt-4o-mini' });
});

await test('GET and POST /api/prompt-predict/settings read and persist volatile preferences', async () => {
	const harness = createHostHarness();
	const initial = await harness.callRoute('/api/prompt-predict/settings', { method: 'GET' });
	assert.equal(initial.ok, true);
	assert.deepEqual(initial.values, {
		enabled: true,
		useCustomModel: false,
		predictProvider: '',
		predictModel: '',
	});
	assert.equal(initial.about.version, '1.0.0');

	const saved = await harness.callRoute('/api/prompt-predict/settings', {
		method: 'POST',
		body: { enabled: false, useCustomModel: true, predictProvider: 'deepseek-official', predictModel: 'deepseek-flash' },
	});
	assert.equal(saved.ok, true);
	assert.equal(saved.values.enabled, false);
	assert.equal(saved.values.useCustomModel, true);
	assert.equal(saved.values.predictModel, 'deepseek-flash');
	assert.equal(harness.settingsUpdates.length, 1);
	assert.equal(harness.settingsUpdates[0].ns, 'dsh-prompt-predictor');

	const invalid = await harness.callRoute('/api/prompt-predict/settings', {
		method: 'POST',
		body: { enabled: 'yes' },
	});
	assert.equal(invalid.ok, false);
	assert.equal(invalid.code, 'BAD_REQUEST');
});

console.log(`SUMMARY host: ${passed} PASS`);
