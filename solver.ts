import * as array2d from "./array2d";

export interface Part {
    isSolid: boolean;
    color: number;
    compressedMask: array2d.Array2D<boolean>;
    uncompressedMask: array2d.Array2D<boolean>;
}

export interface Constraint {
    compressed: boolean | null;
    onCommandLine: boolean | null;
    minBugLevel: number;
    maxBugLevel: number;
}

export interface Requirement {
    partIndex: number;
    constraint: Constraint;
}

export interface GridSettings {
    height: number;
    width: number;
    hasOob: boolean;
    commandLineRow: number;
}

export interface Position {
    x: number;
    y: number;
}

export interface Location {
    position: Position;
    rotation: number;
}

export interface Placement {
    loc: Location;
    compressed: boolean;
}

export type Solution = Placement[];

enum Cell {
    Forbidden = -2,
    Empty = -1,
}

const NEIGHBOR_DXS = [-1, 1, 0, 0];
const NEIGHBOR_DYS = [0, 0, -1, 1];

function arrayCountTrue(arr: boolean[]): number {
    let n = 0;
    for (const v of arr) {
        if (v) {
            n += 1;
        }
    }
    return n;
}

class Grid {
    cells: array2d.Array2D<number>;

    constructor(settings: GridSettings) {
        this.cells = array2d.full<number>(
            Cell.Empty,
            settings.height,
            settings.width
        );
        if (settings.hasOob) {
            this.cells[0 * settings.width + 0] = Cell.Forbidden;
            this.cells[0 * settings.width + (settings.width - 1)] =
                Cell.Forbidden;
            this.cells[
                (settings.height - 1) * settings.width + (settings.width - 1)
            ] = Cell.Forbidden;
            this.cells[(settings.height - 1) * settings.width + 0] =
                Cell.Forbidden;
        }
    }

    placeNoCheck(
        mask: array2d.Array2D<boolean>,
        pos: Position,
        reqIdx: number
    ) {
        let srcTop = 0;
        let dstTop = 0;
        if (pos.y < 0) {
            srcTop = -pos.y;
        } else {
            dstTop = pos.y;
        }

        let srcLeft = 0;
        let dstLeft = 0;
        if (pos.x < 0) {
            srcLeft = -pos.x;
        } else {
            dstLeft = pos.x;
        }

        // Actually do the placement...
        for (let y = 0; y < mask.nrows - srcTop; ++y) {
            for (let x = 0; x < mask.ncols - srcLeft; ++x) {
                const srcX = x + srcLeft;
                const srcY = y + srcTop;
                const dstX = x + dstLeft;
                const dstY = y + dstTop;

                if (!mask[srcY * mask.ncols + srcX]) {
                    continue;
                }

                if (dstX >= this.cells.ncols || dstY >= this.cells.nrows) {
                    continue;
                }

                this.cells[dstY * this.cells.ncols + dstX] = reqIdx;
            }
        }
    }
}

interface Candidate {
    placement: Placement;
    // Grid cell indices this placement covers.
    cellIndices: number[];
    onCommandLine: boolean;
    // Bug level of this placement alone (out of bounds + solidness), excluding same-color adjacency bugs.
    baseBugLevel: number;
}

