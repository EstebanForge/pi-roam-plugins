# Glossary

Terms used across the plugins and the ACP core. Domain language only; decisions live in `docs/adr/`.

- **ACP core** — the shared module `@estebanforge/pi-roam-acp-core` that owns the ACP client, the loopback MCP bridge, the text-only and bridged streams, tool parking, steering, empty-answer continuation, transient startup retry, usage and session lifecycle for every ACP model provider, and the shared provider facet and worker wiring (`defineAcpProviderFacet` / `defineAcpProviderWorker`).
- **Provider adapter** — the small interface a provider plugin implements for the ACP core: how to spawn its CLI, its model and effort config options, its permission policy, its optional transient startup error and its empty-answer policy.
- **Text-only stream** — the ACP core's stream used when no tools are declared (plain chat, compaction): the transcript is flattened into one prompt and answered without the MCP bridge.
- **Bridged stream** — the ACP core's stream used when tools are declared and a session id exists: Pi Roam's tools are exposed through the loopback MCP server and tool calls park until Pi Roam returns their results.
- **Parked call** — one MCP `tools/call` whose HTTP response stays open while the stream ends with a `toolCall` block; the next stream call answers it with Pi Roam's tool result.
- **Steering** — a new user message that arrives after tool results while a turn is in flight: the in-flight turn is cancelled and settled before the new prompt is sent.
- **Empty-answer continuation** — when a prompt ends with only thoughts and no reply or tool call, the ACP core continues the same session with a corrective prompt (a *nudge*) before reporting a failure.
- **Transient startup error** — a provider's startup failure that is safe to retry on a fresh session (for example agy's model catalog not loaded yet); each provider adapter declares whether it has one and how to detect it.
- **Approval core** — the shared module `@estebanforge/pi-roam-approval-core` that owns the approval gate loop (memoized request, argument-change and state-fingerprint refusal, edited-draft mapping, raise/park/resume, refusal wording), the shared approval request schemas, the approval card form and result card, and the approval plugin kit (the request definition, server facet, web facet and worker extension each plugin wires).
- **Approval policy** — the small interface a plugin implements for the approval core: which tools are gated and what to ask about them, the request kind it raises, the refusal noun, and optionally an edited-draft mapping and an external state fingerprint.
- **Voice runtime** — the module `plugins/voice-input/lib/runtime.ts` that owns one server generation's speech process, model download, model-change listeners and runtime paths; the server facet hands it to the speech services and the route handlers.
- **Session core** — the shared module `@estebanforge/pi-roam-session-core` that owns the session's working folder on the machine Pi Roam's server runs on (`sessionFolder`, with a typed remote/unavailable refusal) and the extension-tool bridge (`roamTools`, adapting ported extension `ToolDefinition`s into Pi Roam direct tools).
- **agy model grammar** — the shared module `@estebanforge/pi-roam-agy-models` that owns the agy model tiers and their order, the tier suffix split, effort-capable families, the hidden-family filter, the thinking-level to tier mapping and nearest-tier clamping, shared by the Antigravity provider and ask-peer.

