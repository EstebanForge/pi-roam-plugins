# Plugins for Pi Roam

Plugins for [Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam). Each folder in `plugins/` is a standalone npm package and Pi Roam plugin.

| Plugin | What it does |
| --- | --- |
| [Antigravity](plugins/antigravity/README.md) | Gemini and Claude models in Pi Roam through the `agy` CLI (`agy acp`), with that command's own Google login |

## Install

Requires Pi Roam 1.10 or newer. On the machine your Pi runs on, while it runs:

```sh
pi-roam plugin install git:github.com/EstebanForge/pi-roam-plugins
```

Or install a local checkout during development:

```sh
pi-roam plugin install ./plugins/antigravity
```

## Development

```sh
npm run verify
```

Each plugin tests against a fake CLI binary and needs no login or network. See [AGENTS.md](AGENTS.md) for conventions.

## License

MIT (`LICENSE`).