export function* solve(
    parts: Part[],
    requirements: Requirement[],
    gridSettings: GridSettings,
    spinnableColors: boolean[],
    shouldStop: () => boolean = () => false,
    deduplicate: boolean = true,
    onPlacementAttempt?: () => void,
    preferProgramsOnCommandLine: boolean = false,
    preferOffLineReqs?: readonly boolean[]
): Iterable<Solution> {
    if (gridSettings.commandLineRow > gridSettings.height) {
        return;
    }

    // Very cheap check to see if this is even solvable at all.
    if (!requirementsAreAdmissible(parts, requirements, gridSettings)) {
        return;
    }

    const candidates = new Array<[number, Candidate[]]>(requirements.length);
    const previousCopy = requirements.map(() => -1);
    let needsGridDedup = false;
    for (let i = 0; i < requirements.length; ++i) {
        const req = requirements[i];
        const part = parts[req.partIndex];
        // Only interchangeable copies may share the same traversal order.
        // Different constraints can make the reverse assignment the only valid one.
        if (deduplicate) {
            for (let j = i - 1; j >= 0; j--) {
                if (requirements[j].partIndex !== req.partIndex) continue;
                const a = req.constraint, b = requirements[j].constraint;
                if (a.compressed === b.compressed && a.onCommandLine === b.onCommandLine &&
                    a.minBugLevel === b.minBugLevel && a.maxBugLevel === b.maxBugLevel &&
                    Boolean(preferOffLineReqs?.[i]) === Boolean(preferOffLineReqs?.[j])) {
                    previousCopy[i] = j;
                    break;
                }
                needsGridDedup = true;
            }
        }
        const prev = previousCopy[i];
        if (prev >= 0) {
            const placements = candidates[prev][1];
            candidates[i] = [i, placements];
            // Multi-cell copies can tile the same region in different ways.
            if (placements.some(c => c.cellIndices.length > 1)) needsGridDedup = true;
            continue;
        }
        const placements = candidatesForPart(part, gridSettings, req.constraint, spinnableColors[part.color], deduplicate);
        if (!placements.length) return;
        candidates[i] = [i, placements];

        if (preferProgramsOnCommandLine) {
            const minBug = req.constraint.minBugLevel;
            const preferOffLine = Boolean(preferOffLineReqs?.[i]) &&
                req.constraint.onCommandLine !== true &&
                req.constraint.maxBugLevel > 0;
            const preferOnLine = part.isSolid && !preferOffLine;
            // Reorder only: explicit placement constraints and fallbacks survive.
            // Combat solid programs prefer touching the command line; Plus parts and
            // bug-trigger non-battle programs prefer staying off it (in-bounds Lv1 bug before OOB Lv2).
            placements.sort((a, b) => {
                const lineCmp = preferOnLine
                    ? Number(b.onCommandLine) - Number(a.onCommandLine)
                    : Number(a.onCommandLine) - Number(b.onCommandLine);
                if (lineCmp !== 0) return lineCmp;
                if (minBug > 0) {
                    const meetsCmp = Number(a.baseBugLevel < minBug) - Number(b.baseBugLevel < minBug);
                    if (meetsCmp !== 0) return meetsCmp;
                }
                return a.baseBugLevel - b.baseBugLevel;
            });
        }
    }

    // Fit the most constrained parts first, preserving input order on ties.
    candidates.sort(([i, a], [j, b]) => a.length - b.length || i - j);

    const cells = new Grid(gridSettings).cells;
    const colors = requirements.map(req => parts[req.partIndex].color);
    const levels = requirements.map(() => 0);
    const chosen = new Array<number>(requirements.length);
    const neighbors = gridNeighbors(gridSettings);

    const selected = new Array<Candidate>(requirements.length);
    const visited = needsGridDedup ? new Set<string>() : undefined;
    // Two code units per cell: part ID and placement state. Reuse the buffer
    // so each completed grid needs just one string allocation.
    const keyCells = needsGridDedup ? new Array<number>(cells.length * 2).fill(0) : [];

    // Each remaining part of this color can add at most one violation to
    // each placed part. Other colors cannot change these bounds.
    const bounds = candidates.map(([i], depth) => {
        const earlier = candidates.slice(0, depth).map(([j]) => j).filter(j => colors[i] === colors[j]);
        return {
            remaining: candidates.slice(depth + 1).filter(([j]) => colors[i] === colors[j]).length,
            checkAdjacency: earlier.length > 0,
            minima: [...earlier, i].filter(j => requirements[j].constraint.minBugLevel > 0),
        };
    });

    function* search(depth: number): Iterable<Solution> {
        if (depth === candidates.length) {
            // Only remember grids after every copy satisfies its own constraints.
            if (visited) {
                // Equal part IDs can hide different tilings, with different
                // program activation or bug levels. Keep those outcomes distinct.
                for (let i = 0; i < selected.length; i++) {
                    const c = selected[i];
                    // Compression fixes the cell count per copy. Without it,
                    // two active singletons can look like one active domino.
                    const state = (levels[i] << 4) | (c.baseBugLevel << 2) |
                        (+c.placement.compressed << 1) | +c.onCommandLine;
                    for (const index of c.cellIndices) {
                        keyCells[2 * index] = requirements[i].partIndex + 1;
                        keyCells[2 * index + 1] = state;
                    }
                }
                const key = String.fromCharCode(...keyCells);
                keyCells.fill(0);
                if (visited.has(key)) return;
                visited.add(key);
            }
            yield selected.map(c => c.placement);
            return;
        }

        const [i, placements] = candidates[depth];
        const { remaining, checkAdjacency, minima } = bounds[depth];
        const max = requirements[i].constraint.maxBugLevel;
        const adjacent: number[] = [];
        const start = previousCopy[i] < 0 ? 0 : chosen[previousCopy[i]] + 1;
        nextPlacement: for (let k = start; k < placements.length; k++) {
            if (shouldStop()) return;
            onPlacementAttempt?.();
            const candidate = placements[k];
            for (const index of candidate.cellIndices) {
                if (cells[index] !== Cell.Empty) continue nextPlacement;
            }

            // A pair contributes once in both directions, even across many edges.
            adjacent.length = 0;
            if (checkAdjacency) {
                for (const index of candidate.cellIndices) {
                    for (const other of neighbors[index]) {
                        const j = cells[other];
                        if (j < 0 || colors[j] !== colors[i] || adjacent.includes(j)) continue;
                        if (levels[j] + 1 > requirements[j].constraint.maxBugLevel ||
                            candidate.baseBugLevel + adjacent.length + 1 > max) continue nextPlacement;
                        adjacent.push(j);
                    }
                }
            }

            levels[i] = candidate.baseBugLevel + adjacent.length;
            for (const j of adjacent) levels[j]++;
            if (minima.every(j => levels[j] + remaining >= requirements[j].constraint.minBugLevel)) {
                for (const index of candidate.cellIndices) cells[index] = i;
                chosen[i] = k;
                selected[i] = candidate;
                yield* search(depth + 1);
                for (const index of candidate.cellIndices) cells[index] = Cell.Empty;
            }
            for (const j of adjacent) levels[j]--;
        }
    }
    yield* search(0);
}

