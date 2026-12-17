require("./register.cjs");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { games } = require("../games.ts");
const { parseGameData } = require("../game-data.ts");
const { emptyProblem, fromHashString, toHashString } = require("../problem.ts");
const { computeDeckStats, getModCard, isDeckLegal } = require("../modcards.ts");
const { BUG_SPEC_OPTIONS, computeBuildStats, analyzeSolutionBugs, getEffectiveInBattleBugs } = require("../effects.ts");
const { optimizeBuild, optimizeModCards, solveForDisplay, busterMinimumsPossible, requirementsUnderPolicy,
    doesBuildSatisfyConstraints } = require("../optimizer.ts");
const { enumerateCardDecks, searchBuilds } = require("../exhaustive-optimizer.ts");
const { findFeasibleBuild } = require("../feasible-optimizer.ts");
const { improveBuildLocally } = require("../local-optimizer.ts");
const { findKnownBuild } = require("../build-corpus.ts");

const data = parseGameData(require("../data/bn6.json"), games.find(g => g.id === "bn6"));
const bugRules = Object.fromEntries(BUG_SPEC_OPTIONS.map(o => [o.id, "allowed_any"]));
const grid = { height: 1, width: 1, commandLineRow: 0, hasOob: false };

test("BN6 duplicate card numbers remain editable in links but no search publishes them", () => {
    const modCards = ["137-A021", "137-A021"];
    const deck = computeDeckStats(modCards);
    assert.equal(deck.totalMb, 24);
    assert.equal(isDeckLegal(deck), false);
    assert.equal(computeDeckStats(["136-D001-G", "136-D001-F"]).hasDuplicateCard, true);
    const problem = { ...emptyProblem(data), modCards };
    assert.deepEqual(fromHashString(toHashString(problem, data), data).modCards, modCards);
    const opts = { data: { ...data, parts: [], partMetas: [] }, problem, constraints: { bugRules },
        modCardMode: "keep", shouldStop: () => false };
    assert.equal(optimizeBuild(opts), null);
    assert.equal(findFeasibleBuild(opts), null);
    assert.equal(searchBuilds(opts).best, null);
    assert.equal(findKnownBuild(opts, [{ cards: modCards, parts: [] }]), null);
    assert.throws(() => improveBuildLocally({ ...opts, initialBest: { problem } }), /legal initial deck/);
    assert.ok(solveForDisplay({ data, requirements: [], gridSettings: data.gridSettings,
        spinnableColors: problem.spinnableColors, modCards }).next().done);
    assert.deepEqual(searchBuilds({ ...opts, modCardMode: "none" }).best.problem.modCards, []);
});

test("EXE6 applies stat writes in order, including intermediate clamps and integer HP", () => {
    const stats = (ids, base = 1000) => computeBuildStats("bn6", [], ids, base);
    assert.equal(stats(["137-A001", "137-A036"]).attack, 4);
    assert.equal(stats(["137-A036", "137-A001"]).attack, 3);
    assert.equal(stats(["137-A001", "137-A002"], 10).finalHp, 81);
    assert.equal(stats(["137-A011"], 1001).finalHp, 800);
    assert.equal(stats(["137-A036"], 1025).finalHp, 1230);
    assert.equal(stats(["137-A031", "137-A014"]).custom, 8);
    assert.equal(stats(["137-B003", "137-A028"]).charge, 2);
    assert.equal(stats(["137-A028", "137-B003"]).charge, 5);
    const canReachNine = modCards => busterMinimumsPossible({ data, problem: { ...emptyProblem(data), modCards },
        modCardMode: "keep", constraints: { minBusterStats: { attack: 9 } } });
    const cards = ["137-A019", "137-A036"];
    assert.equal(computeBuildStats("bn6", [38], cards).attack, 8);
    assert.equal(canReachNine(cards), false);
    cards.reverse();
    assert.equal(computeBuildStats("bn6", [38], cards).attack, 9);
    assert.equal(canReachNine(cards), true);
});

