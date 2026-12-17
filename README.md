# fullcust

An automatic NaviCust layout solver for BN3 / EXE3, BN4 / EXE4, BN5 / EXE5, and BN6 / EXE6.

## Saito builds

Choose **.saitotactic** on a solution to export a [Saito](https://github.com/masuexe/saito) v1 build for EXE3–6. New builds use the selected edition’s forms, 30-chip starter folder and 1000 base HP. Non-normal EXE3 Styles start with Heat. You can change the element in Saito.

To keep an existing folder, open **Build Library → Import Build** and select the original `.saitotactic`. Fullcust opens the corresponding game and shows the imported layout first. Edit the parts or Mod Cards, then choose **.saitotactic** on the desired solution. The downloaded copy keeps the original folder order, chip codes, gaps, Regular Chip, Tag Chips, ABD profiles and ruleset. With a different Navi active, Fullcust edits MegaMan’s reserved layout.

The browser history entry and local saved builds retain the source. Reset or load a different build to start over. Shared links and `.fullcust.json` files omit the folder. GBA `.sav` exports still use their own save templates.

The offline catalog follows [Saito’s tactic reader](https://github.com/masuexe/saito/blob/5de0138464965a1e199e11cabd5fdef518a3552a/crates/saito/src/builds/store.rs) and the game-specific `content/exe*/compat` and `rules/builds.luau` tables. Refresh it with `python3 scripts/import-saito.py ../saito` (Python 3.11+). EXE4 uses printed card IDs and Saito’s slot definitions because Fullcust’s list interleaves Soul cards. Unsupported programs and cards produce an import error, and two cards needing the same Saito slot block export.

## Local development

Use Node.js 22 and pnpm 10:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

## GitHub Pages deployment

This project uses Vite to compile TypeScript. GitHub Pages must publish the built `dist/` directory. Publishing the repository root makes the browser load `index.tsx` directly, causing a module MIME type error and a blank page.

1. In the repository's **Settings → Pages → Build and deployment → Source**, select **GitHub Actions**.
2. Push changes to `.github/workflows/deploy.yml` to `main`. The workflow installs dependencies, runs validation and `pnpm build`, and publishes `dist/`.
3. To redeploy manually, open **Actions → Deploy → Run workflow** and select `main`.
4. After deployment succeeds, open the site. Its HTML should reference `./assets/index-*.js` as the module entry instead of `index.tsx`.

Vite's `base: "./"` allows the built site to run under the `/fullcust/` subpath.

## Game data and shared layouts

- `games.ts` registers game names, data loaders, grid sizes for each expansion level, and defaults. BN6 grid dimensions include the out-of-bounds area; UI labels show the inner dimensions.
- BN3 includes Style color compatibility and an optional ModTools allowance for one incompatible part. See [BN3 data sources and support scope](docs/bn3.md).
- `game-data.ts` validates JSON colors, part variants, shapes, and grid settings, then converts them into solver data. To add a game, add its data and register it here. Any new rules require a separate implementation.
- Different color variants of a program can share the original numeric `id`. Stable part identifiers use `game:originalID:colorName` (for example, `bn6:1:red`), so translations and part ordering do not affect identity.
- New shared links use the `v: 2` format, recording the game, stable part identifiers, and spinner settings keyed by color name. The solver still uses array indices internally.
- For games with Style color restrictions, shared links also store the Style (`t`) and ModTools setting (`m`).
- `data/legacy-catalogs.json` preserves the original part and color ordering for old links. **Do not reorder or regenerate this file to match updated part lists.** Valid old links migrate automatically. Invalid links or references to removed parts display an error and let the user start a new layout.

ROM hack imports and a custom part editor are not yet implemented.

## Continuous build search

Auto-Fill runs in a dedicated Web Worker with no overall time limit. It streams the best valid layout found so far. **Stop search & keep best** terminates the worker immediately and retains that exact layout for viewing and export. Changing the input parts or game settings cancels the previous search rather than applying a result to different inputs.

`optimizer-worker.ts` first runs a constraint-directed pass in `feasible-optimizer.ts`: it branches on missing requirements with the fewest suppliers and tries sources covering multiple requirements, without adding optional HP fillers. A required bug rule is a goal in this pass. A supplier program for a required bug receives a forced minimum bug level, so the placement solver must keep it buggy. A valid first solution is streamed immediately. The bounded heuristic in `optimizer.ts` adds beneficial NC parts. In automatic card mode, `local-optimizer.ts` then tries card insertions, replacements, removals, and loading orders, streaming each strictly better valid result. It can rebuild automatic NC parts from the user's fixed core when new cards supply their effects. Keep/none modes preserve the selected card policy. MB is a capacity limit rather than an optimization reward. The early passes have scheduling budgets but never establish infeasibility or end the overall search; `exhaustive-optimizer.ts` continues afterward without a deadline.

Iterative deepening in the exhaustive pass covers NC part combinations, color variants, repeated parts, compression choices, and distinct card outcomes. The raw enumerator retains all legal loading orders. BN6 automatic search skips equivalent orders only when adjacent cards can swap without affecting a shared field. BN5/6 search checks whether the remaining MB and card count could still supply all card-only requirements. Each exhaustive search caches the first 1,024 ordered deck evaluations, including rejected decks, across NC depths.

BN6 follows [JP EXE6 patch cards, §§1–2](https://github.com/masuexe/rockmanexe-reverse/blob/main/docs/exe6/engine/patch-cards.md). Each card number may be installed once within 80 MB. Switched-off cards still occupy memory in imported saves. The two editions interpret number 117 differently, so BassCross saves must match the selected edition. Old links with duplicate cards remain editable. Remove duplicates before solving with those cards or exporting a save. BN4 and BN5 retain their own installation rules.

Ranking changes traversal order only. Invalid intermediate bug states are not discarded: later additions such as BugStop, same-color neighbors, or card repairs may make a complete build valid. Card bugs of a complete deck are final, because a later card has already overwritten or repaired them and BugStop does not absorb card bugs. The exhaustive pass therefore rejects a deck that violates a bug rule before it enumerates NaviCust programs for that deck. Required rules stay open at this step, because an added program can still supply a required bug. Core parts and their explicit constraints remain fixed. Chip Recovery contributes to required ability checks only while enabled, respecting later disabling and re-enabling cards.

In BN6 automatic card mode, or keep mode with a nonempty deck, the first-solution pass first tries a clean BugStop NC part as a starting point for up to 150 ms, then falls back to the original core if necessary. It does not add a duplicate core BugStop and skips this preference when the user requires a bug or allows all available NC bug types without a level limit. Each seed is checked against the full policy; BugStop never excuses inherent card bugs. The part remains automatic: cleanup can remove an unrequested BugStop if the current layout still works, and local search can remove it and repack the other NC parts while excluding automatic replacement BugStops during that trial. Equal HP/Attack with fewer cells may win when only optional BugStop is lost; all other effects and constraints remain protected. Manually selected or explicitly required BugStop remains fixed. Exhaustive search still includes both builds with and without BugStop.

The support-bug glitch option uses the same bug set in both validity checks. When the option is enabled and the Erball card and a bugged Rush or Beat program activate the glitch, the support bug no longer counts as present. A required support bug is then unsatisfiable, and a forbidden support bug is acceptable.

Only completed exhaustive search can report that no valid build exists or that the best result is proven. Manual cancellation without a result does not establish infeasibility. Large searches, especially automatic card selection, can take a very long time; the current best remains available throughout the search. The bounds and proofs apply to the rules modeled by the application.

Optimization has two strict priority orders: HP then Attack (default), or Attack then HP. After all required conditions are satisfied, the second stat is considered only when the first ties. There is no weighted tradeoff between them and no balanced mode. Rapid, Charge, Custom, and other desired minima belong in the requirements; extra values do not override HP/Attack priorities. The same comparison is used by beam search, local improvements, worker updates, and exhaustive search. Card/part heuristic scores only influence search order.

The build constraints accept numeric Buster minima, for example `minBusterStats: { attack: 8, rapid: 2, charge: 5 }` (shared links: `bc.bm`). Every selected threshold is checked against final stats after NC and card effects. The UI exposes Attack thresholds through 10 for BN5/6, and Rapid/Charge through 5. NC Buster contributions remain capped at 5 before card modifiers. BN6 applies card effects in loading order, clamping each write to its range. Attack +1 followed by doubling takes level 1 to 4. Reversing those cards produces level 3. HP ranges from 1 to 9,999, Custom writes from 2 to 8, and Mega/Giga writes from 1 to 10. NumberOpen separately grants 10 choices. BN6 card bonuses can raise Attack above 5; BN5's doubled Attack and BN6 card-enhanced Attack can reach 10. BN5/6 exported cached Attack values are no longer truncated to level 5. Legacy `requiredMaxBusterStats` / `bc.bs` selections remain supported as minimum 5, so builds exceeding 5 are also accepted. If old and new constraints are both supplied, the stronger minimum applies.

Attack-limit references: [eXiXdXo's original BN6 card-effect guide](https://gamefaqs.gamespot.com/ps4/371763-mega-man-battle-network-legacy-collection/faqs/78192/introeffect-descriptions), [TheStarLion's BN5 card-effect guide](https://gamefaqs.gamespot.com/gba/924452-mega-man-battle-network-5-team-protoman/faqs/56607), and [a player's BN6 test of NC Attack 5 plus Needler yielding Attack 6](https://gamefaqs.gamespot.com/boards/371743-mega-man-battle-network-legacy-collection/80424895?page=2). The existing BN3/4 Buster stat model is unchanged.

Optimizer controls follow the selected card mode. Without cards, abilities and bug tolerances are filtered to NC sources for the current game; card-only bodies, battle specifications, barrier upgrades, and Chip Recovery controls are hidden. Buster minima use the NC limit of 5 (an existing Attack minimum above 5 is displayed/applied as 5 in this mode). Card-mode form selections remain draft values while the panel is open and are restored when cards are re-enabled. Only the visible mode's effective constraints enter counts, worker requests, and saved results, so an old empty body selection or required card-only effect cannot block an NC-only search.

The [bug catalog audit](docs/bug-catalog.md) records the independent card bug categories, source-table checks, corrected omissions, precise repair matching, and differences between the approved N1GPedia/BWiki references. Opening the Custom Screen damage (`customDamage`) is distinct from continuous menu HP drain (`customHp`), while the Damage HP Bug (`damageHp`) escalates Battle HP drain on flinching hits, distinct from ordinary battle HP drain (`battleHp`). New bug categories default to forbidden in saved rule sets unless explicitly allowed.

For multi-level bugs, allowed rules support per-bug maximum level caps (`allowed_lv1`–`allowed_lv6`, shown as `≤ Lv1`–`≤ Lv6`) alongside uncapped `allowed` (`Any (LvN)`). When BugStop is off in BN5/BN6, NaviCust `battleHp` (Lv1–Lv3) and Mod Card `battleHp` levels add together up to Lv7 in effective combat analysis and level-cap checks, while Mod Card bugs for `buster`, `panel*` (overwriting `panelCrack`), `status` (overwriting `status`/`colorStatus`), `customDamage`, and `emotion` overwrite the corresponding NC bug register. When BugStop is active, all NC bugs are neutralized and only Mod Card bugs remain active. In BN6, TopMan (`137-B043`) maps to the separate `busterCharge` rule key: it repairs prior Buster Blank (`buster`) bugs while retaining its 12.5% accidental ChargeShot effect (0% blanks).

Chip Recovery can require a minimum tier through `minChipRecovery` (shared links: `bc.cr`), supporting BN6 tiers (10, 20, 30, 40 HP) and BN5 tiers (20, 30, 40, 50, 60, 100 HP). A minimum accepts equal or higher final active values. Card values do not add together: loading order and disabling effects determine the final recovery value, which is rechecked for every published improvement.

`minCustom` specifies a minimum configured chip-choice count from 5 through 10 (shared links: `bc.cm`). The unmodified baseline is 5. NC bonuses, NumberOpen, and card bonuses/penalties determine the final count; negative card effects can lower it below the baseline and require compensation even for a minimum of 5. The constraint is checked in first-solution search, local improvement, exhaustive search, and result cleanup. It remains separate from in-battle Custom bugs, which can be forbidden through the bug rules if required. Search ordering prioritizes Custom providers, and partial +1/+2 improvements remain available until the threshold is reached.

For BN5 / EXE5, `soulTime` tracks the Soul Unison turn duration from a base of 3 turns after NC `SoulT+1` (+1 per part) and Mod Card modifiers (clamped to a minimum of 1; Chaos Unison remains 1 turn in-game). `minSoulTime` specifies a minimum final Soul Time from 2 through 9 turns (shared links: `bc.st`), exposing 4–7 in NC-only mode and 2–9 when Mod Cards are enabled.

`minMegaFolder` and `minGigaFolder` specify minimum configured Mega and Giga chip capacities (shared links: `bc.mf` and `bc.gf`). The unmodified baselines are 5 for Mega and 1 for Giga. NC programs (MegaFolder1/2, GigaFolder1) and card bonuses/penalties determine the final capacities; negative card effects (such as BassCross -2 MegaFolder) can lower capacity below 5 and require compensation even for a minimum of 5. These constraints are enforced in first-solution search, local improvements, exhaustive search, and result cleanup, with search ordering prioritizing Mega/Giga program suppliers until required thresholds are satisfied.

Body preferences use an allow-list: `allowedBodies: ["Normal", "Fire", "Elec"]` accepts any of those final body elements and excludes Aqua and Wood. The UI offers independent checkboxes, with all five selected by default. The final body after card loading order is checked in every search phase; a deck with no body-changing card counts as Normal. Intermediate forbidden elements can still be overwritten by a later allowed element. Shared links store the list as `bc.ab`, and legacy `requiredBody` / `bc.bd` values remain supported as single-element requirements. If both constraints are supplied, their intersection applies. An empty list or a conflicting intersection is infeasible and is detected before deck enumeration.

Local NC improvement also tries removing each automatically added part and refilling the freed cells. A temporary loss of HP or other score is allowed inside this trial, but only a valid improvement is published. User-selected core parts and their explicit placement constraints remain fixed. Rebuilding from the core remains a separate way to replace multiple automatic parts.

Completed builds also remove automatic pure-ability parts whose full effects are already covered. For example, BodyPack covers SuprArmr, UnderShirt, AirShoes, and FloatShoes, so redundant automatic copies can be removed before filling the freed cells. Cleanup preserves every final ability/stat (except optional automatic BugStop as described above), the selected bug policy, required bugs, and retained parts' individual bug-level constraints. When objectives and protected final effects both tie, fewer occupied cells are preferred, so removing redundancy does not require an immediate HP gain. Effective bonuses outside the optimization target, such as Rapid in an HP search, are not discarded merely to win this tie-break. This normalization applies only to valid completed builds; intermediate search states remain available for BugStop or adjacency requirements.

## Validation

```sh
pnpm typecheck
pnpm test
pnpm build
```

Tests cover data validation, shared link migration, part and color reordering, BN3 Style and ModTools restrictions, and layout regressions. `tests/solver-baseline.json` records solution counts and hashes of the complete results for 24 BN4–6 scenarios using the data conversion logic from before the refactor. These scenarios cover grid expansion, rotation, compression, same-color adjacency, and bug constraints. BN3 tests also check reference masks, board boundaries, command-line constraints, and optional compression. The deployment workflow checks types and runs tests before building and publishing.

## Documentation language

Write all repository documentation in English. This policy applies to documentation, independently of the application's UI languages.

BN6 HP+50 through HP+500 parts produce **both** `battleHp` and `damageHp` when bugged. Damage HP Bug raises Battle HP Bug by one level when a damaging hit causes flinching or Drag, up to Lv7. SuperArmor can prevent the flinch trigger; it does not remove the bug. The two types have independent tolerance rules; allowing only Battle HP does not allow bugged HP parts unless the remaining bug is neutralized. Effective BugStop absorbs both NC bugs. This correction does not change the HP/Attack priority order or simulate combat HP loss. It applies to BN6 only; BN3–5 mappings remain unchanged. Source: [N1GPedia HP parts](https://wiki.n1gp.net/HP_NaviCust_part_series_%28BN6%29).

搜索时显示当前阶段、耗时、候选组合检查次数及部件摆放尝试次数；计数包含重复检查，不代表独立解或搜索完成比例。首解搜索、局部改进和穷举阶段持续累计，进度定期更新，找到合法构筑后立即预览并继续优化。

自动构筑优先把程序部件（光滑部件）放到横线上，同时保留离线摆放的候选及用户的明确限制。最终能力、属性、条件判定和存档缓存按实际布局计算：不接触横线的程序部件不提供效果，Plus 部件与改造卡独立计算。设置页显示配置的预期属性，各解法显示实际生效属性。规则参考 [N1GPedia](https://wiki.n1gp.net/NetBattling_101_%28BN6%29)。

EXE6 可分别指定移动草地、移动冰地、移动破裂的“禁止／允许／必须”，与瞬移 BUG 独立；按卡片加载、覆盖及修复后的最终效果判定。EXE4～EXE6 五／六色均按颜色异常 BUG 策略处理，有效 BugStop 或允许状态 BUG 均可正常构筑。

搜索先检查经过校验的构筑样本库（EXE6 186 条、EXE5 89 条、EXE4 26 条、EXE3 15 条），命中即预览，再继续优化；未命中仍进入原有完整搜索。构筑库仅保留部件、布局及有序卡组，每次使用都按当前条件重新验证。导入和测量方法见 [构筑样本库说明](docs/build-corpus.md)。
