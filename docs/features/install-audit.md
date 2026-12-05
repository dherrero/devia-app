# Install audit

Status: implemented (rules, enforcement in main, and the review step in both modals; only tested with fakes and local folders)
Verified: 5483b7cad2ababb7fafecf18b745ca57872493f0

## Purpose

Before a skill or an MCP server is installed, Devia scans it, shows what it found and requires an explicit acknowledgement of the serious findings (S-72). Both end up inside every agent: a skill is text the agent obeys and may ship scripts, an MCP server is a process that receives the user's environment. It is a detector, not a guarantee.

## Does

- Rules (`src/shared/domain/install-audit.ts`: `auditSkillFiles`, `auditMcpConfig`), three levels (`info`, `warn`, `severe`). Skills: a symlink leaving the folder, a script that downloads and runs code (`curl | sh`), `eval` of a download, a recursive delete of the root or home, a read or send of keys or `.env`, and hidden or reversing Unicode (bidirectional, zero-width, control, tag characters, line separators) in markdown files are `severe`; the same text patterns are only `warn` inside markdown. Prompt-injection phrases (English and Spanish), executables, binaries and files over the cap are `warn`. MCP: a command that downloads and runs, a secret typed into `args`, and a filesystem server rooted at `/`, `~`, `$HOME`, `/home` or `/Users` are `severe`; an unpinned `npx`/`bunx`/`uvx` package and env keys missing from `allowedEnvKeys` are `warn`.
- Text is judged in overlapping windows over the WHOLE file the reader hands over (up to 256 KiB; the same helper as the guards), so padding cannot hide a phrase; patterns are bounded.
- Skills (`src/main/features/skills/infrastructure/skill-file-reader.ts:readSkillFiles`): opens with `O_NOFOLLOW`, never follows a symlink (one leaving the folder, or dangling, is reported), caps 200 files, 256 KiB per file, 3000 entries and depth 8. Whatever the audit does not read is itself reported: a folder with more than it reads or deeper is `incomplete-scan` (severe), an oversize or binary SCRIPT is `not-scanned` / `binary-script` (severe), an oversize text or a binary asset is only a warning. Every file carries a short content digest.
- Enforcement in main: `SkillInstaller.install` (`auditGate`) audits every picked skill BEFORE the snapshot, the cache and the links, all or nothing and failing closed; `InstallMcpUseCase.execute` audits the validated candidate before the snapshot and any write. A severe finding whose id is not in `acknowledged` returns `blocked: true` with the findings and installs nothing. Finding ids carry the skill name and the content digest (`skill:<rule>:<skill>/<path>#<digest>`), so an acknowledgement does not carry over to changed content or to another skill's file with the same name. A refused install keeps the discovery clone, so the confirmation installs what was reviewed. There is NO exemption by id: borrowing the id of one of Devia's own servers does not skip the audit.
- IPC `skills:audit` (only on a `discoveryId`, the clone Devia already made) and `mcp:audit` return findings for the UI.
- UI: `AuditFindingsComponent` (`src/renderer/app/shared/components/audit-findings/`) lists warnings and serious findings as text with a checkbox per serious one; the Skills modal shows it as a `review` stage after the picker, the MCP modal in place of the custom form. Main's own refusal shows the same review.
- Trail: audit-log entries `install-audit:blocked`, `install-audit:confirmed`, `install-audit:skill:<ruleId>`, `install-audit:mcp:<ruleId>` and `install-audit:failed`, with the agent `devia` and the project, never a path or content.

## Does NOT

- Does NOT guarantee safety: it is pattern based, and a skill can hide intent behind indirection, split strings or a language the rules do not know.
- Does NOT scan what is already installed.
- Does NOT use the network or a reviewing agent, and never executes what it scans.
- Does NOT audit servers written by hand into `mcp-servers.json` or `.mcp.json` (or by an agent with file access): they never pass through `mcp:install`.
- Does NOT read what is over the caps; it reports that instead (see above). The MCP arguments are scanned up to 200 args of 8 KiB; more than that is `oversize-args` (severe).
- Does NOT treat prose in `SKILL.md` that tells the agent to run something as serious: it is a `warn`.
- Does NOT read the cached copy: it audits the source folder, while the cache may serve an older copy of the same source that was audited when it was installed.

## Entry points

- `src/shared/domain/install-audit.ts:auditSkillFiles`, `auditMcpConfig`, `missingAcknowledgement`
- `src/main/features/skills/infrastructure/skill-installer.ts:SkillInstaller` (`auditGate`)
- `src/main/features/skills/application/audit-skills.use-case.ts:AuditSkillsUseCase`
- `src/main/features/mcp/application/install-mcp.use-case.ts:InstallMcpUseCase` (`execute`, `audit`)
- `src/renderer/app/shared/components/audit-findings/audit-findings.component.ts`

## IPC / MCP surface

`skills:audit`, `mcp:audit`; `acknowledged` on `skills:install` and `mcp:install`; `blocked` and `findings` on their results. No MCP tool.

## Persistence

None. Findings live in the renderer while the review is open; the trail goes to the audit log.

## Config

None.

## Gotchas

- Changing the exposure of an installed MCP server re-applies it without a new audit (`execute(req, { audited: true })`, never set from IPC); a refused MCP install is not logged in main because its args hold the secret found.
- Findings carry only a rule id, a level and a location (a relative path inside the skill, or `args[i]` / an env key name for an MCP): never the matched text or an argument or env value.
- Ids are stable (`<subject>:<ruleId>:<where>`); what the user ticks is checked against a fresh audit, never trusted.

## Tests

`src/shared/domain/install-audit.test.ts`, `skill-file-reader.test.ts`, `skill-installer.audit.test.ts` (including the review-fix cases), `audit-skills.use-case.test.ts`, `install-mcp.audit.test.ts`, `tools/install-audit-i18n.test.ts`, `audit-findings.component.spec.ts`, `skills-modal.audit.spec.ts`, `mcp-modal.audit.spec.ts`.

## Unverified

- Installing from a real GitHub source and from a real catalog entry in the live modals.
- The rules against real-world skills (false positives on documentation that mentions `curl | sh` are expected to be `warn` only).
- Windows paths and junctions in the reader.

## Related

- [skills.md](skills.md), [mcp.md](mcp.md), [security.md](security.md), [guards.md](guards.md), [../architecture/security-guards.md](../architecture/security-guards.md)