function gridNeighbors({ width, height, hasOob }: GridSettings): number[][] {
    const isBorder = (x: number, y: number) => x === 0 || y === 0 || x === width - 1 || y === height - 1;
    return Array.from({ length: width * height }, (_, index) => {
        const x = index % width, y = Math.floor(index / width);
        const neighbors: number[] = [];
        for (let d = 0; d < 4; d++) {
            const nx = x + NEIGHBOR_DXS[d], ny = y + NEIGHBOR_DYS[d];
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
            if (hasOob && isBorder(x, y) && isBorder(nx, ny)) continue;
            neighbors.push(ny * width + nx);
        }
        return neighbors;
    });
}

function requirementsAreAdmissible(
    parts: Part[],
    requirements: Requirement[],
    gridSettings: GridSettings
) {
    // Mandatory check: blocks required to be on the command line must be less than or equal to the number of columns.
    let commandLineParts = 0;
    for (const req of requirements) {
        if (req.constraint.onCommandLine) {
            ++commandLineParts;
        }
    }
    if (commandLineParts > gridSettings.width) {
        return false;
    }

    // Mandatory check: total number of squares must be less than the total allowed space.
    let occupiedSquares = 0;
    for (const req of requirements) {
        const part = parts[req.partIndex];
        const compressedSquares = arrayCountTrue(part.compressedMask);
        const uncompressedSquares = arrayCountTrue(part.uncompressedMask);
        occupiedSquares += req.constraint.compressed === null
            ? Math.min(compressedSquares, uncompressedSquares)
            : req.constraint.compressed ? compressedSquares : uncompressedSquares;
    }
    const availableSquares =
        gridSettings.width * gridSettings.height -
        (gridSettings.hasOob ? 4 : 0);
    if (occupiedSquares > availableSquares) {
        return false;
    }

    return true;
}

