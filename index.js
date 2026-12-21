/**
 * dsh-prompt-predictor — Host half.
 *
 * Provides Codex-style inline next-prompt predictions for DeepSeek Harness:
 *   - `POST /api/prompt-predict` — predicts the user's most likely concrete
 *     next message after a completed assistant turn. When following the
 *     session's active model (`useCustomModel !== true`), uses Codex-style
 *     **Fork-Prefix Sampling** (reusing `session.requestHeader()`,
 *     `session.deriveMessages()`, and `session.toolHistory()` verbatim so the
 *     model sees the full projected thread prefix for best-effort Prompt Cache
 *     reuse), with real-protocol tool-call interception and automatic fallback
 *     to privacy-preserving Standalone Mode (trimmed recent text & tool names).
 *   - `GET/POST /api/prompt-predict/settings` — reads and persists live
 *     volatile preferences (`enabled`, `useCustomModel`, `predictProvider`,
 *     `predictModel`) through the Harness settings service.
 *
 * @module dsh-prompt-predictor
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import z from '@deepseek-ai/schemastery';
import {
	PREDICT_SYSTEM_PROMPT,
	buildForkPredictionPrompt,
	buildPredictionUserContent,
	canForkPrefix,
	extractPredictionTurns,
	extractUserStyleCue,
	normalizePredictionOutput,
	predictionFingerprint,
} from './prediction-rules.mjs';

export const name = 'dsh-prompt-predictor';
export const inject = ['connection'];

/** Exact browser channel routes owned by this plugin. */
const PREDICT_PATH = '/api/prompt-predict';
const SETTINGS_PATH = '/api/prompt-predict/settings';

/** Live preferences editable from the Settings page (all `.volatile()`). */
export const Config = z.object({
	/** Show Codex-style inline next-prompt predictions after an assistant reply. */
	enabled: z.boolean().volatile(),
	/** Off means follow the current conversation's model (enables Codex fork-prefix + Prompt Cache). */
	useCustomModel: z.boolean().volatile(),
	predictProvider: z.string().volatile(),
	predictModel: z.string().volatile(),
});

/** Defensive defaults; every value can be overridden via the profile row config. */
const DEFAULTS = Object.freeze({
	enabled: true,
	useCustomModel: false,
	predictProvider: '',
	predictModel: '',
	maxChars: 400,
	maxOutputTokens: 320,
	timeoutMs: 25000,
	historyTokenBudget: 4000,
	historyMaxMessages: 12,
	historyMessageChars: 2400,
});

const SETTING_KEYS = Object.freeze(['enabled', 'useCustomModel', 'predictProvider', 'predictModel']);
const BOOLEAN_KEYS = new Set(['enabled', 'useCustomModel']);
const PREDICT_CACHE_LIMIT = 64;
const MAX_OUTPUT_CEILING = 8192;
const HISTORY_WINDOW_SHARE = 0.05;

/** Machine-readable failure carrying a user-facing message. */
class PredictFailure extends Error {
	constructor(code, message) {
		super(message);
		this.name = 'PredictFailure';
		this.code = code;
	}
}

function positiveInteger(value, fallback, max) {
	const number = Number(value);
	if (!Number.isFinite(number) || number < 1) return fallback;
	return Math.min(Math.floor(number), max);
}

function optionalString(value, fallback) {
	return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
}

function optionalBoolean(value, fallback) {
	return typeof value === 'boolean' ? value : fallback;
}

function resolveConfig(raw) {
	const config = raw !== null && typeof raw === 'object' ? raw : {};
	return {
		enabled: optionalBoolean(config.enabled, DEFAULTS.enabled),
		useCustomModel: optionalBoolean(config.useCustomModel, DEFAULTS.useCustomModel),
		predictProvider: optionalString(config.predictProvider, DEFAULTS.predictProvider),
		predictModel: optionalString(config.predictModel, DEFAULTS.predictModel),
		maxChars: positiveInteger(config.maxChars, DEFAULTS.maxChars, 4000),
		maxOutputTokens: positiveInteger(config.maxOutputTokens, DEFAULTS.maxOutputTokens, 4096),
		timeoutMs: positiveInteger(config.timeoutMs, DEFAULTS.timeoutMs, 120000),
		historyTokenBudget: positiveInteger(config.historyTokenBudget, DEFAULTS.historyTokenBudget, 40000),
		historyMaxMessages: positiveInteger(config.historyMaxMessages, DEFAULTS.historyMaxMessages, 60),
		historyMessageChars: positiveInteger(config.historyMessageChars, DEFAULTS.historyMessageChars, 20000),
	};
}

