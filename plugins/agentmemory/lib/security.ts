// Plaintext bearer auth guard, ported from pi-agentmemory: warns once when AGENTMEMORY_SECRET is sent over plain
// HTTP to a non-loopback host, and throws when AGENTMEMORY_REQUIRE_HTTPS=1.

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function normalizedHostname(hostname: string): string {
	return hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

export function usesPlaintextBearerAuth(baseUrl: string, secret?: string): boolean {
	if (!secret) return false;
	try {
		const parsed = new URL(baseUrl);
		return parsed.protocol === "http:" && !LOOPBACK_HOSTS.has(normalizedHostname(parsed.hostname));
	} catch {
		return false;
	}
}

export function plaintextBearerAuthMessage(baseUrl: string): string {
	return `agentmemory: AGENTMEMORY_SECRET is configured for plaintext HTTP to ${baseUrl}. Bearer tokens and memory payloads can be observed on the network; use HTTPS or an SSH tunnel.`;
}

let warned = false;

export function resetPlaintextBearerAuthWarning(): void {
	warned = false;
}

export function guardPlaintextBearerAuth(baseUrl: string, secret?: string): void {
	if (!usesPlaintextBearerAuth(baseUrl, secret)) return;
	const message = plaintextBearerAuthMessage(baseUrl);
	if (process.env.AGENTMEMORY_REQUIRE_HTTPS === "1") throw new Error(message);
	if (warned) return;
	warned = true;
	console.warn(message);
}
