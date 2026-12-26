# Telegram remote control

Status: implemented
Verified: b08bff62130756f1e2eb66ac2578efbef65c2823

## Purpose

An in-process Telegram bot that drives Devia runs from a phone and mirrors them in the app, with file relay back to the chat. Works only while Devia is open.

## Does

- Long-poll bot (`TelegramPoller`, `src/main/features/telegram-controller/infrastructure/telegram-poller.ts`) with a client-side timeout (`longPollSec` default 30, body timeout +5 s) and `wake()`; the feature wires `powerMonitor('resume') → wake()`, so a dead socket reconnects at once after sleep. It holds no sleep blocker of its own: [keep-awake](keep-awake.md) does (on by default while Telegram is enabled, unless the user turned the switch off).
- `CommandRouter` (`application/command-router.ts`) implements `/projects`, `/use <path>`, `/status` (active project, run state, agent, mode, git branch/working-tree state, the session's context-usage % and accumulated cost from the S-7 `SessionStats` rollup), `/stop [project]`, `/clean [project]`, `/mode plan|apply|yolo`, `/agent`, `/subagents`, `/killsub <id|all>` (S-56 workers of other agents), `/sync`, `/exec <cmd>` and `!<cmd>` (gated by `remoteControl.allowShell`), `/help`, `/start`. Free text becomes an instruction on the active project through the `RunGateway` (`src/main/shared/run-gateway.ts`); a remote run carries `origin: 'remote'`, also persisted on queued items.
- S-56 (see [cross-agent.md](cross-agent.md)): when a REMOTE plan run calls `devia_assign_agents`, the router shows the question as plain text in the run's chat and keeps it pending per project; the next messages are parsed as the answer (`1. b  2. c`), several messages may complete it, only the unreadable lines are asked again, `saltar` keeps every role with the main agent, and a pending question dies with its run. A suggested clean cut (S-70) gets one line per suggestion, for a closed task or a finished spec, only in the chat that drives the project ([checkpoint.md](checkpoint.md)). A worker that ends gets one line (`A · pi · desarrollo · T-1: DONE`); nothing is sent while it works. `/stop` and `/clean` also cancel the project's workers.
- `/clean` stops the in-flight run first (`ResetSessionUseCase` → `registry.stopProject`), resets the session, clears the visible thread (event `session:reset` → `AppStateService.resetSessionLocal`) and drops the pending queue.
- Inbound attachments (photo, document, video, audio) are downloaded, saved through `AttachmentEnricher` and appended to the caption for the agent to Read; album without caption gets a prompt to resend ([attachments.md](attachments.md)).
- Optional desktop → chat mirror (`remoteControl.mirrorDesktop`, default off): user prompt (`👤`) and agent reply labelled `*[project]*`; Telegram → desktop is always mirrored in the app.
- UI tools over Telegram: the run is `origin: 'remote'`, so only tools that need no desktop survive (`devia_todo`, `devia_notify`, `devia_skill`, plus `devia_send_file` when `canSendFiles`). Since S-76, while the relay is connected a remote run ALSO gets the cards one tap can answer, drawn as inline buttons: `devia_ask_user`, `devia_confirm` and `devia_assign_agents`. `devia_plan_approve`, `devia_request_review` and `devia_pick` stay withheld: each needs the desktop (switch the run mode and queue the follow-up, open the diff, browse files), so a button could only pretend to answer them; the agent learns the plain-text equivalent from `infrastructure/ui-tools-protocol.ts` and `remote-protocol.ts`. A runtime safety net auto-answers an agent's OWN built-in picker with a canned "you're on Telegram, re-ask as text" result instead of waiting for the 5-minute kill. ACP permission requests are left untouched.
- Cards as buttons (S-76): `RunInteraction` publishes a blocking card of a remote run as a gateway `ask` event (`onRemoteAsk`, `RemoteCard` from `src/shared/domain/remote-card.ts`: one step per question, each option already holding the exact answer text the desktop card would send, so audit and the confirm "always" grant read it the same way); no kill timer while a phone user thinks. `application/card-resolver.ts` (`createCardResolver`) keeps one `PendingCard` per call and `application/card-keyboard.ts` renders a step (`renderStep`) with `callback_data` = `<token>:<step>:<action>` (≤ 64 bytes, never a label or a call id). A single choice answers on tap; `multiSelect` toggles ✅ marks and answers on "Enviar"; "Otra…" makes the next typed message the answer; a question with no options is answered by typing; several questions are asked one after another on the same message and answered once at the end. The router answers through `gateway.answerTool`, the same path the text relay used, then edits the message to `✔ <choice>` without buttons.
- Both surfaces, both directions (S-77): a run started from TELEGRAM draws its cards in the chat AND on the desktop too (`RunInteraction.fansOut()` is true for a remote run with `onRemoteAsk`), same first-answer-wins rule; a remote run with no relay that can ask keeps the plain-text answer and draws nothing. A run started from the DESKTOP also puts its `ask_user`, `confirm`, `assign_agents` and `request_review` cards in the chat whenever the relay is connected (`RunInteractionContext.fanOut`; no dependency on `mirrorDesktop`). The card is drawn on the desktop as always AND published through `onRemoteAsk`; the call id is remembered in `dualCalls` and `RunInteraction.answer(callId, content, source)` accepts only the FIRST answer (`dualAnswered`): the second never reaches the rendezvous or the agent's stdin. The loser is closed: a chat answer sends the renderer `card:answered` (`CardAnsweredEvent`, carrying the answer text): `AppStateService.recordQuestionAnswer` closes the pending question and writes the answer into the transcript exactly like a desktop answer (the answered-question card), and `UiToolsService.drop`s the other cards, as a desktop answer does; nothing is sent back to the agent, and a desktop answer publishes the gateway event `answered` so the router edits the chat message to `✔ Respondida en Devia`. The source travels as `registry.writeToolResult(project, id, content, source)`: the relay's `bindToolResult` passes `'remote'`, the IPC handlers default to `'desktop'`. A card in both places is stopped after 5 minutes like any other (S-102): the run is killed silently (no error line in the chat) and the buttons stay on both surfaces, where a tap resumes the session. The tool's own timeout is longer than that stop, so the agent is never told nobody answered. A desktop run keeps its desktop prompt (mandate, channel line) untouched. A review (S-102) arrives as its intro and file list with ✅ Dar por buena or typed comments; the diff itself is only in the app. `pick` stays desktop-only. A line typed while a card waits for text ("Otra…" or a question with no options) answers it even when the chat's active project differs from the run's identity.
- Button safety (S-76): `TelegramController.handleCallback` drops a tap whose chat is not the configured `chatId`, with no toast; the resolver accepts a tap only when its token is pending, comes from the message that holds that card, and names the step currently asked; the card is removed BEFORE the answer is delivered, so a double tap answers once; a stale, expired or unknown tap gets the toast "Esta pregunta ya no está activa". "Sí, siempre" is only produced by its own button. When the run ends, or on `/stop` and `/clean`, pending cards are edited to `⌛ Caducada` and their buttons removed (an orphaned card is not resumed).
- Degradation (S-76): with no button transport, or when sending the keyboard fails, the same card is asked as a numbered list and a typed number (or `1,3` on a multi-select, or free text where "Otra…" would apply) answers it; the original text form of the assignment question is kept only for a relay without buttons. If the keyboard AND the text cannot be sent, the agent gets a tool result telling it to ask in plain text instead of hanging.
- File output (S-32): `RunForwarder` accumulates the run's `file` events (deduped by path) and, after `finish()`, sends the text reply first (with `📎 N archivo(s) a continuación`) then the files via `TelegramClient.sendFile` / `sendMediaGroup` (multipart, one 429 retry honouring `retry_after` ≤ 30 s); `planFileBatches` orders photo+video albums, document albums, audio albums, max `MAX_MEDIA_GROUP` 10, each item with its own caption; an album that fails with 400 is retried item by item; a partly failed album rejects with `PartialUploadError`. Files are read one at a time by `readOutboundFile`: `open(O_RDONLY | O_NOFOLLOW)`, `fstat`, regular file with `nlink === 1`, same `dev`/`ino` as the admitted identity, exactly the validated `size` (≤ `MAX_UPLOAD_BYTES`), and only that many bytes are read from the handle. Refusals surface as `changed` / `hardlink` / `not-a-file` / `too-large` / `symlink` in one trailing `⚠️ No pude enviar: …` message.
- A user-stopped run (`end.error === 'stopped'` or `end.cancelReason === 'user'`) sends no files: `⏹️ *Detenido*` and one `⏹️ Ejecución detenida: no envié N archivo(s)` message, each pending file audited `failed:stopped`. Every upload outcome is audited (`delivered` / `failed:<reason>`, name and size only).
- A per-project promise tail makes the next run's reply wait for the previous run's uploads. Limits live in `src/shared/domain/outbound-file-policy.ts` (`MAX_UPLOAD_BYTES` 50 MB, `MAX_PHOTO_BYTES` 10 MB, `MAX_CAPTION_CHARS` 1024, `MAX_MEDIA_GROUP` 10).
- Expired Claude login (S-80, [claude-login.md](claude-login.md)): a run started from Telegram that ends with `login_expired` makes the router send the sign-in link (`sendLoginLink`) and take the next plain message as the code (`takeLoginCode`: `cancelar` cancels, `/commands` and `!exec` still run), delete that message best-effort (`IncomingMessage.deleteSelf` → `TelegramClient.deleteMessage`) and re-run the failed instruction; a second failing run joins the pending login, a rejected code sends a fresh link, and a stale login (`no_session`) lets the text run as a normal message. Needs `CommandRouterDeps.claudeLogin`; absent → the error is only reported.
- A guard hit (S-71, [guards.md](guards.md)): the router answers the gateway event `guard` with one line (`guard-line.ts`), only to the chat that drives the project, at most three per (run, rule) and then one "se repite"; a stop is always announced. The line carries the rule id, the tool name and the rule's description, never the command or the path.
- Language: every bot text and the `/` command menu follow the app language (11, [i18n](../reference/i18n.md)); changing it refreshes a connected bot.
- Routine runs (S-86, [routines.md](routines.md)) are invisible to the relay: the gateway subscriber returns early for any event whose project is a routine run key (`parseRoutineRunKey`), so nothing is mirrored, no card is drawn and no line is sent, even with `mirrorDesktop` on.
- Security: only the configured `chatId` is served (allowlist of one; older messages ignored); the bot token is sealed at rest with Electron `safeStorage` (`src/main/shared/secret-vault.ts`, AES-256-GCM fallback without a keychain) and redacted from the config view; shell passthrough off by default.
- A long command does not block the bot: after 2 s the next update is handled, so `/stop` works during `/exec`. `/exec` runs in its own process group, killed on timeout and on quit.
- Connection recovery: a failed `getMe` that is not about the token is retried (5 s, doubling up to 5 min; `wake()` retries at once), the first successful poll after an error restores `connected`, and overlapping `start`/`restart` calls leave a single poller. A message queued behind a remote run keeps its own reply forwarder for when its run starts, without replacing the active one.

## Does NOT

- Does NOT run in the background: closing Devia stops the bot.
- Does NOT offer plan approval, diff review or file pickers remotely (S-76 draws `ask_user`, `confirm` and `assign_agents` as buttons; the other three need the desktop and are asked as plain text).
- Does NOT support platforms other than Telegram (the `remoteControl` namespace is shaped to allow more).
- Does NOT serve more than one chat or user.
- Does NOT send files outside `workspaceRoot` (plus the run's live worktree), never secrets (code-constant denylist), never Devia's data dir, never hard links; uploads are not retried beyond the single 429 retry.
- Does NOT send a user-stopped run's files, nor auto-approve ACP permission requests on a remote run.
- A desktop mirror with a disconnected bot rejects `pushFile(s)` with `not-connected` (audited `failed:not-connected`).

## Entry points

- `src/main/features/telegram-controller/index.ts:buildTelegramControllerFeature` — wiring, power hooks
- `src/main/features/telegram-controller/application/telegram-controller.ts` — controller
- `src/main/features/telegram-controller/application/command-router.ts:CommandRouter` — commands
- `src/main/features/telegram-controller/application/card-resolver.ts:createCardResolver` / `card-keyboard.ts:renderStep` — cards of a remote run as inline buttons (S-76); `src/shared/domain/remote-card.ts` — the card model and its builders
- `src/main/features/telegram-controller/application/commands.ts` — command menu
- `src/main/features/telegram-controller/application/stream-text.ts` — reply chunking
- `src/main/features/telegram-controller/application/attachment-note.ts` — attachment note
- `src/main/features/telegram-controller/infrastructure/telegram-client.ts` — Bot API client, `sendFile`, `sendMediaGroup`
- `src/main/features/telegram-controller/infrastructure/telegram-poller.ts:TelegramPoller`
- `src/main/features/telegram-controller/infrastructure/shell-runner.ts` — gated shell
- `src/main/features/telegram-controller/ipc/telegram.ipc.ts`
- `src/main/shared/run-gateway.ts` — run submission and event stream
- `src/shared/domain/remote-control.ts` — status types
- `src/shared/domain/outbound-file-policy.ts` — limits and denylist

## IPC / MCP surface

- `remoteControl:get-status`, `remoteControl:test`, `remoteControl:restart`, `remoteControl:status` (push).

## Persistence

`config.remoteControl` in `devia-app.config.json` (token sealed); audit log (`<userData>/audit.log`) for file outcomes; attachments under `~/.devia-app/attachments/`.

## Config

`remoteControl.telegram.{enabled, botToken, chatId}`, `remoteControl.allowShell` (default false), `remoteControl.mirrorDesktop` (default false), `remoteControl.allowFileSend` (default true, read per run).

## Gotchas

- Questions the agent asks as plain text (plan approval, diff review, a relay without buttons) work by turns: the agent asks, ends the turn, the user replies in the next message of the same session. Button cards are different: the tool call blocks until the tap, and the MCP side still bounds the wait (5 minutes), after which the agent gets the timeout result and a late tap says the question is no longer active.
- `allowed_updates` is `['message', 'callback_query']`; without `callback_query` Telegram never delivers a tap. `sendMessage` returns the sent message only for a keyboard or the last chunk; `editMessageText` swallows "message is not modified" (a repeated tap).
- Verify with the real bot before trusting it: the delivery of `callback_query` and the look of the keyboards on a phone cannot be simulated.
- The desktop's `outbox:file` event fires AFTER `process:end`, routed by session identity; the thread card is labelled "For Telegram" and does not mean the upload happened.
- `devia_send_file` is an exfiltration channel: the layered defences (roots, deny roots, denylist, realpath, hard-link check, main revalidation, upload-time handle check) must never be relaxed ([security.md](security.md)).
- Telegram has no clickable UI, so `devia_notify` is MORE useful there than on desktop.

## Tests

`src/main/features/telegram-controller/**/*.test.ts` (router incl. the Claude login flow, poller, client incl. `deleteMessage`, forwarder, shell runner, card resolver, card keyboard), `src/shared/domain/remote-card.test.ts`, and the remote cases in `run-interaction.spawn.test.ts`, `ui-tools-policy.test.ts` and `run-instruction.use-case.test.ts`.

## Related

[telegram-controller/user-guide.md](telegram-controller/user-guide.md), [ui-tools.md](ui-tools.md), [outbox.md](outbox.md), [attachments.md](attachments.md), [security.md](security.md), [queue.md](queue.md)