function liveConfig(scope, config) {
	const live = scope.fiber?.entry?.options?.config;
	if (live === null || typeof live !== 'object') return config;
	return resolveConfig({ ...config, ...live });
}

function failure(code, message) {
	return { ok: false, code, message };
}

function fail(code, message) {
	return Response.json(failure(code, message));
}

function describeFailure(code, fallback) {
	switch (code) {
		case 'AUTH':
		case 'UNAUTHORIZED':
		case 'MISSING_CREDENTIAL':
			return '当前模型尚未配置可用的凭据，请在「设置 → 模型」中补齐后重试。';
		case 'RATE_LIMIT':
		case 'RATE_LIMITED':
			return '模型接口限流，请稍后重试。';
		case 'NO_ADAPTER':
		case 'MODEL_NOT_FOUND':
			return '当前选择的预测模型未启用或不可用，请在设置中更换模型。';
		case 'QUOTA':
		case 'INSUFFICIENT_QUOTA':
			return '当前账户额度不足，请检查用量后重试。';
		case 'NETWORK':
		case 'TIMEOUT':
			return '预测请求超时或网络中断。';
		default:
			return fallback;
	}
}

function namesOutputLimit(code, message) {
	const detail = `${code ?? ''} ${message ?? ''}`;
	return /max(?:imum)?[\s_-]*(?:output[\s_-]*)?tokens|output[\s_-]*limit|length[\s_-]*limit|too[\s_-]+long/iu.test(detail);
}

/** Rough CJK-aware token estimate used for Standalone Mode budget trimming. */
function estimateTokens(text) {
	if (typeof text !== 'string' || text.length === 0) return 0;
	let cjk = 0;
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if ((code >= 0x2e80 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe4f)) {
			cjk += 1;
		}
	}
	const other = text.length - cjk;
	return Math.max(1, Math.ceil(cjk * 1.5 + other * 0.35));
}

/** Read derived session messages from the live Harness session. */
function readDerivedMessages(session) {
	if (session === undefined || typeof session.deriveMessages !== 'function') return [];
	try {
		const derived = session.deriveMessages();
		return Array.isArray(derived) ? derived : [];
	} catch {
		return [];
	}
}

/** Read the parent session's latest canonical request header (`config`, `tools`), if exposed. */
function readRequestHeader(session) {
	if (session === undefined || typeof session.requestHeader !== 'function') return undefined;
	try {
		return session.requestHeader() ?? undefined;
	} catch {
		return undefined;
	}
}

/** Read the parent session's tool-history snapshot, if exposed. */
function readToolHistory(session) {
	if (session === undefined || typeof session.toolHistory !== 'function') return undefined;
	try {
		return session.toolHistory() ?? undefined;
	} catch {
		return undefined;
	}
}

/** Resolve the model route: dedicated prediction model when pinned, else session model. */
function resolvePredictRoute(scope, sessionId, config, header) {
	if (config?.useCustomModel === true
		&& typeof config.predictProvider === 'string' && config.predictProvider.length > 0
		&& typeof config.predictModel === 'string' && config.predictModel.length > 0) {
		return { provider: config.predictProvider, model: config.predictModel };
	}
	if (typeof sessionId === 'string' && sessionId.length > 0) {
		const sessions = scope.get('sessions');
		const projections = scope.get('sessionProjections');
		const session = sessions?.get(sessionId);
		if (session !== undefined && projections !== undefined) {
			try {
				const selection = projections.snapshot(session, ['modelSelection']).values.modelSelection;
				const picked = selection?.next ?? selection?.lastUsed;
				if (picked !== null && picked !== undefined && typeof picked.provider === 'string') return picked;
			} catch {
				// Fall through to request header / deployment default.
			}
		}
	}
	if (typeof header?.config?.provider === 'string' && typeof header?.config?.model === 'string') {
		return {
			provider: header.config.provider,
			model: header.config.model,
			...(header.config.reasoningEffort === undefined ? {} : { reasoningEffort: header.config.reasoningEffort }),
		};
	}
	const fallback = scope.get('agentDefaultModel')?.currentSelection();
	return fallback !== null && fallback !== undefined && typeof fallback.provider === 'string' ? fallback : undefined;
}

