require("./register.cjs");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { games } = require("../games.ts");
const { buildDataToProblem, problemToBuildData } = require("../build-data.ts");
const { parseGameData } = require("../game-data.ts");
const { emptyProblem, toHashString } = require("../problem.ts");
const { getModCards } = require("../modcards.ts");
const { buildSaitoTactic, parseSaitoTactic, readSaitoTactic, saitoEditions } = require("../saito-tactic.ts");
const catalog = require("../data/saito.json");

function setup(id) {
    const data = parseGameData(require(`../data/${id}.json`), games.find(g => g.id === id));
    const problem = emptyProblem(data);
    problem.requirements.push({
        partIndex: 0, constraint: { compressed: true, onCommandLine: null, minBugLevel: 0, maxBugLevel: Infinity },
    });
    const solution = [{ loc: { position: { x: 0, y: 0 }, rotation: 1 }, compressed: true }];
    const [edition] = saitoEditions(id, problem);
    return { data, problem, solution, edition };
}

for (const { id } of games) {
    test(`${id} tactics cover the entire catalog and both versions`, () => {
        const fixture = setup(id);
        const { data, problem, solution } = fixture;
        const editions = saitoEditions(id, problem);
        assert.equal(editions.length, 2);
        const { programs, cards } = catalog[id];
        for (const part of data.partMetas) assert.ok(programs[part.id], part.name);
        if (id !== "bn3") {
            assert.deepEqual(Object.keys(cards).sort(), getModCards(id).map(c => c.id).sort());
            assert.equal(new Set(Object.values(cards).map(c => JSON.stringify(c))).size, Object.keys(cards).length);
        }
        for (const edition of editions) {
            const file = buildSaitoTactic({ ...fixture, edition });
            assert.equal(file.format, "top.exessrhub.saito.tactic.v1");
            assert.equal(file.schema, 1);
            assert.equal(file.game_id, id.replace("bn", "exe"));
            assert.equal(file.tactic.folder.length, 30);
            assert.equal(file.tactic.navi, "megaman");
            if (id === "bn3") assert.equal(file.tactic.version, edition.variant);
            else assert.ok(!("version" in file.tactic));
            if (id === "bn6") assert.equal(file.tactic.cybeast, edition.variant + "-beast");
            if (id === "bn4" || id === "bn5") assert.equal(file.tactic.souls.length, 6);
            const loaded = readSaitoTactic(parseSaitoTactic(JSON.parse(JSON.stringify(file))), data);
            assert.deepEqual(loaded.solution, solution);
            assert.deepEqual(loaded.problem.requirements, problem.requirements);
        }
    });
}

test("Saito v1 sparse records and an edited layout preserve folder order, gaps, codes, indices and profiles", () => {
    const { data } = setup("bn6");
    const input = {
        format: "top.exessrhub.saito.tactic.v1", schema: 1, game_id: "exe6", title: "我的构筑",
        ruleset_ref: "preset:masters",
        tactic: {
            navi: "megaman", cybeast: "falzar-beast", crosses: ["eleccross", "dustcross"],
            folder: [{ chip: "cannon", code: "B" }, {}, { chip: "cannon", code: "A" }, { chip: "cannon", code: "A" }],
            regular_chip: 0, tag_chips: [3, 2], bug_frags: 27, beast_out: false,
            navicust_programs: [{ program: "suprarmr", color: "red", x: 3, y: 3 }],
            patch_cards: [{ card: "magtect" }, { card: "canodumb" }],
        },
        abd_profiles: { custom: { folder: [{ chip: "sword", code: "S" }], regular_chip: 0 } },
    };
    const source = parseSaitoTactic(input);
    const { problem, solution } = readSaitoTactic(source, data);
    assert.deepEqual(solution, [{ loc: { position: { x: 0, y: 0 }, rotation: 0 }, compressed: false }]);
    assert.deepEqual(problem.modCards, ["137-A015", "137-A001"]);
    assert.doesNotMatch(toHashString(problem, data), /cannon|folder|我的构筑/);
    solution[0].loc.position.x = -1;
    solution[0].loc.rotation = 2;
    problem.modCards.reverse();
    const out = buildSaitoTactic({ data, problem, solution, source });
    assert.deepEqual(out, {
        ...input, tactic: { ...input.tactic, navicust_expansions: 2,
            navicust_programs: [{ program: "suprarmr", color: "red", x: 2, y: 3, rotation: 2, compressed: false }],
            patch_cards: [{ card: "canodumb" }, { card: "magtect" }] },
    });
    assert.deepEqual(source, input);
});

