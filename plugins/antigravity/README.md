# Antigravity

Gemini and Claude models in Pi Roam through the `agy` CLI (`agy acp`), using that command's own Google sign-in.

## Current scope (v0.1.0)

`estebanforge.antigravity` implements Path A as a **text-only chat model provider**:

- `agy acp` runs as a streaming model backend inside an isolated empty temporary working directory so it does not browse the worker's directory.
- Permission requests from `agy` fail closed (denied automatically).
- Pi Roam's native tool definitions are not yet forwarded as `toolcall_*` events; `acp/client.ts` and `acp/stream.ts` keep optional `mcpServers` and `onPermission` hooks open for future MCP bridge parity.
- Image input is not yet forwarded; models advertise `input: ["text"]`.
- Context window sizes (`200k` Claude / `1M` Gemini) and `0` cost rates are defaults. When ACP omits token usage counters, client-side estimates are used.

## Set it up

1. Install this plugin on the machine running Pi Roam:

   ```sh
   pi-roam plugin install npm:@estebanforge/pi-roam-antigravity
   ```

   (Or install the entire monorepo from git with `pi-roam plugin install git:github.com/EstebanForge/pi-roam-plugins`.)

2. Ensure `agy` is installed on that machine and signed in by running `agy` in a terminal once.
3. In Pi Roam, open Settings for the place whose sessions should use it, choose **New here**, then **Antigravity**.

## Development

```sh
npm run check
npm test
```

Tests run against `test/fake-agy.mjs` and need no login or network access.
