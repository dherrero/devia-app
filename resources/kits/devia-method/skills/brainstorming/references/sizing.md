# Sizing the work

One place for how big a piece of work is and what that size adds. `brainstorming`, `writing-plans` and `requesting-code-review` read it; none of them repeats it.

## The tiers

| Tier | The spec | What changes |
|------|----------|--------------|
| A small change | a short one: what you already covered together, written down | unchanged |
| A project | the full written design, with a builder check | unchanged |
| Sensitive | the full written design, with a builder check, even if the change is small | adds the controls below |

The tier is the highest any signal reaches: files touched, design ambiguity, a public contract or a new dependency, and the triggers below. Say it in one line so the user can correct it.

## Triggers

The change touches or alters any of these (nearby is not enough):

1. authentication or authorization
2. user input: anything a person, a file or another program hands in
3. database queries
4. file paths built from input, or files read or written outside the project
5. external API calls or network requests
6. cryptography
7. secrets or credentials: keys, tokens, passwords, their storage or logging

The project's `AGENTS.md` may add its own.

## Who can move the tier

When a trigger applies, you never lower the tier on your own. The user may change it in either direction.

## What Sensitive adds

- The full written design and the builder check, even when the change is small.
- In the plan's `Review Focus`, one line per trigger the change touches, each with the test that pins it.
- A fresh review pass centred on security, whose report gives a verdict per trigger.
