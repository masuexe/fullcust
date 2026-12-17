# AGENTS.md

Operational rules for working in `fullcust`. See also `LESSONS.md`.

## 1. Local Gate & CI Parity

Run the unified gate before every commit or PR:

```bash
npm run gate   # or: pnpm gate
```

`gate` runs `tsc --noEmit && node tests/run.cjs && vite build` — the exact same check suite executed by `.github/workflows/deploy.yml`. Do not report work as complete until `gate` passes on the final state.

## 2. Sibling Sweep (Solvers & Optimizers)

This codebase has multiple solver and optimizer entrypoints that share constraint, glitch, and placement semantics:

- Core backtracking & worker: `solver.ts`, `worker.ts`, `async-solver.ts`
- Policy & beam/display solving: `optimizer.ts`
- Search variants & corpus: `exhaustive-optimizer.ts`, `feasible-optimizer.ts`, `local-optimizer.ts`, `build-corpus.ts`
- Shared rules & evaluation: `effects.ts`, `problem.ts`, `panel-effects.ts`, `modcards.ts`

**Rule:** Whenever you fix or add a constraint, glitch, bug-tolerance rule, or placement rule in one solver, you **must** sweep all sibling solvers/optimizers (and `worker.ts` / `index.tsx` if policy context is involved) to ensure consistent behavior, and cover the alignment with regression tests in `tests/*.test.cjs`.

## 3. Parallel Development via `git worktree`

- **Never** copy the repository directory to work on another branch or feature.
- Use `git worktree` for parallel branches:
  ```bash
  git worktree add ../fullcust-<feature> -b feat/<feature>
  ```
- Clean up finished worktrees with `git worktree remove ../fullcust-<feature>`.

## 4. Narrow Changes & Commit Verification Trail

- Keep changes narrowly scoped to the task. Do not mix large structural refactors (such as moving root `.ts`/`.tsx` files into `src/`) with feature or bugfix work.
- Do not leave dirty/untracked files across unrelated tasks; commit or stash cleanly before starting new work.
- Include a `Verified:` section in commit message bodies listing the exact commands run and their observed results (e.g., `npm run gate: pass (375/375 tests)`).

## 5. ROM reverse-engineering knowledge base

Use [rockmanexe-reverse](https://github.com/masuexe/rockmanexe-reverse) as the first reference for game mechanics, program placement, patch cards, bug behavior and save fields. Look in `$ROCKMANEXE_REVERSE_DIR` or the sibling checkout `../rockmanexe-reverse`. Consult the game's index, symbols and notes before starting new disassembly. Follow the knowledge base README and the `rockmanexe-reverse` skill when available.

- Match the game, edition, region and ROM revision. Distinguish verified behavior from hypotheses and Fullcust conventions. Record the source section or symbol and cover the rule with a regression test. Document discrepancies with existing fixtures.
- For EXE6 cards, start with [Patch cards](https://github.com/masuexe/rockmanexe-reverse/blob/main/docs/exe6/engine/patch-cards.md). Check card numbers, order, overwrite and repair behavior against the relevant edition. Keep other games' rules independent.
- Contribute newly verified symbols and clean-room notes upstream to the knowledge base's `origin/main` following its verification workflow. Keep Fullcust implementation changes here. Never stage ROMs, copyrighted assets, saves, memory dumps or local absolute paths in the public knowledge base.
