# Keep computer awake

Status: implemented
Verified: fd5e1f6

## Purpose

S-103: Telegram remote control and scheduled routines only work while the computer is awake. A footer switch stops the OS from idle-suspending it.

## Does

- Footer switch (coffee icon, `KeepAwakeToggleComponent`), On / Off. On holds back idle suspension; the screen may still turn off and lock.
- While the user has never clicked it, it is on if Telegram is enabled or there is scheduled work, evaluated live (`resolveKeepAwake`). The first click stores `keepAwake` and that choice always wins.
- Scheduled work = an enabled routine with a next run, in any project, or a routine run in progress (`RoutinesBuilt.hasScheduledWork`).
- Turning it off shows a toast naming what stops working: routines, routines and remote, or remote only (`keepAwakeWarning`). With neither there is no toast.
- All platforms: Electron `powerSaveBlocker('prevent-app-suspension')`.
- Windows: also a `powershell.exe` child calling `SetThreadExecutionState`, which ends when Devia exits. Linux: also `systemd-inhibit`, released on stdin EOF.
- It is the only owner of a sleep blocker: the Telegram feature no longer holds one.

## Does NOT

- Prevent a shutdown or lid-close sleep, nor a manual suspend on macOS and Windows.
- Keep the screen on or prevent screen lock.
- Have an "auto" mode (only while an agent works).
- Launch Devia at login, or keep it running after it is quit.
- Count an auto-continue waiting for a usage limit reset as scheduled work.
- Retry a failed OS helper on a timer (it is retried at the next refresh).
- UNVERIFIED: the Windows and Linux helpers have only unit tests; neither has run on a real machine. Antivirus or company policy may block the PowerShell child, leaving only the Electron blocker.

## Entry points

`src/main/features/keep-awake/index.ts:buildKeepAwakeFeature` — wiring
`src/main/features/keep-awake/application/keep-awake-service.ts:KeepAwakeService` — switch state
`src/main/features/keep-awake/infrastructure/awake-holds.ts:electronHold,helperHold` — OS holds
`src/shared/domain/keep-awake.ts` — rules
`src/renderer/app/layout/statusbar/keep-awake-toggle/keep-awake-toggle.component.ts` — footer switch

## IPC / MCP surface

`keepAwake:get`, `keepAwake:set`, `keepAwake:changed`. No MCP tools.

## Persistence

`keepAwake` in `~/.devia-app/config.json`, only after a click.

## Config

`DeviaConfig.keepAwake?: boolean`.

## Gotchas

- Linux: the inhibitor takes `sleep` in block mode, needed to stop a desktop's automatic suspend, so a manual suspend may also be refused while the switch is on (UNVERIFIED).
- Refreshes come from `config:set` (`ConfigChangeBus`) and from routine changes plus run start/end (`RoutinesDeps.onChange`). A new source of truth for the default needs its own refresh call.
- The PowerShell script carries no double quotes: Windows argv quoting would mangle them.

## Tests

`src/shared/domain/keep-awake.test.ts`, `src/main/features/keep-awake/**/*.test.ts`, `src/main/features/routines/index.test.ts`, `keep-awake-toggle.component.spec.ts`.

## Related

[routines](routines.md), [telegram-controller](telegram-controller.md), [auto-continue](auto-continue.md).
