import type { BugTolerance, BuildConstraints } from "./problem";
import { colorCompatibility } from "./compatibility";
import { analyzeSolutionBugs, computeBuildStats, computePlacedBuildStats, getPartEffect, isNonBattleProgram, isSolutionAcceptable } from "./effects";
import { computeDeckStats, DeckStats, isDeckLegal, getModCards, ModCard } from "./modcards";
import { BUSTER_STATS, getBusterMinimums, DEFAULT_BUG_POLICY, makeGridSettings } from "./problem";
import { placeAll, Requirement, solve } from "./solver";
import {
    doesBuildSatisfyConstraints, compareBuildStats, haveSameBuildEffects, getCandidateFillerParts,
    OptimizeOptions, OptimizeResult, requirementsUnderPolicy,
    occupiedBuildCells, removeRedundantAbilityParts,
    cardSpecConstraintsPossible, isBodyAllowed, isGaugeAllowed, isSpecialMoveAllowed, isBLeftAllowed,
    isBButtonAllowed, isChargeAdditionAllowed, isBusterAdditionAllowed,
    busterMinimumsPossible,
    soulTimeMinimumPossible,
    shouldLockSolidOnCommandLine,
    countNcPlacementBugLoad,
    buildPreferOffLineReqs,
    partSuppliesRequiredPanelOrBug,
} from "./optimizer";

export interface SearchProgress {
    checkedBuilds: number;
    best: OptimizeResult | null;
}

export interface ExhaustiveOptions extends Omit<OptimizeOptions, "timeoutMs" | "beamWidth"> {
    shouldStop?: () => boolean;
    onProgress?: (progress: SearchProgress) => void;
    initialBest?: OptimizeResult | null;
}

// A swap is safe for every starting NC layout only when the cards write
// disjoint slots. Treat all bug writes/repairs as interacting, and group
// writes that use different names for the same underlying register.
function cardWrites(card: ModCard): Set<string> {
    const writes = new Set<string>();
    for (const key of Object.keys(card.stats)) {
        writes.add(key === "hpPercent" ? "hp" : key === "attackMult" ? "attack" : key);
    }
    for (const key of ["body", "gauge", "bButton", "bPwrAtk", "bLeft", "busterAddition",
        "chargeAddition", "tripleBuster", "soul"] as const) {
        if (card[key] !== undefined) writes.add(key);
    }
    if (card.disabledBLeft) writes.add("bLeft");
    if (card.disabledChargeAddition) writes.add("chargeAddition");
    if (card.disabledBusterAddition) writes.add("busterAddition");
    if (card.bugs.length || card.repairs.length || card.movePanel) writes.add("bugs");
    if (card.abilities.length || card.disabledAbilities.length || card.chipRecovery !== undefined ||
        card.disabledChipRecovery || card.firstBarrier !== undefined) writes.add("abilities");
    return writes;
}

// A card can supply multiple goals. Find the cheapest way to cover each
// subset, ignoring overwrites and conflicts to obtain safe lower bounds.
function cardGoalBounds(cards: ModCard[], constraints: BuildConstraints) {
    const writers: ((card: ModCard) => boolean)[] = [];
    if (constraints.minChipRecovery) writers.push(c => (c.chipRecovery ?? 0) >= constraints.minChipRecovery!);
    if (!isBodyAllowed(undefined, constraints)) writers.push(c => isBodyAllowed(c.body, constraints));
    if (!isGaugeAllowed(undefined, constraints)) writers.push(c => isGaugeAllowed(c.gauge, constraints));
    if (!isSpecialMoveAllowed(undefined, constraints)) writers.push(c => isSpecialMoveAllowed(c.bPwrAtk, constraints));
    if (!isBLeftAllowed(undefined, constraints)) writers.push(c => isBLeftAllowed(c.bLeft, constraints));
    if (!isBButtonAllowed(undefined, constraints)) writers.push(c => isBButtonAllowed(c.bButton, constraints));
    if (!isChargeAdditionAllowed(undefined, constraints)) writers.push(c => isChargeAdditionAllowed(c.chargeAddition, constraints));
    if (!isBusterAdditionAllowed(undefined, constraints)) writers.push(c => isBusterAdditionAllowed(c.busterAddition, constraints));
    if (constraints.requireGlitch100ChargeAddition) {
        writers.push(c => c.bPwrAtk?.toLowerCase() === "chargeshot");
        writers.push(c => Boolean(c.chargeAddition));
    }
    const coverage = cards.map(c => writers.reduce((mask, matches, i) => matches(c) ? mask | (1 << i) : mask, 0));
    const all = (1 << writers.length) - 1;
    const cost = [0], count = [0];
    for (let mask = 1; mask <= all; mask++) {
        cost[mask] = count[mask] = Infinity;
        for (let i = 0; i < cards.length; i++) {
            const rest = mask & ~coverage[i];
            if (rest === mask) continue;
            cost[mask] = Math.min(cost[mask], cards[i].mb + cost[rest]);
            count[mask] = Math.min(count[mask], 1 + count[rest]);
        }
    }
    return { coverage, all, cost, count };
}

