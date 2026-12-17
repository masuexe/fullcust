import { expandPanelBugRules, PANEL_BUG_TYPES, BN6_PANEL_BUG_TYPES, BN5_PANEL_BUG_TYPES, getBugRule, getDefaultBugRules } from "./panel-effects";
import isEqual from "lodash-es/isEqual";
import React, { ChangeEvent } from "react";
import { createRoot } from "react-dom/client";
import { useInView } from "react-intersection-observer";

import * as array2d from "./array2d";
import AsyncSolver from "./async-solver";
import { GridSettings, isSolutionGeometryValid, Part, placeAll, Requirement, Solution } from "./solver";
import { COLORS, getColorName } from "./colors";
import { colorCompatibility, isPartCompatible } from "./compatibility";
import { Data } from "./game-data";
import { defaultGameId, findGame, games, loadGame } from "./games";
import {
    getInitialLang,
    getPartName,
    Lang,
    setPersistedLang,
    t,
    tBilingual,
} from "./i18n";
import {
    emptyProblem,
    makeGridSettings,
    Problem,
    problemFromHash,
    toHashString,
    BugPolicy,
    BugPolicyType,
    BugTolerance,
    BuildConstraints,
    BusterStat,
    ChipRecoveryMinimum,
    BUSTER_STATS,
    getBusterMinimums,
    BODY_ELEMENTS,
    BodyElement,
    GAUGE_VALUES,
    GaugeValue,
    GaugeOption,
    getMaxAllowedBugLevel,
    isBugAllowedTolerance,
} from "./problem";
import {
    getOptimizerAbilityOptions,
    getOptimizerBugOptions,
    getOptimizerBugLevels,
    getBugLevelDescription,
    getOptimizerCustomValues,
    getOptimizerChipRecoveryValues,
    getOptimizerMegaFolderValues,
    getOptimizerGigaFolderValues,
    getOptimizerSoulTimeValues,
    getOptimizerModeConstraints,
} from "./optimizer-options";
import type { OptimizationTarget, ModCardMode, OptimizeResult } from "./optimizer";
import AsyncOptimizer from "./async-optimizer";
import type { SearchActivity } from "./search-activity";
import {
    BUG_SPEC_OPTIONS,
    computeBuildStats,
    computePlacedBuildStats,
    getBusterStatLimits,
    isNonBattleProgram,
    tAbility,
    analyzeSolutionBugs,
    getEffectiveInBattleBugs,
    ActiveBugEffect,
    SolutionBugAnalysis,
    tBugCause,
    tBugTitle,
    tBugMechanics,
    CORE_ABILITY_OPTIONS,
    SPECIAL_CS_OPTIONS,
    BLEFT_OPTIONS,
    BBUTTON_OPTIONS,
    CHARGE_ADDITION_OPTIONS,
    BUSTER_ADDITION_OPTIONS,
    getBusterAdditionOptions,
    BODY_OPTIONS,
    getSpecialCsOptions,
    getBLeftOptions,
    getBButtonOptions,
    getChargeAdditionOptions,
    getMovePanelOptions,
    FORBIDDEN_BUG_OPTIONS,
    enforceExclusiveRequiredBugs,
    EXCLUSIVE_REQUIRED_BUG_GROUPS,
} from "./effects";
import {
    BN6_MOD_CARDS,
    computeDeckStats, hasDuplicateBn6Card,
    getCardDisplayName,
    getModCard,
    ModCard,
    searchModCards,
} from "./modcards";
import { BuildLibraryModal } from "./build-library-modal";
import { parseSaitoTactic, readSaitoTactic, type SaitoTactic } from "./saito-tactic";
import { SaveExportModal, type ExportFormat } from "./save-export-modal";
import { MultiSelectDropdown } from "./multi-select-dropdown";
import { getSavedBuilds, buildDataToProblem } from "./build-data";

const LangContext = React.createContext<{
    lang: Lang;
    setLang: (lang: Lang) => void;
}>({
    lang: "en",
    setLang: () => {},
});

function useLang() {
    return React.useContext(LangContext);
}

type Theme = "light" | "dark";

function getInitialTheme(): Theme {
    try {
        if (typeof window !== "undefined" && window.localStorage) {
            const saved = window.localStorage.getItem("fullcust_theme");
            if (saved === "light" || saved === "dark") return saved;
        }
        if (
            typeof window !== "undefined" &&
            window.matchMedia &&
            window.matchMedia("(prefers-color-scheme: dark)").matches
        ) {
            return "dark";
        }
    } catch {
        // Ignore storage errors
    }
    return "light";
}

function applyTheme(theme: Theme): void {
    try {
        if (typeof document !== "undefined") {
            document.documentElement.setAttribute("data-bs-theme", theme);
        }
        if (typeof window !== "undefined" && window.localStorage) {
            window.localStorage.setItem("fullcust_theme", theme);
        }
    } catch {
        // Ignore storage errors
    }
}

const queryParams = new URLSearchParams(location.search);
const game = queryParams.get("game") || defaultGameId;
const gameDefinition = findGame(game);

function ConstraintDropdown({
    title,
    value,
    onChange,
    disabled = false,
}: {
    title: string;
    value: boolean | null;
    onChange: (value: boolean | null) => void;
    disabled?: boolean;
}) {
    const { lang } = useLang();
    return (
        <div className="form-floating">
            <select
                disabled={disabled}
                value={JSON.stringify(value)}
                className="form-select"
                onChange={(e) => {
                    onChange(JSON.parse(e.target.value));
                }}
            >
                {[
                    [null, t("constraintMaybe", lang)],
                    [false, t("constraintMustNot", lang)],
                    [true, t("constraintMust", lang)],
                ].map(([v, label]) => {
                    return (
                        <option
                            value={JSON.stringify(v)}
                            key={JSON.stringify(v)}
                        >
                            {label}
                        </option>
                    );
                })}
            </select>
            <label>{title}</label>
        </div>
    );
}

interface StepperOption {
    value: number;
    label: string;
}

function NumericStepper({
    id,
    options,
    value,
    onChange,
    ariaLabel,
    resetTooltip,
}: {
    id?: string;
    options: StepperOption[];
    value: number;
    onChange: (value: number) => void;
    ariaLabel?: string;
    resetTooltip?: string;
}) {
    const currentIndex = options.findIndex((opt) => opt.value === value);
    const validIndex = currentIndex >= 0 ? currentIndex : 0;
    const currentOption = options[validIndex] ?? options[0];

    const canDecrement = validIndex > 0;
    const canIncrement = validIndex < options.length - 1;

    const [isFocused, setIsFocused] = React.useState(false);
    const [inputText, setInputText] = React.useState("");

    const commitInput = (text: string) => {
        const trimmed = text.trim();
        if (trimmed === "" || trimmed === "0") {
            onChange(0);
            return;
        }
        const parsed = parseInt(trimmed, 10);
        if (isNaN(parsed)) {
            return;
        }
        const minVal = options[0]?.value ?? 0;
        const maxVal = options[options.length - 1]?.value ?? 0;
        const clamped = Math.max(minVal, Math.min(maxVal, parsed));
        onChange(clamped);
    };

    const handleDecrement = (e?: React.MouseEvent) => {
        if (e) e.preventDefault();
        const baseVal = isFocused && inputText.trim() !== "" && !isNaN(parseInt(inputText, 10))
            ? parseInt(inputText, 10)
            : value;
        const currentIdx = options.findIndex(opt => opt.value === baseVal);
        const idx = currentIdx >= 0 ? currentIdx : validIndex;
        if (idx > 0) {
            const nextVal = options[idx - 1].value;
            onChange(nextVal);
            setInputText(nextVal === 0 ? "" : String(nextVal));
        }
    };

    const handleIncrement = (e?: React.MouseEvent) => {
        if (e) e.preventDefault();
        const baseVal = isFocused && inputText.trim() !== "" && !isNaN(parseInt(inputText, 10))
            ? parseInt(inputText, 10)
            : value;
        const currentIdx = options.findIndex(opt => opt.value === baseVal);
        const idx = currentIdx >= 0 ? currentIdx : validIndex;
        if (idx < options.length - 1) {
            const nextVal = options[idx + 1].value;
            onChange(nextVal);
            setInputText(String(nextVal));
        }
    };

    const isActive = value > 0;

    return (
        <div id={id} className="input-group input-group-sm" role="group" aria-label={ariaLabel}>
            <button
                type="button"
                className="btn btn-outline-secondary px-2"
                disabled={!canDecrement}
                onClick={handleDecrement}
                aria-label="Decrease"
                style={{ minWidth: "28px" }}
            >
                −
            </button>
            <input
                type="text"
                inputMode="numeric"
                className={`form-control form-control-sm text-center px-1 ${
                    isActive ? "fw-bold text-primary bg-primary-subtle border-primary-subtle" : "text-muted"
                }`}
                style={{
                    fontSize: "0.8rem",
                    lineHeight: "1.2",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    minWidth: 0,
                }}
                value={isFocused ? inputText : currentOption.label}
                title={
                    currentOption.label +
                    (isActive && resetTooltip ? ` (${resetTooltip})` : "")
                }
                onFocus={(e) => {
                    setIsFocused(true);
                    setInputText(value === 0 ? "" : String(value));
                    e.currentTarget.select();
                }}
                onChange={(e) => {
                    setInputText(e.target.value);
                }}
                onBlur={() => {
                    commitInput(inputText);
                    setIsFocused(false);
                }}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        commitInput(inputText);
                        setIsFocused(false);
                        e.currentTarget.blur();
                    } else if (e.key === "Escape") {
                        setIsFocused(false);
                        e.currentTarget.blur();
                    } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        handleIncrement();
                    } else if (e.key === "ArrowDown") {
                        e.preventDefault();
                        handleDecrement();
                    }
                }}
                onDoubleClick={() => {
                    if (isActive) {
                        onChange(0);
                        setInputText("");
                    }
                }}
                placeholder={options[0]?.label ?? "0"}
            />
            <button
                type="button"
                className="btn btn-outline-secondary px-2"
                disabled={!canIncrement}
                onClick={handleIncrement}
                aria-label="Increase"
                style={{ minWidth: "28px" }}
            >
                +
            </button>
        </div>
    );
}