function candidatesForPart(
    part: Part,
    gridSettings: GridSettings,
    constraint: Constraint,
    spinnable: boolean,
    deduplicate: boolean
): Candidate[] {
    const candidates: Candidate[] = [];
    const partMasks =
        constraint.compressed === false
            ? [{ mask: part.uncompressedMask, compressed: false }]
            : constraint.compressed ||
              array2d.equal(part.compressedMask, part.uncompressedMask)
            ? [{ mask: part.compressedMask, compressed: true }]
            : [
                  { mask: part.compressedMask, compressed: true },
                  { mask: part.uncompressedMask, compressed: false },
              ];
    const shapes = new Set<string>();
    for (const { mask: partMask, compressed } of partMasks) {
        if (!deduplicate) shapes.clear();
        let mask = partMask;
        for (let rotation = 0; rotation < (spinnable ? 4 : 1); rotation++) {
            if (rotation) mask = array2d.rot90(mask);
            appendPlacements(candidates, shapes, mask, gridSettings, constraint, part.isSolid, compressed, rotation);
        }
    }
    return candidates;
}

function appendPlacements(
    candidates: Candidate[], shapes: Set<string>, mask: array2d.Array2D<boolean>,
    gridSettings: GridSettings, constraint: Constraint, isSolid: boolean,
    compressed: boolean, rotation: number
) {
    // Translate only occupied cells. The mask includes empty padding so its
    // origin can be negative, and the selected grid can be smaller than the mask.
    const { width, height, hasOob, commandLineRow } = gridSettings;
    const offsets: Position[] = [];
    let left = mask.ncols, right = 0, top = mask.nrows, bottom = 0;
    for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const x = i % mask.ncols, y = Math.floor(i / mask.ncols);
        offsets.push({ x, y });
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
    }
    if (!offsets.length) return;
    // Rotating a symmetric part may move the padding but not its shape.
    const shape = offsets.map(({ x, y }) => (y - top) * (right - left + 1) + x - left);
    const key = [right - left + 1, ...shape].join(",");
    if (shapes.has(key)) return;
    shapes.add(key);
    const { onCommandLine, maxBugLevel } = constraint;
    for (let y = 0 - top; y < height - bottom; y++) {
        nextPosition: for (let x = 0 - left; x < width - right; x++) {
            const cellIndices: number[] = [];
            let outOfBounds = false, interior = false, placedOnCommandLine = false;
            for (const offset of offsets) {
                const px = x + offset.x, py = y + offset.y;
                if (hasOob) {
                    const borderX = px === 0 || px === width - 1;
                    const borderY = py === 0 || py === height - 1;
                    if (borderX && borderY) continue nextPosition;
                    if (borderX || borderY) outOfBounds = true;
                    else interior = true;
                }
                if (py === commandLineRow) placedOnCommandLine = true;
                cellIndices.push(py * width + px);
            }
            if (hasOob && !interior) continue;
            if (onCommandLine !== null && onCommandLine !== placedOnCommandLine) continue;
            const baseBugLevel = +outOfBounds + +(isSolid !== placedOnCommandLine);
            if (baseBugLevel > maxBugLevel) continue;
            candidates.push({
                placement: { loc: { position: { x, y }, rotation }, compressed },
                cellIndices, onCommandLine: placedOnCommandLine, baseBugLevel,
            });
        }
    }
}

export function placeAll(
    parts: Part[],
    requirements: Requirement[],
    placements: Placement[],
    gridSettings: GridSettings
): (number | null)[] {
    const grid = new Grid(gridSettings);
    const cells = new Array(grid.cells.length);

    for (let i = 0; i < placements.length; ++i) {
        const req = requirements[i];
        const placement = placements[i];
        const part = parts[req.partIndex];
        let mask = placement.compressed
            ? part.compressedMask
            : part.uncompressedMask;
        for (let j = 0; j < placement.loc.rotation; ++j) {
            mask = array2d.rot90(mask);
        }
        grid.placeNoCheck(mask, placement.loc.position, i);
    }

    for (let i = 0; i < grid.cells.length; ++i) {
        cells[i] = grid.cells[i] < 0 ? null : grid.cells[i];
    }
    return cells;
}