// Reuse the card catalog analysis across all iterative deepening passes.
function prepareCardSearch(cards: ModCard[], gameId: string, optimizeFor?: BuildConstraints) {
    const unique = gameId === "bn6";
    const byMb = [...cards].sort((a, b) => a.mb - b.mb);
    if (gameId !== "bn4" && byMb.length && byMb[0].mb <= 0) throw new Error("MB-based cards must have positive sizes");
    const goals = cardGoalBounds(cards, gameId !== "bn4" && optimizeFor ? optimizeFor : {});
    const writes = unique && optimizeFor ? cards.map(cardWrites) : [];
    const independent = writes.map(a => writes.map(b => {
        for (const slot of a) if (b.has(slot)) return false;
        return true;
    }));
    return { cards, gameId, unique, byMb, goals, independent };
}

// Raw enumeration keeps every legal loading order. Exhaustive optimization
// additionally skips interchangeable orders and impossible card-only goals.
export function* enumerateCardDecks(
    cards: ModCard[], gameId: string, length?: number, shouldStop: () => boolean = () => false,
    optimizeFor?: BuildConstraints
): Generator<string[]> {
    if (shouldStop()) return;
    yield* enumeratePreparedDecks(prepareCardSearch(cards, gameId, optimizeFor), length, shouldStop);
}

function* enumeratePreparedDecks(
    search: ReturnType<typeof prepareCardSearch>, length: number | undefined, shouldStop: () => boolean
): Generator<string[]> {
    const { cards, gameId, unique, byMb, goals, independent } = search;
    const chosen: ModCard[] = [];
    const slots = new Set<string>();
    const installed = new Set<number | string>();
    const order: number[] = [];

    function* visit(mb: number, missing: number): Generator<string[]> {
        if (shouldStop()) return;
        const remaining = length === undefined ? Infinity : length - chosen.length;
        if (missing && (mb + goals.cost[missing] > 80 || goals.count[missing] > remaining)) return;
        if (gameId !== "bn4" && length !== undefined) {
            // Lower bound for filling the remaining positions, even if the
            // cheapest cards conflict with the eventual ability requirements.
            let cost = 0;
            if (unique) {
                let needed = remaining;
                for (const card of byMb) {
                    if (!needed) break;
                    if (installed.has(card.cardNo ?? card.id)) continue;
                    cost += card.mb;
                    if (mb + cost > 80) return;
                    needed--;
                }
                if (needed) return;
            } else if (remaining && (!byMb.length || mb + remaining * byMb[0].mb > 80)) return;
        }
        if (!missing && (length === undefined || !remaining)) yield chosen.map(c => c.id);
        if (!remaining) return;
        nextCard: for (let i = 0; i < cards.length; i++) {
            if (shouldStop()) return;
            const card = cards[i];
            if (gameId === "bn4" ? chosen.length >= 5 || (card.slot && slots.has(card.slot)) : mb + card.mb > 80) continue;
            const number = card.cardNo ?? card.id;
            if (unique && installed.has(number)) continue;
            if (independent.length) {
                // If this card can slide left past a larger index using only
                // independent swaps, the earlier order already covers it.
                for (let j = order.length - 1; j >= 0 && independent[i][order[j]]; j--) {
                    if (order[j] > i) continue nextCard;
                }
            }
            chosen.push(card);
            order.push(i);
            if (unique) installed.add(number);
            if (card.slot) slots.add(card.slot);
            yield* visit(mb + card.mb, missing & ~goals.coverage[i]);
            if (card.slot) slots.delete(card.slot);
            if (unique) installed.delete(number);
            order.pop();
            chosen.pop();
        }
    }
    yield* visit(0, goals.all);
}

