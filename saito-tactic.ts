import { z } from "zod";
import catalog from "./data/saito.json";
import { colorCompatibility } from "./compatibility";
import type { Data } from "./game-data";
import { t, type Lang } from "./i18n";
import { computeDeckStats, isDeckLegal } from "./modcards";
import { emptyProblem, makeGridSettings, type Problem } from "./problem";
import { SAVE_EDITIONS, type SaveEdition } from "./save-exporter";
import { isSolutionGeometryValid, type Solution } from "./solver";

type Game = SaveEdition["gameId"];
type Variant = SaveEdition["variant"];
const FORMAT = "top.exessrhub.saito.tactic.v1";
const gameIds = { exe3: "bn3", exe4: "bn4", exe5: "bn5", exe6: "bn6" } as const;

const facts = z.object({
    navi: z.string().optional(),
    hp: z.number().int().positive().optional(),
    style_type: z.string().optional(),
    style_element: z.string().optional(),
    navicust_expansions: z.number().int().min(0).max(2).optional(),
    navicust_programs: z.array(z.object({
        program: z.string(), color: z.string(),
        x: z.number().int().min(0).max(6).optional(),
        y: z.number().int().min(0).max(6).optional(),
        rotation: z.number().int().min(0).max(3).optional(),
        compressed: z.boolean().optional(),
    }).strict()).max(49).optional(),
    patch_cards: z.array(z.object({
        card: z.string(), slot: z.number().int().optional(), variant: z.string().optional(),
    }).strict()).max(32).optional(),
    folder: z.array(z.object({ chip: z.string().optional(), code: z.string().optional() }).passthrough()).max(30).optional(),
}).passthrough();

// Keep the original facts, including sparse folders, chip indices and ABD profiles.
// Saito omits zero and false in records. Apply those defaults only when reading.
const tacticFile = z.object({
    format: z.literal(FORMAT),
    schema: z.literal(1),
    game_id: z.enum(["exe3", "exe4", "exe5", "exe6"]),
    title: z.string(),
    tactic: facts.extend({ navi: z.string().min(1) }),
    reserve: facts.optional(),
    ruleset_ref: z.string().optional(),
    abd_profiles: z.record(z.record(z.unknown())).optional(),
}).strict();

export type SaitoTactic = z.infer<typeof tacticFile>;

export function parseSaitoTactic(input: unknown, lang: Lang = "en"): SaitoTactic {
    const result = tacticFile.safeParse(input);
    if (!result.success) throw new Error(t("saitoInvalid", lang));
    return result.data;
}

export function saitoGame(source: SaitoTactic): Game {
    return gameIds[source.game_id];
}

export function readSaitoTactic(source: SaitoTactic, data: Data, lang: Lang = "en") {
    const game = saitoGame(source);
    if (game !== data.gameId) throw new Error(t("saitoVersionError", lang));
    const config = source.tactic.navi === "megaman" ? source.tactic : source.reserve ?? {};
    const problem = emptyProblem(data);
    problem.baseHp = source.tactic.hp ?? 1000;
    if (game === "bn3") {
        problem.style = config.style_type ?? "normal";
        if (!data.styleColorRules?.styles.some(s => s.id === problem.style)) throw new Error(t("saitoInvalid", lang));
    }
    problem.expansionMemories = config.navicust_expansions ?? data.defaultExpansion;
    const programs: Record<number, string> = catalog[game].programs;
    const solution: Solution = [];
    for (const p of config.navicust_programs ?? []) {
        const color = p.color === "dark" ? "gray" : p.color;
        const partIndex = data.partMetas.findIndex(m => programs[m.id] === p.program && data.colors[m.color] === color);
        if (partIndex < 0) throw new Error(t("saitoUnknownPart", lang) + " " + p.program + " / " + color);
        const compressed = p.compressed ?? false;
        problem.requirements.push({
            partIndex, constraint: { compressed, onCommandLine: null, minBugLevel: 0, maxBugLevel: Infinity },
        });
        solution.push({
            loc: { position: { x: (p.x ?? 0) - 3, y: (p.y ?? 0) - 3 }, rotation: p.rotation ?? 0 },
            compressed,
        });
    }
    if (game === "bn3") problem.modTools = colorCompatibility(data, problem).offColorParts.length > 0;
    if (!isSolutionGeometryValid(data.parts, problem.requirements, solution, makeGridSettings(data, problem))) {
        throw new Error(t("saitoLayoutError", lang));
    }
    const cards: Record<string, PatchCard> = catalog[game].cards;
    if (game !== "bn3") problem.modCards = (config.patch_cards ?? []).map(p => {
        const id = Object.keys(cards).find(id => {
            const entry = cards[id];
            return entry.card === p.card && entry.variant === p.variant &&
                entry.slot === (game === "bn4" ? p.slot ?? 0 : p.slot);
        });
        if (!id) throw new Error(t("saitoCardError", lang) + " " + p.card);
        return id;
    });
    return { problem, solution };
}

interface PatchCard {
    card: string;
    slot?: number;
    variant?: string;
}