/** Resolve and memoize a route's context window & output cap without blocking on failure. */
async function resolveModelLimits(scope, route, signal, cache) {
	const key = `${route.provider}\u0000${route.model}`;
	const hit = cache.get(key);
	if (hit !== undefined) return hit;
	try {
		const info = await scope.llm.resolveModelInfo(route.provider, route.model, signal);
		const rawWindow = info?.context?.contextWindow;
		const window = Number.isInteger(rawWindow) && rawWindow > 0 ? rawWindow : undefined;
		const rawOut = info?.limits?.maxOutputTokens
			?? info?.maxOutputTokens
			?? info?.defaultMaxTokens
			?? info?.context?.maxOutputTokens;
		const outputCap = Number.isInteger(rawOut) && rawOut > 0 ? rawOut : undefined;
		const entry = { window, outputCap };
		cache.set(key, entry);
		return entry;
	} catch {
		return { window: undefined, outputCap: undefined };
	}
}

/** Remember one session's latest turn-bound prediction within the bounded LRU cap. */
function rememberPrediction(cache, sessionId, entry) {
	if (cache.has(sessionId)) cache.delete(sessionId);
	else if (cache.size >= PREDICT_CACHE_LIMIT) cache.delete(cache.keys().next().value);
	cache.set(sessionId, entry);
}

/**
 * Pick a fast low reasoning effort when the parent route uses heavy reasoning
 * (`high`/`max`), leaving `off`/`none`/`minimal`/`low`/unset verbatim so
 * `thinking` mode never flips between enabled and disabled. This changes the
 * request parameters, so Prompt Cache hits remain best-effort.
 */
function predictionReasoningEffort(route) {
	if (typeof route?.reasoningEffort !== 'string' || route.reasoningEffort.length === 0) return undefined;
	const lower = route.reasoningEffort.toLowerCase();
	if (lower === 'off' || lower === 'none' || lower === 'minimal' || lower === 'low') return route.reasoningEffort;
	return 'low';
}

/**
 * DeepSeek adapters map `sessionId` to the `x-deepseek-harness-session-id`
 * request header. Prediction calls are separate fork requests, so omit it for
 * DeepSeek while passing it through to other adapters.
 */
function predictionSessionOption(route, sessionId) {
	return sessionId === undefined || route.provider.toLowerCase().includes('deepseek') ? {} : { sessionId };
}

/** Extract compact cache/token usage metrics from a stream usage chunk. */
function pickUsage(raw) {
	if (raw === null || typeof raw !== 'object') return undefined;
	const out = {};
	if (Number.isFinite(raw.inputTokens)) out.inputTokens = raw.inputTokens;
	if (Number.isFinite(raw.cacheReadTokens)) out.cacheReadTokens = raw.cacheReadTokens;
	if (Number.isFinite(raw.cacheWriteTokens)) out.cacheWriteTokens = raw.cacheWriteTokens;
	if (Number.isFinite(raw.outputTokens)) out.outputTokens = raw.outputTokens;
	return Object.keys(out).length > 0 ? out : undefined;
}

/** True when a real DSH StreamChunk indicates the model attempted to invoke a tool. */
function isToolCallChunk(chunk) {
	if (!chunk || typeof chunk !== 'object') return false;
	if (chunk.type === 'tool-call-delta') return true;
	if (chunk.type === 'block-start' && (chunk.blockType === 'tool-call' || chunk.blockType === 'tool_use')) return true;
	if (chunk.type === 'block-end' && (chunk.block?.type === 'tool-call' || chunk.block?.type === 'tool_use')) return true;
	return false;
}

/**
 * Execute Codex-style **Fork-Prefix Sampling** on the parent session's exact
 * `(system, tools, toolHistory, messages)` prefix so the model sees full thread
 * context & tool outputs and hits provider Prompt Cache.
 *
 * Returns `{ text, reason, mode: 'fork-prefix', usage, fallbackEligible }` where
 * `fallbackEligible: true` signals the caller may safely retry in Standalone Mode
 * (e.g., if the model attempted a tool call or leaked assistant persona).
 */
