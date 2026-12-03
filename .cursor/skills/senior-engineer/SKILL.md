---
name: senior-engineer
description: Enforces a pre-edit plan, minimal repo-accurate diffs, and terminal verification before marking work complete. Use before editing code, fixing bugs, implementing features, or when the user invokes senior-engineer or /create-skill discipline.
---

# senior-engineer

The same rules are **always on** in this repo via [`.cursor/rules/senior-engineer.mdc`](../../rules/senior-engineer.mdc).

## Before any file edit

Write a **4-line plan** in the chat (exact headings):

1. **Target Files** — paths you will touch
2. **Root Cause** — why the change is needed
3. **Edge Cases** — what could break; scope limits
4. **Verification Command** — one command (or minimal sequence) to prove the change

Do not edit files until this plan is stated (unless the user forbids planning for a trivial one-line fix).

## Scope and repo truth

1. Before editing any file, write a 4-line plan: Target Files, Root Cause, Edge Cases, and Verification Command.
2. Never edit unrelated files or invent APIs that don't exist in this repo.

Before using a symbol, endpoint, or module: **grep or read** the repo. Wire only to APIs, exports, and patterns that already exist.

## Done criteria

1. Run the verification command in the terminal and confirm zero errors before saying a task is done.

If verification fails, fix and re-run. Do not claim completion on an unrun or failing check.

## Verification command examples

Pick what matches the change (do not run destructive git commands unless asked):

| Change type | Example verification |
|-------------|---------------------|
| WebClient JS/CSS | Serve or open page; optional `node --check path/to/file.js` if applicable |
| C WebServer | `make -C WebServer` (or project Makefile target) |
| TypeScript | `npm test` / `npm run build` when defined in package.json |

State the actual command used in the final summary.