# Background Bash

Runs shell commands detached in the background on the session's machine, reads and waits on their output, kills them, and wakes the agent with the exit state when they finish. Ported from `pi-bg-bash`.

## Tools

- `bash_background({ command, cwd?, waitFor?, waitForTimeout? })`: starts `command` detached in its own process group (stdout and stderr to a per-job log), returns a task id `bg-1`, `bg-2`, ... at once. With `waitFor` (text or JavaScript regex) it returns as soon as the output matches while the command keeps running, or when the command exits first (exit code and output).
- `bash_output({ id, offset?, latest?, filter? })`: reads the job's log from a byte offset (pass the previous `nextOffset`), or the newest `latest` bytes; `filter` keeps only lines matching a JavaScript regex (max 200 characters, matched on the first 4000 characters of a line). Up to 64 KB per call.
- `bash_wait({ ids, mode?, timeout? })`: waits for any (default) or all of the given ids, up to 120 s; unknown ids are reported at once and not waited for; returns each job's state and the last 1200 bytes of output, or the snapshot so far on timeout. A job it reports as finished posts no later wake.
- `bash_kill({ id })`: marks the job killed, sends SIGTERM to its process group, then SIGKILL after 2 s if it is still alive. A killed job posts no wake message.
- `bash_tasks({ all? })`: lists running jobs and the ten most recent finished ones (all with `all: true`).

## Behaviour

- Jobs run on the machine the session's bash runs on; a session working on another machine is refused (like git-me and ask).
- State lives in the conversation's `BgDoc` Durable document (`estebanforge.backgroundbash.jobs`), so it survives worker restarts and replays with the conversation.
- One Durable watcher task per job (background, not counted for idle or conversation aborts) is created right after the process starts and polls the process and the exit-code file (the shell wrapper writes `$?` there). Liveness compares the process identity (kernel boot id and `/proc/<pid>/stat` start ticks) where `/proc` is readable, so a reused pid after a reboot is not mistaken for the job. On exit it records the status and exit code and submits a steer message into the conversation: exit state, duration, command, and the last 2000 bytes of output. The agent wakes and can report or continue. A job a tool already reported (`waitFor` exit, `bash_wait`) or one killed posts no wake. While a `waitFor` call is watching, the watcher holds its wake until the call settles. Jobs that finish together post one message each (no grouping).
- Killing (`bash_kill`, or aborting the watcher task) signals the job's process group, also when the wrapper exited but a background child of the group still lives.
- Logs and exit files live under `$XDG_STATE_HOME/pi-roam-bg/<dir>/` (default `~/.local/state`), where `<dir>` is a random per-conversation token kept in the document (the conversation id is the same in every worker). Directories are created `0700`, logs `0600`; directories older than 7 days are removed when a new job starts.

## Not carried from the pi extension

The `/bg` picker, footer count and widget, `ctrl+shift+b` promotion of a foreground call, the log viewer, permission annotations, deferred tool loading, `bash_watch` output events, the `hold` parameter, and the 7-day log cleanup. The built-in `bash` tool is left unchanged; background runs use `bash_background` (not a `background` flag on `bash`).

## Install

```sh
pi-roam plugin install npm:@estebanforge/pi-roam-background-bash
```

## Development

```sh
npm run check
npm test
```