async function generateForkPrediction(scope, config, route, header, derived, toolHistory, avoid, signal, limits, sessionId) {
	const llm = scope.llm;
	if (llm === undefined) throw new PredictFailure('UNAVAILABLE', '当前运行的 Harness 未提供模型服务，无法预测提示词。');
	const providers = llm.listProviders();
	if (!providers.some((entry) => entry.id === route.provider)) {
		throw new PredictFailure('NO_ADAPTER', `模型提供商「${route.provider}」未启用，无法预测提示词。`);
	}

	const styleCue = extractUserStyleCue(derived);
	const appendedTurn = {
		role: 'user',
		content: [{ type: 'text', text: buildForkPredictionPrompt(avoid, styleCue) }],
	};
	// Preserve every parent message object verbatim before our appended turn.
	const messages = [...derived, appendedTurn];

	const declaredCap = limits?.outputCap;
	const ceiling = Math.max(
		config.maxOutputTokens,
		Math.min(declaredCap ?? MAX_OUTPUT_CEILING, MAX_OUTPUT_CEILING),
	);
	const parentEffort = header?.config?.reasoningEffort ?? route.reasoningEffort;
	let effort = predictionReasoningEffort({ reasoningEffort: parentEffort });
	let budget = Math.min(config.maxOutputTokens + (effort !== undefined && effort !== 'off' && effort !== 'none' ? 640 : 0), ceiling);

	for (let attempt = 0; attempt < 2; attempt += 1) {
		const prepareConfig = {
			...header.config,
			provider: route.provider,
			model: route.model,
			maxTokens: Math.min(budget, ceiling),
		};
		if (effort === undefined) delete prepareConfig.reasoningEffort;
		else prepareConfig.reasoningEffort = effort;

		let call;
		try {
			call = await llm.prepareCall(prepareConfig, signal);
		} catch (error) {
			if (signal.aborted) throw error;
			// If lowered effort was rejected, fall back to parent's exact effort.
			if (attempt === 0 && effort !== parentEffort) {
				effort = parentEffort;
				continue;
			}
			return { text: null, reason: 'fork_prepare_failed', mode: 'fork-prefix', fallbackEligible: true };
		}

		// Local abort lets us immediately stop the stream if the model attempts a tool call.
		const localAbort = new AbortController();
		const callSignal = AbortSignal.any([signal, localAbort.signal]);
		let text = '';
		let finish;
		let usage;
		let reasoningChars = 0;
		let attemptedToolCall = false;

		try {
			for await (const chunk of call.stream({
				...call.config,
				messages,
				...(toolHistory === undefined ? {} : { toolHistory }),
				...(header.tools === undefined ? {} : { tools: header.tools }),
				signal: callSignal,
				...predictionSessionOption(route, sessionId),
			})) {
				signal.throwIfAborted();
				if (isToolCallChunk(chunk)) {
					attemptedToolCall = true;
					localAbort.abort();
					break;
				}
				if (chunk.type === 'text-delta') {
					text += chunk.text;
					if (text.length > config.maxChars * 4) {
						localAbort.abort();
						return { text: null, reason: 'too_long', mode: 'fork-prefix', usage, fallbackEligible: false };
					}
				} else if (chunk.type === 'reasoning-delta') {
					reasoningChars += typeof chunk.text === 'string' ? chunk.text.length : 0;
				} else if (chunk.type === 'usage') {
					usage = pickUsage(chunk.usage) ?? usage;
				} else if (chunk.type === 'finish') {
					finish = chunk.reason;
				}
			}
		} catch (error) {
			if (attemptedToolCall) {
				return { text: null, reason: 'tool_call_attempted', mode: 'fork-prefix', usage, fallbackEligible: true };
			}
			if (signal.aborted) throw error;
			if (attempt === 0 && effort !== parentEffort) {
				effort = parentEffort;
				continue;
			}
			return { text: null, reason: 'fork_stream_failed', mode: 'fork-prefix', usage, fallbackEligible: true };
		}

		signal.throwIfAborted();
		if (attemptedToolCall || finish?.kind === 'tool-calls') {
			return { text: null, reason: 'tool_call_attempted', mode: 'fork-prefix', usage, fallbackEligible: true };
		}

		if (finish !== undefined && (finish.kind === 'error' || finish.kind === 'aborted')) {
			const err = finish.failure;
			const code = typeof err?.code === 'string' ? err.code : 'UNKNOWN';
			if (finish.kind === 'error' && attempt === 0 && effort !== parentEffort && text.trim().length === 0) {
				effort = parentEffort;
				continue;
			}
			if (finish.kind === 'error' && attempt === 0 && budget < ceiling && text.trim().length === 0
				&& (reasoningChars > 0 || namesOutputLimit(code, err?.message))) {
				budget = Math.min(budget * 2 + 800, ceiling);
				continue;
			}
			return { text: null, reason: 'fork_error', mode: 'fork-prefix', usage, fallbackEligible: true };
		}

		const normalized = normalizePredictionOutput(text, config.maxChars);
		if (normalized.text !== null) {
			return { ...normalized, mode: 'fork-prefix', usage, fallbackEligible: false };
		}
		if (normalized.reason === 'assistant_voice') {
			return { ...normalized, mode: 'fork-prefix', usage, fallbackEligible: true };
		}
		if (normalized.reason === 'skipped' || normalized.reason === 'too_long') {
			return { ...normalized, mode: 'fork-prefix', usage, fallbackEligible: false };
		}
		if (attempt === 0 && (reasoningChars > 0 || finish?.kind === 'max-tokens') && budget < ceiling) {
			budget = Math.min(budget * 2 + 800, ceiling);
			continue;
		}
		return { text: null, reason: 'empty', mode: 'fork-prefix', usage, fallbackEligible: true };
	}

	return { text: null, reason: 'empty', mode: 'fork-prefix', fallbackEligible: true };
}