test("EXE6 applies only the last drain write to NC and replaces the on-hit status", () => {
    const part = { id: 41, name: "HP+50", color: 1, isSolid: false };
    const req = { partIndex: 0, constraint: { maxBugLevel: Infinity } };
    const levels = cards => Object.fromEntries(getEffectiveInBattleBugs(
        analyzeSolutionBugs("bn6", [part], [req], [0], grid, "en", cards)).map(b => [b.bugType, b.level]));
    assert.equal(levels(["137-A029", "137-A021"]).battleHp, 2);
    assert.equal(levels(["137-A021", "137-A029"]).battleHp, undefined);
    assert.deepEqual(levels(["137-B025"]), { battleHp: 1, damageConfusion: 1 });
    const cap = cards => requirementsUnderPolicy({ ...data, partMetas: [part] }, [req], { type: "no_bugs" }, [],
        { ...bugRules, damageHp: "forbidden" }, cards)[0].constraint.maxBugLevel;
    assert.equal(cap([]), 0);
    assert.equal(cap(["137-B025"]), Infinity);
});

test("optimized BN6 deck enumeration preserves every distinct outcome of independent brute force", () => {
    const cards = ["137-A008", "137-A001", "137-A021", "137-A029", "137-B017", "137-B014", "137-A036",
        "137-A019", "137-B025", "137-A027", "137-A043", "137-A014"].map(id => getModCard(id));
    const brute = [];
    for (const a of cards) for (const b of cards) for (const c of cards) {
        if (new Set([a.cardNo, b.cardNo, c.cardNo]).size !== 3 || a.mb + b.mb + c.mb > 80) continue;
        brute.push([a.id, b.id, c.id]);
    }
    assert.deepEqual([...enumerateCardDecks(cards, "bn6", 3)], brute);
    for (const constraints of [{}, { minChipRecovery: 40 }, { minChipRecovery: 40, requiredGauge: "fast" }]) {
        const optimized = [...enumerateCardDecks(cards, "bn6", 3, undefined, constraints)];
        assert.ok(optimized.length < brute.length);
        const signatures = decks => {
            const results = new Set();
            for (const ids of decks) {
                const stats = computeBuildStats("bn6", [38, 41], ids, 975);
                const analysis = analyzeSolutionBugs("bn6", [], [], [null], grid, "en", ids);
                if (!doesBuildSatisfyConstraints(stats, analysis, constraints, "bn6")) continue;
                results.add(JSON.stringify([computeDeckStats(ids), stats, computeBuildStats("bn6", [], ids, 1000)]));
            }
            return results;
        };
        const expected = signatures(brute);
        assert.ok(expected.size > 0);
        assert.deepEqual(signatures(optimized), expected);
    }
});

test("card search respects cancellation, edition aliases and each game's installation rules", () => {
    const card = getModCard("137-A021");
    const alias = { ...card, id: "same-number" };
    assert.deepEqual([...enumerateCardDecks([card, alias], "bn6", 2)], []);
    assert.deepEqual([...enumerateCardDecks([card], "bn5", 2)], [[card.id, card.id]]);
    assert.deepEqual([...enumerateCardDecks([card], "bn6", 1, () => true, {})], []);
    assert.deepEqual([...enumerateCardDecks([card, getModCard("137-B017")], "bn6", 2, undefined,
        { requiredGauge: "fast" })], []);
});

test("a single 80 MB card can meet two goals in exhaustive automatic search", () => {
    const constraints = { bugRules, requiredSpecialMove: "DarkSword", requiredBusterAddition: "Swamp Panel" };
    const result = searchBuilds({ data: { ...data, parts: [], partMetas: [] }, problem: emptyProblem(data),
        constraints, modCardMode: "auto" });
    assert.equal(result.completed, true);
    assert.deepEqual(result.best?.problem.modCards, ["137-C002"]);
    assert.equal(result.best.stats.modMbUsed, 80);
});

test("BN6 automatic locks reuse the selected BassCross edition after Shield changes the body", () => {
    const rules = { ...bugRules, customDamage: "forbidden" };
    for (const [move, id] of [["ShootingBuster", "136-D001-G"], ["HelzRolling", "136-D001-F"]]) {
        const constraints = { bugRules: rules, requiredSpecialMove: move, requiredBLeft: "Shield", requiredBody: "Normal" };
        const result = optimizeBuild({ data: { ...data, parts: [], partMetas: [] }, problem: emptyProblem(data),
            constraints, modCardMode: "auto" });
        assert.deepEqual(result?.problem.modCards, ["137-B009", id]);
        assert.equal(result.stats.modMbUsed, 78);
    }
    const cards = optimizeModCards({ gameId: "bn6", existingCardIds: ["136-D001-G"],
        constraints: { bugRules: rules, requiredSpecialMove: "HelzRolling" } });
    assert.ok(cards.includes("136-D001-G"));
    assert.ok(isDeckLegal(computeDeckStats(cards)));
});
