// Inkwell Coach · lote Core 1: implementações de cartas para o motor de regras (legacy/site/sim/game.js).
// Appended by tools/build_site_pages.py inside site/coach/rules-engine.js, after the simulator's own registry, so it
// uses the same ability language (src/cards/*.ts in the bundle) and the same helpers (PERSONAGEM, umOponente...).
//
// Each entry implements the WHOLE text of the card, keywords AND abilities, read from site/data/cards.json
// (ability_text). A card whose text needs something the engine cannot express is not here: it stays unmodelled.
// Chosen by how often they appear in Core games and by what they do to lore, challenges, banish, protection and
// recovery (docs/coach-cobertura-core.md).
var CORE_LOT1 = {
  // White Rabbit - Late Again — UNDERDOG; Evasive
  "LOR11-89": {
    keywords: [{ k: "evasive" }],
    abilities: [{ kind: "static", text: "UNDERDOG", selfCost: { amount: -1, condition: { yourFirstTurnOnTheDraw: true } } }]
  },
  // Angel - Siren Singer — UNDERDOG; Singer 3
  "LOR11-25": {
    keywords: [{ k: "singer", n: 3 }],
    abilities: [{ kind: "static", text: "UNDERDOG", selfCost: { amount: -1, condition: { yourFirstTurnOnTheDraw: true } } }]
  },
  // Vixey - Forest Friend — SHOWIN' UP: if you have a character named Tod in play, you pay 1 less; Evasive
  "LOR11-86": {
    keywords: [{ k: "evasive" }],
    abilities: [{ kind: "static", text: "SHOWIN' UP", selfCost: { amount: -1, condition: { youControlNamed: "Tod" } } }]
  },
  // Lilo - Snow Artist — CREATIVE INSPIRATION: while you have a character named Stitch in play, +1 lore
  "LOR11-2": {
    abilities: [{ kind: "static", text: "CREATIVE INSPIRATION", while: { youControlNamed: "Stitch" }, modifiers: [{ attr: "lore", amount: 1 }] }]
  },
  // Tod - Clever Fox — PROBLEM SOLVING: when you play this character, draw 2 cards, then choose and discard a card
  "LOR13-81": {
    abilities: [{
      kind: "triggered", when: { on: "played" }, text: "PROBLEM SOLVING",
      effect: { kind: "sequence", effects: [{ kind: "draw", amount: 2, who: "you" }, { kind: "discard", amount: 1, who: "you" }] }
    }]
  },
  // Gaetan Moliere - Clever Burrower — Evasive; UNEARTH: whenever this character quests, you may draw 2, then discard 2
  "LOR12-80": {
    keywords: [{ k: "evasive" }],
    abilities: [{
      kind: "triggered", when: { on: "quests" }, text: "UNEARTH",
      effect: { kind: "optional", effect: { kind: "sequence", effects: [{ kind: "draw", amount: 2, who: "you" }, { kind: "discard", amount: 2, who: "you" }] } }
    }]
  },
  // Mushu - Stealthy Dragon — Evasive; TIP THE SCALES: whenever this character quests, if an opponent has more cards
  // in their hand than you, you may draw a card
  "LOR13-97": {
    keywords: [{ k: "evasive" }],
    abilities: [{
      kind: "triggered", when: { on: "quests" }, text: "TIP THE SCALES",
      effect: { kind: "ifCondition", condition: { kind: "opponentHasMoreCardsInHand" }, then: { kind: "optional", effect: { kind: "draw", amount: 1, who: "you" } } }
    }]
  },
  // Darkwing Duck - Shadowy Superhero — PREEMPTIVE STRIKE: when you play this character, you may deal 1 damage to
  // chosen character
  "LOR13-187": {
    abilities: [{
      kind: "triggered", when: { on: "played" }, text: "PREEMPTIVE STRIKE",
      effect: { kind: "optional", effect: { kind: "dealDamage", amount: 1, target: { count: 1, owner: "any", types: [...PERSONAGEM] } } }
    }]
  },
  // Judy Hopps - Helpful Officer — TO THE RESCUE: when you play this character, remove up to 2 damage from chosen character
  "LOR14-9": {
    abilities: [{
      kind: "triggered", when: { on: "played" }, text: "TO THE RESCUE",
      effect: { kind: "removeDamage", amount: 2, target: { count: 1, owner: "any", types: [...PERSONAGEM] } }
    }]
  },
  // Prince Phillip - Vanquisher of Foes — Shift 6; Evasive; SWIFT AND SURE: when you play this character, banish all
  // opposing damaged characters
  "LOR4-87": {
    keywords: [{ k: "shift", n: 6 }, { k: "evasive" }],
    abilities: [{
      kind: "triggered", when: { on: "played" }, text: "SWIFT AND SURE",
      effect: { kind: "banish", target: { count: "all", owner: "opposing", types: [...PERSONAGEM], filters: [{ kind: "damaged" }] } }
    }]
  },
  // Hamm - Piggy Bank — LOOSE CHANGE: {e} - you pay 1 less for the next character you play this turn
  "LOR12-11": {
    abilities: [{
      kind: "activated", cost: { exertSelf: true }, text: "LOOSE CHANGE",
      effect: { kind: "modifyCost", amount: -1, duration: "thisTurn", uses: 1, filter: { count: 1, owner: "yours", types: [...PERSONAGEM] } }
    }]
  }
};
Object.assign(REGISTRY, CORE_LOT1);