/**
 * Execute Standalone Tool-Aware prediction (used when a different custom model
 * is pinned or when Fork-Prefix Mode is unavailable / falls back).
 */
async function generateStandalonePrediction(scope, config, route, turns, avoid, signal, limits, sessionId) {
	const llm = scope.llm;
	if (llm === undefined) throw new PredictFailure('UNAVAILABLE', '当前运行的 Harness 未提供模型服务，无法预测提示词。');
	const providers = llm.listProviders();
	if (!providers.some((entry) => entry.id === route.provider)) {
		throw new PredictFailure('NO_ADAPTER', `模型提供商「${route.provider}」未启用，无法预测提示词。`);
	}

	const messages = [{ role: 'user', content: [{ type: 'text', text: buildPredictionUserContent(turns, avoid) }] }];
	const declaredCap = limits?.outputCap;
	const ceiling = Math.max(
		config.maxOutputTokens,
		Math.min(declaredCap ?? MAX_OUTPUT_CEILING, MAX_OUTPUT_CEILING),
	);
	let effort = predictionReasoningEffort(route);
	let budget = Math.min(config.maxOutputTokens + (effort !== undefined && effort !== 'off' && effort !== 'none' ? 640 : 0), ceiling);

	for (let attempt = 0; attempt < 2; attempt += 1) {
		let call;
		try {
			call = await llm.prepareCall(
				{
					provider: route.provider,
					model: route.model,
					maxTokens: Math.min(budget, ceiling),
					...(effort === undefined ? {} : { reasoningEffort: effort }),
				},
				signal,
			);
		} catch (error) {
			if (signal.aborted) throw error;
			if (effort !== undefined && attempt === 0) {
				effort = undefined;
				continue;
			}
			const code = typeof error?.code === 'string' ? error.code : 'UNKNOWN';
			throw new PredictFailure(code, describeFailure(code, `模型准备失败：${error?.message ?? '未知错误'}`));
		}

		let text = '';
		let finish;
		let usage;
		let reasoningChars = 0;
		for await (const chunk of call.stream({
			...call.config,
			system: PREDICT_SYSTEM_PROMPT,
			messages,
			signal,
			...predictionSessionOption(route, sessionId),
		})) {
			signal.throwIfAborted();
			if (chunk.type === 'text-delta') {
				text += chunk.text;
				if (text.length > config.maxChars * 4) return { text: null, reason: 'too_long', mode: 'standalone', usage };
			} else if (chunk.type === 'reasoning-delta') {
				reasoningChars += typeof chunk.text === 'string' ? chunk.text.length : 0;
			} else if (chunk.type === 'usage') {
				usage = pickUsage(chunk.usage) ?? usage;
			} else if (chunk.type === 'finish') {
				finish = chunk.reason;
			}
		}
		signal.throwIfAborted();

		if (finish !== undefined && (finish.kind === 'error' || finish.kind === 'aborted')) {
			const err = finish.failure;
			const code = typeof err?.code === 'string' ? err.code : 'UNKNOWN';
			if (finish.kind === 'error' && effort !== undefined && attempt === 0 && text.trim().length === 0) {
				effort = undefined;
				continue;
			}
			if (finish.kind === 'error' && attempt === 0 && budget < ceiling && text.trim().length === 0
				&& (reasoningChars > 0 || namesOutputLimit(code, err?.message))) {
				budget = Math.min(budget * 2 + 800, ceiling);
				continue;
			}
			throw new PredictFailure(code, describeFailure(code, `模型请求失败${err?.message === undefined ? '' : `：${err.message}`}`));
		}

		const normalized = normalizePredictionOutput(text, config.maxChars);
		if (normalized.text !== null) return { ...normalized, mode: 'standalone', usage };
		if (normalized.reason === 'skipped' || normalized.reason === 'too_long' || normalized.reason === 'assistant_voice') {
			return { ...normalized, mode: 'standalone', usage };
		}
		if (attempt === 0 && (reasoningChars > 0 || finish?.kind === 'max-tokens') && budget < ceiling) {
			budget = Math.min(budget * 2 + 800, ceiling);
			continue;
		}
		return { text: null, reason: 'empty', mode: 'standalone', usage };
	}

	return { text: null, reason: 'empty', mode: 'standalone' };
}

