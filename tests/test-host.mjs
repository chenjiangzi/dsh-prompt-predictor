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

function createHostHarness({
	initialConfig = {},
	messages = [],
	running = false,
	modelSelection = { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high' },
	requestHeader = undefined,
	toolHistory = undefined,
	streamBehavior,
} = {}) {
	const routes = new Map();
	const liveRowConfig = { ...initialConfig };
	let sessionLookups = 0;
	let deriveReads = 0;
	let headerReads = 0;
	let toolHistoryReads = 0;
	const llmCalls = [];
	const settingsUpdates = [];

	const session = {
		running,
		deriveMessages() {
			deriveReads += 1;
			return messages;
		},
		requestHeader() {
			headerReads += 1;
			return requestHeader;
		},
		toolHistory() {
			toolHistoryReads += 1;
			return toolHistory;
		},
	};
	const sessionsMap = new Map([['s1', session]]);
	const sessions = {
		get(id) {
			sessionLookups += 1;
			return sessionsMap.get(id);
		},
	};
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
					config: { provider: opts.provider, model: opts.model, maxTokens: opts.maxTokens, ...(opts.reasoningEffort === undefined ? {} : { reasoningEffort: opts.reasoningEffort }) },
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
		getSessionLookups: () => sessionLookups,
		getDeriveReads: () => deriveReads,
		getHeaderReads: () => headerReads,
		getToolHistoryReads: () => toolHistoryReads,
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

await test('Codex Fork-Prefix Mode preserves exact parent system/messages/tools/toolHistory and reports cacheReadTokens', async () => {
	const parentTools = [{ name: 'bash', description: 'Run shell', parameters: { type: 'object' } }];
	const parentToolHistory = { active: parentTools, additions: [] };
	const parentMessages = [
		{ role: 'system', content: [{ type: 'text', text: 'You are DSH coding agent.' }] },
		{ id: 'u1', role: 'user', content: [{ type: 'text', text: '帮我修一下 auth.ts 的超时 bug' }] },
		{ id: 'a1', role: 'assistant', content: [{ type: 'tool-call', id: 'tc1', name: 'edit_file', arguments: { path: 'src/auth.ts' } }] },
		{ role: 'tool', toolCallId: 'tc1', content: [{ type: 'text', text: 'Edited src/auth.ts' }] },
		{ id: 'a2', role: 'assistant', content: [{ type: 'text', text: '已修复 src/auth.ts 的超时逻辑，还没跑测试。' }] },
	];
	const harness = createHostHarness({
		messages: parentMessages,
		requestHeader: {
			config: { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high' },
			tools: parentTools,
		},
		toolHistory: parentToolHistory,
		streamBehavior: {
			chunks() {
				return [
					{ type: 'text-delta', text: '跑一下 auth 相关测试验证一下' },
					{ type: 'usage', usage: { inputTokens: 4200, cacheReadTokens: 3980, outputTokens: 16 } },
					{ type: 'finish', reason: { kind: 'stop' } },
				];
			},
		},
	});

	const res = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(res.ok, true);
	assert.equal(res.mode, 'fork-prefix');
	assert.equal(res.suggestion, '跑一下 auth 相关测试验证一下');
	assert.equal(res.usage.cacheReadTokens, 3980);

	const stream = harness.llmCalls.find((c) => c.stage === 'stream');
	assert.equal(stream.params.system, undefined, 'must not override parent system prompt in fork-prefix mode');
	assert.deepEqual(stream.params.tools, parentTools, 'must preserve parent tool declarations for Prompt Cache hit');
	assert.equal(stream.params.toolHistory, parentToolHistory, 'must preserve parent toolHistory');
	assert.equal(stream.params.messages.length, parentMessages.length + 1);
	for (let i = 0; i < parentMessages.length; i += 1) {
		assert.equal(stream.params.messages[i], parentMessages[i], `prefix message ${i} must stay byte-identical`);
	}
	assert.equal(stream.params.messages.at(-1).role, 'user');
	assert.match(stream.params.messages.at(-1).content[0].text, /<composer_prediction_mode>/);
});

await test('Fork-Prefix Mode intercepts real DSH StreamChunk tool sequences on first chunk and falls back cleanly', async () => {
	const cases = [
		{
			label: 'block-start(blockType: tool-call)',
			firstTurnChunks: [
				{ type: 'block-start', index: 0, blockType: 'tool-call' },
				{ type: 'tool-call-delta', id: 'tc1', name: 'bash', argumentsDelta: '{"command":"npm test"}' },
				{ type: 'finish', reason: { kind: 'tool-calls' } },
			],
			expectConsumed: 1,
			expectAborted: true,
		},
		{
			label: 'tool-call-delta',
			firstTurnChunks: [
				{ type: 'tool-call-delta', id: 'tc2', name: 'bash', argumentsDelta: '{}' },
				{ type: 'text-delta', text: 'trailing text that must never be consumed' },
			],
			expectConsumed: 1,
			expectAborted: true,
		},
		{
			label: 'block-end(block.type: tool-call)',
			firstTurnChunks: [
				{ type: 'block-end', block: { type: 'tool-call', id: 'tc3', name: 'bash' } },
				{ type: 'finish', reason: { kind: 'stop' } },
			],
			expectConsumed: 1,
			expectAborted: true,
		},
		{
			label: 'finish(reason.kind: tool-calls)',
			firstTurnChunks: [
				{ type: 'finish', reason: { kind: 'tool-calls' } },
			],
			expectConsumed: 1,
			expectAborted: false,
		},
	];

	for (const tc of cases) {
		let callIdx = 0;
		let firstTurnConsumed = 0;
		let firstTurnSignalAborted = false;
		const harness = createHostHarness({
			messages: [
				{ role: 'system', content: [{ type: 'text', text: 'Agent system' }] },
				{ id: 'u1', role: 'user', content: [{ type: 'text', text: '改完这个文件' }] },
				{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: '已改完 app.ts。' }] },
			],
			requestHeader: {
				config: { provider: 'deepseek-official', model: 'deepseek-flash' },
				tools: [{ name: 'bash', description: 'Run shell', parameters: {} }],
			},
			streamBehavior: {
				chunks(params) {
					callIdx += 1;
					if (callIdx === 1) {
						return (function* gen() {
							for (const chunk of tc.firstTurnChunks) {
								firstTurnConsumed += 1;
								yield chunk;
							}
						})();
					}
					firstTurnSignalAborted = Boolean(harness.llmCalls.find((c) => c.stage === 'stream')?.params?.signal?.aborted);
					return [{ type: 'text-delta', text: '跑一下测试看看' }, { type: 'finish', reason: { kind: 'stop' } }];
				},
			},
		});

		const res = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
		assert.equal(res.ok, true, tc.label);
		assert.equal(res.mode, 'standalone', tc.label);
		assert.equal(res.suggestion, '跑一下测试看看', tc.label);
		assert.equal(callIdx, 2, tc.label);
		assert.equal(firstTurnConsumed, tc.expectConsumed, `${tc.label} must abort on the very first tool chunk`);
		assert.equal(firstTurnSignalAborted, tc.expectAborted, `${tc.label} local abort state`);
	}
});

await test('Fork-Prefix Mode accepts legitimate user plans without needless standalone fallback', async () => {
	const harness = createHostHarness({
		messages: [
			{ role: 'system', content: [{ type: 'text', text: 'Agent system' }] },
			{ id: 'u1', role: 'user', content: [{ type: 'text', text: '看一下构建脚本' }] },
			{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: '已经修好构建脚本。' }] },
		],
		requestHeader: {
			config: { provider: 'deepseek-official', model: 'deepseek-flash' },
		},
		streamBehavior: {
			chunks() {
				return [{ type: 'text-delta', text: '我来运行测试' }, { type: 'finish', reason: { kind: 'stop' } }];
			},
		},
	});

	const res = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(res.ok, true);
	assert.equal(res.mode, 'fork-prefix');
	assert.equal(res.suggestion, '我来运行测试');
	assert.equal(harness.llmCalls.filter((c) => c.stage === 'stream').length, 1);
});

