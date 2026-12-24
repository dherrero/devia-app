# i18n glossary

Words the translations keep as they are, in every language:

| Term | Why |
|------|-----|
| worktree, commit, stash, push, pull request | git vocabulary users type and read in git |
| prompt, token, MCP, skill, spec, kanban, backlog | the names used by the agents and by Devia's board |
| Plan, YOLO, `apply`, `apply-yolo` | run mode names, also typed as `/mode` arguments |
| Claude, Codex, Gemini, Copilot, Cursor, OpenCode, Ollama, OpenRouter, Devia Method | product names |
| `/help`, `/use`, `/mode`, `kanban_verify_task`, environment variables, file names | typed or matched literally |
| `cancel`, `skip`, `all` | words the Telegram bot matches in replies |

Style:

- Form of address: `es`, `ca`, `de` and `it` are informal; `fr` uses *vous*; `pt` is European Portuguese. `ca` uses Valencian forms (`este`, `-ix` verbs).
- Keep button labels short: they sit in fixed-width toolbars and Telegram keyboards.
- Never rename or drop a `{{placeholder}}`; `tools/i18n-parity.test.ts` fails if you do.
- Telegram strings use `*bold*`, `_italic_` and backticks: keep them balanced.