/** Removal preserves geometry, but can break retained parts' minimum bug levels. */
export function meetsPlacementBugConstraints(
    parts: Part[], requirements: Requirement[], placements: Placement[], settings: GridSettings
): boolean {
    const cells = placeAll(parts, requirements, placements, settings);
    const neighbors = gridNeighbors(settings);
    const details = requirements.map(req => ({
        part: parts[req.partIndex], onLine: false, outOfBounds: false, adjacent: new Set<number>(),
    }));
    for (let index = 0; index < cells.length; index++) {
        const i = cells[index];
        if (i === null) continue;
        const detail = details[i];
        const x = index % settings.width, y = Math.floor(index / settings.width);
        if (y === settings.commandLineRow) detail.onLine = true;
        if (settings.hasOob && (x === 0 || y === 0 || x === settings.width - 1 || y === settings.height - 1)) {
            detail.outOfBounds = true;
        }
        for (const other of neighbors[index]) {
            const j = cells[other];
            if (j !== null && j !== i && details[j].part.color === detail.part.color) detail.adjacent.add(j);
        }
    }
    return details.every(({ part, onLine, outOfBounds, adjacent }, i) => {
        const level = +outOfBounds + +(part.isSolid !== onLine) + adjacent.size;
        const { minBugLevel, maxBugLevel } = requirements[i].constraint;
        return level >= minBugLevel && level <= maxBugLevel;
    });
}

/** Validate an imported layout before reusing it; unlike placeAll, reject overlaps and clipping. */
export function isSolutionGeometryValid(
    parts: Part[], requirements: Requirement[], placements: Placement[], settings: GridSettings,
    spinnableColors?: boolean[]
): boolean {
    if (requirements.length !== placements.length) return false;
    const occupied = new Set<number>();
    for (let i = 0; i < requirements.length; i++) {
        const req = requirements[i], placement = placements[i], part = parts[req.partIndex];
        if (!part || !placement || !Number.isInteger(placement.loc.rotation) || placement.loc.rotation < 0 || placement.loc.rotation > 3 ||
            !Number.isInteger(placement.loc.position.x) || !Number.isInteger(placement.loc.position.y)) return false;
        if (spinnableColors && placement.loc.rotation !== 0 && !spinnableColors[part.color]) return false;
        if (req.constraint.compressed !== null && req.constraint.compressed !== placement.compressed) return false;
        let mask = placement.compressed ? part.compressedMask : part.uncompressedMask;
        for (let r = 0; r < placement.loc.rotation; r++) mask = array2d.rot90(mask);
        let onLine = false, interior = false, cellCount = 0;
        for (let y = 0; y < mask.nrows; y++) for (let x = 0; x < mask.ncols; x++) {
            if (!mask[y * mask.ncols + x]) continue;
            const px = placement.loc.position.x + x, py = placement.loc.position.y + y;
            if (px < 0 || py < 0 || px >= settings.width || py >= settings.height) return false;
            const borderX = px === 0 || px === settings.width - 1;
            const borderY = py === 0 || py === settings.height - 1;
            if (settings.hasOob && borderX && borderY) return false;
            if (!borderX && !borderY) interior = true;
            const index = py * settings.width + px;
            if (occupied.has(index)) return false;
            occupied.add(index); cellCount++;
            if (py === settings.commandLineRow) onLine = true;
        }
        if (!cellCount || (settings.hasOob && !interior)) return false;
        if (req.constraint.onCommandLine !== null && req.constraint.onCommandLine !== onLine) return false;
    }
    return meetsPlacementBugConstraints(parts, requirements, placements, settings);
}