// Saito's Builds::new_build starts MegaMan with the selected group's forms.
// Only EXE3 takes a "version" field. EXE4–6 state the forms themselves.
const forms = {
    white: { version: "white" },
    blue: { version: "blue" },
    redsun: { karma: 1000, souls: ["rollsoul", "gutssoul", "windsoul", "searchsoul", "firesoul", "thundersoul"] },
    bluemoon: { karma: 1000, souls: ["protosoul", "numbersoul", "metalsoul", "junksoul", "aquasoul", "woodsoul"] },
    protoman: { karma: 1000, souls: ["protosoul", "gyrosoul", "searchsoul", "napalmsoul", "magnetsoul", "meddysoul"] },
    colonel: { karma: 1000, souls: ["colonelsoul", "shadowsoul", "numbersoul", "tomahawksoul", "knightsoul", "toadsoul"] },
    gregar: { bug_frags: 9999, cybeast: "gregar-beast", crosses: ["heatcross", "eleccross", "slashcross", "erasecross", "chargecross"] },
    falzar: { bug_frags: 9999, cybeast: "falzar-beast", crosses: ["spoutcross", "tomahawkcross", "tengucross", "groundcross", "dustcross"] },
} satisfies Record<Variant, object>;

function patchCard(game: Game, id: string): PatchCard | undefined {
    const cards: Record<string, PatchCard> = catalog[game].cards;
    return Object.prototype.hasOwnProperty.call(cards, id) ? cards[id] : undefined;
}

export function saitoEditions(game: string, problem: Problem): SaveEdition[] {
    // Tactics are region independent. Use one entry per version.
    return SAVE_EDITIONS.filter(e => {
        if (e.gameId !== game || e.romType !== "JP") return false;
        if (game === "bn3" && problem.style === "shadow") return e.variant === "blue";
        if (game === "bn3" && problem.style === "ground") return e.variant === "white";
        return (problem.modCards ?? []).every(id => {
            const variant = patchCard(e.gameId, id)?.variant;
            return !variant || variant === e.variant;
        });
    });
}

// Saito crates/saito/src/builds/store.rs (TacticFile v1) and content/exe*/rules/init.luau.
export function buildSaitoTactic({ data, problem, solution, edition, source, solutionIndex = 0, lang = "en" }: {
    data: Data;
    problem: Problem;
    solution: Solution;
    edition?: SaveEdition;
    source?: SaitoTactic;
    solutionIndex?: number;
    lang?: Lang;
}) {
    const game = source ? saitoGame(source) : edition?.gameId;
    if (!game || game !== data.gameId) throw new Error(t("saitoVersionError", lang));
    if (!data.gridOptions[problem.expansionMemories] ||
        !isSolutionGeometryValid(data.parts, problem.requirements, solution, makeGridSettings(data, problem))) {
        throw new Error(t("saitoLayoutError", lang));
    }
    const programs: Record<number, string> = catalog[game].programs;
    const placed = solution.map(({ loc, compressed }, i) => {
        const part = data.partMetas[problem.requirements[i].partIndex];
        const program = programs[part.id];
        if (!program) throw new Error(t("saitoLayoutError", lang));
        const color = data.colors[part.color];
        // Fullcust positions the mask's top left. Saito centers every mask
        // on a 7×7 grid, including the 5×5 games with a one-cell inset.
        return {
            program, color: color === "gray" ? "dark" : color,
            x: loc.position.x + 3, y: loc.position.y + 3,
            rotation: loc.rotation, compressed,
        };
    });

    const ids = problem.modCards ?? [];
    const slots = new Set<number>();
    const cards = ids.map(id => {
        const card = patchCard(game, id);
        if (!card) throw new Error(t("saitoCardError", lang));
        if (card.slot !== undefined) {
            if (slots.has(card.slot)) throw new Error(t("saitoSlotError", lang) + " 0" + "ABCDEF"[card.slot]);
            slots.add(card.slot);
        }
        return { ...card };
    });
    if (ids.length > 32 || !isDeckLegal(computeDeckStats(ids, game))) {
        throw new Error(t("saitoCardError", lang));
    }
    const style = problem.style ?? "normal";
    const original = source?.tactic.navi === "megaman" ? source.tactic : source?.reserve;
    const layout = {
        navicust_programs: placed,
        ...(game !== "bn3" ? { patch_cards: cards } : {}),
        ...(game === "bn5" || game === "bn6" ? { navicust_expansions: problem.expansionMemories } : {}),
        ...(game === "bn3" ? {
            style_type: style,
            style_element: style === "normal" ? "null" :
                original?.style_element && original.style_element !== "null" ? original.style_element : "heat",
        } : {}),
    };
    if (source) {
        // A link or team Navi keeps MegaMan's customizations in reserve.
        return source.tactic.navi === "megaman"
            ? { ...source, tactic: { ...source.tactic, ...layout } }
            : { ...source, reserve: { ...source.reserve, ...layout } };
    }

    if (!edition || !saitoEditions(game, problem).some(e => e.variant === edition.variant)) {
        throw new Error(t("saitoVersionError", lang));
    }
    const { variant } = edition;
    const gameId = game.replace("bn", "exe");
    return {
        format: FORMAT,
        schema: 1,
        game_id: gameId,
        title: `Fullcust ${gameId.toUpperCase()} ${variant} #${solutionIndex + 1}`,
        tactic: { navi: "megaman", folder: catalog[game].folder.map(chip => ({ ...chip })), ...forms[variant], ...layout },
    };
}