await test('Fork-Prefix Mode rejects assistant-voice bleed and falls back cleanly to Standalone Mode', async () => {
	let callIdx = 0;
	const harness = createHostHarness({
		messages: [
			{ role: 'system', content: [{ type: 'text', text: 'Agent system' }] },
			{ id: 'u1', role: 'user', content: [{ type: 'text', text: '看一下报错' }] },
			{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: '发现了空指针问题。' }] },
		],
		requestHeader: {
			config: { provider: 'deepseek-official', model: 'deepseek-flash' },
		},
		streamBehavior: {
			chunks() {
				callIdx += 1;
				if (callIdx === 1) {
					return [{ type: 'text-delta', text: '好的，我来帮你修复这个空指针问题。' }, { type: 'finish', reason: { kind: 'stop' } }];
				}
				return [{ type: 'text-delta', text: '直接修一下然后跑测试' }, { type: 'finish', reason: { kind: 'stop' } }];
			},
		},
	});

	const res = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(res.ok, true);
	assert.equal(res.mode, 'standalone');
	assert.equal(res.suggestion, '直接修一下然后跑测试');
	assert.equal(callIdx, 2);
});

await test('Standalone Mode generates suggestion with typed content parts and downgraded reasoningEffort when header absent', async () => {
	const harness = createHostHarness({
		messages: [
			{ id: 'u1', role: 'user', content: [{ type: 'text', text: '帮我实现 debounce' }] },
			{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: '已经写好最小防抖函数。' }] },
		],
	});
	const res = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(res.ok, true);
	assert.equal(res.mode, 'standalone');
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