/** Complete search of NC multisets, all compression choices, layouts and card orders.
 * No beam, elapsed-time cutoff, or rejection of an invalid intermediate build.
 * Termination without cancellation is the only proof of exhaustion.
 */
export function searchBuilds(options: ExhaustiveOptions): SearchProgress & { completed: boolean } {
    const { data, problem, policy = problem.bugPolicy ?? DEFAULT_BUG_POLICY,
        constraints = problem.constraints, target = "max_hp", modCardMode = "keep",
        shouldStop = () => false, onProgress } = options;
    const grid = makeGridSettings(data, problem);
    const capacity = grid.height * grid.width - (grid.hasOob ? 4 : 0);
    const forbidden = constraints?.forbiddenBugs ?? [];
    const minimums = getBusterMinimums(constraints);
    const initial = options.initialBest ? removeRedundantAbilityParts(options, options.initialBest) : null;
    const initialDeck = initial ? computeDeckStats(initial.problem.modCards ?? [], data.gameId) : null;
    const validInitial = initial && initialDeck && isDeckLegal(initialDeck) &&
        !colorCompatibility(data, initial.problem).error &&
        isSolutionAcceptable(initial.analysis, policy, forbidden, constraints?.bugRules,
            constraints?.allowSupportBugGlitch) &&
        doesBuildSatisfyConstraints(initial.stats, initial.analysis, constraints, data.gameId);
    const progress: SearchProgress = { checkedBuilds: 0, best: validInitial ? initial : null };
    if (progress.best) onProgress?.({ ...progress });
    const ruleMap = constraints?.bugRules ?? (policy.customRules as Partial<Record<string, BugTolerance>> | undefined);
    const allowSupportBugGlitch = constraints?.allowSupportBugGlitch;
    let bestCells = progress.best ? occupiedBuildCells(data, progress.best) : Infinity;
    let bestBugLoad = progress.best ? countNcPlacementBugLoad(progress.best.analysis, constraints?.requiredAbilities, ruleMap) : Infinity;
    let lastReport = 0;
    const stopped = () => {
        const now = Date.now();
        if (now - lastReport >= 500) {
            lastReport = now;
            onProgress?.({ ...progress });
        }
        return shouldStop();
    };
    const minimumCells = (req: Requirement) => {
        const p = data.parts[req.partIndex];
        const c = p.compressedMask.filter(Boolean).length;
        const u = p.uncompressedMask.filter(Boolean).length;
        return req.constraint.compressed === null ? Math.min(c, u) : req.constraint.compressed ? c : u;
    };
    const freeReq = (partIndex: number): Requirement => ({ partIndex,
        constraint: {
            compressed: null,
            onCommandLine: shouldLockSolidOnCommandLine(
                data,
                partIndex,
                ruleMap,
                allowSupportBugGlitch,
                constraints?.allowedMovePanels,
                constraints?.requiredAbilities
            ) ? true : null,
            minBugLevel: 0,
            maxBugLevel: Infinity,
        } });
    // Heuristics affect order only. All parts, including zero-score support parts,
    // all color variants, and repeated copies remain in the exhaustive search.
    const ranked = getCandidateFillerParts(data, target);
    const priorities = new Map(ranked.map((index, rank) => [index, rank]));
    const suppliesReqBug = (i: number) => partSuppliesRequiredPanelOrBug(data, i, ruleMap, constraints?.allowedMovePanels);
    const isNonBattle = (i: number) => isNonBattleProgram(data.gameId, data.partMetas[i].id, constraints?.requiredAbilities);
    const smallestByColor = new Set<number>();
    if (data.gameId !== "bn3" && (ruleMap?.status === "required" || ruleMap?.colorStatus === "required")) {
        const bestForColor = new Map<number, number>();
        for (let i = 0; i < data.parts.length; i++) {
            if (getPartEffect(data.gameId, data.partMetas[i].id)?.abilities?.includes("bugStop")) continue;
            const color = data.parts[i].color;
            const prev = bestForColor.get(color);
            if (prev === undefined ||
                minimumCells(freeReq(i)) < minimumCells(freeReq(prev)) ||
                (minimumCells(freeReq(i)) === minimumCells(freeReq(prev)) && isNonBattle(i) && !isNonBattle(prev))) {
                bestForColor.set(color, i);
            }
        }
        for (const idx of bestForColor.values()) smallestByColor.add(idx);
    }
    const candidates = data.parts.map((_, i) => i).sort((a, b) => {
        const abilities = (i: number) => getPartEffect(data.gameId, data.partMetas[i].id)?.abilities ?? [];
        const boostsRequiredStat = (i: number) => {
            const effect = getPartEffect(data.gameId, data.partMetas[i].id);
            return (constraints?.minCustom !== undefined && ((effect?.custom ?? 0) > 0 || effect?.numberOpen)) ||
                (constraints?.minSoulTime !== undefined && (effect?.soulTime ?? 0) > 0) ||
                (constraints?.minMegaFolder !== undefined && (effect?.megaFolder ?? 0) > 0) ||
                (constraints?.minGigaFolder !== undefined && (effect?.gigaFolder ?? 0) > 0) ||
                BUSTER_STATS.some(stat => minimums[stat] !== undefined &&
                ((effect?.[stat] ?? 0) > 0 || effect?.[`${stat}Max`]));
        };
        const priority = (i: number) => {
            const reqBug = suppliesReqBug(i);
            if (reqBug && isNonBattle(i)) return -3;
            if (abilities(i).some(ab => constraints?.requiredAbilities?.includes(ab)) ||
                boostsRequiredStat(i) || reqBug || smallestByColor.has(i)) return -2;
            if (abilities(i).includes("bugStop")) return -1;
            return priorities.get(i) ?? data.parts.length;
        };
        const pa = priority(a);
        const pb = priority(b);
        return pa - pb ||
            (pa <= -2 ? minimumCells(freeReq(a)) - minimumCells(freeReq(b)) : 0) ||
            Number(isNonBattle(b)) - Number(isNonBattle(a)) ||
            a - b;
    });
    const coreCells = problem.requirements.reduce((sum, r) => sum + minimumCells(r), 0);
    if (!cardSpecConstraintsPossible(constraints) || !busterMinimumsPossible(options) || !soulTimeMinimumPossible(options) || coreCells > capacity || colorCompatibility(data, problem).error ||
        (data.gameId !== "bn3" && new Set(problem.requirements.map(r => data.parts[r.partIndex].color)).size > 6)) {
        return { ...progress, completed: !shouldStop() };
    }
    const smallestPart = Math.min(...data.parts.map((_, i) => minimumCells(freeReq(i))));
    const maxAdded = Math.max(0, Math.floor((capacity - coreCells) / smallestPart));
    const autoCards = data.gameId !== "bn3" && modCardMode === "auto";
    const cards = autoCards ? getModCards(data.gameId) : [];
    const cardSearch = autoCards ? prepareCardSearch(cards, data.gameId, constraints ?? {}) : undefined;
    const maxCards = cards.length === 0 ? 0 : data.gameId === "bn4" ? 5 :
        Math.floor(80 / Math.min(...cards.map(card => card.mb)));
    // Card bugs of a complete deck are final: a later card has already
    // overwritten or repaired them, and BugStop never absorbs card bugs. Required
    // rules become allowed here because added NaviCust programs can still supply
    // a required bug, and a required key must not fall back to its forbidden
    // default while the deck check runs.
    const deckRules = ruleMap && Object.fromEntries(Object.entries(ruleMap)
        .map(([key, tolerance]) => [key, tolerance === "required" ? "allowed_any" : tolerance]));

    // Cache the card-only checks across NC depths. Keep the first small
    // decks hot without retaining the entire combinatorial search space.
    const prepared = new Map<string, DeckStats | null>();
    function prepareDeck(modCards: string[]): DeckStats | null {
        const deck = computeDeckStats(modCards, data.gameId);
        if (!isDeckLegal(deck)) return null;
        // NC cannot change card-only properties. Ability and bug constraints are
        // deliberately excluded here because added NC parts can still satisfy them.
        const cardConstraints = { ...constraints, requiredAbilities: undefined, requiredMaxBusterStats: undefined, minBusterStats: undefined, minCustom: undefined, minSoulTime: undefined,
            minMegaFolder: undefined, minGigaFolder: undefined,
            bugRules: undefined, forbiddenBugs: undefined, allowedMovePanels: undefined };
        const emptyAnalysis = analyzeSolutionBugs(data.gameId, data.partMetas, [],
            new Array(grid.height * grid.width).fill(null), grid, "en", modCards, deck);
        const deckStats = computeBuildStats(data.gameId, [], modCards, problem.baseHp ?? 1000, deck);
        if (!doesBuildSatisfyConstraints(deckStats, emptyAnalysis, cardConstraints, data.gameId)) return null;
        if (data.gameId === "bn5" && constraints?.minSoulTime !== undefined && (deckStats.soulTime ?? 3) + 4 < constraints.minSoulTime) return null;
        // Reject decks that already violate a bug rule, before enumerating the
        // NaviCust program space for them. The support bug is skipped while the
        // support glitch option can still neutralize it through an added program.
        if (deckRules !== undefined) {
            const cardBugs = allowSupportBugGlitch
                ? { ...emptyAnalysis, activeBugs: emptyAnalysis.activeBugs.filter(bug => bug.bugType !== "support") }
                : emptyAnalysis;
            if (!isSolutionAcceptable(cardBugs, policy, forbidden, deckRules, allowSupportBugGlitch)) return null;
        }

        return deck;
    }

    function searchDeck(modCards: string[], additions: number): void {
        if (stopped()) return;
        options.onSearchWork?.("candidate");
        const key = JSON.stringify(modCards);
        let deck = prepared.get(key);
        if (deck === undefined) {
            deck = prepareDeck(modCards);
            if (prepared.size < 1024) prepared.set(key, deck);
        }
        if (!deck) return;
        const activeDeck = deck;
        const requirements = [...problem.requirements];
        const added: number[] = [];
        function visit(start: number, occupied: number, remaining: number): void {
            if (stopped() || occupied > capacity) return;
            if (remaining * smallestPart + occupied > capacity) return;
            if (colorCompatibility(data, { ...problem, requirements }).error) return;
            if (data.gameId !== "bn3" && new Set(requirements.map(r => data.parts[r.partIndex].color)).size > 6) return;
            options.onSearchWork?.("candidate");
            const ids = requirements.map(r => data.partMetas[r.partIndex].id);
            const stats = computeBuildStats(data.gameId, ids, modCards, problem.baseHp ?? 1000, activeDeck);
            const missing = (constraints?.requiredAbilities ?? []).filter(ab => !stats.abilities.includes(ab));
            // An ability absent from every remaining part cannot appear later.
            if (missing.some(ab => activeDeck.disabledAbilities.includes(ab) || !candidates.slice(start).some(i =>
                getPartEffect(data.gameId, data.partMetas[i].id)?.abilities?.includes(ab)))) return;

            // Geometric impossibility is monotone. Minimum bug levels are not:
            // another same-color neighbor can satisfy them later, so relax minima.
            const geometric = requirements.map(r => ({ ...r, constraint: { ...r.constraint, minBugLevel: 0 } }));
            const preferOffLineGeo = buildPreferOffLineReqs(data, geometric, constraints?.requiredAbilities);
            if (solve(data.parts, geometric, grid, problem.spinnableColors, stopped, false, options.onSearchWork ? () => options.onSearchWork!("placement") : undefined, true, preferOffLineGeo)[Symbol.iterator]().next().done) return;
            progress.checkedBuilds++;
            if (remaining === 0 && missing.length === 0) {
                const searchReqs = requirementsUnderPolicy(data, requirements, policy, forbidden, constraints?.bugRules, modCards, allowSupportBugGlitch, activeDeck);
                const preferOffLine = buildPreferOffLineReqs(data, searchReqs, constraints?.requiredAbilities);
                for (const solution of solve(data.parts, searchReqs, grid, problem.spinnableColors, stopped, false, options.onSearchWork ? () => options.onSearchWork!("placement") : undefined, true, preferOffLine)) {
                    if (stopped()) return;
                    const cells = placeAll(data.parts, requirements, solution, grid);
                    const placedStats = computePlacedBuildStats(data.gameId, data.partMetas, requirements,
                        cells, grid, modCards, problem.baseHp ?? 1000, activeDeck);
                    const analysis = analyzeSolutionBugs(data.gameId, data.partMetas, requirements,
                        cells, grid, "en", modCards, activeDeck);
                    if (!isSolutionAcceptable(analysis, policy, forbidden, constraints?.bugRules,
                            constraints?.allowSupportBugGlitch) ||
                        !doesBuildSatisfyConstraints(placedStats, analysis, constraints, data.gameId)) continue;
                    const comparison = progress.best ? compareBuildStats(placedStats, progress.best.stats, target) : 1;
                    if (comparison >= 0) {
                        const candidate = removeRedundantAbilityParts(options, {
                            problem: { ...problem, requirements: [...requirements], modCards: [...modCards], bugPolicy: policy, constraints },
                            solution, stats: placedStats, analysis, addedPartIndices: [...added],
                            addedCardIds: modCardMode === "auto" ? [...modCards] : [],
                        });
                        const cells = occupiedBuildCells(data, candidate);
                        const bugLoad = countNcPlacementBugLoad(candidate.analysis, constraints?.requiredAbilities, ruleMap);
                        if (comparison > 0 || (progress.best && haveSameBuildEffects(candidate.stats, progress.best.stats, constraints) &&
                            (cells < bestCells || (cells === bestCells && bugLoad < bestBugLoad)))) {
                            bestCells = cells;
                            bestBugLoad = bugLoad;
                            progress.best = candidate;
                            lastReport = Date.now();
                            onProgress?.({ ...progress });
                        }
                    }
                    // Installed effects are an upper bound. If a program is off
                    // line, another layout can activate it and improve the score.
                    if (JSON.stringify(placedStats) === JSON.stringify(stats)) break;
                }
            }
            if (remaining === 0) return;
            for (let n = start; n < candidates.length; n++) {
                if (stopped()) return;
                const req = freeReq(candidates[n]);
                const cells = minimumCells(req);
                if (occupied + cells > capacity) continue;
                requirements.push(req);
                added.push(req.partIndex);
                visit(n, occupied + cells, remaining - 1);
                added.pop();
                requirements.pop();
            }
        }
        visit(0, coreCells, additions);
    }

    // Iterative deepening across both domains visits small feasible builds
    // before large optimization branches without discarding any combinations.
    for (let size = 0; size <= maxAdded + maxCards && !stopped(); size++) {
        for (let cardCount = Math.max(0, size - maxAdded); cardCount <= Math.min(size, maxCards) && !stopped(); cardCount++) {
            const additions = size - cardCount;
            const decks: Iterable<string[]> = cardSearch ? enumeratePreparedDecks(cardSearch, cardCount, stopped) :
                [data.gameId === "bn3" || modCardMode === "none" ? [] : problem.modCards ?? []];
            for (const modCards of decks) {
                if (stopped()) break;
                searchDeck(modCards, additions);
            }
        }
    }
    return { ...progress, completed: !shouldStop() };
}
