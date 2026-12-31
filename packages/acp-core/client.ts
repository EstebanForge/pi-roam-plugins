import { type ChildProcess, spawn } from "node:child_process";
import { type AcpPromptUsage, extractPromptUsage, type MappedUpdate, mapUpdate } from "./events.ts";
import { JsonRpcError, JsonRpcSession } from "./jsonrpc.ts";
import { killProcessTree, spawnDetached } from "./process-tree.ts";
import { redactText } from "./redact.ts";

const STDERR_TAIL_CAP = 8_192;
const INIT_TIMEOUT_MS = 20_000;
const SESSION_OP_TIMEOUT_MS = 20_000;
const CANCEL_KILL_GRACE_MS = 2_500;

/** Extension point for future MCP bridge parity (v0.2+). Empty in Path A. */
export interface AcpMcpServer {
	name: string;
	type: "http";
	url: string;
	headers: Array<{ name: string; value: string }>;
}

export interface AcpPermissionOption {
	optionId: string;
	kind?: string;
	name?: string;
}

export interface AcpConfigOption {
	id: string;
	currentValue?: string;
	options?: Array<{ value: string; name?: string; description?: string }>;
}

export interface AcpNewSessionResult {
	sessionId: string;
	configOptions: AcpConfigOption[];
}

/** How the core spawns a provider's CLI: command, arguments and the complete environment. */
export interface AcpSpawnSpec {
	readonly command: string;
	readonly args: readonly string[];
	readonly env: NodeJS.ProcessEnv;
}

export interface AcpClientInfo {
	readonly name: string;
	readonly version: string;
}

export interface AcpClientOptions {
	spawn: AcpSpawnSpec;
	cwd: string;
	clientInfo?: AcpClientInfo;
	/** Optional MCP servers passed to session/new (unused in Path A). */
	mcpServers?: () => AcpMcpServer[];
	/** Optional permission handler for session/request_permission. Default fail-closes. */
	onPermission?: (
		params: unknown,
	) => Promise<{ outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" } }>;
	onPermissionDenied?: (detail: string) => void;
	onUpdate?: (sessionId: string | null, update: MappedUpdate) => void;
}

export interface AcpPromptResult {
	stopReason: string;
	usage?: AcpPromptUsage;
}

/** One quota meter as the agent reports it (ACP `quota/status_update`). */
export type AcpQuotaMeter = {
	readonly meterId: string;
	readonly label?: string;
	readonly usedPercent?: number;
	readonly used?: number;
	readonly limit?: number;
	readonly remaining?: number;
	readonly window?: string;
	readonly resetsAt?: string;
	readonly status?: string;
};

export type AcpQuotaPool = {
	readonly poolId: string;
	readonly label?: string;
	readonly state?: string;
	readonly meters: readonly AcpQuotaMeter[];
};

export type AcpQuotaSnapshot = { readonly pools: readonly AcpQuotaPool[] };

/** What a provider said of a limit it reached: which window, and when it resets. */
export type AcpRateLimitInfo = {
	readonly rateLimitType?: string;
	readonly resetsAt?: string;
	readonly meterId?: string;
	readonly poolId?: string;
	readonly message?: string;
};

/** The provider refused the turn for a reached limit (ACP's -32003, or an error with `errorKind: "rate_limit"`). */
export class AcpQuotaError extends Error {
	readonly info: AcpRateLimitInfo;