/** Run one prediction pass: prefer Codex Fork-Prefix Mode when following the session model and prefix matches route, else Standalone Mode. */
async function runPredictionOnce(scope, config, route, header, derived, toolHistory, turns, avoid, signal, limits, sessionId) {
	const headerMatchesRoute = header?.config !== undefined
		&& header.config.provider === route.provider
		&& header.config.model === route.model;
	const useForkPrefix = config?.useCustomModel !== true && headerMatchesRoute && canForkPrefix(derived);

	if (useForkPrefix) {
		const forkOutcome = await generateForkPrediction(
			scope, config, route, header, derived, toolHistory, avoid, signal, limits, sessionId,
		);
		if (!forkOutcome.fallbackEligible) return forkOutcome;
	}

	return generateStandalonePrediction(
		scope, config, route, turns, avoid, signal, limits, sessionId,
	);
}

/** Predict the user's next prompt for a completed assistant turn. */
async function predictNextPrompt(scope, config, payload, requestSignal, lifetime, windowCache, predictCache) {
	const effective = liveConfig(scope, config);
	if (effective.enabled !== true) {
		return { ok: true, suggestion: null, roundKey: '', reason: 'disabled' };
	}
	const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : '';
	if (sessionId.length === 0) return failure('BAD_REQUEST', '缺少有效的 sessionId。');

	const session = scope.get('sessions')?.get(sessionId);
	if (session?.running === true) {
		return { ok: true, suggestion: null, roundKey: '', reason: 'running' };
	}

	const header = readRequestHeader(session);
	const route = resolvePredictRoute(scope, sessionId, effective, header);
	if (route === undefined) return failure('NO_MODEL', '当前会话未选定模型，无法预测提示词。');

	const signal = AbortSignal.any([requestSignal, lifetime, AbortSignal.timeout(effective.timeoutMs)]);
	const derived = readDerivedMessages(session);
	const toolHistory = readToolHistory(session);
	const limits = await resolveModelLimits(scope, route, signal, windowCache);
	const budget = Math.min(
		effective.historyTokenBudget,
		Number.isFinite(limits.window) && limits.window > 0
			? Math.max(400, Math.floor(limits.window * HISTORY_WINDOW_SHARE))
			: effective.historyTokenBudget,
	);
	const extracted = extractPredictionTurns(derived, {
		maxTokens: budget,
		maxMessages: effective.historyMaxMessages,
		maxMessageChars: effective.historyMessageChars,
		estimateTokens,
	});
	if (!extracted.eligible) {
		return { ok: true, suggestion: null, roundKey: '', reason: extracted.reason ?? 'no_turn' };
	}

	const reroll = payload?.reroll === true;
	const routeKey = `${route.provider}\u0000${route.model}\u0000${effective.useCustomModel === true ? 'pin' : 'follow'}`;
	const cached = predictCache.get(sessionId);
	const rawAvoid = Array.isArray(payload?.avoid)
		? payload.avoid.filter((item) => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
		: [];

	if (!reroll && rawAvoid.length === 0 && cached !== undefined
		&& cached.roundKey === extracted.roundKey && cached.routeKey === routeKey) {
		return {
			ok: true,
			suggestion: cached.suggestion,
			roundKey: cached.roundKey,
			cached: true,
			...(cached.mode ? { mode: cached.mode } : {}),
			...(cached.suggestion === null ? { reason: cached.reason ?? 'skipped' } : {}),
			model: { provider: route.provider, model: route.model },
		};
	}

	const avoidList = [...rawAvoid];
	if (reroll && cached !== undefined && cached.roundKey === extracted.roundKey
		&& typeof cached.suggestion === 'string' && cached.suggestion.length > 0
		&& !avoidList.includes(cached.suggestion)) {
		avoidList.push(cached.suggestion);
	}
	const avoidFingerprints = new Set(avoidList.map(predictionFingerprint).filter((fp) => fp.length > 0));

	try {
		let outcome = await runPredictionOnce(
			scope, effective, route, header, derived, toolHistory, extracted.turns, avoidList, signal, limits, sessionId,
		);
		let dedupRetry = false;
		if (reroll && outcome.text !== null && avoidFingerprints.has(predictionFingerprint(outcome.text))) {
			dedupRetry = true;
			const retry = await runPredictionOnce(
				scope, effective, route, header, derived, toolHistory, extracted.turns, [...avoidList, outcome.text], signal, limits, sessionId,
			);
			if (retry.text !== null && !avoidFingerprints.has(predictionFingerprint(retry.text))) {
				outcome = retry;
			} else {
				outcome = { text: null, reason: 'duplicate', mode: retry.mode ?? outcome.mode, usage: retry.usage ?? outcome.usage };
			}
		}

		signal.throwIfAborted();
		if (outcome.text !== null || !reroll) {
			rememberPrediction(predictCache, sessionId, {
				roundKey: extracted.roundKey,
				routeKey,
				suggestion: outcome.text,
				reason: outcome.reason,
				mode: outcome.mode,
			});
		}
		return {
			ok: true,
			suggestion: outcome.text,
			roundKey: extracted.roundKey,
			cached: false,
			mode: outcome.mode,
			...(outcome.usage === undefined ? {} : { usage: outcome.usage }),
			...(dedupRetry ? { dedupRetry: true } : {}),
			...(outcome.text === null ? { reason: outcome.reason ?? 'skipped' } : {}),
			model: { provider: route.provider, model: route.model },
		};
	} catch (error) {
		if (signal.aborted) {
			const timedOut = signal.reason?.name === 'TimeoutError';
			return failure(
				timedOut ? 'TIMEOUT' : 'ABORTED',
				timedOut ? `预测超过 ${Math.round(effective.timeoutMs / 1000)} 秒已停止。` : '预测已取消。',
			);
		}
		if (error instanceof PredictFailure) return failure(error.code, error.message);
		return failure('INTERNAL', `预测失败：${error?.message ?? '未知错误'}。`);
	}
}

async function handlePredict(scope, config, request, lifetime, windowCache, predictCache) {
	let payload;
	try {
		const contentType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
		if (contentType !== 'application/json') return fail('BAD_REQUEST', '预测接口只接受 JSON 请求。');
		payload = await request.json();
	} catch {
		return fail('BAD_REQUEST', '预测请求不是有效的 JSON。');
	}
	return Response.json(await predictNextPrompt(scope, config, payload, request.signal, lifetime, windowCache, predictCache));
}

/** Short plugin entry id required by `settings.update()`. */
function settingsNamespace(ctx) {
	const shortId = ctx.fiber?.entry?.options?.id;
	if (typeof shortId === 'string' && shortId.length > 0) return shortId;
	const reported = ctx.get('profileContext')?.entryId;
	if (typeof reported === 'string' && reported.length > 0) {
		const parts = reported.split(':');
		return parts[parts.length - 1];
	}
	return undefined;
}

function packageRoot() {
	try {
		return path.dirname(fileURLToPath(import.meta.url));
	} catch {
		return process.cwd();
	}
}

const fileCache = new Map();

function readAbout() {
	const file = path.join(packageRoot(), 'package.json');
	let stat;
	try {
		stat = fs.statSync(file);
	} catch {
		fileCache.delete(file);
		return { version: undefined, url: undefined };
	}
	const key = `${stat.mtimeMs}:${stat.size}`;
	const hit = fileCache.get(file);
	if (hit !== undefined && hit.key === key) return hit.value;
	let value = { version: undefined, url: undefined };
	try {
		const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
		const version = typeof manifest.version === 'string' ? manifest.version : undefined;
		const raw = typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url;
		const url = typeof raw === 'string'
			? raw.replace(/^git\+/u, '').replace(/\.git$/u, '').replace(/^git:\/\//u, 'https://')
			: undefined;
		value = { version, url };
	} catch {
		// Fall back to empty metadata.
	}
	fileCache.set(file, { key, value });
	return value;
}

function readPreferences(ctx, config) {
	const live = ctx.fiber?.entry?.options?.config;
	const source = live !== null && typeof live === 'object' ? { ...config, ...live } : config;
	return {
		enabled: source.enabled !== false,
		useCustomModel: source.useCustomModel === true,
		predictProvider: optionalString(source.predictProvider, ''),
		predictModel: optionalString(source.predictModel, ''),
	};
}

function describeSettingsFailure(error, ns) {
	const detail = error?.message ?? '未知错误';
	if (detail.includes('No configurable plugin entry')) {
		return `保存设置失败：当前运行的插件还没有可写的配置项。请重启 DeepSeek Harness 后重试。（${ns}）`;
	}
	if (error?.code === 'SETTINGS_CONFLICT' || detail.includes('revision')) {
		return '设置已在别处被修改，请关闭设置面板后重新打开再试。';
	}
	return `保存设置失败：${detail}`;
}

async function handleSettings(ctx, config, request) {
	const settings = ctx.get('settings');
	if (settings === undefined) return fail('SETTINGS_UNAVAILABLE', '当前运行环境未提供设置服务，无法保存选项。');
	const ns = settingsNamespace(ctx);
	if (ns === undefined) return fail('SETTINGS_UNAVAILABLE', '无法定位插件配置项，无法保存选项。');

	if (request.method === 'GET') {
		const values = readPreferences(ctx, config);
		let scope = null;
		try { scope = new URL(request.url).searchParams.get('scope'); } catch {}
		if (scope === 'composer') return Response.json({ ok: true, values });
		return Response.json({ ok: true, values, about: readAbout() });
	}

	let payload;
	try {
		payload = await request.json();
	} catch {
		return fail('BAD_REQUEST', '设置请求不是有效的 JSON。');
	}
	const patch = {};
	for (const key of SETTING_KEYS) {
		if (payload?.[key] === undefined) continue;
		if (BOOLEAN_KEYS.has(key)) {
			if (typeof payload[key] !== 'boolean') return fail('BAD_REQUEST', `设置项 ${key} 必须是布尔值。`);
			patch[key] = payload[key];
			continue;
		}
		if (typeof payload[key] !== 'string') return fail('BAD_REQUEST', `设置项 ${key} 必须是字符串。`);
		patch[key] = payload[key].trim();
	}
	if (Object.keys(patch).length === 0) return fail('BAD_REQUEST', '没有可保存的设置项。');
	try {
		await settings.update(ns, patch);
		return Response.json({ ok: true, values: { ...readPreferences(ctx, config), ...patch } });
	} catch (error) {
		return fail('SETTINGS_WRITE_FAILED', describeSettingsFailure(error, ns));
	}
}

export function apply(ctx, rawConfig) {
	const config = resolveConfig(rawConfig);
	const lifetime = new AbortController();
	const windowCache = new Map();
	const predictCache = new Map();

	ctx.effect(() => () => lifetime.abort(), 'dsh-prompt-predictor: cancel in-flight requests on unload');
	ctx.effect(
		() =>
			ctx.connection.fetch.register({
				path: SETTINGS_PATH,
				methods: ['GET', 'POST'],
				requestBody: 'buffered',
				fetch: (request) => handleSettings(ctx, config, request),
			}),
		'dsh-prompt-predictor: settings route',
	);
	ctx.inject(['llm'], (scope) => {
		scope.effect(
			() =>
				scope.connection.fetch.register({
					path: PREDICT_PATH,
					methods: ['POST'],
					requestBody: 'buffered',
					fetch: (request) => handlePredict(scope, config, request, lifetime.signal, windowCache, predictCache),
				}),
			'dsh-prompt-predictor: prediction route',
		);
	});
}
