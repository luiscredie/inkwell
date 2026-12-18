// Resolve only the already-paid Strength effect from a public Duels target prompt.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const engine = await import(pathToFileURL(resolve(process.argv[2])).href);
const strength = engine.getCard("Strength of a Raging Fire");
if (!strength?.effect || typeof engine.startEffect !== "function") throw Error("incompatible Sparring engine");

function check(condition, message) {
    if (!condition) throw Error(message);
}

// Only admit abilities whose scope is known at this horizon. Unknown continuous,
// replacement or triggered effects may consult omitted zones or require a decision.
function independent(ability) {
    if (ability.type === "Keyword")
        return ["Ward", "Resist", "Singer", "Challenger", "Bodyguard", "Evasive", "Rush", "Shift", "Support"].includes(ability.keyword.name);
    if (ability.type === "Triggered")
        return (ability.trigger.anyOf ?? [ability.trigger]).every(t =>
            ["Play", "Quest", "Turn End", "Turn Start", "Challenge"].includes(t.event));
    // Nobody can activate an ability while an already-paid effect resolves.
    if (ability.type === "Activated") return true;
    // Cost changes, conditional or not, cannot alter damage, banishment or lore here.
    if (ability.type === "Static" && (ability.rule?.type === "Modify Cost" ||
        (ability.rule?.type === "Conditional" && ability.rule.then?.type === "Modify Cost"))) return true;
    if (ability.type === "Static" && ability.rule?.type === "Conditional" &&
        ability.rule.then?.type === "Modify Cards" && ability.rule.then.modifier?.stat === "Lore")
        return true; // Printed quest lore does not change the already-paid damage effect.
    if (ability.type === "Static" && ability.rule?.modifier?.loseAbility?.name === "STONE BY DAY") return true;
    // Keyword grants whose condition reads only the projected play zone, turn owner or hand size;
    // the engine computes them itself (hand is filled to its public count).
    const grants = rule => rule?.type === "Modify Cards" &&
        ["Support", "Alert", "Evasive", "Resist"].includes(rule.modifier?.gainKeyword);
    const visible = cond => JSON.stringify(cond ?? {}).match(/"zone":"(\w+)"/g)?.every(z => /Play|Hand/.test(z)) ?? true;
    if (ability.type === "Static" && ability.rule?.type === "Conditional" && visible(ability.rule.if) &&
        (grants(ability.rule.then) || (ability.rule.then?.type === "Together" && ability.rule.then.rules.every(grants))))
        return true;
    if (ability.type === "Static" && ability.rule?.type === "Together")
        return ability.rule.rules.every(rule => rule.type === "Modify Cards" &&
            ((rule.modifier.loseKeyword === "Rush") ||
             (rule.modifier.restriction === "Can't Gain Keyword" && rule.modifier.keyword === "Rush")));
    return false;
}

