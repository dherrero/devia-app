# Keep computer awake

Status: partial
Verified: e3c665e

## Purpose

S-103: a switch that stops the OS from idle-suspending, so Telegram and routines keep working.

## Does

- `KeepAwakeService` resolves the switch and drives the OS holds.

## Does NOT

- Prevent a manual suspend, a shutdown or lid-close sleep.

## Entry points

`src/main/features/keep-awake/application/keep-awake-service.ts:KeepAwakeService` — switch state

## IPC / MCP surface

None.

## Persistence

None.

## Config

`keepAwake?: boolean`.

## Gotchas

None.

## Tests

`src/shared/domain/keep-awake.test.ts`, `src/main/features/keep-awake/`.

## Related

[routines](routines.md), [telegram-controller](telegram-controller.md).