test("a saved Saito build keeps Any compression and drops stale cached placements", () => {
    const fixture = setup("bn6");
    const { data, problem, solution } = fixture;
    const source = parseSaitoTactic(buildSaitoTactic(fixture));
    problem.requirements[0].constraint.compressed = null;
    const saved = { ...problemToBuildData(problem, data, "Any", solution), saitoSource: source };
    const loaded = buildDataToProblem(JSON.parse(JSON.stringify(saved)), data);
    assert.equal(loaded.problem.requirements[0].constraint.compressed, null);
    assert.deepEqual(loaded.solution, solution);
    const file = buildSaitoTactic({ data, source, ...loaded });
    assert.equal(file.tactic.navicust_programs[0].compressed, true);
    assert.deepEqual(file.tactic.folder, source.tactic.folder);
    saved.requirements[0].compress = false;
    assert.equal(buildDataToProblem(saved, data).solution, undefined);
});

test("a link Navi keeps its own folder and edits MegaMan's reserve only", () => {
    const { data } = setup("bn6");
    const source = parseSaitoTactic({
        format: "top.exessrhub.saito.tactic.v1", schema: 1, game_id: "exe6", title: "Link",
        tactic: { navi: "protoman", cybeast: "gregar-beast", folder: [] },
        reserve: { navicust_expansions: 0, patch_cards: [{ card: "bass-cross-megaman", variant: "falzar" }] },
    });
    const loaded = readSaitoTactic(source, data);
    assert.deepEqual(loaded.problem.modCards, ["136-D001-F"]);
    assert.equal(loaded.problem.expansionMemories, 0);
    loaded.problem.modCards = [];
    const out = buildSaitoTactic({ data, source, ...loaded });
    assert.deepEqual(out.tactic, source.tactic);
    assert.deepEqual(out.reserve.patch_cards, []);
    assert.equal(out.reserve.navicust_expansions, 0);
});

test("BN3 dark programs and existing Style element survive import and export", () => {
    const { data } = setup("bn3");
    const source = parseSaitoTactic({
        format: "top.exessrhub.saito.tactic.v1", schema: 1, game_id: "exe3", title: "Bug",
        tactic: { navi: "megaman", style_type: "bug", style_element: "wood",
            navicust_programs: [{ program: "darklcns", color: "dark", x: 3, y: 3 }] },
    });
    const loaded = readSaitoTactic(source, data);
    const out = buildSaitoTactic({ data, source, ...loaded });
    assert.equal(out.tactic.style_element, "wood");
    assert.equal(out.tactic.navicust_programs[0].color, "dark");
    assert.ok(!("folder" in out.tactic));
});

test("BN4 uses printed card IDs, Saito slots and default slot zero", () => {
    const fixture = setup("bn4");
    fixture.problem.modCards = ["134-001", "134-103", "134-104"];
    const file = buildSaitoTactic(fixture);
    assert.deepEqual(file.tactic.patch_cards, [
        { card: "001-max-hp-up", slot: 0 },
        { card: "103-fullcustom-charge-1-2", slot: 3 },
        { card: "104-fullcustom-charge-2-2", slot: 4 },
    ]);
    const source = structuredClone(file);
    delete source.tactic.patch_cards[0].slot;
    assert.deepEqual(readSaitoTactic(parseSaitoTactic(source), fixture.data).problem.modCards, fixture.problem.modCards);
    fixture.problem.modCards = ["134-G002", "134-104"];
    assert.throws(() => buildSaitoTactic(fixture), /slot 0E/);
});

test("new builds respect BassCross variants, reject mismatched cards and invalid layouts", () => {
    for (const [game, id, variant] of [["bn5", "136-D001-C", "colonel"], ["bn6", "136-D001-F", "falzar"]]) {
        const fixture = setup(game);
        fixture.problem.modCards = [id];
        assert.throws(() => buildSaitoTactic(fixture), /edition/);
        const [edition] = saitoEditions(game, fixture.problem);
        assert.deepEqual(buildSaitoTactic({ ...fixture, edition }).tactic.patch_cards, [{ card: "bass-cross-megaman", variant }]);
    }
    const fixture = setup("bn6");
    const file = buildSaitoTactic(fixture);
    assert.throws(() => parseSaitoTactic({ ...file, schema: 2 }), /Saito/);
    assert.throws(() => readSaitoTactic(file, setup("bn5").data), /edition/);
    assert.throws(() => buildSaitoTactic({ ...fixture, solution: [] }), /layout/);
    const copy = structuredClone(file);
    copy.tactic.patch_cards = [{ card: "unknown" }];
    assert.throws(() => readSaitoTactic(parseSaitoTactic(copy), fixture.data), /unknown/);
    fixture.problem.modCards = ["137-A001", "137-A001"];
    assert.throws(() => buildSaitoTactic(fixture), /Mod Cards/);
});
