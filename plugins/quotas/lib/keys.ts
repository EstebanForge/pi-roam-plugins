// API key lookup for the providers that take one: environment variables first, then the pi-couch keys file
// (~/.config/pi-couch/keys.json), so existing keys keep working after the port.

import fs from "node:fs";
import path from "node:path";

export function readApiKey(
	env: Record<string, string | undefined>,
	home: string,
	envVars: readonly string[],
): string {
	for (const name of envVars) {
		const value = env[name];
		if (value !== undefined && value !== "") return value;
	}
	let raw: string;
	try {
		raw = fs.readFileSync(path.join(home, ".config", "pi-couch", "keys.json"), "utf8");
	} catch {
		return "";
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return "";
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return "";
	const map = parsed as Record<string, unknown>;
	for (const name of envVars) {
		const value = map[name];
		if (typeof value === "string" && value !== "") return value;
	}
	return "";
}
