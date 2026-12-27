// Config values: a `!command` runs once (output cached), an uppercase name is an environment variable, anything else is
// a literal. Ported from pi-web-providers' config-values.ts.

import { execSync } from "node:child_process";

const commandCache = new Map<string, { value?: string; errorMessage?: string }>();
const COMMAND_TIMEOUT_MS = 10_000;

export function resolveConfigValue(reference: string | undefined): string | undefined {
	if (!reference) return undefined;
	if (reference.startsWith("!")) {
		const cached = commandCache.get(reference);
		if (cached) {
			if (cached.errorMessage) throw new Error(cached.errorMessage);
			return cached.value;
		}
		try {
			const output = execSync(reference.slice(1), { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: COMMAND_TIMEOUT_MS }).trim();
			const value = output.length > 0 ? output : undefined;
			commandCache.set(reference, { value });
			return value;
		} catch (error) {
			// A failed command is not cached: the next call tries again instead of failing until restart.
			commandCache.delete(reference);
			throw error;
		}
	}
	const envValue = process.env[reference];
	if (envValue !== undefined) return envValue;
	if (/^[A-Z][A-Z0-9_]*$/.test(reference)) return undefined;
	return reference;
}

/** Whether `reference` is a secret lookup (env name or command) rather than a literal value. */
export function isSecretReference(reference: string): boolean {
	return reference.startsWith("!") || /^[A-Z][A-Z0-9_]*$/.test(reference);
}
