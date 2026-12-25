# Redact Secrets

Global tool-output redaction for Pi Roam, ported from `pi-redact-all`: secrets, certificates (X.509), PII and connection strings are masked in tool output before they reach the model, and in user messages before a request.

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-redact-secrets
```

Or install a local checkout during development:

```sh
pi-roam plugin install ./plugins/redact-secrets
```

## What it does

- Ten detection layers from `pi-redact-all` (`lib/`): vendor API-key patterns (`ghp_*`, `xoxb-*`, `AKIA*`, `npm_*`, `sk-*`, JWTs, ...), PEM/X.509/PGP blocks, vendor prefixes, Shannon entropy, ASN.1 DER sequences, context-anchored fields, sensitive file paths (`*.pem`, `id_rsa`, `.env`, `.aws/credentials`, ...), opt-in PII, and connection strings / URL credentials.
- Tool results: every direct tool result's text is redacted before it is committed (`afterTool`). Write tools (`write`, `edit`, `mcp__*__write*`) are left alone: their output is model output. Nested calls from code-mode scripts are left alone too; the script's own result is redacted.
- User messages: the text of a user message is redacted before the request (`beforeRequest`).
- Blocking: optional (`blockMode`), off by default. When on, a `read` of a sensitive path or a `bash` command that reads one is blocked, and a tool call whose input carries a secret is blocked.
- Partial private key reads: a `read` that returns the start of a private key without its end marks the path, so later chunks are redacted by path.

## Configuration

Optional `~/.config/pi/redact-all.json` (`$XDG_CONFIG_HOME/pi/redact-all.json`), the same JSON shape as `pi-redact-all`:

```json
{
  "mode": "mask",
  "blockMode": false,
  "layers": { "vendor": true, "pem": true, "prefix": true, "entropy": true, "asn1": true, "context": true, "path": true, "pii": false, "connection": true },
  "allowlistRegex": ["\\b[a-f0-9]{40}\\b"],
  "minEntropy": 4.5,
  "minLength": 32
}
```

Matched spans become `[REDACTED:<type>]`; the rest of the text is unchanged.

## Development

```sh
npm run check
npm test
```

## Known limitation

Compaction (Pi Roam's summarizer) reads the conversation's stored entries directly and does not run `beforeRequest`. A secret typed by a person in a message that later falls into a compaction range can reach the summarizer, and through the summary stay in the context. Pi Roam 1.10 exposes no hook to redact a message before it is stored; tool output is redacted before it is committed and user messages are redacted on every request.