function BuildStatsView({
    data,
    problem,
    solution,
}: {
    data: Data;
    problem: Problem;
    solution?: Solution;
}) {
    const { lang } = useLang();
    const baseHp = problem.baseHp ?? 1000;
    const partIds = problem.requirements.map(req => data.partMetas[req.partIndex].id);
    const grid = makeGridSettings(data, problem);
    const stats = solution ? computePlacedBuildStats(data.gameId, data.partMetas, problem.requirements,
        placeAll(data.parts, problem.requirements, solution, grid), grid, problem.modCards, baseHp) :
        computeBuildStats(data.gameId, partIds, problem.modCards, baseHp);

    const hasAnyStats = problem.requirements.length > 0 ||
        (problem.modCards !== undefined && problem.modCards.length > 0) ||
        stats.hp !== 0 || stats.hpPercent !== 0 ||
        stats.attack > 1 || stats.rapid > 1 || stats.charge > 1 ||
        stats.custom !== 5 ||
        (stats.soulTime !== undefined && stats.soulTime !== 3) ||
        stats.megaFolder !== 5 || stats.gigaFolder > 1 ||
        stats.abilities.length > 0;
    if (!hasAnyStats && problem.requirements.length === 0) return null;

    return (
        <div className="card mb-3 p-2 bg-body-tertiary">
            <div className="d-flex justify-content-between align-items-center mb-2">
                <span className="fw-semibold small text-muted text-uppercase">
                    📊 {t(solution ? "buildStats" : "buildStatsPlanned", lang)}
                </span>
                {stats.modMbUsed !== undefined && stats.modMbUsed > 0 ? (
                    <span className={`badge ${stats.modMbUsed > 80 ? "bg-danger" : "bg-dark border border-primary text-light"} py-1 px-2`}>
                        🎴 {t("modCards", lang)}: {stats.modMbUsed} / 80 MB
                    </span>
                ) : null}
            </div>

            <div className="d-flex flex-wrap gap-2 small align-items-center">
                <span
                    className={`badge ${stats.finalHp < stats.baseHp ? "bg-danger" : "bg-success"} py-1 px-2 fw-semibold`}
                    title={lang === "zh"
                        ? `初始 HP: ${stats.baseHp} (可在额外设置中修改) | 修正: ${stats.hp >= 0 ? "+" : ""}${stats.hp}${stats.hpPercent !== 0 ? ` (${stats.hpPercent >= 0 ? "+" : ""}${stats.hpPercent}%)` : ""}`
                        : lang === "ja"
                        ? `初期 HP: ${stats.baseHp}（拡張設定で変更可能） | 補正: ${stats.hp >= 0 ? "+" : ""}${stats.hp}${stats.hpPercent !== 0 ? ` (${stats.hpPercent >= 0 ? "+" : ""}${stats.hpPercent}%)` : ""}`
                        : `Base HP: ${stats.baseHp} (configurable in Extra Settings) | Modifier: ${stats.hp >= 0 ? "+" : ""}${stats.hp}${stats.hpPercent !== 0 ? ` (${stats.hpPercent >= 0 ? "+" : ""}${stats.hpPercent}%)` : ""}`}
                >
                    ❤️ {t("finalHp", lang)}: {stats.finalHp}
                    {stats.finalHp !== stats.baseHp ? (
                        <span className="opacity-75 ms-1 fw-normal" style={{ fontSize: "0.85em" }}>
                            ({stats.finalHp >= stats.baseHp ? "+" : ""}{stats.finalHp - stats.baseHp})
                        </span>
                    ) : null}
                </span>
                <span className={`badge ${stats.attackMax ? "bg-warning text-dark fw-bold" : "bg-primary"} py-1 px-2`}>
                    {t("statAttack", lang)}: {stats.attack}{stats.attackMax ? " (MAX)" : ""}
                </span>
                <span className={`badge ${stats.rapidMax ? "bg-warning text-dark fw-bold" : "bg-primary"} py-1 px-2`}>
                    {t("statRapid", lang)}: {stats.rapid}{stats.rapidMax ? " (MAX)" : ""}
                </span>
                <span className={`badge ${stats.chargeMax ? "bg-warning text-dark fw-bold" : "bg-primary"} py-1 px-2`}>
                    {t("statCharge", lang)}: {stats.charge}{stats.chargeMax ? " (MAX)" : ""}
                </span>
                {stats.custom !== 5 ? (
                    <span className={`badge ${stats.custom < 5 ? "bg-warning text-dark" : "bg-info text-dark"} py-1 px-2`}>
                        {t("statCustom", lang)}: {stats.custom}
                    </span>
                ) : null}
                {stats.soulTime !== undefined && stats.soulTime !== 3 ? (
                    <span className={`badge ${stats.soulTime < 3 ? "bg-warning text-dark" : "bg-info text-dark"} py-1 px-2`}>
                        {t("statSoulTime", lang)}: {stats.soulTime}
                    </span>
                ) : null}
                {stats.megaFolder > 5 ? (
                    <span className="badge bg-secondary py-1 px-2">
                        {t("statMega", lang)}: +{stats.megaFolder - 5}
                    </span>
                ) : stats.megaFolder < 5 ? (
                    <span className="badge bg-secondary py-1 px-2">
                        {t("statMega", lang)}: {stats.megaFolder - 5}
                    </span>
                ) : null}
                {stats.gigaFolder > 1 ? (
                    <span className="badge bg-secondary py-1 px-2">
                        {t("statGiga", lang)}: +{stats.gigaFolder - 1}
                    </span>
                ) : null}

                {/* Mod Card active traits */}
                {stats.modBody ? (
                    <span className="badge bg-info text-dark py-1 px-2 border border-info">
                        🧬 {stats.modBody}Body
                    </span>
                ) : null}
                {stats.modSoul ? (
                    <span className="badge bg-warning text-dark py-1 px-2 border border-warning fw-bold">
                        🌟 {stats.modSoul}
                    </span>
                ) : null}
                {stats.modGauge ? (
                    <span className={`badge ${stats.modGauge === "fast" ? "bg-success" : stats.modGauge === "slow" ? "bg-danger" : "bg-secondary"} py-1 px-2`}>
                        ⏱️ {stats.modGauge === "fast" ? (lang === "zh" ? "快速量表" : lang === "ja" ? "クイックゲージ" : "FastGauge") : stats.modGauge === "slow" ? (lang === "zh" ? "缓慢量表" : lang === "ja" ? "ヘビーゲージ" : "SlowGauge") : "NormalGauge"}
                    </span>
                ) : null}
                {stats.modTripleBuster ? (
                    <span className="badge bg-warning text-dark py-1 px-2 fw-semibold">
                        💥 {lang === "zh" ? "三重子弹" : lang === "ja" ? "トリプルバスター" : "Triple Buster"}
                    </span>
                ) : null}
                {stats.modChipRecovery ? (
                    <span className="badge bg-success py-1 px-2">
                        💊 {lang === "zh" ? `芯片回复 (+${stats.modChipRecovery} HP)` : lang === "ja" ? `チップリカバリー (+${stats.modChipRecovery} HP)` : `Chip Recovery (+${stats.modChipRecovery} HP)`}
                    </span>
                ) : null}
                {stats.modBButton ? (
                    <span className="badge bg-secondary py-1 px-2">
                        [B] {stats.modBButton}
                    </span>
                ) : null}
                {stats.modBPwrAtk ? (
                    <span className="badge bg-secondary py-1 px-2">
                        [B集气] {stats.modBPwrAtk}
                    </span>
                ) : null}
                {stats.modBLeft ? (
                    <span className="badge bg-secondary py-1 px-2">
                        [B+←] {stats.modBLeft}
                    </span>
                ) : null}
                {stats.modChargeAddition ? (
                    <span className={`badge py-1 px-2 ${stats.isGlitch100ChargeAddition ? "bg-warning text-dark border border-warning" : "bg-info text-dark"}`}>
                        [CS附加] {stats.modChargeAddition} {stats.isGlitch100ChargeAddition ? `⚡ ${t("glitch100Tag", lang)}` : ""}
                    </span>
                ) : null}
                {stats.invalidatedChargeAddition ? (
                    <span className="badge bg-secondary text-decoration-line-through py-1 px-2" title={lang === "zh" ? "已被特殊集气攻击覆盖失效" : "Overridden by Special CS"}>
                        ❌ [CS附加] {stats.invalidatedChargeAddition}
                    </span>
                ) : null}
                {stats.modBusterAddition ? (
                    <span className="badge bg-info text-dark py-1 px-2">
                        [子弹附加] {stats.modBusterAddition}
                    </span>
                ) : null}
                {stats.invalidatedBusterAddition ? (
                    <span className="badge bg-secondary text-decoration-line-through py-1 px-2" title={lang === "zh" ? "已被特殊普通射击覆盖失效" : "Overridden by Special Buster"}>
                        ❌ [子弹附加] {stats.invalidatedBusterAddition}
                    </span>
                ) : null}
                {stats.modBugCount && stats.modBugCount > 0 ? (
                    <span className="badge bg-secondary py-1 px-2" title={t("modCardBugNotice", lang)}>
                        🎴 {stats.modBugCount} {t("modCardBugCount", lang)}
                    </span>
                ) : null}
                {stats.isSupportBugGlitchActive ? (
                    <span className="badge bg-warning text-dark border border-warning py-1 px-2" title={t("supportBugGlitchDesc", lang)}>
                        ⚡ {t("supportBugGlitchTag", lang)}
                    </span>
                ) : null}
            </div>

            {stats.abilities.length > 0 ? (
                <div className="d-flex flex-wrap gap-1 mt-2">
                    {stats.abilities.map(ability => (
                        <span key={ability} className="badge bg-dark border border-secondary text-light py-1 px-2">
                            ✨ {tAbility(ability, lang)}
                        </span>
                    ))}
                </div>
            ) : null}

            {stats.disabledAbilitiesFromCards && stats.disabledAbilitiesFromCards.length > 0 ? (
                <div className="d-flex flex-wrap gap-1 mt-1">
                    {stats.disabledAbilitiesFromCards.map(ability => (
                        <span
                            key={ability}
                            className="badge bg-danger-subtle text-danger border border-danger-subtle text-decoration-line-through py-1 px-2"
                            title={t("abilityStrippedNotice", lang)}
                        >
                            ❌ {tAbility(ability, lang)} ({t("abilityStrippedNotice", lang)})
                        </span>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

function getEffectiveBugLabel(bug: ActiveBugEffect, gameId: string, lang: Lang): string {
    const defTitle = tBugTitle(bug.bugType, lang, gameId);
    const specOpt = BUG_SPEC_OPTIONS.find(opt => opt.id === bug.bugType);
    const baseName = defTitle !== bug.bugType ? defTitle : (specOpt?.name[lang] ?? bug.bugType);
    const levelDesc = getBugLevelDescription(gameId, bug.bugType, bug.level, lang);
    if (bug.level > 1 || levelDesc !== undefined) {
        return `${baseName} (Lv${bug.level})`;
    }
    return baseName;
}

function getEffectiveBugMechanics(bug: ActiveBugEffect, gameId: string, lang: Lang): string {
    const levelDesc = getBugLevelDescription(gameId, bug.bugType, bug.level, lang);
    if (levelDesc) return levelDesc;
    if (bug.isModCardBug && bug.mechanics) return bug.mechanics;
    const defMech = tBugMechanics(bug.bugType, lang, gameId);
    if (defMech !== bug.bugType) return defMech;
    const specOpt = BUG_SPEC_OPTIONS.find(opt => opt.id === bug.bugType);
    return specOpt?.desc[lang] ?? bug.mechanics;
}

function SolutionBugStatus({
    analysis,
    lang,
    gameId,
    allowSupportBugGlitch,
}: {
    analysis: SolutionBugAnalysis;
    lang: Lang;
    gameId?: string;
    allowSupportBugGlitch?: boolean;
}) {
    if (!analysis.hasBugs) {
        return <span className="badge bg-success px-2 py-1">✅ {t("noBugs", lang)}</span>;
    }

    const resolvedGameId = gameId ?? (analysis as { gameId?: string }).gameId ?? "bn6";
    const ncActiveBugs = (analysis.activeBugs || []).filter(b => !b.isModCardBug);
    const modActiveBugs = (analysis.activeBugs || []).filter(b => b.isModCardBug);
    const effectiveBugs = getEffectiveInBattleBugs(analysis, allowSupportBugGlitch);
    const unlistedColorBug = analysis.tooManyColors && !ncActiveBugs.some(b => b.bugType === "colorStatus");
    const ncBugCount = ncActiveBugs.length + (unlistedColorBug ? 1 : 0);
    const modBugCount = modActiveBugs.length;

    const ncMaxLevel = Math.max(0, ...ncActiveBugs.map(b => b.level), unlistedColorBug ? 4 : 0);
    const ncLevelLabel = ncBugCount === 1 && ncMaxLevel > 1 ? ` (Lv${ncMaxLevel})` : "";

    const hasCombinedBattleHp =
        !analysis.bugStopActive &&
        ncActiveBugs.some(b => b.bugType === "battleHp") &&
        modActiveBugs.some(b => b.bugType === "battleHp");
    const effectiveBattleHp = hasCombinedBattleHp
        ? effectiveBugs.find(b => b.bugType === "battleHp")
        : undefined;
    const effectiveSummary = effectiveBugs.map(eb => getEffectiveBugLabel(eb, resolvedGameId, lang)).join(", ");

    // When NO mod card bugs are involved, keep clean single badge
    if (modBugCount === 0) {
        if (analysis.bugStopActive && !unlistedColorBug) {
            return <span className="badge bg-info text-dark px-2 py-1">🛡️ {t("bugStopActive", lang)}</span>;
        }
        return (
            <span className="badge bg-secondary px-2 py-1" title={effectiveSummary || undefined}>
                ⚙️ {ncBugCount} {t("bugsDetected", lang)}{ncLevelLabel}
            </span>
        );
    }

    // When mod card bugs exist: clearly distinguish NC placement status vs Mod Card status!
    return (
        <div className="d-flex gap-1 align-items-center flex-wrap">
            {ncBugCount === 0 ? (
                <span className="badge bg-success px-2 py-1" title={t("ncNoBugsNotice", lang)}>
                    ✅ {t("ncNoBugs", lang)}
                </span>
            ) : analysis.bugStopActive && !unlistedColorBug ? (
                <span className="badge bg-info text-dark px-2 py-1" title={t("bugStopNeutralizedNotice", lang)}>
                    🛡️ {t("bugStopActive", lang)} (NC)
                </span>
            ) : (
                <span className="badge bg-warning text-dark px-2 py-1">
                    ⚙️ {ncBugCount} {t("ncBugs", lang)}{ncLevelLabel}
                </span>
            )}
            <span
                className="badge bg-secondary px-2 py-1"
                title={effectiveSummary ? `${t("modCardBugNotice", lang)} (${effectiveSummary})` : t("modCardBugNotice", lang)}
            >
                🎴 {modBugCount} {t("modCardBugCount", lang)}
            </span>
            {effectiveBattleHp ? (
                <span
                    className="badge bg-danger-subtle text-danger border border-danger-subtle px-2 py-1"
                    title={getEffectiveBugMechanics(effectiveBattleHp, resolvedGameId, lang)}
                >
                    ⚔️ {getEffectiveBugLabel(effectiveBattleHp, resolvedGameId, lang)}
                </span>
            ) : null}
        </div>
    );
}

function SolutionBugDetails({
    analysis,
    lang,
    gameId,
    allowSupportBugGlitch,
}: {
    analysis: SolutionBugAnalysis;
    lang: Lang;
    gameId?: string;
    allowSupportBugGlitch?: boolean;
}) {
    const [open, setOpen] = React.useState(false);
    if (!analysis.hasBugs) return null;

    const resolvedGameId = gameId ?? (analysis as { gameId?: string }).gameId ?? "bn6";
    const ncActiveBugs = (analysis.activeBugs || []).filter(b => !b.isModCardBug);
    const modActiveBugs = (analysis.activeBugs || []).filter(b => b.isModCardBug);
    const effectiveBugs = getEffectiveInBattleBugs(analysis, allowSupportBugGlitch);
    const unlistedColorBug = analysis.tooManyColors && !ncActiveBugs.some(b => b.bugType === "colorStatus");
    const ncBugCount = ncActiveBugs.length + (unlistedColorBug ? 1 : 0);
    const modBugCount = modActiveBugs.length;

    const ncMaxLevel = Math.max(0, ...ncActiveBugs.map(b => b.level), unlistedColorBug ? 4 : 0);
    const ncLevelLabel = ncBugCount === 1 && ncMaxLevel > 1 ? ` (Lv${ncMaxLevel})` : "";

    const hasCombinedBattleHp =
        !analysis.bugStopActive &&
        ncActiveBugs.some(b => b.bugType === "battleHp") &&
        modActiveBugs.some(b => b.bugType === "battleHp");
    const effectiveBattleHp = hasCombinedBattleHp
        ? effectiveBugs.find(b => b.bugType === "battleHp")
        : undefined;
    const showEffectiveSection = modBugCount > 0 || (Boolean(allowSupportBugGlitch) && Boolean(analysis.isSupportBugGlitchActive));

    const buttonSummary = (() => {
        if (modBugCount > 0) {
            const base = ncBugCount === 0
                ? `🎴 ${modBugCount} ${t("modCardBugCount", lang)} (${t("ncNoBugs", lang)})`
                : `⚙️ ${ncBugCount} ${t("ncBugs", lang)} + 🎴 ${modBugCount} ${t("modCardBugCount", lang)}`;
            return effectiveBattleHp
                ? `${base} · ⚔️ ${getEffectiveBugLabel(effectiveBattleHp, resolvedGameId, lang)}`
                : base;
        }
        return `⚙️ ${ncBugCount} ${t("bugsDetected", lang)}${ncLevelLabel}${analysis.bugStopActive ? ` (${t("bugStopActive", lang)})` : ""}`;
    })();

    return (
        <div className="mt-2 text-start">
            <button
                type="button"
                className="btn btn-sm btn-outline-secondary w-100 d-flex justify-content-between align-items-center py-1"
                onClick={() => setOpen(prev => !prev)}
            >
                <span className="small">{buttonSummary}</span>
                <span className="small">{open ? "▲" : "▼"}</span>
            </button>
            {open ? (
                <div className="p-2 border rounded mt-1 bg-body-tertiary small">
                    {/* Section 1: NaviCust Placement */}
                    <div className="mb-2">
                        <div className="fw-bold d-flex align-items-center gap-1 mb-1">
                            <span>🧩</span>
                            <span>{t("ncBugDetailsHeader", lang)}</span>
                        </div>

                        {ncBugCount === 0 ? (
                            <div className="text-success small mb-1">
                                ✅ {t("ncNoBugsNotice", lang)}
                            </div>
                        ) : null}

                        {analysis.bugStopActive ? (
                            <div className="alert alert-info py-1 px-2 mb-1 small">
                                🛡️ {t("bugStopNeutralizedNotice", lang)}
                            </div>
                        ) : null}

                        {unlistedColorBug ? (
                            <div className="mb-2 pb-1 border-bottom">
                                <div className="fw-semibold text-danger">
                                    🎨 {analysis.colorBugTitle || tBugTitle("colorStatus", lang)}
                                </div>
                                <div className="text-muted">
                                    {t("bugOrigin", lang)}: {tBugCause("tooManyColors", lang)} ({analysis.distinctColorCount}/4)
                                </div>
                                <div className="mt-1">
                                    {t("bugMechanics", lang)}: <span className="fw-semibold text-body">{analysis.colorBugMechanics || tBugMechanics("colorStatus", lang)}</span>
                                </div>
                            </div>
                        ) : null}

                        {ncActiveBugs.map((ab, idx) => (
                            <div key={idx} className={idx < ncActiveBugs.length - 1 ? "mb-2 pb-1 border-bottom" : ""}>
                                <div className="fw-semibold">
                                    ⚙️ {ab.title}
                                </div>
                                <div className="text-muted">
                                    {t("bugOrigin", lang)}: {ab.bugType === "colorStatus" ? `${tBugCause("tooManyColors", lang)} (${analysis.distinctColorCount}/4)` : ab.parts.map(p => `${p.partName} (${p.causes.map(c => tBugCause(c, lang)).join(", ")})`).join("、")}
                                </div>
                                <div className="mt-1">
                                    {t("bugMechanics", lang)}: <span className="fw-semibold text-body">{ab.mechanics}</span>
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* Section 2: Mod Card Bugs (if any) */}
                    {modBugCount > 0 ? (
                        <div className="pt-2 border-top mb-1">
                            <div className="fw-bold d-flex align-items-center gap-1 mb-1">
                                <span>🎴</span>
                                <span>{t("modCardBugsHeader", lang)}</span>
                            </div>
                            <div className="text-muted mb-2" style={{ fontSize: "0.75rem" }}>
                                {t("modCardBugNotice", lang)}
                            </div>
                            {modActiveBugs.map((mb, idx) => (
                                <div key={idx} className={idx < modActiveBugs.length - 1 ? "mb-2 pb-1 border-bottom" : ""}>
                                    <div className="fw-semibold text-primary">
                                        🎴 {mb.title}
                                    </div>
                                    <div className="text-muted">
                                        {t("bugOrigin", lang)}: <span className="fw-semibold text-body">{t("cardSource", lang)}: {mb.sourceCardName}</span>
                                    </div>
                                    <div className="mt-1">
                                        {t("bugMechanics", lang)}: <span className="fw-semibold text-body">{mb.mechanics}</span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : null}

                    {/* Section 3: Effective In-Battle Bugs (when Mod Cards or Support Glitch alter raw NC/card bugs) */}
                    {showEffectiveSection ? (
                        <div className="pt-2 border-top mb-1">
                            <div className="fw-bold d-flex align-items-center gap-1 mb-1">
                                <span>⚔️</span>
                                <span>{t("effectiveBattleBugsHeader", lang)}</span>
                            </div>
                            {effectiveBugs.length === 0 ? (
                                <div className="text-success small">
                                    ✅ {t("effectiveNoBugsNotice", lang)}
                                </div>
                            ) : (
                                effectiveBugs.map((eb, idx) => (
                                    <div key={`${eb.bugType}-${idx}`} className={idx < effectiveBugs.length - 1 ? "mb-2 pb-1 border-bottom" : ""}>
                                        <div className="fw-semibold text-warning-emphasis">
                                            ⚔️ {getEffectiveBugLabel(eb, resolvedGameId, lang)}
                                        </div>
                                        <div className="mt-1">
                                            {t("bugMechanics", lang)}: <span className="fw-semibold text-body">{getEffectiveBugMechanics(eb, resolvedGameId, lang)}</span>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    ) : null}

                    {/* Section 4: Mod Card Repairs (if any) */}
                    {analysis.repairedBugsNotice && analysis.repairedBugsNotice.length > 0 ? (
                        <div className="pt-2 border-top mt-1">
                            <div className="alert alert-success py-1 px-2 mb-0 small">
                                ✨ {analysis.repairedBugsNotice.map(r => `${t("modCardRepairsHeader", lang)}: ${r}`).join("、")}
                            </div>
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}

function ModCardManager({
    problem,
    onChange,
    lang,
    data,
}: {
    problem: Problem;
    onChange: (problem: Problem) => void;
    lang: Lang;
    data?: Data;
}) {
    const gameId = data?.gameId || "bn6";
    const isBn4 = gameId === "bn4";
    const cardIds = problem.modCards || [];
    const deck = computeDeckStats(cardIds, gameId);
    const [selectedCardToAdd, setSelectedCardToAdd] = React.useState<string>("");
    const [searchQuery, setSearchQuery] = React.useState<string>("");
    const [categoryFilter, setCategoryFilter] = React.useState<string>("all");

    const searchResult = React.useMemo(() => {
        return searchModCards(searchQuery, categoryFilter, lang, gameId);
    }, [searchQuery, categoryFilter, lang, gameId]);

    const activeBuildAbilities = React.useMemo(() => {
        if (!data) return deck.activeAbilities;
        const partIds = problem.requirements
            .map(r => data.partMetas[r.partIndex]?.id)
            .filter((id): id is number => id != null);
        return computeBuildStats(data.gameId, partIds, problem.modCards, problem.baseHp ?? 1000).abilities;
    }, [data, problem.requirements, problem.modCards, problem.baseHp, deck.activeAbilities]);

    const alreadyInstalled = (cid: string) => gameId === "bn6" && hasDuplicateBn6Card([...cardIds, cid]);
    const handleAddCard = (cid: string) => {
        if (!cid || alreadyInstalled(cid)) return;
        const newCard = getModCard(cid, gameId);
        if (isBn4 && newCard?.slot) {
            const filtered = cardIds.filter(id => {
                const existing = getModCard(id, gameId);
                return !existing || existing.slot !== newCard.slot;
            });
            onChange({
                ...problem,
                modCards: [...filtered, cid],
            });
        } else {
            onChange({
                ...problem,
                modCards: [...cardIds, cid],
            });
        }
        setSelectedCardToAdd("");
    };

    const handleRemoveCard = (index: number) => {
        const next = [...cardIds];
        next.splice(index, 1);
        onChange({
            ...problem,
            modCards: next,
        });
    };

    const handleMoveUp = (index: number) => {
        if (index <= 0) return;
        const next = [...cardIds];
        const temp = next[index - 1];
        next[index - 1] = next[index];
        next[index] = temp;
        onChange({
            ...problem,
            modCards: next,
        });
    };

    const handleMoveDown = (index: number) => {
        if (index >= cardIds.length - 1) return;
        const next = [...cardIds];
        const temp = next[index + 1];
        next[index + 1] = next[index];
        next[index] = temp;
        onChange({
            ...problem,
            modCards: next,
        });
    };

    const handleClearAll = () => {
        onChange({
            ...problem,
            modCards: [],
        });
    };

    const isOver = deck.isOverCapacity;
    const percentUsed = isBn4 ? Math.min(100, Math.round((cardIds.length / 5) * 100)) : Math.min(100, Math.round((deck.totalMb / 80) * 100));
    const cardPrefix = (c: ModCard) => (isBn4 ? `[${c.slot || "Slot"}]` : `[${c.mb} MB]`);

    return (
        <div className="accordion mb-2" id="modcards-section">
            <div className="accordion-item">
                <h2 className="accordion-header" id="modcards-header">
                    <button
                        className="accordion-button collapsed py-2"
                        type="button"
                        data-bs-toggle="collapse"
                        data-bs-target="#modcards-body"
                        aria-expanded="false"
                        aria-controls="modcards-body"
                    >
                        <span className="me-2">🎴</span>
                        <span className="fw-semibold me-2">{t("modCards", lang)}</span>
                        <span className={`badge ${isOver ? "bg-danger" : cardIds.length > 0 ? "bg-primary" : "bg-secondary"} ms-auto me-2`}>
                            {isBn4 ? `${cardIds.length} / 5 ${t("slots", lang)}` : `${deck.totalMb} / 80 MB (${cardIds.length})`}
                        </span>
                    </button>
                </h2>
                <div
                    id="modcards-body"
                    className="accordion-collapse collapse"
                    aria-labelledby="modcards-header"
                    data-bs-parent="#modcards-section"
                >
                    <div className="accordion-body p-2">
                        {/* Capacity Progress Bar */}
                        <div className="mb-2">
                            {isBn4 ? (
                                <div className="d-flex justify-content-between small text-muted mb-1">
                                    <span>{t("bn4SlotLimit", lang)}</span>
                                    <span className={isOver ? "text-danger fw-bold" : "fw-semibold"}>
                                        {cardIds.length} / 5 {t("slots", lang)}
                                    </span>
                                </div>
                            ) : (
                                <div className="d-flex justify-content-between small text-muted mb-1">
                                    <span>{t("modCapacity", lang)}</span>
                                    <span className={isOver ? "text-danger fw-bold" : "fw-semibold"}>
                                        {deck.totalMb} / 80 MB {isOver ? `(${t("capacityExceeded", lang)})` : `(${80 - deck.totalMb} MB left)`}
                                    </span>
                                </div>
                            )}
                            <div className="progress" style={{ height: "8px" }}>
                                <div
                                    className={`progress-bar ${isOver ? "bg-danger" : percentUsed >= 90 ? "bg-warning" : "bg-success"}`}
                                    role="progressbar"
                                    style={{ width: `${percentUsed}%` }}
                                    aria-valuenow={isBn4 ? cardIds.length : deck.totalMb}
                                    aria-valuemin={0}
                                    aria-valuemax={isBn4 ? 5 : 80}
                                />
                            </div>
                        </div>

                        {/* Order Hint */}
                        <div className="alert alert-secondary py-1 px-2 mb-2 small text-muted" style={{ fontSize: "0.8rem" }}>
                            ℹ️ {t("cardOrderHint", lang)}
                        </div>

                        {/* Equipped Cards List */}
                        {deck.hasDuplicateCard && <div className="alert alert-danger">{t("duplicateModCard", lang)}</div>}
                        {cardIds.length === 0 ? (
                            <div className="text-center text-muted py-2 small border rounded mb-2 bg-body-tertiary">
                                {t("noCardsEquipped", lang)}
                            </div>
                        ) : (
                            <div className="list-group mb-2">
                                {cardIds.map((cid, idx) => {
                                    const card = getModCard(cid, gameId);
                                    if (!card) return null;
                                    const cardName = getCardDisplayName(card, lang);

                                    return (
                                        <div
                                            key={`${cid}-${idx}`}
                                            className="list-group-item list-group-item-action p-2 d-flex flex-column gap-1"
                                        >
                                            <div className="d-flex justify-content-between align-items-center">
                                                <div className="d-flex align-items-center gap-1 flex-wrap">
                                                    <span className="badge bg-secondary" style={{ fontSize: "0.75rem" }}>
                                                        #{card.cardNo}
                                                    </span>
                                                    {card.slot ? (
                                                        <span className="badge bg-warning text-dark fw-bold" style={{ fontSize: "0.75rem" }}>
                                                            {card.slot}
                                                        </span>
                                                    ) : null}
                                                    <span className="fw-bold small">{cardName}</span>
                                                    {card.mb > 0 ? (
                                                        <span className="badge bg-primary text-light" style={{ fontSize: "0.75rem" }}>
                                                            {card.mb} MB
                                                        </span>
                                                    ) : null}
                                                    <span className="text-muted small" style={{ fontSize: "0.75rem" }}>
                                                        [{card.id}]
                                                    </span>
                                                </div>
                                                <div className="btn-group btn-group-sm">
                                                    <button
                                                        type="button"
                                                        className="btn btn-outline-secondary py-0 px-1"
                                                        disabled={idx === 0}
                                                        onClick={() => handleMoveUp(idx)}
                                                        title={t("moveUp", lang)}
                                                    >
                                                        ▲
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn btn-outline-secondary py-0 px-1"
                                                        disabled={idx === cardIds.length - 1}
                                                        onClick={() => handleMoveDown(idx)}
                                                        title={t("moveDown", lang)}
                                                    >
                                                        ▼
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn btn-outline-danger py-0 px-1"
                                                        onClick={() => handleRemoveCard(idx)}
                                                        title={t("removeCard", lang)}
                                                    >
                                                        ✕
                                                    </button>
                                                </div>
                                            </div>

                                            {/* Pos & Neg items */}
                                            <div className="d-flex flex-wrap gap-1" style={{ fontSize: "0.75rem" }}>
                                                {card.posRaw.map((p, pidx) => (
                                                    <span key={pidx} className="badge bg-success-subtle text-success-emphasis border border-success-subtle py-0 px-1">
                                                        +{p}
                                                    </span>
                                                ))}
                                                {card.negRaw.map((n, nidx) => (
                                                    <span key={nidx} className="badge bg-danger-subtle text-danger-emphasis border border-danger-subtle py-0 px-1">
                                                        {n}
                                                    </span>
                                                ))}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {/* Invalidation Notices & Glitch Active Notices */}
                        {deck.isGlitch100ChargeAddition ? (
                            <div className="alert alert-success py-1 px-2 mb-2 small d-flex align-items-center gap-2" style={{ fontSize: "0.78rem" }}>
                                <span>⚡</span>
                                <div>
                                    <strong>{t("glitch100ChargeAdditionTitle", lang)}:</strong>{" "}
                                    {lang === "zh"
                                        ? `当前卡组满足通常蓄力炮与追加效果共存，CS附加 [${deck.chargeAddition}] 必定 100% 触发！`
                                        : lang === "ja"
                                        ? `通常チャージショットとCS追加効果が共存しているため、CS追加効果 [${deck.chargeAddition}] が100%発動します！`
                                        : `Deck satisfies Default ChargeShot with CS Addition; [${deck.chargeAddition}] procs at 100% rate!`}
                                </div>
                            </div>
                        ) : null}
                        {deck.invalidatedChargeAddition ? (
                            <div className="alert alert-warning py-1 px-2 mb-2 small" style={{ fontSize: "0.78rem" }}>
                                ⚠️ {lang === "zh"
                                    ? `集气射击附加效果 [${deck.invalidatedChargeAddition}] 已被特殊集气攻击 [${deck.bPwrAtk}] 覆盖，实战中无法触发！`
                                    : lang === "ja"
                                    ? `CS付加効果 [${deck.invalidatedChargeAddition}] は特殊チャージ攻撃 [${deck.bPwrAtk}] により上書きされ、実戦で発動しません！`
                                    : `ChargeShot Addition [${deck.invalidatedChargeAddition}] is overridden by Special CS [${deck.bPwrAtk}] and has no effect!`}
                            </div>
                        ) : null}
                        {deck.invalidatedBusterAddition ? (
                            <div className="alert alert-warning py-1 px-2 mb-2 small" style={{ fontSize: "0.78rem" }}>
                                ⚠️ {lang === "zh"
                                    ? `洛克炮附加效果 [${deck.invalidatedBusterAddition}] 已被特殊普通攻击 [${deck.bButton}] 覆盖，实战中无法触发！`
                                    : lang === "ja"
                                    ? `バスター付加効果 [${deck.invalidatedBusterAddition}] は特殊通常攻撃 [${deck.bButton}] により上書きされ、実戦で発動しません！`
                                    : `Buster Addition [${deck.invalidatedBusterAddition}] is overridden by [${deck.bButton}] and has no effect!`}
                            </div>
                        ) : null}
                        {deck.disabledAbilities && deck.disabledAbilities.length > 0 ? (
                            <div className="alert alert-danger py-1 px-2 mb-2 small" style={{ fontSize: "0.78rem" }}>
                                ⚠️ {lang === "zh"
                                    ? `卡组包含负面关闭能力：[${deck.disabledAbilities.map(a => tAbility(a, lang)).join(", ")}]，若压盘安装了对应程序将被剥夺失效！`
                                    : lang === "ja"
                                    ? `カード構成にアビリティ無効化効果が含まれています：[${deck.disabledAbilities.map(a => tAbility(a, lang)).join(", ")}]。該当ナビカスプログラムは無効化されます！`
                                    : `Deck disables abilities: [${deck.disabledAbilities.map(a => tAbility(a, lang)).join(", ")}]. Any matching NaviCust programs will be stripped!`}
                            </div>
                        ) : null}

                        {/* Clear all button */}
                        {cardIds.length > 0 ? (
                            <div className="d-flex justify-content-end mb-2">
                                <button
                                    type="button"
                                    className="btn btn-sm btn-outline-danger py-0 px-2 small"
                                    onClick={handleClearAll}
                                >
                                    {t("clearAllCards", lang)}
                                </button>
                            </div>
                        ) : null}

                        {/* Add Card Controls */}
                        <div className="p-2 border rounded bg-body-tertiary">
                            <div className="fw-semibold small mb-1">{t("addModCard", lang)}</div>
                            <div className="row g-1 mb-1">
                                <div className="col-sm-5">
                                    <select
                                        className="form-select form-select-sm"
                                        value={categoryFilter}
                                        onChange={e => setCategoryFilter(e.target.value)}
                                    >
                                        <option value="all">{t("allCardCategories", lang)}</option>
                                        {isBn4 ? (
                                            <>
                                                <optgroup label={t("slot", lang)}>
                                                    <option value="slot0A">{t("slot0A", lang)}</option>
                                                    <option value="slot0B">{t("slot0B", lang)}</option>
                                                    <option value="slot0C">{t("slot0C", lang)}</option>
                                                    <option value="slot0D">{t("slot0D", lang)}</option>
                                                    <option value="slot0E">{t("slot0E", lang)}</option>
                                                    <option value="slot0F">{t("slot0F", lang)}</option>
                                                </optgroup>
                                                <optgroup label={t("cardCategory", lang)}>
                                                    <option value="part1">{t("part1Cards", lang)}</option>
                                                    <option value="part2">{t("part2Cards", lang)}</option>
                                                    <option value="part3">{t("part3Cards", lang)}</option>
                                                    <option value="part4">{t("part4Cards", lang)}</option>
                                                    <option value="souls">{t("soulUnisons", lang)}</option>
                                                    <option value="promo">{t("promoCards", lang)}</option>
                                                </optgroup>
                                            </>
                                        ) : (
                                            <>
                                                <option value="part1">{t("part1Cards", lang)}</option>
                                                <option value="part2">{t("part2Cards", lang)}</option>
                                                <option value="promo">{t("promoCards", lang)}</option>
                                            </>
                                        )}
                                    </select>
                                </div>
                                <div className="col-sm-7">
                                    <input
                                        type="text"
                                        className="form-control form-control-sm"
                                        placeholder={t("searchCards", lang)}
                                        value={searchQuery}
                                        onChange={e => setSearchQuery(e.target.value)}
                                    />
                                </div>
                            </div>

                            {/* Quick filter chips */}
                            <div className="d-flex flex-wrap gap-1 mb-2">
                                {[
                                    { label: t("quickFilterSuperArmor", lang), q: lang === "zh" ? "超级装甲" : lang === "ja" ? "スーパーアーマー" : "SuperArmor" },
                                    { label: t("quickFilterAirShoes", lang), q: lang === "zh" ? "飞行鞋" : lang === "ja" ? "エアシューズ" : "AirShoes" },
                                    { label: t("quickFilterFloatShoes", lang), q: lang === "zh" ? "漂浮鞋" : lang === "ja" ? "フロートシューズ" : "FloatShoes" },
                                    { label: t("quickFilterUnderShirt", lang), q: lang === "zh" ? "紧身衣" : lang === "ja" ? "アンダーシャツ" : "UnderShirt" },
                                ].map(chip => (
                                    <button
                                        key={chip.q}
                                        type="button"
                                        className={`btn btn-xs py-0 px-2 rounded-pill ${searchQuery === chip.q ? "btn-primary" : "btn-outline-secondary"}`}
                                        style={{ fontSize: "0.72rem" }}
                                        onClick={() => setSearchQuery(prev => prev === chip.q ? "" : chip.q)}
                                    >
                                        {chip.label}
                                    </button>
                                ))}
                                {searchQuery ? (
                                    <button
                                        type="button"
                                        className="btn btn-xs btn-link py-0 px-1 text-muted text-decoration-none"
                                        style={{ fontSize: "0.72rem" }}
                                        onClick={() => setSearchQuery("")}
                                    >
                                        ✕ {lang === "zh" ? "清除" : lang === "ja" ? "クリア" : "Clear"}
                                    </button>
                                ) : null}
                            </div>

                            <div className="input-group input-group-sm">
                                <select
                                    className="form-select form-select-sm"
                                    value={selectedCardToAdd}
                                    onChange={e => setSelectedCardToAdd(e.target.value)}
                                >
                                    <option value="">-- {t("addModCard", lang)} ({searchResult.allCards.length}) --</option>
                                    {searchResult.matchedAbility ? (
                                        <>
                                            {searchResult.grantingCards.length > 0 ? (
                                                <optgroup label={`${t("grantAbilityGroup", lang)}: ${searchResult.matchedAbility.name} (${searchResult.grantingCards.length})`}>
                                                    {searchResult.grantingCards.map(c => {
                                                        const cName = getCardDisplayName(c, lang);
                                                        return (
                                                            <option key={c.id} value={c.id}>
                                                                {cardPrefix(c)} #{c.cardNo} {cName} ({c.id}) 🟢 [ON]
                                                            </option>
                                                        );
                                                    })}
                                                </optgroup>
                                            ) : null}
                                            {searchResult.removingCards.length > 0 ? (
                                                <optgroup label={`${t("removeAbilityGroup", lang)}: ${searchResult.matchedAbility.name} (${searchResult.removingCards.length})`}>
                                                    {searchResult.removingCards.map(c => {
                                                        const cName = getCardDisplayName(c, lang);
                                                        return (
                                                            <option key={c.id} value={c.id}>
                                                                {cardPrefix(c)} #{c.cardNo} {cName} ({c.id}) 🔴 [OFF]
                                                            </option>
                                                        );
                                                    })}
                                                </optgroup>
                                            ) : null}
                                            {searchResult.otherCards.length > 0 ? (
                                                <optgroup label={`${t("otherMatchingCards", lang)} (${searchResult.otherCards.length})`}>
                                                    {searchResult.otherCards.map(c => {
                                                        const cName = getCardDisplayName(c, lang);
                                                        return (
                                                            <option key={c.id} value={c.id}>
                                                                {cardPrefix(c)} #{c.cardNo} {cName} ({c.id})
                                                            </option>
                                                        );
                                                    })}
                                                </optgroup>
                                            ) : null}
                                        </>
                                    ) : (
                                        searchResult.allCards.map(c => {
                                            const cName = getCardDisplayName(c, lang);
                                            return (
                                                <option key={c.id} value={c.id}>
                                                    {cardPrefix(c)} #{c.cardNo} {cName} ({c.id})
                                                </option>
                                            );
                                        })
                                    )}
                                </select>
                                <button
                                    type="button"
                                    className="btn btn-primary"
                                    disabled={!selectedCardToAdd || alreadyInstalled(selectedCardToAdd)}
                                    onClick={() => handleAddCard(selectedCardToAdd)}
                                >
                                    {t("addModCard", lang)}
                                </button>
                            </div>

                            {/* Card Details Preview and Overwrite Warnings */}
                            {selectedCardToAdd ? (() => {
                                const card = getModCard(selectedCardToAdd, gameId);
                                if (!card) return null;
                                const conflicts = (card.disabledAbilities || []).filter(a => activeBuildAbilities.includes(a));
                                const existingSameSlotCard = isBn4 && card.slot
                                    ? cardIds.map(id => getModCard(id, gameId)).find(c => c && c.slot === card.slot)
                                    : null;
                                return (
                                    <div className="mt-2 p-2 bg-body rounded border">
                                        <div className="d-flex flex-wrap gap-1" style={{ fontSize: "0.75rem" }}>
                                            {card.posRaw.map((p, pidx) => (
                                                <span key={pidx} className="badge bg-success-subtle text-success-emphasis border border-success-subtle py-0 px-1">
                                                    +{p}
                                                </span>
                                            ))}
                                            {card.negRaw.map((n, nidx) => (
                                                <span key={nidx} className="badge bg-danger-subtle text-danger-emphasis border border-danger-subtle py-0 px-1">
                                                    {n}
                                                </span>
                                            ))}
                                        </div>
                                        {alreadyInstalled(card.id) && <div className="mt-2 text-warning">{t("duplicateModCard", lang)}</div>}
                                        {existingSameSlotCard ? (
                                            <div className="alert alert-info py-1 px-2 mt-2 mb-0 small" style={{ fontSize: "0.75rem" }}>
                                                ℹ️ {lang === "zh"
                                                    ? `装备此卡将替换已装备的 ${existingSameSlotCard.slot} 卡片：${getCardDisplayName(existingSameSlotCard, lang)}`
                                                    : lang === "ja"
                                                    ? `このカードを装備すると、装備中の ${existingSameSlotCard.slot} カード「${getCardDisplayName(existingSameSlotCard, lang)}」と入れ替わります`
                                                    : `Equipping this card will replace equipped ${existingSameSlotCard.slot} card: ${getCardDisplayName(existingSameSlotCard, lang)}`}
                                            </div>
                                        ) : null}
                                        {conflicts.length > 0 ? (
                                            <div className="alert alert-warning py-1 px-2 mt-2 mb-0 small" style={{ fontSize: "0.75rem" }}>
                                                ⚠️ {t("removesEquippedAbilityWarning", lang)}: <strong>{conflicts.map(c => tAbility(c, lang)).join("、")}</strong>
                                            </div>
                                        ) : null}
                                    </div>
                                );
                            })() : null}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

function AutoOptimizerPanel({
    data,
    problem,
    onChange,
    lang,
    onNavigateToResults,
}: {
    data: Data;
    problem: Problem;
    onChange: (problem: Problem, solution?: Solution) => void;
    lang: Lang;
    onNavigateToResults?: () => void;
}) {
    const hasModCards = data.gameId !== "bn3";
    const userAlreadyHasCards = Boolean(problem.modCards && problem.modCards.length > 0);
    const [modCardMode, setModCardMode] = React.useState<ModCardMode>(
        userAlreadyHasCards ? "keep" : "none"
    );
    const [target, setTarget] = React.useState<OptimizationTarget>("max_hp");
    const [reqAbilities, setReqAbilities] = React.useState<string[]>(() => [...new Set([
        ...(problem.constraints?.requiredAbilities ?? []),
        ...(problem.constraints?.minChipRecovery ? ["chipRecovery"] : []),
    ])]);
    const chipRecoveryValues = getOptimizerChipRecoveryValues(data.gameId);
    const [minChipRecovery, setMinChipRecovery] = React.useState<ChipRecoveryMinimum>(
        problem.constraints?.minChipRecovery ?? chipRecoveryValues[0]
    );
    const effectiveMinChipRecovery = chipRecoveryValues.includes(minChipRecovery) ? minChipRecovery : chipRecoveryValues[0];
    const [minBusterStats, setMinBusterStats] = React.useState<Partial<Record<BusterStat, number>>>(
        () => getBusterMinimums(problem.constraints)
    );
    const [minCustom, setMinCustom] = React.useState(problem.constraints?.minCustom ?? 0);
    const [minSoulTime, setMinSoulTime] = React.useState(problem.constraints?.minSoulTime ?? 0);
    const [minMegaFolder, setMinMegaFolder] = React.useState(problem.constraints?.minMegaFolder ?? 0);
    const [minGigaFolder, setMinGigaFolder] = React.useState(problem.constraints?.minGigaFolder ?? 0);
    const [allowedSpecialMoves, setAllowedSpecialMoves] = React.useState<string[]>(() => {
        if (problem.constraints?.allowedSpecialMoves !== undefined) return problem.constraints.allowedSpecialMoves;
        if (problem.constraints?.requiredSpecialMove) return [problem.constraints.requiredSpecialMove];
        return [];
    });
    const [allowedBLefts, setAllowedBLefts] = React.useState<string[]>(() => {
        if (problem.constraints?.allowedBLefts !== undefined) return problem.constraints.allowedBLefts;
        if (problem.constraints?.requiredBLeft) return [problem.constraints.requiredBLeft];
        return [];
    });
    const [allowedBButtons, setAllowedBButtons] = React.useState<string[]>(() => {
        if (problem.constraints?.allowedBButtons !== undefined) return problem.constraints.allowedBButtons;
        if (problem.constraints?.requiredBButton) return [problem.constraints.requiredBButton];
        return [];
    });
    const [allowedChargeAdditions, setAllowedChargeAdditions] = React.useState<string[]>(() => {
        if (problem.constraints?.allowedChargeAdditions !== undefined) return problem.constraints.allowedChargeAdditions;
        if (problem.constraints?.requiredChargeAddition) return [problem.constraints.requiredChargeAddition];
        return [];
    });
    const [requireGlitch100ChargeAddition, setRequireGlitch100ChargeAddition] = React.useState<boolean>(
        problem.constraints?.requireGlitch100ChargeAddition ?? false
    );
    const [allowSupportBugGlitch, setAllowSupportBugGlitch] = React.useState<boolean>(
        problem.constraints?.allowSupportBugGlitch ?? false
    );
    const [allowedBusterAdditions, setAllowedBusterAdditions] = React.useState<string[]>(() => {
        if (problem.constraints?.allowedBusterAdditions !== undefined) return problem.constraints.allowedBusterAdditions;
        if (problem.constraints?.requiredBusterAddition) return [problem.constraints.requiredBusterAddition];
        return [];
    });
    const [allowedMovePanels, setAllowedMovePanels] = React.useState<string[]>(() => problem.constraints?.allowedMovePanels ?? []);
    const [allowedBodies, setAllowedBodies] = React.useState<BodyElement[]>(() => BODY_ELEMENTS.filter(body =>
        (problem.constraints?.allowedBodies === undefined || problem.constraints.allowedBodies.includes(body)) &&
        (!problem.constraints?.requiredBody || problem.constraints.requiredBody.toLowerCase() === body.toLowerCase())
    ));
    const [allowedGauges, setAllowedGauges] = React.useState<GaugeValue[]>(() => {
        if (problem.constraints?.allowedGauges !== undefined) {
            return problem.constraints.allowedGauges;
        }
        if (problem.constraints?.requiredGauge) {
            const req = problem.constraints.requiredGauge;
            if (req === "not_slow") return ["fast", "normal"];
            if (GAUGE_VALUES.includes(req as GaugeValue)) return [req as GaugeValue];
        }
        return [...GAUGE_VALUES];
    });
    const [bugRules, setBugRules] = React.useState<Record<string, BugTolerance>>(() => {
        const initial = problem.constraints?.bugRules ?? (problem.bugPolicy?.customRules as Record<string, BugTolerance>);
        if (initial && Object.keys(initial).length > 0) {
            return enforceExclusiveRequiredBugs(expandPanelBugRules(data.gameId, initial), data.gameId);
        }
        return getDefaultBugRules(data.gameId);
    });

    const cardsEnabled = hasModCards && modCardMode !== "none";
    const abilityOptions = getOptimizerAbilityOptions(data, cardsEnabled);
    const panelOption = React.useMemo(() => BUG_SPEC_OPTIONS.find(option => option.id === "panel")!, []);
    const bugOptions = React.useMemo(() => {
        const raw = getOptimizerBugOptions(data, cardsEnabled);
        const hasMovePanel = getMovePanelOptions(data.gameId, cardsEnabled).length > 0;
        if (!hasMovePanel) return raw;
        const withoutPanels = raw.filter(opt => !PANEL_BUG_TYPES.includes(opt.id as any) && opt.id !== "panel");
        const statusIdx = withoutPanels.findIndex(opt => opt.id === "status");
        if (statusIdx >= 0) {
            return [
                ...withoutPanels.slice(0, statusIdx + 1),
                panelOption,
                ...withoutPanels.slice(statusIdx + 1),
            ];
        }
        return [panelOption, ...withoutPanels];
    }, [data, cardsEnabled, panelOption]);
    const customValues = getOptimizerCustomValues(data.gameId, cardsEnabled);
    const customOptions: { value: number; label: string }[] = [
        { value: 0, label: t("anyOption", lang) },
        ...customValues.map(value => {
            let label = `≥ ${value}`;
            if (value === 5 && cardsEnabled) {
                label = `≥ 5 (${t("minCustomStandardBaseline", lang)})`;
            } else if (value === 10) {
                if (data.gameId === "bn6" && !cardsEnabled) {
                    label = `10 (${t("minCustomNumberOpen", lang)})`;
                } else if (cardsEnabled) {
                    label = `10 (${t("minCustomMaxOpen", lang)})`;
                }
            }
            return { value, label };
        }),
    ];
    if (minCustom > 0 && !customOptions.some(opt => opt.value === minCustom)) {
        customOptions.push({ value: minCustom, label: `≥ ${minCustom}` });
        customOptions.sort((a, b) => a.value - b.value);
    }
    const soulTimeValues = getOptimizerSoulTimeValues(data.gameId, cardsEnabled);
    const megaFolderValues = getOptimizerMegaFolderValues(data.gameId, cardsEnabled);
    const megaFolderOptions: StepperOption[] = [
        { value: 0, label: t("anyOption", lang) },
        ...megaFolderValues.map(value => {
            let label = `≥ ${value}`;
            if (value === 5 && cardsEnabled) {
                label = `≥ 5 (${t("minMegaStandardBaseline", lang)})`;
            }
            return { value, label };
        }),
    ];
    if (minMegaFolder > 0 && !megaFolderOptions.some(opt => opt.value === minMegaFolder)) {
        megaFolderOptions.push({ value: minMegaFolder, label: `≥ ${minMegaFolder}` });
        megaFolderOptions.sort((a, b) => a.value - b.value);
    }
    const gigaFolderValues = getOptimizerGigaFolderValues(data.gameId, cardsEnabled);
    const gigaFolderOptions: StepperOption[] = [
        { value: 0, label: t("anyOption", lang) },
        ...gigaFolderValues.map(value => {
            let label = `≥ ${value}`;
            if (value === 1 && cardsEnabled) {
                label = `≥ 1 (${t("minGigaStandardBaseline", lang)})`;
            }
            return { value, label };
        }),
    ];
    if (minGigaFolder > 0 && !gigaFolderOptions.some(opt => opt.value === minGigaFolder)) {
        gigaFolderOptions.push({ value: minGigaFolder, label: `≥ ${minGigaFolder}` });
        gigaFolderOptions.sort((a, b) => a.value - b.value);
    }
    const panelTolerance: BugTolerance = React.useMemo(() => {
        if (bugRules.panel) return bugRules.panel;
        if (data.gameId === "bn6" || data.gameId === "bn5") {
            const types = data.gameId === "bn5" ? BN5_PANEL_BUG_TYPES : BN6_PANEL_BUG_TYPES;
            if (types.some(t => isBugAllowedTolerance(bugRules[t]))) {
                return "allowed";
            }
        }
        return getBugRule(bugRules, "panel");
    }, [bugRules, data.gameId]);
    const constraints = getOptimizerModeConstraints(data, {
        ...(reqAbilities.length > 0 ? { requiredAbilities: reqAbilities } : {}),
        ...(reqAbilities.includes("chipRecovery") ? { minChipRecovery: effectiveMinChipRecovery } : {}),
        ...(Object.keys(minBusterStats).length > 0 ? { minBusterStats } : {}),
        ...(minCustom > 0 ? { minCustom } : {}),
        ...(minSoulTime > 0 ? { minSoulTime } : {}),
        ...(minMegaFolder > 0 ? { minMegaFolder } : {}),
        ...(minGigaFolder > 0 ? { minGigaFolder } : {}),
        ...(allowedSpecialMoves.length > 0 ? { allowedSpecialMoves } : {}),
        ...(allowedBLefts.length > 0 ? { allowedBLefts } : {}),
        ...(allowedBButtons.length > 0 ? { allowedBButtons } : {}),
        ...(allowedChargeAdditions.length > 0 ? { allowedChargeAdditions } : {}),
        ...(requireGlitch100ChargeAddition && cardsEnabled && (data.gameId === "bn5" || data.gameId === "bn6") ? { requireGlitch100ChargeAddition: true } : {}),
        ...(allowSupportBugGlitch && cardsEnabled && data.gameId === "bn5" ? { allowSupportBugGlitch: true } : {}),
        ...(allowedBusterAdditions.length > 0 ? { allowedBusterAdditions } : {}),
        ...(panelTolerance !== "forbidden" && allowedMovePanels.length > 0 ? { allowedMovePanels } : {}),
        ...(allowedBodies.length !== BODY_ELEMENTS.length && data.gameId !== "bn3" && data.gameId !== "bn4" ? { allowedBodies } : {}),
        ...(allowedGauges.length !== GAUGE_VALUES.length ? { allowedGauges } : {}),
        ...(Object.keys(bugRules).length > 0 ? { bugRules } : {}),
    }, cardsEnabled);
    const effectiveMinSoulTime = constraints.minSoulTime ?? 0;
    const soulTimeOptions: StepperOption[] = [
        { value: 0, label: t("anyOption", lang) },
        ...soulTimeValues.map(value => ({
            value,
            label: value === 3 && cardsEnabled
                ? `≥ 3 (${t("minCustomStandardBaseline", lang)})`
                : `≥ ${value}`,
        })),
    ];
    if (effectiveMinSoulTime > 0 && !soulTimeOptions.some(opt => opt.value === effectiveMinSoulTime)) {
        soulTimeOptions.push({ value: effectiveMinSoulTime, label: `≥ ${effectiveMinSoulTime}` });
        soulTimeOptions.sort((a, b) => a.value - b.value);
    }
    const effectiveBugRules = constraints.bugRules ?? {};
    const effectiveMinBusterStats = constraints.minBusterStats ?? {};
    const busterLimits = cardsEnabled ? getBusterStatLimits(data.gameId) : { attack: 5, rapid: 5, charge: 5 };
    const busterOptions: Record<BusterStat, StepperOption[]> = React.useMemo(() => {
        const res = {} as Record<BusterStat, StepperOption[]>;
        for (const stat of BUSTER_STATS) {
            const max = busterLimits[stat];
            const opts: StepperOption[] = [
                { value: 0, label: t("anyOption", lang) },
            ];
            for (let v = 1; v <= max; v++) {
                opts.push({ value: v, label: `≥ ${v}` });
            }
            const currentVal = effectiveMinBusterStats[stat] ?? 0;
            if (currentVal > 0 && !opts.some(o => o.value === currentVal)) {
                opts.push({ value: currentVal, label: `≥ ${currentVal}` });
                opts.sort((a, b) => a.value - b.value);
            }
            res[stat] = opts;
        }
        return res;
    }, [cardsEnabled, data.gameId, lang, busterLimits.attack, busterLimits.rapid, busterLimits.charge, effectiveMinBusterStats.attack, effectiveMinBusterStats.rapid, effectiveMinBusterStats.charge]);
    const defaultBugRules = getDefaultBugRules(data.gameId);
    const numConfiguredBugs = Object.entries(effectiveBugRules).filter(([id, tol]) => {
        const def = defaultBugRules[id] ?? "forbidden";
        return tol !== def;
    }).length;
    const activeConstraintCount =
        (constraints.requiredAbilities?.length ?? 0) + Object.values(effectiveMinBusterStats).filter(value => value > 1).length +
        (minCustom > 0 ? 1 : 0) +
        (constraints.minSoulTime ? 1 : 0) +
        (minMegaFolder > 0 ? 1 : 0) +
        (minGigaFolder > 0 ? 1 : 0) +
        (constraints.allowedSpecialMoves || constraints.requiredSpecialMove ? 1 : 0) +
        (constraints.allowedBLefts || constraints.requiredBLeft ? 1 : 0) +
        (constraints.allowedBButtons || constraints.requiredBButton ? 1 : 0) +
        (constraints.allowedChargeAdditions || constraints.requiredChargeAddition ? 1 : 0) +
        (constraints.requireGlitch100ChargeAddition ? 1 : 0) +
        (constraints.allowSupportBugGlitch ? 1 : 0) +
        (constraints.allowedBusterAdditions || constraints.requiredBusterAddition ? 1 : 0) +
        (constraints.allowedMovePanels ? 1 : 0) +
        (constraints.allowedBodies && data.gameId !== "bn3" && data.gameId !== "bn4" ? 1 : 0) +
        (constraints.allowedGauges ? 1 : 0) +
        (constraints.requiredGauge ? 1 : 0) +
        numConfiguredBugs;
    const [isConstraintsOpen, setIsConstraintsOpen] = React.useState(activeConstraintCount > 0);
    const [isOptimizing, setIsOptimizing] = React.useState(false);
    const [statusMessage, setStatusMessage] = React.useState<{
        type: "success" | "error";
        text: string;
        details?: string[];
        cardDetails?: string[];
    } | null>(null);

    const toggleAbility = (abId: string) => {
        setReqAbilities(prev =>
            prev.includes(abId) ? prev.filter(x => x !== abId) : [...prev, abId]
        );
    };

    const handleSetBugTolerance = (bugId: string, tol: BugTolerance) => {
        setBugRules(prev => {
            let next: Record<string, BugTolerance>;
            if (bugId === "panel") {
                next = { ...prev, panel: tol };
                for (const t of PANEL_BUG_TYPES) {
                    if (next[t]) next[t] = tol;
                }
            } else {
                next = { ...prev, [bugId]: tol };
            }
            // Level variants of one bug cannot all be required: keep the clicked one.
            return tol === "required" ? enforceExclusiveRequiredBugs(next, data.gameId, bugId) : next;
        });
        if (bugId === "panel" && tol === "forbidden") {
            setAllowedMovePanels([]);
        }
    };

    const handleResetAllBugs = () => {
        setBugRules(Object.fromEntries(bugOptions.map(opt => [opt.id, "forbidden"])));
        setAllowedMovePanels([]);
    };

    const handleResetDefaultBugs = () => {
        setBugRules(getDefaultBugRules(data.gameId));
        setAllowedMovePanels([]);
    };

    const numRequiredBugs = Object.values(effectiveBugRules).filter(v => v === "required").length;
    const numAllowedBugs = Object.values(effectiveBugRules).filter(v => isBugAllowedTolerance(v)).length;

    const optimizerRef = React.useRef<AsyncOptimizer | null>(null);
    const bestRef = React.useRef<OptimizeResult | null>(null);
    const previewDataRef = React.useRef(data);
    const [preview, setPreview] = React.useState<OptimizeResult | null>(null);
    const [searchActivity, setSearchActivity] = React.useState<SearchActivity | null>(null);
    const searchStartedRef = React.useRef(0);
    const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
    React.useEffect(() => {
        if (!isOptimizing) return;
        const timer = window.setInterval(() => setElapsedSeconds(Math.floor((Date.now() - searchStartedRef.current) / 1000)), 1000);
        return () => window.clearInterval(timer);
    }, [isOptimizing]);

    React.useEffect(() => () => optimizerRef.current?.stop(), []);

    React.useEffect(() => {
        if (bestRef.current?.problem === problem && previewDataRef.current === data) return;
        setPreview(null);
        bestRef.current = null;
        if (optimizerRef.current) {
            optimizerRef.current.stop();
            optimizerRef.current = null;
            setIsOptimizing(false);
            setStatusMessage({ type: "error", text: t("optInputsChanged", lang) });
        }
    }, [data, problem]);

    const handleStop = () => {
        optimizerRef.current?.stop();
        optimizerRef.current = null;
        setIsOptimizing(false);
        const best = bestRef.current;
        setStatusMessage({ type: best ? "success" : "error",
            text: t(best ? "optStoppedWithResult" : "optStoppedNoResult", lang) });
        if (best) onChange(best.problem, best.solution);
    };

    const handleOptimize = () => {
        optimizerRef.current?.stop();
        bestRef.current = null;
        previewDataRef.current = data;
        setPreview(null);
        setSearchActivity(null);
        searchStartedRef.current = Date.now();
        setElapsedSeconds(0);
        setIsOptimizing(true);
        setStatusMessage(null);

        const policy: BugPolicy = {
            type: Object.keys(effectiveBugRules).length > 0 ? "custom" : "no_bugs",
            customRules: effectiveBugRules,
        };
        try {
            const worker = new AsyncOptimizer({ data, problem, policy, target,
                modCardMode: hasModCards ? modCardMode : "none", constraints }, message => {
                if (optimizerRef.current !== worker) return;
                if (message.type === "error") {
                    optimizerRef.current = null;
                    setIsOptimizing(false);
                    setStatusMessage({ type: "error", text: message.message });
                    if (bestRef.current) onChange(bestRef.current.problem, bestRef.current.solution);
                    return;
                }
                setSearchActivity(message.activity);
                if (message.best) {
                    bestRef.current = message.best;
                    setPreview(message.best);
                }
                if (message.type === "done") {
                    optimizerRef.current = null;
                    setIsOptimizing(false);
                    setStatusMessage({ type: message.best ? "success" : "error",
                        text: t(message.best ? "optSearchComplete" : "optNoSolution", lang) });
                    if (message.best) onChange(message.best.problem, message.best.solution);
                }
            });
            optimizerRef.current = worker;
        } catch (error) {
            setIsOptimizing(false);
            setStatusMessage({ type: "error", text: error instanceof Error ? error.message : String(error) });
        }
    };

    return (
        <div className="accordion mb-2" id="auto-optimizer-section">
            <div className="accordion-item">
                <h2 className="accordion-header" id="auto-optimizer-header">
                    <button
                        className="accordion-button collapsed py-2"
                        type="button"
                        data-bs-toggle="collapse"
                        data-bs-target="#auto-optimizer-body"
                        aria-expanded="false"
                        aria-controls="auto-optimizer-body"
                    >
                        <span className="me-2">✨</span>
                        <span className="fw-semibold me-2">{t("autoOptimizeTitle", lang)}</span>
                        <span className="badge bg-primary text-light me-2">AI Auto-Fill</span>
                        {statusMessage && (
                            <span className={`badge ${statusMessage.type === "success" ? "bg-success" : "bg-warning"} ms-auto me-2`}>
                                {statusMessage.type === "success" ? "✓" : "!"}
                            </span>
                        )}
                    </button>
                </h2>
                <div
                    id="auto-optimizer-body"
                    className="accordion-collapse collapse"
                    aria-labelledby="auto-optimizer-header"
                    data-bs-parent="#auto-optimizer-section"
                >
                    <div className="accordion-body p-2">
                        <p className="text-muted small mb-2" style={{ fontSize: "0.78rem" }}>
                            {t("autoOptimizeDesc", lang)}
                        </p>

                        <fieldset disabled={isOptimizing}>
                        {/* 1. Optimization Goal / Target Selector (Placed at top for instant access) */}
                        <div className="mb-2">
                            <label className="form-label small fw-semibold mb-1">{t("optTarget", lang)}:</label>
                            <div className="btn-group btn-group-sm w-100" role="group">
                                <button
                                    type="button"
                                    className={`btn ${target === "max_hp" ? "btn-primary" : "btn-outline-secondary"}`}
                                    onClick={() => setTarget("max_hp")}
                                >
                                    {t("targetMaxHp", lang)}
                                </button>
                                <button
                                    type="button"
                                    className={`btn ${target === "max_attack" ? "btn-primary" : "btn-outline-secondary"}`}
                                    onClick={() => setTarget("max_attack")}
                                >
                                    {t("targetMaxAttack", lang)}
                                </button>
                            </div>
                            <div className="form-text small">{t("optTargetDesc", lang)}</div>
                        </div>

                        {/* 2. Mod Card Format Selector (Compact) */}
                        {hasModCards && (
                            <div className="mb-2">
                                <label className="form-label small fw-semibold mb-1">{t("optModCardModeTitle", lang)}:</label>
                                <div className="d-flex flex-column gap-1">
                                    <div className="form-check mb-0">
                                        <input
                                            className="form-check-input"
                                            type="radio"
                                            name="optModCardMode"
                                            id="optModCardNone"
                                            checked={modCardMode === "none"}
                                            onChange={() => setModCardMode("none")}
                                        />
                                        <label className="form-check-label small" htmlFor="optModCardNone">
                                            <span className="fw-semibold">{t("optModCardNone", lang)}</span>
                                        </label>
                                    </div>
                                    <div className="form-check mb-0">
                                        <input
                                            className="form-check-input"
                                            type="radio"
                                            name="optModCardMode"
                                            id="optModCardAuto"
                                            checked={modCardMode === "auto"}
                                            onChange={() => setModCardMode("auto")}
                                        />
                                        <label className="form-check-label small" htmlFor="optModCardAuto">
                                            <span className="fw-semibold">{t("optModCardAuto", lang)}</span>
                                        </label>
                                    </div>
                                    {userAlreadyHasCards && (
                                        <div className="form-check mb-0">
                                            <input
                                                className="form-check-input"
                                                type="radio"
                                                name="optModCardMode"
                                                id="optModCardKeep"
                                                checked={modCardMode === "keep"}
                                                onChange={() => setModCardMode("keep")}
                                            />
                                            <label className="form-check-label small" htmlFor="optModCardKeep">
                                                <span className="fw-semibold">{t("optModCardKeep", lang)}</span>
                                            </label>
                                        </div>
                                    )}
                                </div>
                                <div className="text-muted mt-1" style={{ fontSize: "0.74rem" }}>
                                    {modCardMode === "none" && t("optModCardNoneDesc", lang)}
                                    {modCardMode === "auto" && t("optModCardAutoDesc", lang)}
                                    {modCardMode === "keep" && t("optModCardKeepDesc", lang)}
                                </div>
                            </div>
                        )}

                        {/* 3. Declarative Build Constraints (Collapsible Card with Active Badge) */}
                        <div className="card mb-2 border-secondary-subtle bg-body-tertiary">
                            <div
                                className="card-header py-1 px-2 d-flex align-items-center justify-content-between"
                                style={{ cursor: "pointer", userSelect: "none" }}
                                onClick={() => setIsConstraintsOpen(prev => !prev)}
                                role="button"
                                aria-expanded={isConstraintsOpen}
                            >
                                <div className="d-flex align-items-center gap-1">
                                    <span>🎯</span>
                                    <span className="small fw-semibold">{t("buildConstraintsTitle", lang)}</span>
                                </div>
                                <div className="d-flex align-items-center gap-1">
                                    {activeConstraintCount > 0 && (
                                        <span className="badge bg-primary text-light" style={{ fontSize: "0.72rem" }}>
                                            {activeConstraintCount}
                                        </span>
                                    )}
                                    <span className="text-muted small" style={{ fontSize: "0.75rem" }}>
                                        {isConstraintsOpen ? "▲" : "▼"}
                                    </span>
                                </div>
                            </div>
                            {isConstraintsOpen && (
                                <div className="card-body p-2 border-top border-secondary-subtle">
                                    <div className="text-muted small mb-2" style={{ fontSize: "0.76rem" }}>
                                        {t("buildConstraintsDesc", lang)}
                                    </div>

                                    <div className="mb-3">
                                        <div className="form-label small fw-semibold mb-1">
                                            {t("minCustomTitle", lang)}
                                        </div>
                                        <NumericStepper
                                            id="optimizer-custom-min"
                                            options={customOptions}
                                            value={minCustom}
                                            onChange={setMinCustom}
                                            ariaLabel={t("minCustomTitle", lang)}
                                            resetTooltip={lang === "zh" ? "支持键盘输入数值，或双击重置为不限" : lang === "ja" ? "直接入力またはダブルクリックでリセット" : "Type a number or double-click to reset"}
                                        />
                                        <div className="small text-muted mt-1">{t("minCustomDesc", lang)}</div>
                                    </div>

                                    {soulTimeValues.length > 0 && (
                                        <div className="mb-3">
                                            <div className="form-label small fw-semibold mb-1">
                                                {t("minSoulTimeTitle", lang)}
                                            </div>
                                            <NumericStepper
                                                id="optimizer-soul-time-min"
                                                options={soulTimeOptions}
                                                value={effectiveMinSoulTime}
                                                onChange={setMinSoulTime}
                                                ariaLabel={t("minSoulTimeTitle", lang)}
                                                resetTooltip={lang === "zh" ? "支持键盘输入数值，或双击重置为不限" : lang === "ja" ? "直接入力またはダブルクリックでリセット" : "Type a number or double-click to reset"}
                                            />
                                            <div className="small text-muted mt-1">{t("minSoulTimeDesc", lang)}</div>
                                        </div>
                                    )}

                                    <div className="mb-3">
                                        <div className="form-label small fw-semibold mb-1">{t("minFolderCapacityTitle", lang)}</div>
                                        <div className="row g-2">
                                            <div className="col-6 small">
                                                <span className="d-block mb-1 text-truncate">
                                                    {t("minMegaFolderTitle", lang)}
                                                </span>
                                                <NumericStepper
                                                    id="optimizer-mega-min"
                                                    options={megaFolderOptions}
                                                    value={minMegaFolder}
                                                    onChange={setMinMegaFolder}
                                                    ariaLabel={t("minMegaFolderTitle", lang)}
                                                    resetTooltip={lang === "zh" ? "支持键盘输入数值，或双击重置为不限" : lang === "ja" ? "直接入力またはダブルクリックでリセット" : "Type a number or double-click to reset"}
                                                />
                                            </div>
                                            <div className="col-6 small">
                                                <span className="d-block mb-1 text-truncate">
                                                    {t("minGigaFolderTitle", lang)}
                                                </span>
                                                <NumericStepper
                                                    id="optimizer-giga-min"
                                                    options={gigaFolderOptions}
                                                    value={minGigaFolder}
                                                    onChange={setMinGigaFolder}
                                                    ariaLabel={t("minGigaFolderTitle", lang)}
                                                    resetTooltip={lang === "zh" ? "支持键盘输入数值，或双击重置为不限" : lang === "ja" ? "直接入力またはダブルクリックでリセット" : "Type a number or double-click to reset"}
                                                />
                                            </div>
                                        </div>
                                        <div className="small text-muted mt-1">{t("minFolderCapacityDesc", lang)}</div>
                                    </div>

                                    <div className="mb-3">
                                        <div className="form-label small fw-semibold mb-1">{t("minBusterStatsTitle", lang)}</div>
                                        <div className="row g-2">
                                            {BUSTER_STATS.map(stat => (
                                                <div key={stat} className="col-4 small">
                                                    <span className="d-block mb-1 text-truncate">
                                                        {t(stat === "attack" ? "statAttack" : stat === "rapid" ? "statRapid" : "statCharge", lang)}
                                                    </span>
                                                    <NumericStepper
                                                        options={busterOptions[stat]}
                                                        value={effectiveMinBusterStats[stat] ?? 0}
                                                        onChange={value => {
                                                            setMinBusterStats(prev => {
                                                                const next = { ...prev };
                                                                if (value === 0) delete next[stat];
                                                                else next[stat] = value;
                                                                return next;
                                                            });
                                                        }}
                                                        ariaLabel={t(stat === "attack" ? "statAttack" : stat === "rapid" ? "statRapid" : "statCharge", lang)}
                                                        resetTooltip={lang === "zh" ? "支持键盘输入数值，或双击重置为不限" : lang === "ja" ? "直接入力またはダブルクリックでリセット" : "Type a number or double-click to reset"}
                                                    />
                                                </div>
                                            ))}
                                        </div>
                                        <div className="small text-muted mt-1">{t("minBusterStatsDesc", lang)}</div>
                                    </div>

                                    {/* Required Abilities */}
                                    <div className="mb-2">
                                        <label className="form-label small fw-semibold mb-1 d-block">
                                            {t("reqAbilitiesTitle", lang)}:
                                        </label>
                                        <div className="d-flex flex-wrap gap-1">
                                            {abilityOptions.map(opt => {
                                                const active = reqAbilities.includes(opt.id);
                                                return (
                                                    <button
                                                        key={opt.id}
                                                        type="button"
                                                        className={`btn btn-sm py-0 px-2 ${active ? "btn-primary" : "btn-outline-secondary"}`}
                                                        style={{ fontSize: "0.78rem", borderRadius: "12px" }}
                                                        onClick={() => toggleAbility(opt.id)}
                                                    >
                                                        {active ? "✓ " : "+ "}{opt.name[lang] || opt.name.en}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                        {cardsEnabled && reqAbilities.includes("chipRecovery") ? (
                                            <div className="mt-2">
                                                <label htmlFor="optimizer-chip-recovery-min" className="form-label small fw-semibold mb-1">
                                                    {t("minChipRecoveryTitle", lang)}
                                                </label>
                                                <select id="optimizer-chip-recovery-min" className="form-select form-select-sm"
                                                    value={effectiveMinChipRecovery}
                                                    onChange={event => setMinChipRecovery(Number(event.target.value) as ChipRecoveryMinimum)}>
                                                    {chipRecoveryValues.map(value => (
                                                        <option key={value} value={value}>≥ {value} HP</option>
                                                    ))}
                                                </select>
                                                <div className="small text-muted mt-1">{t("minChipRecoveryDesc", lang)}</div>
                                            </div>
                                        ) : null}
                                        {cardsEnabled && data.gameId === "bn5" && (
                                            <div className="form-check mt-2 pt-1 border-top border-secondary-subtle">
                                                <input
                                                    className="form-check-input"
                                                    type="checkbox"
                                                    id="optimizer-glitch-support-bug"
                                                    checked={allowSupportBugGlitch}
                                                    onChange={e => setAllowSupportBugGlitch(e.target.checked)}
                                                />
                                                <label className="form-check-label small" htmlFor="optimizer-glitch-support-bug">
                                                    <span className="fw-semibold text-warning-emphasis">{t("supportBugGlitchTitle", lang)}</span>
                                                    <span className="text-muted d-block" style={{ fontSize: "0.72rem" }}>
                                                        {t("supportBugGlitchDesc", lang)}
                                                    </span>
                                                </label>
                                            </div>
                                        )}
                                    </div>

                                    {/* Mod Card Specific Battle Specs & Controls */}
                                    {cardsEnabled && (
                                        <div className="pt-2 border-top border-secondary-subtle">
                                            {/* Row 1: Special CS & B+Left */}
                                            <div className="row g-2 mb-2">
                                                <div className="col-12 col-md-6">
                                                    <label className="form-label small fw-semibold mb-1">
                                                        {t("reqSpecialMoveTitle", lang)}:
                                                    </label>
                                                    <MultiSelectDropdown
                                                        options={getSpecialCsOptions(data.gameId)}
                                                        selected={allowedSpecialMoves}
                                                        onChange={setAllowedSpecialMoves}
                                                        lang={lang}
                                                    />
                                                </div>
                                                <div className="col-12 col-md-6">
                                                    <label className="form-label small fw-semibold mb-1">
                                                        {t("reqBLeftTitle", lang)}:
                                                    </label>
                                                    <MultiSelectDropdown
                                                        options={getBLeftOptions(data.gameId)}
                                                        selected={allowedBLefts}
                                                        onChange={setAllowedBLefts}
                                                        lang={lang}
                                                    />
                                                </div>
                                            </div>

                                            {/* Row 2: B-Button Override & Gauge Speed */}
                                            <div className="row g-2 mb-2">
                                                <div className="col-12 col-md-6">
                                                    <label className="form-label small fw-semibold mb-1">
                                                        {t("reqBButtonTitle", lang)}:
                                                    </label>
                                                    <MultiSelectDropdown
                                                        options={getBButtonOptions(data.gameId)}
                                                        selected={allowedBButtons}
                                                        onChange={setAllowedBButtons}
                                                        lang={lang}
                                                    />
                                                </div>
                                                <div className="col-12 col-md-6">
                                                    <label className="form-label small fw-semibold mb-1">
                                                        {t("reqGaugeTitle", lang)}:
                                                    </label>
                                                    <div className="btn-group btn-group-sm w-100" role="group" aria-label={t("reqGaugeTitle", lang)}>
                                                        {GAUGE_VALUES.map(gauge => {
                                                            const active = allowedGauges.includes(gauge);
                                                            const badgeClass = active
                                                                ? gauge === "fast" ? "btn-success text-light"
                                                                : gauge === "slow" ? "btn-danger text-light"
                                                                : "btn-primary text-light"
                                                                : "btn-outline-secondary";
                                                            return (
                                                                <button
                                                                    key={gauge}
                                                                    type="button"
                                                                    className={`btn py-1 px-2 ${badgeClass}`}
                                                                    title={t(gauge === "fast" ? "gaugeFastTitle" : gauge === "slow" ? "gaugeSlowTitle" : "gaugeNormalTitle", lang)}
                                                                    onClick={() => {
                                                                        setAllowedGauges(prev =>
                                                                            prev.includes(gauge)
                                                                                ? prev.filter(g => g !== gauge)
                                                                                : [...prev, gauge]
                                                                        );
                                                                    }}
                                                                >
                                                                    {gauge === "fast" ? "⚡ " : gauge === "slow" ? "⏳ " : "⏱️ "}
                                                                    {t(gauge === "fast" ? "gaugeFast" : gauge === "slow" ? "gaugeSlow" : "gaugeNormal", lang)}
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                    {allowedGauges.length === 0 ? (
                                                        <div className="small text-danger mt-1" role="alert">{t("allowedGaugesEmpty", lang)}</div>
                                                    ) : null}
                                                </div>
                                            </div>

                                            {/* Row 3: CS Addition (if supported) & Buster Addition */}
                                            <div className="row g-2 mb-2">
                                                {getChargeAdditionOptions(data.gameId).length > 0 && (
                                                    <div className="col-12 col-md-6">
                                                        <label className="form-label small fw-semibold mb-1">
                                                            {t("reqChargeAdditionTitle", lang)}:
                                                        </label>
                                                        <MultiSelectDropdown
                                                            options={getChargeAdditionOptions(data.gameId)}
                                                            selected={allowedChargeAdditions}
                                                            onChange={setAllowedChargeAdditions}
                                                            lang={lang}
                                                        />
                                                        {(data.gameId === "bn5" || data.gameId === "bn6") && (
                                                            <div className="form-check mt-1">
                                                                <input
                                                                    className="form-check-input"
                                                                    type="checkbox"
                                                                    id="optimizer-glitch-100-cs"
                                                                    checked={requireGlitch100ChargeAddition}
                                                                    onChange={e => setRequireGlitch100ChargeAddition(e.target.checked)}
                                                                />
                                                                <label className="form-check-label small" htmlFor="optimizer-glitch-100-cs">
                                                                    <span className="fw-semibold text-warning-emphasis">{t("glitch100ChargeAdditionTitle", lang)}</span>
                                                                    <span className="text-muted d-block" style={{ fontSize: "0.72rem" }}>
                                                                        {t("glitch100ChargeAdditionDesc", lang)}
                                                                    </span>
                                                                </label>
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                                <div className="col-12 col-md-6">
                                                    <label className="form-label small fw-semibold mb-1">
                                                        {t("reqBusterAdditionTitle", lang)}:
                                                    </label>
                                                    <MultiSelectDropdown
                                                        options={getBusterAdditionOptions(data.gameId)}
                                                        selected={allowedBusterAdditions}
                                                        onChange={setAllowedBusterAdditions}
                                                        lang={lang}
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {cardsEnabled && data.gameId !== "bn3" && data.gameId !== "bn4" && (
                                        <div className="row g-2 mb-2">
                                            <div className="col-12">
                                                <div className="form-label small fw-semibold mb-1">{t("allowedBodiesTitle", lang)}</div>
                                                <div className="d-flex flex-wrap gap-3" role="group" aria-label={t("allowedBodiesTitle", lang)}>
                                                    {BODY_OPTIONS.map(opt => {
                                                        const body = opt.id as BodyElement;
                                                        return (
                                                            <label key={body} className="form-check small mb-0">
                                                                <input type="checkbox" className="form-check-input"
                                                                    checked={allowedBodies.includes(body)}
                                                                    onChange={() => setAllowedBodies(prev => prev.includes(body)
                                                                        ? prev.filter(value => value !== body) : [...prev, body])} />
                                                                <span className="form-check-label">{opt.name[lang] || opt.name.en}</span>
                                                            </label>
                                                        );
                                                    })}
                                                </div>
                                                <div className="small text-muted mt-1">{t("allowedBodiesDesc", lang)}</div>
                                                {allowedBodies.length === 0 ? (
                                                    <div className="small text-danger mt-1" role="alert">{t("allowedBodiesEmpty", lang)}</div>
                                                ) : null}
                                            </div>
                                        </div>
                                    )}

                                    {/* Unified Bug Rules & Requirements */}
                                    <div className="mb-2 pt-2 border-top border-secondary-subtle">
                                        <div className="d-flex align-items-center justify-content-between mb-1">
                                            <div className="d-flex align-items-center gap-1">
                                                <span className="small fw-semibold">{t("bugRulesTitle", lang)}</span>
                                                {numRequiredBugs > 0 ? (
                                                    <span className="badge bg-primary-subtle text-primary border border-primary-subtle" style={{ fontSize: "0.72rem" }}>
                                                        ★ {numRequiredBugs} {t("bugRuleRequired", lang).replace("★ ", "")}
                                                    </span>
                                                ) : numAllowedBugs > 0 ? (
                                                    <span className="badge bg-warning-subtle text-warning border border-warning-subtle" style={{ fontSize: "0.72rem" }}>
                                                        ○ {numAllowedBugs} {t("bugRuleAllowed", lang).replace("○ ", "")}
                                                    </span>
                                                ) : (
                                                    <span className="badge bg-success-subtle text-success border border-success-subtle" style={{ fontSize: "0.72rem" }}>
                                                        {t("bugRuleStatusPure", lang)}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="d-flex align-items-center gap-2">
                                                <button
                                                    type="button"
                                                    className="btn btn-sm btn-link p-0 text-decoration-none text-muted"
                                                    style={{ fontSize: "0.72rem" }}
                                                    onClick={handleResetDefaultBugs}
                                                    title={t("resetBugRulesDefault", lang)}
                                                >
                                                    {t("resetBugRulesDefault", lang)}
                                                </button>
                                                <button
                                                    type="button"
                                                    className="btn btn-sm btn-link p-0 text-decoration-none text-muted"
                                                    style={{ fontSize: "0.72rem" }}
                                                    onClick={handleResetAllBugs}
                                                    title={t("resetAllBugsForbidden", lang)}
                                                >
                                                    {t("resetAllBugsForbidden", lang)}
                                                </button>
                                            </div>
                                        </div>
                                        <div className="text-muted small mb-2" style={{ fontSize: "0.74rem" }}>
                                            {t("bugRulesDesc", lang)}
                                        </div>
                                        {EXCLUSIVE_REQUIRED_BUG_GROUPS.some(group => group.games.includes(data.gameId)) && (
                                            <div className="text-muted small mb-2" style={{ fontSize: "0.72rem" }}>
                                                {t("bugExclusiveNote", lang)}
                                            </div>
                                        )}

                                        <div className="d-flex flex-column gap-1">
                                            {bugOptions.map(opt => {
                                                const isPanelBug = opt.id === "panel" && getMovePanelOptions(data.gameId, cardsEnabled).length > 0;
                                                const inherited = getBugRule(effectiveBugRules, opt.id);
                                                const currentTol: BugTolerance = isPanelBug
                                                    ? panelTolerance
                                                    : (effectiveBugRules[opt.id] ?? (inherited === "required" ? "allowed_any" : inherited));
                                                const isAllowed = isBugAllowedTolerance(currentTol);
                                                const maxAllowedLevel = getMaxAllowedBugLevel(currentTol);
                                                const levels: number[] = !isPanelBug ? getOptimizerBugLevels(data, cardsEnabled, opt.id) : [];
                                                return (
                                                    <div
                                                        key={opt.id}
                                                        className="d-flex flex-column py-1 px-1 rounded bg-body"
                                                        style={{ fontSize: "0.78rem" }}
                                                    >
                                                        <div className="d-flex align-items-center justify-content-between">
                                                            <div className="d-flex flex-column" style={{ maxWidth: "58%" }}>
                                                                <span className="fw-semibold text-truncate">{opt.name[lang] || opt.name.en}</span>
                                                                <span className="text-muted text-truncate" style={{ fontSize: "0.70rem" }}>
                                                                    {opt.desc[lang] || opt.desc.en}
                                                                </span>
                                                            </div>
                                                            <div className="btn-group btn-group-sm" role="group">
                                                                <button
                                                                    type="button"
                                                                    className={`btn py-0 px-2 ${currentTol === "forbidden" ? "btn-danger text-light" : "btn-outline-secondary"}`}
                                                                    style={{ fontSize: "0.72rem" }}
                                                                    onClick={() => handleSetBugTolerance(opt.id, "forbidden")}
                                                                    title={t("bugRuleForbidden", lang)}
                                                                >
                                                                    {t("bugRuleForbidden", lang)}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className={`btn py-0 px-2 ${isAllowed ? "btn-warning text-dark" : "btn-outline-secondary"}`}
                                                                    style={{ fontSize: "0.72rem" }}
                                                                    onClick={() => handleSetBugTolerance(opt.id, "allowed")}
                                                                    title={t("bugRuleAllowed", lang)}
                                                                >
                                                                    {t("bugRuleAllowed", lang)}
                                                                    {isAllowed && maxAllowedLevel < Infinity ? ` ≤Lv${maxAllowedLevel}` : ""}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className={`btn py-0 px-2 ${currentTol === "required" ? "btn-primary text-light" : "btn-outline-secondary"}`}
                                                                    style={{ fontSize: "0.72rem" }}
                                                                    onClick={() => handleSetBugTolerance(opt.id, "required")}
                                                                    title={t("bugRuleRequired", lang)}
                                                                >
                                                                    {t("bugRuleRequired", lang)}
                                                                </button>
                                                            </div>
                                                        </div>
                                                        {!isPanelBug && isAllowed && levels.length > 1 && (
                                                            <div className="mt-2 pt-2 border-top border-secondary border-opacity-25 d-flex align-items-center justify-content-between flex-wrap gap-1">
                                                                <span className="text-muted" style={{ fontSize: "0.70rem" }}>
                                                                    {t("bugMaxLevelLabel", lang)}:
                                                                </span>
                                                                <div className="btn-group btn-group-sm" role="group">
                                                                    {levels.slice(0, -1).map(lv => {
                                                                        const lvTol = `allowed_lv${lv}` as BugTolerance;
                                                                        const active = currentTol === lvTol;
                                                                        return (
                                                                            <button
                                                                                key={lv}
                                                                                type="button"
                                                                                className={`btn py-0 px-2 ${active ? "btn-warning text-dark fw-bold" : "btn-outline-secondary"}`}
                                                                                style={{ fontSize: "0.70rem" }}
                                                                                onClick={() => handleSetBugTolerance(opt.id, lvTol)}
                                                                                title={getBugLevelDescription(data.gameId, opt.id, lv, lang)}
                                                                            >
                                                                                {`≤ Lv${lv}`}
                                                                            </button>
                                                                        );
                                                                    })}
                                                                    {(() => {
                                                                        const maxLv = levels[levels.length - 1];
                                                                        const active = currentTol === "allowed" || currentTol === "allowed_any";
                                                                        return (
                                                                            <button
                                                                                type="button"
                                                                                className={`btn py-0 px-2 ${active ? "btn-warning text-dark fw-bold" : "btn-outline-secondary"}`}
                                                                                style={{ fontSize: "0.70rem" }}
                                                                                onClick={() => handleSetBugTolerance(opt.id, "allowed")}
                                                                                title={getBugLevelDescription(data.gameId, opt.id, maxLv, lang)}
                                                                            >
                                                                                {`${t("bugLevelUnlimited", lang)} (Lv${maxLv})`}
                                                                            </button>
                                                                        );
                                                                    })()}
                                                                </div>
                                                            </div>
                                                        )}
                                                        {isPanelBug && currentTol !== "forbidden" && (
                                                            <div className="mt-2 p-2 rounded bg-body-tertiary border" style={{ fontSize: "0.75rem" }}>
                                                                <div className="d-flex align-items-center justify-content-between mb-1">
                                                                    <label className="form-label small fw-semibold mb-0" style={{ fontSize: "0.74rem" }}>
                                                                        {t("reqMovePanelTitle", lang)}:
                                                                    </label>
                                                                    {allowedMovePanels.length > 0 && (
                                                                        <button
                                                                            type="button"
                                                                            className="btn btn-sm btn-link p-0 text-decoration-none text-muted"
                                                                            style={{ fontSize: "0.70rem" }}
                                                                            onClick={() => setAllowedMovePanels([])}
                                                                        >
                                                                            {t("clearToAllowAny", lang)}
                                                                        </button>
                                                                    )}
                                                                </div>
                                                                <MultiSelectDropdown
                                                                    options={getMovePanelOptions(data.gameId, cardsEnabled)}
                                                                    selected={allowedMovePanels}
                                                                    onChange={setAllowedMovePanels}
                                                                    lang={lang}
                                                                />
                                                                <div className="text-muted mt-1" style={{ fontSize: "0.68rem" }}>
                                                                    {allowedMovePanels.length === 0
                                                                        ? t("allowedMovePanelsHelperAny", lang)
                                                                        : t("allowedMovePanelsHelperRestricted", lang)}
                                                                </div>
                                                            </div>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        </fieldset>
                        {/* 5. Sticky Action Button */}
                        <div className="sticky-bottom bg-body pt-2 pb-1 border-top mt-2" style={{ zIndex: 2 }}>
                            <button
                                type="button"
                                className="btn btn-primary w-100 py-2 fw-semibold d-flex justify-content-center align-items-center gap-2 shadow-sm"
                                disabled={!isOptimizing && cardsEnabled && (allowedBodies.length === 0 || allowedGauges.length === 0)}
                                onClick={isOptimizing ? handleStop : handleOptimize}
                            >
                                {isOptimizing ? (
                                    <>
                                        <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                                        <span>{t("optStopSearch", lang)}</span>
                                    </>
                                ) : (
                                    <span>{t("autoOptimizeBtn", lang)}</span>
                                )}
                            </button>
                        </div>

                        {isOptimizing ? (
                            <div className="small text-muted mt-2" role="status" aria-live="polite">
                                {t(preview ? "optSearchingBetter" : "optSearchingFeasible", lang)}
                                <div>{t(({ library: "optStageLibrary", feasible: "optStageFeasible", improve: "optStageImprove", local: "optStageLocal", exhaustive: "optStageExhaustive" } as const)[searchActivity?.stage ?? "feasible"], lang)}</div>
                                <div>{t("optElapsed", lang)}: {elapsedSeconds}s · {t("optCandidateChecks", lang)}: {(searchActivity?.candidateChecks ?? 0).toLocaleString()} · {t("optPlacementAttempts", lang)}: {(searchActivity?.placementAttempts ?? 0).toLocaleString()}</div>
                            </div>
                        ) : null}
                        {preview && previewDataRef.current === data ? (
                            <div className="border rounded p-2 mt-2">
                                <div className="fw-semibold small mb-2">{t("optCurrentBest", lang)} · HP: {preview.stats.finalHp}</div>
                                <div className="small text-muted mb-2">
                                    {t("statAttack", lang)}: {preview.stats.attack} · {t("statRapid", lang)}: {preview.stats.rapid} · {t("statCharge", lang)}: {preview.stats.charge}
                                    {" · "}{t("statCustom", lang)}: {preview.stats.custom}
                                </div>
                                <div className="small text-muted mb-2">
                                    {t("reqBodyTitle", lang)}: {BODY_OPTIONS.find(opt => opt.id === (preview.stats.modBody ?? "Normal"))?.name[lang] ?? preview.stats.modBody ?? "Normal"}
                                </div>
                                {preview.stats.modChipRecovery ? (
                                    <div className="small text-muted mb-2">{tAbility("chipRecovery", lang)}: {preview.stats.modChipRecovery} HP</div>
                                ) : null}
                                <div className="d-flex justify-content-center overflow-auto">
                                    <Navicust
                                        key={JSON.stringify([preview.problem.requirements, preview.solution])}
                                        parts={data.parts} colors={data.colors}
                                        requirements={preview.problem.requirements}
                                        gridSettings={makeGridSettings(data, preview.problem)}
                                        cells={placeAll(data.parts, preview.problem.requirements, preview.solution, makeGridSettings(data, preview.problem))}
                                    />
                                </div>
                                <SolutionBugStatus
                                    analysis={preview.analysis}
                                    lang={lang}
                                    gameId={data.gameId}
                                    allowSupportBugGlitch={constraints.allowSupportBugGlitch}
                                />
                                {preview.problem.modCards && preview.problem.modCards.length > 0 ? (
                                    <div className="small text-muted mt-2">
                                        {t("optAddedModCards", lang)}: {preview.problem.modCards.map(id => {
                                            const card = getModCard(id, data.gameId);
                                            return card ? getCardDisplayName(card, lang) : id;
                                        }).join(", ")}
                                    </div>
                                ) : null}
                            </div>
                        ) : null}

                        {/* 6. Status notice */}
                        {statusMessage ? (
                            <div className={`alert alert-${statusMessage.type === "success" ? "success" : "warning"} py-2 px-3 mt-2 mb-0 small`}>
                                <div className="fw-semibold">{statusMessage.text}</div>
                                {statusMessage.cardDetails && statusMessage.cardDetails.length > 0 ? (
                                    <div className="text-muted mt-1" style={{ fontSize: "0.78rem" }}>
                                        {t("optAddedModCards", lang)}: {statusMessage.cardDetails.join(", ")}
                                    </div>
                                ) : null}
                                {statusMessage.details && statusMessage.details.length > 0 ? (
                                    <div className="text-muted mt-1" style={{ fontSize: "0.78rem" }}>
                                        {t("optAddedParts", lang)}: {statusMessage.details.join(", ")}
                                    </div>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                </div>
            </div>
        </div>
    );
}

function PartSelector({
    data,
    problem,
    onChange,
    onReset,
    onNavigateToResults,
}: {
    data: Data;
    problem: Problem;
    onReset: () => void;
    onChange: (problem: Problem, solution?: Solution) => void;
    onNavigateToResults?: () => void;
}) {
    const { lang } = useLang();
    const compatibility = colorCompatibility(data, problem);
    return (
        <>
            {data.styleColorRules ? (
                <div className="mb-2">
                    <label htmlFor="style" className="form-label">{t("style", lang)}</label>
                    <select id="style" className="form-select mb-2"
                        value={problem.style}
                        onChange={event => onChange({ ...problem, style: event.target.value })}>
                        {data.styleColorRules.styles.map(style => (
                            <option key={style.id} value={style.id}>{tBilingual(style.label, lang)}</option>
                        ))}
                    </select>
                    <div className="form-check">
                        <input id="mod-tools" type="checkbox" className="form-check-input"
                            checked={problem.modTools ?? false}
                            onChange={event => onChange({ ...problem, modTools: event.target.checked })} />
                        <label htmlFor="mod-tools" className="form-check-label">
                            {t("modTools", lang)}
                        </label>
                    </div>
                    <div className="small text-muted mt-1">
                        {t("compatibleColors", lang)}: {compatibility.allowedColors.map(c => getColorName(c, lang)).join(", ")}
                    </div>
                    {compatibility.offColorParts.length > 0 ? (
                        compatibility.error ? (
                            <div className="small text-danger mt-1 fw-bold" role="status">
                                {t("incompatibleParts", lang)}: {[...new Set(compatibility.offColorParts.map(req => getPartName(data.partMetas[req.partIndex], lang)))].join(", ")}
                            </div>
                        ) : (
                            <div className="small mt-1" role="status">
                                {t("requiresErrorCode", lang)}: {[...new Set(compatibility.offColorParts.map(req => getPartName(data.partMetas[req.partIndex], lang)))].join(", ")}
                            </div>
                        )
                    ) : null}
                    <div className="small text-muted mt-1">
                        {t("bn3CompressionWarning", lang)}
                    </div>
                </div>
            ) : null}
            <div className="form mb-2">
                <div className="col">
                    <select
                        className="form-select"
                        id="part-select"
                        disabled={data == null}
                        value={""}
                        onChange={(e) => {
                            const partIndex = parseInt(e.target.value, 10);
                            const part = data!.parts[partIndex];

                            onChange({
                                ...problem,
                                requirements: [
                                    {
                                        partIndex,
                                        constraint: {
                                            minBugLevel: 0,
                                            maxBugLevel: Infinity,
                                            compressed: !isEqual(
                                                part.compressedMask,
                                                part.uncompressedMask
                                            )
                                                ? true
                                                : false,
                                            onCommandLine:
                                                part.isSolid &&
                                                !isNonBattleProgram(data.gameId, data.partMetas[partIndex].id)
                                                    ? true
                                                    : null,
                                        },
                                    },
                                    ...problem.requirements,
                                ],
                            });
                        }}
                    >
                        <option value="" disabled>
                            {t("pickPart", lang)}
                        </option>
                        {data != null
                            ? data.partMetas.map((part, i) => {
                                  const incompatible = !isPartCompatible(data, problem, i);
                                  return (
                                      <option value={i} key={i}>
                                          {getPartName(part, lang)}
                                          {incompatible
                                              ? t("incompatibleDropdownSuffix", lang)
                                              : ""}
                                      </option>
                                  );
                              })
                            : null}
                    </select>
                </div>
            </div>

            <div className="flex-grow-1 mb-2">
                <ol className="list-group">
                    {problem.requirements.map((requirement, i) => {
                        const partMeta = data!.partMetas[requirement.partIndex];
                        const incompatible = !isPartCompatible(data, problem, requirement.partIndex);

                        return (
                            <li
                                className={`list-group-item ${
                                    incompatible
                                        ? compatibility.error
                                            ? "list-group-item-danger border-danger"
                                            : "list-group-item-warning border-warning"
                                        : ""
                                }`}
                                key={i}
                            >
                                <div className="mb-2 d-flex align-items-center">
                                    <div className="flex-grow-1">
                                        {i + 1}. {getPartName(partMeta, lang)}
                                        {incompatible && (
                                            compatibility.error ? (
                                                <span
                                                    className="badge bg-danger ms-2"
                                                    title={t("incompatibleBadgeTitle", lang)}
                                                >
                                                    {t("incompatibleWithStyle", lang)}
                                                </span>
                                            ) : (
                                                <span
                                                    className="badge bg-warning text-dark ms-2"
                                                    title={t("requiresErrorCodeBadgeTitle", lang)}
                                                >
                                                    {t("requiresErrorCodeBadge", lang)}
                                                </span>
                                            )
                                        )}
                                    </div>
                                    <button
                                        type="button"
                                        className="btn btn-close btn-sm align-self-end"
                                        onClick={((i: number) => {
                                            onChange({
                                                ...problem,
                                                requirements:
                                                    problem.requirements.filter(
                                                        (_, j) => i != j
                                                    ),
                                            });
                                        }).bind(null, i)}
                                    />
                                </div>
                                <div className="row g-2">
                                    <div className="col-xl">
                                        <ConstraintDropdown
                                            value={
                                                requirement.constraint
                                                    .onCommandLine
                                            }
                                            title={t("onCommandLine", lang)}
                                            onChange={((
                                                i: number,
                                                v: boolean | null
                                            ) => {
                                                onChange({
                                                    ...problem,
                                                    requirements:
                                                        problem.requirements.map(
                                                            (r, j) =>
                                                                i == j
                                                                    ? {
                                                                          ...r,
                                                                          constraint:
                                                                              {
                                                                                  ...r.constraint,
                                                                                  onCommandLine:
                                                                                      v,
                                                                              },
                                                                      }
                                                                    : r
                                                        ),
                                                });
                                            }).bind(null, i)}
                                        />
                                    </div>
                                    <div className="col-xl">
                                        <div className="input-group">
                                            <div className="form-floating">
                                                <input
                                                    type="number"
                                                    value={
                                                        requirement.constraint
                                                            .minBugLevel
                                                    }
                                                    className="form-control"
                                                    onChange={((
                                                        i: number,
                                                        e: ChangeEvent<HTMLInputElement>
                                                    ) => {
                                                        onChange({
                                                            ...problem,
                                                            requirements:
                                                                problem.requirements.map(
                                                                    (r, j) => {
                                                                        if (
                                                                            i !=
                                                                            j
                                                                        ) {
                                                                            return r;
                                                                        }
                                                                        let v =
                                                                            e
                                                                                .target
                                                                                .value !=
                                                                            ""
                                                                                ? parseInt(
                                                                                      e
                                                                                          .target
                                                                                          .value,
                                                                                      10
                                                                                  )
                                                                                : 0;
                                                                        if (
                                                                            v <
                                                                            0
                                                                        ) {
                                                                            v = 0;
                                                                        }
                                                                        return {
                                                                            ...r,
                                                                            constraint:
                                                                                {
                                                                                    ...r.constraint,
                                                                                    minBugLevel:
                                                                                        v,
                                                                                    maxBugLevel:
                                                                                        Math.max(
                                                                                            r
                                                                                                .constraint
                                                                                                .maxBugLevel,
                                                                                            v
                                                                                        ),
                                                                                },
                                                                        };
                                                                    }
                                                                ),
                                                        });
                                                    }).bind(null, i)}
                                                />
                                                <label>
                                                    {t("minBugs", lang)}
                                                </label>
                                            </div>
                                            <div className="form-floating">
                                                <input
                                                    type="number"
                                                    value={
                                                        requirement.constraint
                                                            .maxBugLevel
                                                    }
                                                    className="form-control"
                                                    onChange={((
                                                        i: number,
                                                        e: ChangeEvent<HTMLInputElement>
                                                    ) => {
                                                        onChange({
                                                            ...problem,
                                                            requirements:
                                                                problem.requirements.map(
                                                                    (r, j) => {
                                                                        if (
                                                                            i !=
                                                                            j
                                                                        ) {
                                                                            return r;
                                                                        }

                                                                        let v =
                                                                            e
                                                                                .target
                                                                                .value !=
                                                                            ""
                                                                                ? parseInt(
                                                                                      e
                                                                                          .target
                                                                                          .value,
                                                                                      10
                                                                                  )
                                                                                : Infinity;
                                                                        if (
                                                                            v <
                                                                            0
                                                                        ) {
                                                                            v =
                                                                                Infinity;
                                                                        }

                                                                        return {
                                                                            ...r,
                                                                            constraint:
                                                                                {
                                                                                    ...r.constraint,
                                                                                    minBugLevel:
                                                                                        Math.min(
                                                                                            v,
                                                                                            r
                                                                                                .constraint
                                                                                                .minBugLevel
                                                                                        ),
                                                                                    maxBugLevel:
                                                                                        v,
                                                                                },
                                                                        };
                                                                    }
                                                                ),
                                                        });
                                                    }).bind(null, i)}
                                                />
                                                <label>
                                                    {t("maxBugs", lang)}
                                                </label>
                                            </div>
                                        </div>
                                    </div>
                                    <div className="col-xl">
                                        <ConstraintDropdown
                                            value={
                                                requirement.constraint
                                                    .compressed
                                            }
                                            title={t("compress", lang)}
                                            disabled={isEqual(
                                                partMeta.compressedMask,
                                                partMeta.uncompressedMask
                                            )}
                                            onChange={((
                                                i: number,
                                                v: boolean | null
                                            ) => {
                                                onChange({
                                                    ...problem,
                                                    requirements:
                                                        problem.requirements.map(
                                                            (r, j) =>
                                                                i == j
                                                                    ? {
                                                                          ...r,
                                                                          constraint:
                                                                              {
                                                                                  ...r.constraint,
                                                                                  compressed:
                                                                                      v,
                                                                              },
                                                                      }
                                                                    : r
                                                        ),
                                                });
                                            }).bind(null, i)}
                                        />
                                    </div>
                                </div>
                            </li>
                        );
                    })}
                </ol>
            </div>

            <div className="accordion mb-2" id="extra-settings">
                <div className="accordion-item">
                    <h2 className="accordion-header" id="extra-settings-header">
                        <button
                            className="accordion-button collapsed py-2"
                            type="button"
                            data-bs-toggle="collapse"
                            data-bs-target="#extra-settings-body"
                            aria-expanded="false"
                            aria-controls="extra-settings-body"
                        >
                            <span className="me-2">⚙️</span>
                            <span className="fw-semibold me-2">{t("extraSettings", lang)}</span>
                        </button>
                    </h2>
                    <div
                        id="extra-settings-body"
                        className="accordion-collapse collapse"
                        aria-labelledby="extra-settings-header"
                        data-bs-parent="#extra-settings"
                    >
                        <div className="accordion-body p-2">
                            <div className="row mb-2">
                                <label
                                    htmlFor="expansion-memories"
                                    className="col-sm-4 col-form-label"
                                >
                                    {t("expansionMemory", lang)}
                                </label>
                                <div className="col-sm-8">
                                    <select
                                        className="form-select form-select-small"
                                        id="expansion-memories"
                                        value={problem.expansionMemories}
                                        onChange={(e) => {
                                            onChange({
                                                ...problem,
                                                expansionMemories: parseInt(
                                                    e.target.value,
                                                    10
                                                ),
                                            });
                                        }}
                                    >
                                        {data.gridOptions.map((option, i) => (
                                            <option value={i} key={i}>{option.label}</option>
                                        ))}
                                    </select>
                                </div>
                            </div>

                            <div className="row mb-2">
                                <label
                                    htmlFor="base-hp"
                                    className="col-sm-4 col-form-label"
                                >
                                    {t("baseHp", lang)}
                                </label>
                                <div className="col-sm-8">
                                    <div className="input-group input-group-sm">
                                        <input
                                            type="number"
                                            className="form-control"
                                            id="base-hp"
                                            min="1"
                                            max="9999"
                                            step="20"
                                            value={problem.baseHp ?? 1000}
                                            onChange={(e) => {
                                                const v = parseInt(e.target.value, 10);
                                                onChange({
                                                    ...problem,
                                                    baseHp: isNaN(v) ? 1000 : Math.max(1, v),
                                                });
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className="btn btn-outline-secondary"
                                            onClick={() => onChange({ ...problem, baseHp: 1000 })}
                                            title={t("resetBaseHp", lang)}
                                        >
                                            1000
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-outline-secondary"
                                            onClick={() => onChange({ ...problem, baseHp: 100 })}
                                            title="100 HP"
                                        >
                                            100
                                        </button>
                                    </div>
                                    <div className="form-text small text-muted" style={{ fontSize: "0.75rem" }}>
                                        {t("baseHpHelp", lang)}
                                    </div>
                                </div>
                            </div>

                            <div className="mb-2">
                                {data.colors.map((color, i) => {
                                    if (i == 0) {
                                        return null;
                                    }

                                    return (
                                        <div
                                            className="form-check form-check-inline"
                                            key={i}
                                        >
                                            <input
                                                type="checkbox"
                                                className="form-check-input"
                                                id={`spinnable-${color}`}
                                                onChange={((
                                                    i: number,
                                                    e: ChangeEvent<HTMLInputElement>
                                                ) => {
                                                    onChange({
                                                        ...problem,
                                                        spinnableColors:
                                                            problem.spinnableColors.map(
                                                                (v, j) =>
                                                                    i == j
                                                                        ? e
                                                                              .target
                                                                              .checked
                                                                        : v
                                                            ),
                                                    });
                                                }).bind(null, i)}
                                                checked={
                                                    problem.spinnableColors[i]
                                                }
                                            />
                                            <label
                                                htmlFor={`spinnable-${color}`}
                                                className="form-check-label px-2 rounded"
                                                style={{
                                                    backgroundColor:
                                                        COLORS[
                                                            color as keyof typeof COLORS
                                                        ].solid,
                                                    color: ["white", "yellow", "pink", "green"].includes(color)
                                                        ? "#000"
                                                        : "#fff",
                                                }}
                                            >
                                                {lang === "ja"
                                                    ? `${t("spin", lang)}${COLORS[color as keyof typeof COLORS].nameJa}`
                                                    : lang === "zh"
                                                    ? `${COLORS[color as keyof typeof COLORS].nameZh}${t("spin", lang)}`
                                                    : `${t("spin", lang)} ${COLORS[color as keyof typeof COLORS].name}`}
                                            </label>
                                        </div>
                                    ); // TODO: Spinnables
                                })}
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {data.gameId === "bn4" || data.gameId === "bn5" || data.gameId === "bn6" ? (
                <ModCardManager problem={problem} onChange={onChange} lang={lang} data={data} />
            ) : null}

            <AutoOptimizerPanel
                data={data}
                problem={problem}
                onChange={onChange}
                lang={lang}
                onNavigateToResults={onNavigateToResults}
            />

            <BuildStatsView data={data} problem={problem} />

            <div className="row">
                <div className="col d-flex justify-content-end">
                    <button
                        type="reset"
                        id="reset"
                        className="btn btn-danger"
                        onClick={onReset}
                    >
                        <span>{t("reset", lang)}</span>
                    </button>
                </div>
            </div>

            {onNavigateToResults ? (
                <div className="d-lg-none mt-3">
                    <button
                        type="button"
                        className="btn btn-primary w-100 py-2 fw-semibold"
                        onClick={onNavigateToResults}
                    >
                        {t("viewSolutions", lang)} ➔
                    </button>
                </div>
            ) : null}
        </>
    );
}

const CELL_SIZE = 96;

const BG_FILL_COLOR = "#202020";
const BORDER_STROKE_COLOR = "#000000";

function drawGridNumbers(
    ctx: CanvasRenderingContext2D,
    cells: (number | null)[],
    gridSettings: GridSettings
) {
    const borderWidth = CELL_SIZE / 12;

    ctx.font = `${borderWidth * 5}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (let y = 0; y < gridSettings.height; ++y) {
        for (let x = 0; x < gridSettings.width; ++x) {
            const cell = cells[y * gridSettings.width + x];
            if (cell == null) {
                continue;
            }

            const px = x * CELL_SIZE + borderWidth / 2;
            const py = y * CELL_SIZE + borderWidth / 2;

            ctx.fillStyle = BORDER_STROKE_COLOR;
            ctx.fillText(
                (cell + 1).toString(),
                px + CELL_SIZE / 2,
                py + CELL_SIZE / 2
            );
        }
    }
}

function drawGridView(
    ctx: CanvasRenderingContext2D,
    parts: Part[],
    colors: string[],
    requirements: Requirement[],
    cells: (number | null)[],
    gridSettings: GridSettings
) {
    const borderWidth = CELL_SIZE / 12;

    ctx.lineWidth = borderWidth;

    // First pass: draw background.
    ctx.strokeStyle = BORDER_STROKE_COLOR;
    ctx.fillStyle = BG_FILL_COLOR;
    for (let y = 0; y < gridSettings.height; ++y) {
        for (let x = 0; x < gridSettings.width; ++x) {
            const px = x * CELL_SIZE + borderWidth / 2;
            const py = y * CELL_SIZE + borderWidth / 2;

            if (
                gridSettings.hasOob &&
                ((x == 0 && y == 0) ||
                    (x == 0 && y == gridSettings.height - 1) ||
                    (x == gridSettings.width - 1 && y == 0) ||
                    (x == gridSettings.width - 1 &&
                        y == gridSettings.height - 1))
            ) {
                continue;
            }

            ctx.fillRect(px, py, CELL_SIZE, CELL_SIZE);

            // top
            ctx.strokeRect(px, py, CELL_SIZE, 1);

            // bottom
            ctx.strokeRect(px, py + CELL_SIZE, CELL_SIZE, 1);

            // left
            ctx.strokeRect(px, py, 1, CELL_SIZE);

            // right
            ctx.strokeRect(px + CELL_SIZE, py, 1, CELL_SIZE);
        }
    }

    // Second pass: draw squares.
    for (let y = 0; y < gridSettings.height; ++y) {
        for (let x = 0; x < gridSettings.width; ++x) {
            const cell = cells[y * gridSettings.width + x];
            if (cell == null) {
                continue;
            }

            const requirement = requirements[cell];
            const part = parts[requirement.partIndex];
            const color = COLORS[colors[part.color] as keyof typeof COLORS];

            const px = x * CELL_SIZE + borderWidth / 2;
            const py = y * CELL_SIZE + borderWidth / 2;

            ctx.fillStyle = color.solid;
            ctx.strokeStyle = color.plus;

            ctx.fillRect(px, py, CELL_SIZE, CELL_SIZE);

            ctx.strokeRect(px, py, CELL_SIZE, 1);
            ctx.strokeRect(px, py + CELL_SIZE, CELL_SIZE, 1);
            ctx.strokeRect(px, py, 1, CELL_SIZE);
            ctx.strokeRect(px + CELL_SIZE, py, 1, CELL_SIZE);
            if (!part.isSolid) {
                ctx.strokeRect(px, py + CELL_SIZE / 2, CELL_SIZE, 1);
                ctx.strokeRect(px + CELL_SIZE / 2, py, 1, CELL_SIZE);
            }
        }
    }

    // Third pass: draw borders.
    ctx.strokeStyle = BORDER_STROKE_COLOR;

    for (let y = 0; y < gridSettings.height; ++y) {
        for (let x = 0; x < gridSettings.width; ++x) {
            const cell = cells[y * gridSettings.width + x];
            if (cell == null) {
                continue;
            }

            const px = x * CELL_SIZE + borderWidth / 2;
            const py = y * CELL_SIZE + borderWidth / 2;

            // top
            if (y == 0 || cells[(y - 1) * gridSettings.width + x] != cell) {
                ctx.strokeRect(px, py, CELL_SIZE, 1);
            }

            // bottom
            if (
                y == gridSettings.height - 1 ||
                cells[(y + 1) * gridSettings.width + x] != cell
            ) {
                ctx.strokeRect(px, py + CELL_SIZE, CELL_SIZE, 1);
            }

            // left
            if (x == 0 || cells[y * gridSettings.width + (x - 1)] != cell) {
                ctx.strokeRect(px, py, 1, CELL_SIZE);
            }

            // right
            if (
                x == gridSettings.width - 1 ||
                cells[y * gridSettings.width + (x + 1)] != cell
            ) {
                ctx.strokeRect(px + CELL_SIZE, py, 1, CELL_SIZE);
            }
        }
    }

    // Fourth pass: draw command line.
    const commandLinePy =
        gridSettings.commandLineRow * CELL_SIZE + borderWidth / 2;
    ctx.strokeRect(
        0,
        commandLinePy + (CELL_SIZE * 1.0) / 4.0,
        gridSettings.width * CELL_SIZE + borderWidth,
        1
    );
    ctx.strokeRect(
        0,
        commandLinePy + (CELL_SIZE * 3.0) / 4.0,
        gridSettings.width * CELL_SIZE + borderWidth,
        1
    );

    // Fifth pass: draw out of bounds overlay.
    if (gridSettings.hasOob) {
        ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
        ctx.beginPath();
        ctx.rect(
            CELL_SIZE,
            0,
            (gridSettings.width - 2) * CELL_SIZE + borderWidth,
            CELL_SIZE + borderWidth * 2 - borderWidth
        );
        ctx.rect(
            CELL_SIZE,
            gridSettings.height * CELL_SIZE - CELL_SIZE,
            (gridSettings.width - 2) * CELL_SIZE + borderWidth,
            CELL_SIZE + borderWidth * 2 - borderWidth
        );
        ctx.rect(
            gridSettings.width * CELL_SIZE - CELL_SIZE,
            CELL_SIZE,
            CELL_SIZE + borderWidth * 2 - borderWidth,
            (gridSettings.height - 2) * CELL_SIZE + borderWidth
        );
        ctx.rect(
            0,
            CELL_SIZE,
            CELL_SIZE + borderWidth * 2 - borderWidth,
            (gridSettings.height - 2) * CELL_SIZE + borderWidth
        );
        ctx.closePath();
        ctx.fill();
    }
}

function Navicust({
    parts,
    colors,
    requirements,
    cells,
    gridSettings,
}: {
    parts: Part[];
    colors: string[];
    requirements: Requirement[];
    cells: (number | null)[];
    gridSettings: GridSettings;
}) {
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
    const numbersCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
    React.useEffect(() => {
        drawGridView(
            canvasRef.current!.getContext("2d")!,
            parts,
            colors,
            requirements,
            cells,
            gridSettings
        );
        drawGridNumbers(
            numbersCanvasRef.current!.getContext("2d")!,
            cells,
            gridSettings
        );
    }, []);

    const borderWidth = CELL_SIZE / 12;

    const width = gridSettings.width * CELL_SIZE + borderWidth;
    const height = gridSettings.height * CELL_SIZE + borderWidth;

    return (
        <div
            style={{
                display: "flex",
                justifyContent: "center",
                width: "100%",
                overflow: "hidden",
            }}
        >
            <div
                style={{
                    position: "relative",
                    width: "100%",
                    maxWidth: width / 2,
                    aspectRatio: `${width} / ${height}`,
                }}
            >
                <canvas
                    ref={canvasRef}
                    width={width}
                    height={height}
                    style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        width: "100%",
                        height: "100%",
                        display: "block",
                    }}
                />
                <canvas
                    ref={numbersCanvasRef}
                    width={width}
                    height={height}
                    style={{
                        pointerEvents: "none",
                        position: "absolute",
                        top: 0,
                        left: 0,
                        width: "100%",
                        height: "100%",
                        display: "block",
                    }}
                />
            </div>
        </div>
    );
}

const NavicustPlaceholder = React.forwardRef(
    (
        { gridSettings }: { gridSettings: GridSettings },
        ref: React.Ref<HTMLDivElement>
    ) => {
        const borderWidth = CELL_SIZE / 12;
        const width = gridSettings.width * CELL_SIZE + borderWidth;
        const height = gridSettings.height * CELL_SIZE + borderWidth;

        return (
            <div
                ref={ref}
                className="d-flex justify-content-center align-items-center"
                style={{
                    width: "100%",
                    maxWidth: width / 2,
                    aspectRatio: `${width} / ${height}`,
                    margin: "0 auto",
                }}
            >
                <div className="spinner-border" />
            </div>
        );
    }
);

function Results({
    problem,
    data,
    onNavigateToSetup,
    onExportSolution,
    onSolutionFound,
    initialSolution,
}: {
    problem: Problem;
    data: Data;
    onNavigateToSetup?: () => void;
    onExportSolution?: (solution: Solution, index: number, format: ExportFormat) => void;
    onSolutionFound?: (solution: Solution) => void;
    initialSolution?: Solution;
}) {
    const { lang } = useLang();
    const gs = makeGridSettings(data, problem);

    const [pending, setPending] = React.useState(false);
    const [done, setDone] = React.useState(false);
    const [solutions, setSolutions] = React.useState<Solution[]>(initialSolution ? [initialSolution] : []);
    const solverRef = React.useRef<AsyncSolver | null>(null);

    const { ref, inView } = useInView({});

    const initialCells = React.useMemo(
        () => initialSolution ? placeAll(data.parts, problem.requirements, initialSolution, gs) : null,
        [data.parts, problem.requirements, initialSolution, gs]
    );

    React.useEffect(() => {
        if (problem.requirements.length == 0) {
            setDone(true);
            return;
        }

        const solver = new AsyncSolver(
            data.parts,
            problem.requirements,
            gs,
            problem.spinnableColors,
            {
                data,
                bugPolicy: problem.bugPolicy,
                constraints: problem.constraints,
                modCards: problem.modCards,
                baseHp: problem.baseHp,
            }
        );

        solverRef.current = solver;

        return () => {
            solver.terminate();
        };
    }, [problem, data, setSolutions, setDone]);

    React.useEffect(() => {
        (async () => {
            if (solverRef.current == null || done || pending || !inView) {
                return;
            }
            setPending(true);
            let { done: nextDone, value } = await solverRef.current.next();
            while (
                !nextDone &&
                initialCells &&
                isEqual(placeAll(data.parts, problem.requirements, value, gs), initialCells)
            ) {
                ({ done: nextDone, value } = await solverRef.current.next());
            }
            if (nextDone) {
                setDone(true);
            } else {
                setSolutions(previous => [...previous, value]);
            }
            setPending(false);
        })();
    }, [inView, done, pending, setDone, setSolutions, initialCells, data.parts, problem.requirements, gs]);

    const firstSolution = solutions[0];
    React.useEffect(() => {
        if (firstSolution) onSolutionFound?.(firstSolution);
    }, [firstSolution, onSolutionFound]);

    return (
        <div>
            {onNavigateToSetup ? (
                <div className="d-lg-none mb-3">
                    <button
                        type="button"
                        className="btn btn-outline-secondary btn-sm"
                        onClick={onNavigateToSetup}
                    >
                        ← {t("backToSetup", lang)}
                    </button>
                </div>
            ) : null}

            <div
                style={{
                    display: "grid",
                    gridTemplateColumns:
                        "repeat(auto-fit, minmax(min(100%, 360px), 1fr))",
                    gap: "1.25rem",
                }}
            >
                {solutions.length > 0 ? (
                    solutions.map((solution, i) => {
                        const cells = placeAll(
                            data.parts,
                            problem.requirements,
                            solution as Solution,
                            gs
                        );
                        const analysis = analyzeSolutionBugs(
                            data.gameId,
                            data.partMetas,
                            problem.requirements,
                            cells,
                            gs,
                            lang,
                            problem.modCards
                        );

                        return (
                            <div
                                className="card shadow-sm p-3 bg-body-tertiary"
                                style={{ overflow: "hidden" }}
                                key={i}
                            >
                                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                                    <div className="d-flex align-items-center gap-2">
                                        <span className="fw-bold small text-muted text-uppercase">
                                            {t("solution", lang)} #{i + 1}
                                        </span>
                                        <SolutionBugStatus
                                            analysis={analysis}
                                            lang={lang}
                                            gameId={data.gameId}
                                            allowSupportBugGlitch={problem.constraints?.allowSupportBugGlitch}
                                        />
                                    </div>
                                    {onExportSolution && (
                                        <div className="btn-group btn-group-sm">
                                            {(["sav", "saitotactic"] as const).map(format => {
                                                const label = t(format === "sav" ? "exportSav" : "exportSaito", lang);
                                                return (
                                                    <button
                                                        key={format}
                                                        type="button"
                                                        className="btn btn-outline-success py-0 px-2 fw-semibold"
                                                        onClick={() => onExportSolution(solution, i, format)}
                                                        title={label}
                                                        aria-label={label}
                                                    >
                                                        {format === "sav" ? "💾 .sav" : ".saitotactic"}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                                <div style={{ display: "flex", justifyContent: "center" }}>
                                    <Navicust
                                        parts={data.parts}
                                        colors={data.colors}
                                        requirements={problem.requirements}
                                        gridSettings={gs}
                                        cells={cells}
                                    />
                                </div>
                                <BuildStatsView data={data} problem={problem} solution={solution} />
                                <SolutionBugDetails
                                    analysis={analysis}
                                    lang={lang}
                                    gameId={data.gameId}
                                    allowSupportBugGlitch={problem.constraints?.allowSupportBugGlitch}
                                />
                            </div>
                        );
                    })
                ) : done ? (
                    problem.requirements.length > 0 ? (
                        <div key="no-results" className="alert alert-danger">
                            {t("noSolutions", lang)}
                        </div>
                    ) : (
                        <div key="no-requirements" className="alert alert-info">
                            {t("selectPartsToSolve", lang)}
                        </div>
                    )
                ) : null}
                {done ? null : <NavicustPlaceholder ref={ref} gridSettings={gs} />}
            </div>
        </div>
    );
}

function MobileNav({
    tab,
    setTab,
    hasError,
}: {
    tab: "setup" | "results";
    setTab: (tab: "setup" | "results") => void;
    hasError?: boolean;
}) {
    const { lang } = useLang();
    return (
        <div className="d-lg-none mb-2">
            <ul className="nav nav-pills nav-fill bg-body-tertiary p-1 rounded border">
                <li className="nav-item">
                    <button
                        type="button"
                        className={`nav-link py-1 ${tab === "setup" ? "active" : ""}`}
                        onClick={() => setTab("setup")}
                    >
                        ⚙️ {t("tabSetup", lang)}
                    </button>
                </li>
                <li className="nav-item">
                    <button
                        type="button"
                        className={`nav-link py-1 ${tab === "results" ? "active" : ""}`}
                        onClick={() => setTab("results")}
                    >
                        🧩 {t("tabSolutions", lang)}
                        {hasError ? (
                            <span className="badge bg-danger ms-1">!</span>
                        ) : null}
                    </button>
                </li>
            </ul>
        </div>
    );
}

const DEFAULT_SIDEBAR_WIDTH = 40;
const MIN_SIDEBAR_WIDTH_PX = 300;
const MIN_MAIN_WIDTH_PX = 420;

function getInitialSidebarWidth(): number {
    try {
        const saved = localStorage.getItem("fullcust_sidebar_width");
        if (saved) {
            const val = parseFloat(saved);
            if (!isNaN(val) && val >= 15 && val <= 85) return val;
        }
    } catch (e) {}
    return DEFAULT_SIDEBAR_WIDTH;
}

function App() {
    const [theme, setTheme] = React.useState<Theme>(getInitialTheme);
    const toggleTheme = React.useCallback(() => {
        setTheme(prev => {
            const next = prev === "dark" ? "light" : "dark";
            applyTheme(next);
            return next;
        });
    }, []);

    const [sidebarWidth, setSidebarWidth] = React.useState<number>(getInitialSidebarWidth);
    const [isDraggingSplitter, setIsDraggingSplitter] = React.useState(false);

    React.useEffect(() => {
        document.documentElement.style.setProperty("--sidebar-width", `${sidebarWidth}%`);
    }, [sidebarWidth]);

    const resetSidebarWidth = React.useCallback(() => {
        setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
        try {
            localStorage.setItem("fullcust_sidebar_width", DEFAULT_SIDEBAR_WIDTH.toString());
            document.documentElement.style.setProperty("--sidebar-width", `${DEFAULT_SIDEBAR_WIDTH}%`);
        } catch (e) {}
    }, []);

    const handleDrag = React.useCallback((clientX: number) => {
        const windowWidth = window.innerWidth;
        if (windowWidth < 992) return;

        const minPct = Math.max(15, (MIN_SIDEBAR_WIDTH_PX / windowWidth) * 100);
        const maxPct = Math.min(85, ((windowWidth - MIN_MAIN_WIDTH_PX) / windowWidth) * 100);

        const rawPct = (clientX / windowWidth) * 100;
        const clampedPct = Math.max(minPct, Math.min(maxPct, rawPct));

        setSidebarWidth(clampedPct);
        document.documentElement.style.setProperty("--sidebar-width", `${clampedPct}%`);
    }, []);

    const startResizing = React.useCallback((e: React.MouseEvent) => {
        e.preventDefault();
        setIsDraggingSplitter(true);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";

        const onMouseMove = (moveEvent: MouseEvent) => {
            handleDrag(moveEvent.clientX);
        };

        const onMouseUp = () => {
            setIsDraggingSplitter(false);
            document.body.style.cursor = "";
            document.body.style.userSelect = "";
            window.removeEventListener("mousemove", onMouseMove);
            window.removeEventListener("mouseup", onMouseUp);

            setSidebarWidth(current => {
                try {
                    localStorage.setItem("fullcust_sidebar_width", current.toFixed(2));
                } catch (err) {}
                return current;
            });
        };

        window.addEventListener("mousemove", onMouseMove);
        window.addEventListener("mouseup", onMouseUp);
    }, [handleDrag]);

    const startTouchResizing = React.useCallback((e: React.TouchEvent) => {
        if (e.touches.length !== 1) return;
        setIsDraggingSplitter(true);

        const onTouchMove = (moveEvent: TouchEvent) => {
            if (moveEvent.touches.length === 1) {
                handleDrag(moveEvent.touches[0].clientX);
            }
        };

        const onTouchEnd = () => {
            setIsDraggingSplitter(false);
            window.removeEventListener("touchmove", onTouchMove);
            window.removeEventListener("touchend", onTouchEnd);

            setSidebarWidth(current => {
                try {
                    localStorage.setItem("fullcust_sidebar_width", current.toFixed(2));
                } catch (err) {}
                return current;
            });
        };

        window.addEventListener("touchmove", onTouchMove);
        window.addEventListener("touchend", onTouchEnd);
    }, [handleDrag]);

    const [lang, setLangState] = React.useState<Lang>(getInitialLang);
    const [mobileTab, setMobileTab] = React.useState<"setup" | "results">("setup");
    const setLang = React.useCallback((newLang: Lang) => {
        setLangState(newLang);
        setPersistedLang(newLang);
    }, []);

    const [data, setData] = React.useState<Data | null>(null);
    const [problem, setProblem] = React.useState<Problem | null>(null);
    const [error, setError] = React.useState<string | null>(null);

    const [isBuildLibraryOpen, setIsBuildLibraryOpen] = React.useState(false);
    const [exportTarget, setExportTarget] = React.useState<{ solution: Solution; index: number; format: ExportFormat } | null>(null);
    const [optimizedLayout, setOptimizedLayout] = React.useState<{ problem: Problem; solution: Solution } | null>(null);
    const [saitoSource, setSaitoSource] = React.useState<SaitoTactic>();
    const [latestSolution, setLatestSolution] = React.useState<Solution | undefined>(undefined);

    React.useEffect(() => {
        let cancelled = false;
        if (!gameDefinition) {
            setError(`Unknown game: ${game}`);
            return;
        }
        loadGame(gameDefinition).then(loaded => {
            if (!cancelled) setData(loaded);
        }).catch(reason => {
            if (!cancelled) {
                console.error(reason);
                setError("Unable to load game data. Please reload the page.・データを読み込めません。再読み込みしてください。・无法加载游戏数据，请刷新页面。");
            }
        });
        return () => { cancelled = true; };
    }, []);

    const loadProblem = React.useCallback((next: Problem, source?: SaitoTactic, solution?: Solution, targetData?: Data) => {
        if (targetData && targetData !== data) {
            window.history.pushState({ saitoSource: source }, "", `?game=${targetData.gameId}#${toHashString(next, targetData)}`);
            setData(targetData);
        }
        setExportTarget(null);
        setSaitoSource(source);
        setOptimizedLayout(solution ? { problem: next, solution } : null);
        setLatestSolution(solution);
        setProblem(next);
        setError(null);
    }, [data]);

    React.useEffect(() => {
        if (!data) return;
        const onHashChange = () => {
            try {
                const requestedGame = new URLSearchParams(location.search).get("game") || defaultGameId;
                if (requestedGame !== data.gameId) {
                    window.location.reload();
                    return;
                }
                const restored = problemFromHash(window.location.hash, data);
                if (window.history.state?.saitoSource) {
                    const source = parseSaitoTactic(window.history.state.saitoSource);
                    const imported = readSaitoTactic(source, data);
                    const sameLayout = toHashString(restored, data) === toHashString(imported.problem, data);
                    loadProblem(restored, source, sameLayout ? imported.solution : undefined);
                } else {
                    loadProblem(restored);
                }
            } catch (reason) {
                console.error(reason);
                setProblem(null);
                setSaitoSource(undefined);
                setError("This shared layout is invalid or unavailable for this game.・共有データが無効、またはこのゲームに対応していません。・此分享配置无效或不适用于当前游戏。");
            }
        };
        const loadBuildId = new URLSearchParams(location.search).get("loadBuild");
        const saved = loadBuildId && getSavedBuilds().find(b => b.id === loadBuildId && b.gameId === data.gameId);
        if (saved) {
            const url = new URL(window.location.href);
            url.searchParams.delete("loadBuild");
            window.history.replaceState({}, "", url);
            try {
                const loaded = buildDataToProblem(saved, data);
                const source = saved.saitoSource && parseSaitoTactic(saved.saitoSource);
                loadProblem(loaded.problem, source, source && loaded.solution);
            } catch (e) {
                console.error("Failed to load build from param:", e);
                onHashChange();
            }
        } else {
            onHashChange();
        }
        // A cross-game traversal changes the query string and may skip hashchange.
        window.addEventListener("popstate", onHashChange);
        window.addEventListener("hashchange", onHashChange);
        return () => {
            window.removeEventListener("popstate", onHashChange);
            window.removeEventListener("hashchange", onHashChange);
        };
    }, [data, loadProblem]);

    React.useEffect(() => {
        if (!data || !problem) return;
        // Keep folders private to the history entry. Shared hashes contain only the puzzle.
        const url = new URL(window.location.href);
        if ((url.searchParams.get("game") || defaultGameId) !== data.gameId) return;
        url.hash = toHashString(problem, data);
        if (url.href !== window.location.href) {
            window.history.pushState({ saitoSource }, "", url);
        } else {
            window.history.replaceState({ saitoSource }, "", url);
        }
    }, [data, problem, saitoSource]);

    const compatibility = data && problem ? colorCompatibility(data, problem) : null;
    const deck = data && problem?.modCards?.length ? computeDeckStats(problem.modCards, data.gameId) : null;
    const compatibilityError = compatibility?.error ?? (deck?.hasDuplicateCard
        ? t("duplicateModCard", lang)
        : deck?.isOverCapacity ? t(data?.gameId === "bn4" ? "bn4SlotLimit" : "capacityExceeded", lang) : null);

    return (
        <LangContext.Provider value={{ lang, setLang }}>
            <div style={{ "--sidebar-width": `${sidebarWidth}%` } as React.CSSProperties}>
                <div
                    className={`sidebar-panel d-flex flex-column p-2 ${
                        mobileTab === "setup" ? "" : "d-none d-lg-flex"
                    }`}
                >
                    <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
                        <h1 className="h4 mb-0">
                            fullcust{" "}
                            <small className="text-muted">
                                {t("titleSub", lang)}
                            </small>
                        </h1>
                        <div className="d-flex align-items-center gap-2">
                            <button
                                type="button"
                                className="btn btn-outline-primary btn-sm d-flex align-items-center gap-1"
                                onClick={() => setIsBuildLibraryOpen(true)}
                                title={t("buildLibrary", lang)}
                            >
                                <span>📁</span>
                                <span className="d-none d-sm-inline">{t("buildLibrary", lang)}</span>
                            </button>
                            <button
                                type="button"
                                className="btn btn-outline-secondary btn-sm"
                                onClick={toggleTheme}
                                title={theme === "dark" ? t("themeSwitchToLight", lang) : t("themeSwitchToDark", lang)}
                                aria-label={theme === "dark" ? t("themeSwitchToLight", lang) : t("themeSwitchToDark", lang)}
                            >
                                {theme === "dark" ? "☀️" : "🌙"}
                            </button>
                            <div className="btn-group btn-group-sm" role="group" aria-label="Language selector">
                                <button
                                    type="button"
                                    className={`btn ${lang === "en" ? "btn-primary" : "btn-outline-secondary"}`}
                                    onClick={() => setLang("en")}
                                >
                                    EN
                                </button>
                                <button
                                    type="button"
                                    className={`btn ${lang === "ja" ? "btn-primary" : "btn-outline-secondary"}`}
                                    onClick={() => setLang("ja")}
                                >
                                    日本語
                                </button>
                                <button
                                    type="button"
                                    className={`btn ${lang === "zh" ? "btn-primary" : "btn-outline-secondary"}`}
                                    onClick={() => setLang("zh")}
                                >
                                    中文
                                </button>
                            </div>
                        </div>
                    </div>
                    <MobileNav
                        tab={mobileTab}
                        setTab={setMobileTab}
                        hasError={Boolean(compatibilityError)}
                    />
                    <ul id="games-nav" className="nav nav-pills mb-2 flex-wrap">
                        {games.map(({ id: key, label }) => (
                            <li className="nav-item" key={key}>
                                <a
                                    className={`nav-link ${
                                        (data?.gameId ?? game) === key ? "active" : ""
                                    }`}
                                    href={`?game=${key}`}
                                >
                                    {tBilingual(label, lang)}
                                </a>
                            </li>
                        ))}
                    </ul>
                    {saitoSource && (
                        <div className="alert alert-info small py-2 px-3 mb-2">
                            <strong>Saito · {saitoSource.title}</strong>
                            <div>{t("saitoPreserve", lang)}</div>
                            {saitoSource.tactic.navi !== "megaman" && <div>{t("saitoReserve", lang)}</div>}
                            {problem?.requirements.length === 0 && (
                                <button className="btn btn-sm btn-outline-success mt-1" type="button"
                                    onClick={() => setExportTarget({ format: "saitotactic", solution: [], index: 0 })}>
                                    {t("exportSaito", lang)}
                                </button>
                            )}
                        </div>
                    )}
                    {error ? (
                        <div className="alert alert-danger" role="alert">
                            {tBilingual(error, lang)}
                            {data ? (
                                <button className="btn btn-sm btn-outline-danger d-block mt-2"
                                    onClick={() => {
                                        setError(null);
                                        setProblem(emptyProblem(data));
                                    }}>
                                    {t("startNewLayout", lang)}
                                </button>
                            ) : null}
                        </div>
                    ) : null}
                    {data != null && problem != null ? (
                        <PartSelector
                            key={data.gameId}
                            data={data}
                            problem={problem}
                            onReset={() => loadProblem(emptyProblem(data))}
                            onChange={(next, solution) => {
                                // Card-only edits can keep the imported placement as the first result.
                                if (!solution && saitoSource && optimizedLayout?.problem === problem &&
                                    next.requirements === problem.requirements &&
                                    isSolutionGeometryValid(data.parts, next.requirements, optimizedLayout.solution,
                                        makeGridSettings(data, next), next.spinnableColors)) {
                                    solution = optimizedLayout.solution;
                                }
                                loadProblem(next, saitoSource, solution);
                            }}
                            onNavigateToResults={() => setMobileTab("results")}
                        />
                    ) : null}
                </div>
                <div
                    className={`split-resizer ${isDraggingSplitter ? "is-dragging" : ""}`}
                    onMouseDown={startResizing}
                    onTouchStart={startTouchResizing}
                    onDoubleClick={resetSidebarWidth}
                    title={
                        lang === "zh"
                            ? "拖动调整左右视窗宽度（双击恢复默认40%）"
                            : lang === "ja"
                            ? "左右パネル幅をドラッグで調整（ダブルクリックで40%に戻す）"
                            : "Drag to resize panels (Double-click to reset to 40%)"
                    }
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Panel resize handle"
                >
                    <div className="split-resizer-handle" />
                </div>
                <div
                    className={`main-panel container-fluid my-2 ${
                        mobileTab === "results" ? "" : "d-none d-lg-block"
                    }`}
                >
                    <MobileNav
                        tab={mobileTab}
                        setTab={setMobileTab}
                        hasError={Boolean(compatibilityError)}
                    />
                    {compatibilityError ? (
                        <div className="alert alert-warning" role="alert">
                            <div>{tBilingual(compatibilityError, lang)}</div>
                            {compatibility && compatibility.offColorParts.length > 0 ? (
                                <div className="mt-2 fw-semibold">
                                    {t("incompatibleParts", lang)}: {[...new Set(compatibility.offColorParts.map(req => getPartName(data!.partMetas[req.partIndex], lang)))].join(", ")}
                                </div>
                            ) : null}
                        </div>
                    ) : data != null && problem != null ? (
                        <Results
                            key={JSON.stringify([data.gameId, problem, optimizedLayout?.problem === problem ? optimizedLayout.solution : null])}
                            initialSolution={optimizedLayout?.problem === problem ? optimizedLayout.solution : undefined}
                            data={data}
                            problem={problem}
                            onNavigateToSetup={() => setMobileTab("setup")}
                            onExportSolution={(solution, index, format) => setExportTarget({ solution, index, format })}
                            onSolutionFound={setLatestSolution}
                        />
                    ) : null}
                    <footer className="mt-4 pt-3 pb-4 border-top text-center text-muted small">
                        <div className="d-flex flex-wrap justify-content-center align-items-center gap-3 mb-1">
                            <a
                                href="https://github.com/masuexe/fullcust"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-decoration-none text-muted"
                            >
                                fullcust GitHub
                            </a>
                            <span>•</span>
                            <span>
                                {t("saveCreditTitle", lang)}{" "}
                                <a
                                    href="https://github.com/ore4545"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-decoration-none fw-semibold"
                                >
                                    ore4545
                                </a>{" "}
                                &amp;{" "}
                                <a
                                    href="https://github.com/HCTOrganization/trill"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-decoration-none fw-semibold"
                                >
                                    Trill (HikariCalyx)
                                </a>
                            </span>
                        </div>
                        <div className="opacity-75" style={{ fontSize: "0.75rem" }}>
                            Mega Man Battle Network / Rockman EXE © Capcom. This is a non-commercial fan tool.
                        </div>
                    </footer>
                </div>
                {data && problem ? (
                    <BuildLibraryModal
                        isOpen={isBuildLibraryOpen}
                        onClose={() => setIsBuildLibraryOpen(false)}
                        data={data}
                        problem={problem}
                        solution={latestSolution}
                        saitoSource={saitoSource}
                        onLoadProblem={loadProblem}
                        lang={lang}
                    />
                ) : null}
                {data && problem && exportTarget ? (
                    <SaveExportModal
                        source={saitoSource}
                        format={exportTarget.format}
                        isOpen={Boolean(exportTarget)}
                        onClose={() => setExportTarget(null)}
                        data={data}
                        problem={problem}
                        solution={exportTarget.solution}
                        solutionIndex={exportTarget.index}
                        lang={lang}
                    />
                ) : null}
            </div>
        </LangContext.Provider>
    );
}

createRoot(document.getElementById("main")!).render(<App />);
