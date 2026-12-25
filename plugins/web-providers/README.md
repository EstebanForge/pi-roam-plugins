# Web Providers

Configurable web access tools with per-tool provider routing, ported from `pi-web-providers`. Reads the same config file: `~/.pi/agent/web-providers.json` (`$PI_CODING_AGENT_DIR/web-providers.json` when the folder is overridden).

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-web-providers
```

## Tools

Each tool is offered only when `tools.<capability>` maps it to a provider that supports it and whose credential resolves.

- `web_search(queries, maxResults?, options?)`: up to 10 queries per call, grouped markdown results with titles, URLs and snippets. Truncated to 2000 lines or 50 KB; the full text is saved to a temp file and the note names the path.
- `web_contents(urls)`: extract the main contents of one or more pages (Exa).
- `web_answer(queries, options?)`: answer up to 10 simple factual questions with web-grounded evidence.
- `web_research(input, options?)`: run a research brief to completion and return the report. Unlike the Pi extension, which dispatches asynchronously and posts the report later, the Pi Roam tool waits for the report (default cap 30 minutes, `settings.researchTimeoutMs`).

## Providers

| Provider | search | contents | answer | research | Credentials |
| --- | :---: | :---: | :---: | :---: | --- |
| Exa | yes | yes | yes | yes | `credentials.api` (`x-api-key`), `https://api.exa.ai` |
| Brave | yes | no | yes | yes | `credentials.search` (`X-Subscription-Token`), `credentials.answers` (answer and research), `https://api.search.brave.com` |

Brave search modes: `web`, `llm_context`, `news`, `videos`, `images` (`places` is not carried). Exa search options include `type`, `category`, `includeDomains`, `excludeDomains`, dates, `includeText`, `excludeText`, `systemPrompt`, `additionalQueries`, `userLocation` and `contents`. Provider defaults under `providers.<id>.options.<capability>` merge under per-call options; Exa search defaults start from `{ "type": "auto", "contents": { "text": true } }`.

## Config

```json
{
  "tools": { "search": "exa", "contents": "exa", "answer": "exa", "research": "exa" },
  "providers": {
    "exa": { "credentials": { "api": "EXA_API_KEY" } },
    "brave": { "credentials": { "search": "BRAVE_SEARCH_API_KEY", "answers": "BRAVE_ANSWERS_API_KEY" } }
  },
  "settings": { "requestTimeoutMs": 30000, "retryCount": 3, "retryDelayMs": 2000, "researchTimeoutMs": 1800000, "researchPollIntervalMs": 3000 }
}
```

Credential values (and `baseUrl`) resolve lazily at call time: a `!command` runs once and its output is cached, an uppercase name is an environment variable, anything else is a literal. Secrets are never printed.

The tools read the config on every call, so credential and option changes apply at once. Adding a tool that was not mapped at plugin load needs a plugin apply or reload.

## Not carried from the pi extension

The `/web-providers` TUI settings modal, the other providers (Claude, Codex, Cloudflare, Firecrawl, Gemini, Linkup, Ollama, OpenAI, Parallel, Perplexity, Serper, Tavily, Valyu, custom wrappers), Brave `places` mode, background contents prefetch and the contents cache, and async research dispatch with a saved report message.

## Development

```sh
npm run check
npm test
```