	constructor(info: AcpRateLimitInfo, message?: string) {
		super(message ?? "quota reached");
		this.name = "AcpQuotaError";
		this.info = info;
	}
}

function parseQuota(raw: unknown): AcpQuotaSnapshot | undefined {
	if (typeof raw !== "object" || raw === null) return undefined;
	const pools = (raw as { pools?: unknown }).pools;
	if (!Array.isArray(pools)) return undefined;
	const out: AcpQuotaPool[] = [];
	for (const entry of pools) {
		if (typeof entry !== "object" || entry === null) continue;
		const pool = entry as Record<string, unknown>;
		if (typeof pool.poolId !== "string") continue;
		const meters: AcpQuotaMeter[] = [];
		for (const meterRaw of Array.isArray(pool.meters) ? pool.meters : []) {
			if (typeof meterRaw !== "object" || meterRaw === null) continue;
			const m = meterRaw as Record<string, unknown>;
			if (typeof m.meterId !== "string") continue;
			meters.push({
				meterId: m.meterId,
				...(typeof m.label === "string" ? { label: m.label } : {}),
				...(typeof m.usedPercent === "number" ? { usedPercent: m.usedPercent } : {}),
				...(typeof m.used === "number" ? { used: m.used } : {}),
				...(typeof m.limit === "number" ? { limit: m.limit } : {}),
				...(typeof m.remaining === "number" ? { remaining: m.remaining } : {}),
				...(typeof m.window === "string" ? { window: m.window } : {}),
				...(typeof m.resetsAt === "string" ? { resetsAt: m.resetsAt } : {}),
				...(typeof m.status === "string" ? { status: m.status } : {}),
			});
		}
		out.push({
			poolId: pool.poolId,
			...(typeof pool.label === "string" ? { label: pool.label } : {}),
			...(typeof pool.state === "string" ? { state: pool.state } : {}),
			meters,
		});
	}
	return { pools: out };
}

function quotaErrorOf(error: unknown): AcpQuotaError | undefined {
	if (!(error instanceof JsonRpcError)) return undefined;
	const data =
		typeof error.data === "object" && error.data !== null ? (error.data as Record<string, unknown>) : undefined;
	const rateLimit =
		typeof data?.rateLimit === "object" && data.rateLimit !== null
			? (data.rateLimit as Record<string, unknown>)
			: undefined;
	if (error.code !== -32003 && data?.errorKind !== "rate_limit") return undefined;
	const seconds = typeof rateLimit?.resetsAt === "number" ? rateLimit.resetsAt : undefined;
	const resetsAt =
		typeof data?.resetsAt === "string"
			? data.resetsAt
			: seconds !== undefined
				? new Date(seconds * 1000).toISOString()
				: undefined;
	return new AcpQuotaError(
		{
			...(typeof rateLimit?.rateLimitType === "string" ? { rateLimitType: rateLimit.rateLimitType } : {}),
			...(resetsAt !== undefined ? { resetsAt } : {}),
			...(typeof data?.meterId === "string" ? { meterId: data.meterId } : {}),
			...(typeof data?.poolId === "string" ? { poolId: data.poolId } : {}),
			message: error.message,
		},
		error.message,
	);
}

type PermissionOutcome = { outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" } };

function rejectPermissionOutcome(params: unknown): PermissionOutcome {
	if (typeof params !== "object" || params === null) return { outcome: { outcome: "cancelled" } };
	const options = (params as { options?: unknown }).options;
	if (!Array.isArray(options)) return { outcome: { outcome: "cancelled" } };
	const isValid = (opt: unknown): opt is AcpPermissionOption =>
		typeof opt === "object" &&
		opt !== null &&
		typeof (opt as { optionId?: unknown }).optionId === "string" &&
		typeof (opt as { kind?: unknown }).kind === "string";
	const rejectOnce = options.find((opt) => isValid(opt) && opt.kind === "reject_once") as
		| AcpPermissionOption
		| undefined;
	const rejectAlways = options.find((opt) => isValid(opt) && opt.kind === "reject_always") as
		| AcpPermissionOption
		| undefined;
	const anyReject = options.find((opt) => isValid(opt) && opt.kind?.startsWith("reject")) as
		| AcpPermissionOption
		| undefined;
	const picked = rejectOnce ?? rejectAlways ?? anyReject;
	return picked
		? { outcome: { outcome: "selected", optionId: picked.optionId } }
		: { outcome: { outcome: "cancelled" } };
}

/** Reads an ACP `configOptions` list (its selects, with their current values and choices). */
export function parseConfigOptions(raw: unknown): AcpConfigOption[] {
	if (!Array.isArray(raw)) return [];
	const out: AcpConfigOption[] = [];
	for (const entry of raw) {
		if (typeof entry !== "object" || entry === null) continue;
		const id = (entry as { id?: unknown }).id;
		if (typeof id !== "string" || !id) continue;
		const currentValue = (entry as { currentValue?: unknown }).currentValue;
		const options = (entry as { options?: unknown }).options;
		out.push({
			id,
			currentValue: typeof currentValue === "string" ? currentValue : undefined,
			options: Array.isArray(options)
				? options
						.filter(
							(o): o is { value: string; name?: unknown; description?: unknown } =>
								typeof o === "object" && o !== null && typeof (o as { value?: unknown }).value === "string",
						)
						.map((o) => ({
							value: o.value,
							...(typeof o.name === "string" ? { name: o.name } : {}),
							...(typeof o.description === "string" ? { description: o.description } : {}),
						}))
				: undefined,
		});
	}
	return out;
}

export class AcpClient {
	#child: ChildProcess;
	#rpc: JsonRpcSession;
	#opts: AcpClientOptions;
	#stderrTail = "";
	#closed = false;
	#exited = false;
	#cancelTimer: ReturnType<typeof setTimeout> | undefined;
	#quota: AcpQuotaSnapshot | undefined;

	constructor(opts: AcpClientOptions) {
		this.#opts = opts;
		this.#child = spawn(opts.spawn.command, [...opts.spawn.args], {
			cwd: opts.cwd,
			stdio: ["pipe", "pipe", "pipe"],
			env: opts.spawn.env,
			detached: spawnDetached,
			windowsHide: true,
		});

		this.#rpc = new JsonRpcSession({
			send: (frame) => {
				if (this.#closed || this.#exited || !this.#child.stdin?.writable) return;
				this.#child.stdin.write(`${frame}\n`);
			},
			onNotification: (method, params) => {
				if (method === "quota/status_update") {
					const quota = parseQuota(params);
					if (quota !== undefined) this.#quota = quota;
					return;
				}
				if (method !== "session/update") return;
				if (typeof params !== "object" || params === null) return;
				const p = params as { sessionId?: unknown; update?: unknown };
				const sessionId = typeof p.sessionId === "string" ? p.sessionId : null;
				const mapped = mapUpdate(p.update);
				if (mapped) this.#opts.onUpdate?.(sessionId, mapped);
			},
			onRequest: async (method, params) => {
				if (method === "session/request_permission") {
					if (this.#opts.onPermission) return this.#opts.onPermission(params);
					this.#opts.onPermissionDenied?.("Permission request denied.");
					return rejectPermissionOutcome(params);
				}
				throw new Error(`Unsupported ACP client request: ${method}`);
			},
			onOverflow: () => {
				killProcessTree(this.#child, "SIGKILL");
			},
		});

		// Prevent EPIPE on stdin write after unexpected child exit from crashing the worker.
		this.#child.stdin?.on("error", (err) => {
			this.#exited = true;
			this.#rpc.abortAll(new Error(`ACP stdin error: ${redactText(err.message)}`));
		});
		this.#child.stdout?.setEncoding("utf8");
		this.#child.stdout?.on("data", (chunk: string) => {
			this.#rpc.feed(chunk);
		});
		this.#child.stderr?.setEncoding("utf8");
		this.#child.stderr?.on("data", (chunk: string) => {
			this.#stderrTail = (this.#stderrTail + chunk).slice(-STDERR_TAIL_CAP);
		});
		this.#child.on("error", (err) => {
			this.#exited = true;
			this.#clearCancelTimer();
			this.#rpc.abortAll(new Error(`ACP error: ${redactText(err.message)}`));
		});
		this.#child.on("close", (code, signal) => {
			this.#exited = true;
			this.#clearCancelTimer();
			const tail = redactText(this.#stderrTail.trim());
			const suffix = tail ? `: ${tail.slice(-300)}` : "";
			this.#rpc.abortAll(new Error(`ACP exited (code=${code ?? "null"}, signal=${signal ?? "null"})${suffix}`));
		});
	}

	#clearCancelTimer(): void {
		if (!this.#cancelTimer) return;
		clearTimeout(this.#cancelTimer);
		this.#cancelTimer = undefined;
	}

	async initialize(): Promise<void> {
		await this.#rpc.request(
			"initialize",
			{
				protocolVersion: 1,
				clientCapabilities: {
					fs: { readTextFile: false, writeTextFile: false },
					terminal: false,
				},
				clientInfo: this.#opts.clientInfo ?? { name: "estebanforge.acpcore", version: "0.1.0" },
			},
			INIT_TIMEOUT_MS,
		);
	}

	/** Opens a session; `meta` goes as `_meta` (a provider's session options, such as Claude's disabled built-ins). */
	async newSession(cwd: string, meta?: unknown): Promise<AcpNewSessionResult> {
		const mcpServers = this.#opts.mcpServers?.() ?? [];
		const params = meta === undefined ? { cwd, mcpServers } : { cwd, mcpServers, _meta: meta };
		const result = await this.#rpc.request<{ sessionId?: unknown; configOptions?: unknown }>(
			"session/new",
			params,
			SESSION_OP_TIMEOUT_MS,
		);
		if (typeof result?.sessionId !== "string" || !result.sessionId) {
			throw new Error("ACP session/new returned no sessionId");
		}
		return {
			sessionId: result.sessionId,
			configOptions: parseConfigOptions(result.configOptions),
		};
	}

	/** Resumes an existing session without replaying its history (ACP `session/resume`), answering its config options. */
	async resumeSession(sessionId: string, cwd: string, meta?: unknown): Promise<{ configOptions: AcpConfigOption[] }> {
		const mcpServers = this.#opts.mcpServers?.() ?? [];
		const params = meta === undefined ? { sessionId, cwd, mcpServers } : { sessionId, cwd, mcpServers, _meta: meta };
		const result = await this.#rpc.request<{ configOptions?: unknown }>(
			"session/resume",
			params,
			SESSION_OP_TIMEOUT_MS,
		);
		return { configOptions: parseConfigOptions(result?.configOptions) };
	}

	/** The account quota the agent last pushed (`quota/status_update`), until it pushes another. */
	quota(): AcpQuotaSnapshot | undefined {
		return this.#quota;
	}

	/** Sets a select config option; answers the session's config options after the change when the adapter lists them. */
	async setConfigOption(sessionId: string, configId: string, value: string): Promise<AcpConfigOption[] | undefined> {
		const result = await this.#rpc.request<{ configOptions?: unknown }>(
			"session/set_config_option",
			{ sessionId, configId, value },
			SESSION_OP_TIMEOUT_MS,
		);
		return Array.isArray(result?.configOptions) ? parseConfigOptions(result.configOptions) : undefined;
	}

	async prompt(sessionId: string, prompt: Array<{ type: "text"; text: string }>): Promise<AcpPromptResult> {
		try {
			const result = await this.#rpc.request<{ stopReason?: unknown; usage?: unknown }>(
				"session/prompt",
				{ sessionId, prompt },
				0,
			);
			return {
				stopReason: typeof result?.stopReason === "string" ? result.stopReason : "end_turn",
				usage: extractPromptUsage(result),
			};
		} catch (error) {
			throw quotaErrorOf(error) ?? error;
		} finally {
			this.#clearCancelTimer();
		}
	}

	cancel(sessionId: string): void {
		this.#rpc.notify("session/cancel", { sessionId });
		if (this.#cancelTimer || this.#closed || this.#exited) return;
		this.#cancelTimer = setTimeout(() => {
			if (!this.#exited) killProcessTree(this.#child, "SIGTERM");
		}, CANCEL_KILL_GRACE_MS);
	}

	async closeSession(sessionId: string): Promise<void> {
		if (this.#closed || this.#exited) return;
		try {
			await this.#rpc.request("session/close", { sessionId }, 5_000);
		} catch {
			// Optional in ACP; ignore method-not-found and teardown errors.
		}
	}

	async close(): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		this.#clearCancelTimer();
		this.#rpc.abortAll(new Error("ACP client closed"));
		if (!this.#exited) killProcessTree(this.#child, "SIGTERM");
		await new Promise<void>((resolve) => {
			if (this.#exited) {
				resolve();
				return;
			}
			const timer = setTimeout(() => {
				if (!this.#exited) killProcessTree(this.#child, "SIGKILL");
				resolve();
			}, 2_000);
			this.#child.once("close", () => {
				clearTimeout(timer);
				resolve();
			});
		});
	}
}