await test('POST /api/prompt-predict skips with 0 session/header/toolHistory/derive reads and 0 LLM calls when enabled=false', async () => {
	const harness = createHostHarness({
		initialConfig: { enabled: false },
		requestHeader: { config: { provider: 'deepseek-official', model: 'deepseek-flash' } },
		toolHistory: { active: [], additions: [] },
		messages: [
			{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'hello' }] },
			{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'hi there' }] },
		],
	});
	const res = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(res.ok, true);
	assert.equal(res.suggestion, null);
	assert.equal(res.reason, 'disabled');
	assert.equal(harness.getSessionLookups(), 0);
	assert.equal(harness.getDeriveReads(), 0);
	assert.equal(harness.getHeaderReads(), 0);
	assert.equal(harness.getToolHistoryReads(), 0);
	assert.equal(harness.llmCalls.length, 0);
});

await test('POST /api/prompt-predict keeps pinned model on Standalone Mode even when it matches session model and separates cache key', async () => {
	let callCount = 0;
	const harness = createHostHarness({
		initialConfig: { useCustomModel: false, predictProvider: 'deepseek-official', predictModel: 'deepseek-flash' },
		requestHeader: {
			config: { provider: 'deepseek-official', model: 'deepseek-flash' },
			tools: [{ name: 'bash', description: 'Run shell', parameters: {} }],
		},
		messages: [
			{ role: 'system', content: [{ type: 'text', text: 'Agent system' }] },
			{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'Explain mutex' }] },
			{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'A mutex synchronizes shared state.' }] },
		],
		streamBehavior: {
			chunks() {
				callCount += 1;
				return [{ type: 'text-delta', text: callCount === 1 ? '补一个死锁示例' : '对比一下 RwLock' }, { type: 'finish', reason: { kind: 'stop' } }];
			},
		},
	});

	// Following session model -> fork-prefix, DeepSeek omits sessionId.
	const followRes = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(followRes.ok, true);
	assert.equal(followRes.mode, 'fork-prefix');
	assert.equal(followRes.suggestion, '补一个死锁示例');
	assert.equal(harness.llmCalls.find((c) => c.stage === 'stream').params.sessionId, undefined);

	// Pinning the exact same provider+model -> standalone, and does NOT hit follow cache!
	harness.liveRowConfig.useCustomModel = true;
	const pinRes = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(pinRes.ok, true);
	assert.equal(pinRes.cached, false);
	assert.equal(pinRes.mode, 'standalone');
	assert.equal(pinRes.suggestion, '对比一下 RwLock');
	assert.equal(callCount, 2);
});

await test('POST /api/prompt-predict uses Standalone Mode and forwards sessionId for non-DeepSeek pinned model', async () => {
	const harness = createHostHarness({
		initialConfig: { useCustomModel: true, predictProvider: 'openai', predictModel: 'gpt-4o-mini' },
		requestHeader: {
			config: { provider: 'deepseek-official', model: 'deepseek-flash' },
		},
		messages: [
			{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'Explain mutex' }] },
			{ id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'A mutex synchronizes shared state.' }] },
		],
	});
	const res = await harness.callRoute('/api/prompt-predict', { body: { sessionId: 's1' } });
	assert.equal(res.ok, true);
	assert.equal(res.mode, 'standalone');
	assert.deepEqual(res.model, { provider: 'openai', model: 'gpt-4o-mini' });
	assert.equal(harness.llmCalls.find((c) => c.stage === 'stream').params.sessionId, 's1');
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
	assert.equal(initial.about.version, '1.1.0');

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