let modified = [];
// Temporary keyword grants shown by Duels become engine modifiers (Resist changes this damage).
const KEYWORDS = new Set(["Challenger", "Resist", "Support", "Alert", "Evasive", "Rush", "Ward", "Bodyguard"]);
export function temporaryModifiers(applied, turn) {
    let rows; try { rows = JSON.parse(applied ?? "[]"); } catch { rows = []; }
    return rows.filter(e => !String(e.id ?? "").startsWith("conditional-ability-") && KEYWORDS.has(e.type)).map(e => ({
        gainKeyword: e.type, ...(typeof e.value === "number" ? {amount: e.value} : {}),
        ...(e.expiresForPlayer ? {expires: {startOfNextTurn: e.expiresForPlayer, afterTurn: turn}} : {})}));
}
const norm = name => String(name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
function model(row) {
    // Two exact Duels printings absent from this bundle. The projection is valid only
    // after payment: no item is being played or activated during target resolution.
    if (!engine.getCard(row.fullName) && row.unmodified && typeof row.exerted === "boolean") {
        if (row.id === "14-174" && row.fullName === "Kit Cloudkicker - Unpredictable Courier" &&
            row.type === "character" && row.rulesText === "" && row.willpower === 2 &&
            row.abilities?.length === 0 && row.specialAbilities?.length === 0 &&
            Number.isSafeInteger(row.damage) && row.damage >= 0 && typeof row.justPlayed === "boolean")
            return {fullName: row.fullName, type: "Character", names: ["Kit Cloudkicker"], colors: ["Steel"],
                strength: 2, willpower: 2, lore: 1, cost: 1, subtypes: ["Dreamborn", "Ally"], abilities: []};
        if (row.id === "14-31" && row.fullName === "Ancestral Guitar" && row.type === "item" &&
            row.abilities?.length === 0 && JSON.stringify(row.specialAbilities) === JSON.stringify(["MUSICAL LEGACY", "FROM THE HEART"]) &&
            row.rulesText === "MUSICAL LEGACY When you play this item, draw a card.\n\nFROM THE HEART [EXERT], 1 [INKCOST] — Chosen character gains Singer and counts as having +2 cost to sing songs this turn.")
            return {fullName: row.fullName, type: "Item", names: ["Ancestral Guitar"], colors: ["Amber"], cost: 2, abilities: []};
    }
    const definition = engine.getCard(row.fullName);
    check(definition && definition.type === "Character" && row.type === "character",
        "unsupported board card: " + row.fullName);
    check(definition.willpower === row.willpower, `unsupported card state (willpower ${row.willpower} vs printed ${definition.willpower}): ` + row.fullName);
    // Shifted cards and board effects are admitted when public; their sources are modelled by
    // the engine and the chosen branch is checked against the replay (replay_mismatch otherwise).
    check(row.unmodified || (typeof row.applied === "string" && Number.isSafeInteger(row.underCount)),
        "unsupported card state (modified, no public detail): " + row.fullName);
    if (!row.unmodified) {
        // Static-ability effects are recomputed by the engine; temporary effects from past actions
        // are not in the projection, so only those that cannot change this damage are admitted.
        let applied;
        try { applied = JSON.parse(row.applied); } catch { applied = null; }
        check(Array.isArray(applied) && applied.every(e => String(e.id ?? "").startsWith("conditional-ability-") || KEYWORDS.has(e.type)),
            "unmodelled temporary effect: " + row.fullName);
        modified.push({card: row.fullName, applied: row.applied, under: row.underCount});
    }
    check(Number.isSafeInteger(row.damage) && row.damage >= 0 && typeof row.exerted === "boolean" &&
        typeof row.justPlayed === "boolean", "unsupported card state (fields): " + row.fullName);
    const abilities = definition.abilities ?? [];
    check(Array.isArray(row.abilities) && Array.isArray(row.specialAbilities), "missing printed abilities");
    const actual = abilities.map(a => a.type === "Keyword" ? [norm(a.keyword.name), a.keyword.amount ?? (a.keyword.name === "Shift" && a.keyword.cost?.length === 1 && a.keyword.cost[0].type === "Ink" ? a.keyword.cost[0].amount : null)] : [norm(a.name), null]);
    const printed = [...row.abilities.map(([name, value]) => [norm(name), value]),
        ...row.specialAbilities.map(name => [norm(name), null])];
    const ordered = rows => JSON.stringify(rows.map(JSON.stringify).sort());
    check(ordered(printed) === ordered(actual) && (printed.length || row.vanilla),
        "catalog ability mismatch: " + row.fullName);
    check(abilities.every(independent), "ability outside immediate-effect scope: " + row.fullName);
}

function simulate(input) {
    check(!input.other_pending && [1, 2].includes(input.seat), "overlapping prompt or challenge");
    const supported = new Map();
    modified = [];
    const filler = engine.getCard("Mickey Mouse - True Friend");
    check(filler && !(filler.abilities ?? []).length, "missing vanilla hand filler");
    const ids = [], position = {turn: {number: input.turn, player: input.seat}, players: {}};
    for (const [side, seat] of [["myPlayer", input.seat], ["opponent", 3 - input.seat]]) {
        const actor = input.players[side];
        // Required schema fields are empty in this bounded projection. No turn is played or drawn.
        check(Number.isSafeInteger(actor.handCount) && actor.handCount >= 0, "missing public hand count");
        // Hand identities stay hidden: only the public size, as vanilla placeholders.
        const hand = Array.from({length: actor.handCount}, (_, k) => ({fullName: filler.fullName, i: 1000 * seat + k}));
        position.players[seat] = {lore: actor.lore, turnsTaken: 0, deck: [], hand, discard: [], inkwell: [],
            play: actor.play.map(card => {
                const scoped = model(card);
                if (scoped) supported.set(card.fullName, scoped);
                check(card.instanceId && !ids.includes(card.instanceId), "invalid instance identity");
                ids.push(card.instanceId);
                const modifiers = temporaryModifiers(card.applied, input.turn);
                return {card: {fullName: card.fullName, i: ids.length}, damage: card.damage,
                    exerted: card.exerted, drying: card.justPlayed, ...(modifiers.length ? {modifiers} : {})};
            })};
    }
    check(input.source && !ids.includes(input.source), "invalid song identity");
    const source = {card: {fullName: strength.fullName, i: ids.length + 1}, player: input.seat, kind: "Action"};
    const targets = [...input.legal].sort();
    check(targets.length > 1 && new Set(targets).size === targets.length, "missing distinct alternatives");
    return targets.map(target => {
        const resolution = engine.startEffect(structuredClone(position), strength.effect, source, {card: name => supported.get(name) ?? engine.getCard(name)});
        const request = resolution.request;
        check(request?.type === "Choose Cards" && request.player === input.seat && request.min === 1 && request.max === 1,
            "unexpected engine prompt");
        const options = request.cards.map(card => ids[card.i - 1]).sort();
        check(JSON.stringify(options) === JSON.stringify(targets), "Duels and Sparring legal targets differ");
        const card = request.cards.find(c => ids[c.i - 1] === target);
        resolution.submit({type: "Decision", answer: {type: "Choose Cards", cards: [card]}});
        check(resolution.result && !resolution.request, "effect requires an unmodelled continuation");
        const board = {};
        for (const [side, seat] of [["myPlayer", input.seat], ["opponent", 3 - input.seat]]) {
            const player = resolution.result.players[seat];
            board[side] = {lore: player.lore, play: player.play.map(p =>
                [ids[p.card.i - 1], p.damage ?? 0, !!p.exerted]).sort((a,b) => a[0].localeCompare(b[0]))};
        }
        const owner = Object.values(position.players).find(player => player.play.some(p => p.card.i === card.i));
        const ownerSeat = position.players[input.seat] === owner ? input.seat : 3 - input.seat;
        const targetPlayer = resolution.result.players[ownerSeat];
        const onBoard = targetPlayer.play.some(p => p.card.i === card.i);
        const inDiscard = targetPlayer.discard.some(p => p.i === card.i);
        check(onBoard !== inDiscard, "unresolved target destination");
        return {target, board, target_zone: onBoard ? "field" : "discard"};
    });
}

const cases = JSON.parse(readFileSync(0, "utf8"));
console.log(JSON.stringify(cases.map(input => {
    try { const branches = simulate(input); return modified.length ? {branches, modified_cards: modified} : {branches}; }
    catch (error) { return {status: "inconclusive", reason: error.message}; }
})));
