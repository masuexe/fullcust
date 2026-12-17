require("./register.cjs");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { findGame } = require("../games.ts");
const { parseGameData } = require("../game-data.ts");
const { emptyProblem } = require("../problem.ts");
const { solve, placeAll, isSolutionGeometryValid, meetsPlacementBugConstraints } = require("../solver.ts");
const { solveForDisplay, optimizeBuild } = require("../optimizer.ts");
const { findFeasibleBuild } = require("../feasible-optimizer.ts");
const { searchBuilds } = require("../exhaustive-optimizer.ts");
const { improveBuildLocally } = require("../local-optimizer.ts");
const { findKnownBuild } = require("../build-corpus.ts");

const data = parseGameData(require("../data/bn6.json"), findGame("bn6"));
const grid = data.gridSettings;
const spin = emptyProblem(data).spinnableColors;
const speed = data.partIds.indexOf("bn6:36:white");
const charge = data.partIds.indexOf("bn6:37:white");
const req = (partIndex, minBugLevel, maxBugLevel, onCommandLine = false) => ({
    partIndex, constraint: { compressed: true, onCommandLine, minBugLevel, maxBugLevel },
});

test("BN6 Speed+1 with two white neighbors has exactly two violations, in either placement order", () => {
    for (const centerFirst of [true, false]) {
        const sides = [req(charge, 1, 1), req(charge, 1, 1)];
        const center = req(speed, 2, 2);
        const requirements = centerFirst ? [center, ...sides] : [...sides, center];
        const solutions = [...solve(data.parts, requirements, grid, spin)];
        // Two 5x2 off-line regions. Each has four corner cells with two
        // neighbors and six other cells with three possible neighbor pairs.
        assert.equal(solutions.length, 2 * (4 + 6 * 3));
        for (const solution of solutions) {
            const cells = placeAll(data.parts, requirements, solution, grid);
            const mid = cells.indexOf(requirements.indexOf(center));
            const sideCells = cells.flatMap((v, i) => v !== null && i !== mid ? [i] : []);
            assert.equal(sideCells.length, 2);
            assert.ok(sideCells.every(i => [1, grid.width].includes(Math.abs(i - mid))));
            assert.ok(isSolutionGeometryValid(data.parts, requirements, solution, grid, spin));
            const capped = requirements.map(r => r === center ? req(speed, 0, 1) : r);
            assert.equal(meetsPlacementBugConstraints(data.parts, capped, solution, grid), false);
        }
        center.constraint.minBugLevel = 1;
        center.constraint.maxBugLevel = 1;
        // Three vertices cannot all have degree one.
        assert.deepEqual([...solve(data.parts, requirements, grid, spin)], []);
    }
});

test("deduplication preserves the legal assignment of unequal Speed+1 requirements", () => {
    const requirements = [req(speed, 1, Infinity, null), req(speed, 0, Infinity, null)];
    const layouts = deduplicate => [...solve(data.parts, requirements, grid, spin, undefined, deduplicate)]
        .map(solution => placeAll(data.parts, requirements, solution, grid).map(i => i === null ? "." : "#").join(""));
    const expected = new Set(layouts(false));
    // At least one cell on the line (5*20 + 10 pairs), or adjacent off the line (2*13).
    assert.equal(expected.size, 136);
    const actual = layouts(true);
    assert.equal(actual.length, expected.size);
    assert.deepEqual(new Set(actual), expected);
});

test("display, optimizers and build seeds agree on the two-neighbor minimum", () => {
    const requirements = [req(speed, 2, 2), req(charge, 1, 1), req(charge, 1, 1)];
    const problem = { ...emptyProblem(data), requirements };
    const constraints = { bugRules: { buster: "allowed_any" } };
    const options = { data, problem, constraints, modCardMode: "none" };
    const display = solveForDisplay({ data, requirements, gridSettings: grid, spinnableColors: spin, constraints }).next().value;
    assert.ok(display);
    const seed = { cards: [], parts: display.map(({ loc, compressed }, i) =>
        [data.partMetas[requirements[i].partIndex].id, "white", loc.position.x, loc.position.y, loc.rotation, compressed]) };
    const known = findKnownBuild(options, [seed]);
    assert.ok(known);
    let stop = false, checks = 0;
    const exact = searchBuilds({ ...options, shouldStop: () => stop || ++checks > 10000,
        onProgress: p => { if (p.best) stop = true; } });
    for (const [name, result] of [
        ["corpus", known],
        ["feasible", findFeasibleBuild({ ...options, shouldStop: () => false })],
        ["beam", optimizeBuild({ ...options, timeoutMs: 300, beamWidth: 1 })],
        ["local", improveBuildLocally({ ...options, initialBest: known, shouldStop: () => false })],
        ["exhaustive", exact.best],
    ]) {
        assert.ok(result, name);
        assert.ok(isSolutionGeometryValid(data.parts, result.problem.requirements, result.solution, grid, spin), name);
    }
});

test("equal footprints retain different command-line outcomes and count shared edges once", () => {
    const attack = data.partIds.indexOf("bn6:35:pink");
    const requirements = [req(attack, 1, 2, null), req(attack, 1, 2, null)];
    const settings = { width: 2, height: 2, commandLineRow: 0, hasOob: false };
    // Two dominoes can tile this square horizontally or vertically. Either
    // way the shared edge has length two, and only one neighbor per piece.
    const solutions = [...solve(data.parts, requirements, settings, spin)];
    const lineCounts = solutions.map(solution => {
        assert.ok(isSolutionGeometryValid(data.parts, requirements, solution, settings, spin));
        return new Set(placeAll(data.parts, requirements, solution, settings).slice(0, 2)).size;
    });
    assert.deepEqual(lineCounts.sort(), [1, 2]);
});

test("interchangeable white Speed+1 copies avoid permutation search", () => {
    const requirements = Array.from({ length: 4 }, () => req(speed, 0, 0, null));
    let attempts = 0;
    const solutions = [...solve(data.parts, requirements, grid, spin, undefined, true, () => attempts++)];
    assert.equal(solutions.length, 1816);
    // A strictly increasing choice of four among 20 off-line cells has at
    // most C(20,1) + C(20,2) + C(20,3) + C(20,4) nonempty prefixes.
    assert.ok(attempts <= 20 + 190 + 1140 + 4845);
});

test("mixed UnderSht compression preserves both one- and two-program activation", () => {
    const partIndex = data.partIds.indexOf("bn6:13:white");
    const requirements = [false, null, null].map(compressed => ({
        partIndex, constraint: { compressed, onCommandLine: null, minBugLevel: 0, maxBugLevel: Infinity },
    }));
    const settings = { width: 2, height: 2, commandLineRow: 0, hasOob: false };
    // The uncompressed domino can occupy either row or column. Putting it
    // on either row gives the same per-cell levels but activates different copies.
    const solutions = [...solve(data.parts, requirements, settings, spin, undefined, true, undefined, true)];
    const boards = solutions.map(solution => placeAll(data.parts, requirements, solution, settings));
    assert.deepEqual(boards.map(cells => cells.map(i => i === 0 ? "#" : ".").join("")).sort(),
        ["##..", "#.#.", ".#.#", "..##"]);
    assert.deepEqual(boards.map(cells => new Set(cells.slice(0, 2)).size).sort(), [1, 2, 2, 2]);
});
