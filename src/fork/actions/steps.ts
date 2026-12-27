// One step, one choice. A turn card or agenda card that offers a step with ONE choice (the law Repeal Law repeals,
// the technology Share Knowledge gives, the planet Colonial Redistribution hands over) hides the choice once it is
// made. Two phones that both still showed it could each make a different one, and both were saved: two laws
// repealed by one card, two objectives revealed by one agenda.
//
// So a screen that offers such a step names it on its save (choose() in src/fork/play/useWrite.ts), and every save
// of that tap carries the step in its actor (`choice`: the id here, or "id:key" where each player, technology or
// planet has its own choice). With it the phone says which saves for that same choice its log shows. The guard
// (src/fork/server/guard.ts) refuses only if this turn's log holds a save FOR THAT SAME CHOICE that the phone did
// not name: someone made this choice and this phone hadn't shown it.
//
// What that leaves alone, on purpose: a save with no step named is never refused by this rule and never causes a
// refusal. That is every correction tool (the Table tab, a player's sheet, the laws, the settings), every take-back,
// upstream's pages and a page loaded before this rule. And a choice the phone has shown can always be followed by
// another: the phone names it. So the refused phone's next tap, or a change that is meant, is saved.
//
// `kinds`: the saves that fill the step. A tap can send others with them (a take-back before a move); those carry
// the step too but don't fill it. `name`: what the refused phone reads after what was recorded.
import { tapOf } from "./repeat";
import { entryKey } from "./sameSave";

export const STEPS = {
  "repeal-law": { name: "Repeal Law", kinds: ["REPEAL_AGENDA"] },
  "component-planet": { name: "the card's planet", kinds: ["UPDATE_PLANET_STATE", "ADD_ATTACHMENT"] }, // Stellar Converter, Conventions of War Abandoned, Nano-Forge, Terraform
  "share-knowledge": { name: "Share Knowledge", kinds: ["ADD_TECH"] },
  "component-tech": { name: "the card's technology", kinds: ["ADD_TECH"] }, // Plagiarize, UNIT.DSGN.FLAYESH, Focused Research, Enigmatic Device
  "divert-return": { name: "Divert Funding", kinds: ["REMOVE_TECH"] },
  "vaults-purge": { name: "Vaults of the Heir", kinds: ["PURGE_TECH"] },
  "ta-zern": { name: "Ta Zern", kinds: ["PURGE_TECH"] },
  "zeu": { name: "Z'eu", kinds: ["SELECT_FACTION"] },
  "card-choice": { name: "the strategy card", kinds: ["SELECT_SUB_COMPONENT"] }, // Overrule, Mathis Mathinus, Sins of the Father, Strategize
  "silver-flame": { name: "The Silver Flame", kinds: ["SCORE_OBJECTIVE", "PURGE_SYSTEM"] },
  "planetary-rigs": { name: "Planetary Rigs", kinds: ["ADD_ATTACHMENT"] },
  "unravel": { name: "Unravel", kinds: ["PURGE_RELIC"] },
  "transpose": { name: "Transpose", kinds: ["SELECT_FACTION"] },
  "ssruu": { name: "Ssruu", kinds: ["SELECT_SUB_COMPONENT"] },
  "gain-relic": { name: "a relic", kinds: ["GAIN_RELIC"] }, // key: the planet that gives it, or else the player ("Gain another relic" names the first)
  "entropic-scar": { name: "Entropic Scar", kinds: ["ADD_TECH"] }, // key: the player
  "radical-return": { name: "Radical Advancement", kinds: ["REMOVE_TECH"] }, // key: the player
  "radical-gain": { name: "Radical Advancement", kinds: ["ADD_TECH"] }, // key: the player
  "research-agreement": { name: "Research Agreement", kinds: ["ADD_TECH"] }, // key: the technology
  "imperial": { name: "Imperial", kinds: ["SCORE_OBJECTIVE"] },
  "aeterna": { name: "Aeterna", kinds: ["SCORE_OBJECTIVE"] },
  "politics-speaker": { name: "the new speaker", kinds: ["SET_SPEAKER"] },
  "naalu-token": { name: "Naalu's 0 token", kinds: ["GIFT_OF_PRESCIENCE"] },
  "baal": { name: "Adjudicator Ba'al", kinds: ["PLAY_ADJUDICATOR_BAAL"] },
  "martyr": { name: "Become a Martyr", kinds: ["SCORE_OBJECTIVE"] },
  "expedition": { name: "the expedition", kinds: ["COMMIT_TO_EXPEDITION"] }, // key: the player
  "expedition-tie": { name: "Thunder's Edge", kinds: ["CLAIM_PLANET"] },
  "incentive-program": { name: "Incentive Program", kinds: ["REVEAL_OBJECTIVE"] },
  "colonial-redistribution": { name: "Colonial Redistribution", kinds: ["CLAIM_PLANET"] },
  "minister-of-antiquities": { name: "Minister of Antiquities", kinds: ["GAIN_RELIC"] },
  "maw-of-worlds": { name: "Maw of Worlds", kinds: ["PLAY_RELIC"] },
  "assassinate": { name: "Assassinate Representative", kinds: ["PLAY_ACTION_CARD"] },
  "ancient-burial-sites": { name: "Ancient Burial Sites", kinds: ["PLAY_ACTION_CARD"] },
  "hack-election": { name: "Hack Election", kinds: ["PLAY_ACTION_CARD"] },
  "dictate-policy": { name: "Dictate Policy", kinds: ["SCORE_OBJECTIVE"] }, // only while it is a secret
  "covert-outcomes": { name: "Covert Legislation's outcomes", kinds: ["SELECT_ELIGIBLE_OUTCOMES"] },
  "keleres-home": { name: "Keleres's home system", kinds: ["CHOOSE_SUB_FACTION"] },
  "starting-tech": { name: "the starting technology", kinds: ["CHOOSE_STARTING_TECH"] }, // key: the player; only a faction that chooses one
  "tf-speaker": { name: "the new speaker", kinds: ["SET_SPEAKER"] },
  "tf-tyrant": { name: "the tyrant", kinds: ["SET_TYRANT"] },
  "genophage": { name: "Genophage", kinds: ["LOSE_TF_CARD"] },
  "mutate": { name: "Mutate", kinds: ["LOSE_TF_CARD"] },
  "thieve": { name: "Thieve", kinds: ["PLAY_ACTION_CARD"] },
  "hand-over": { name: "one answer for each question", kinds: ["UNSCORE_OBJECTIVE", "SCORE_OBJECTIVE", "LOSE_RELIC", "GAIN_RELIC", "KEEP_CARD"] }, // key: the card and the two players (handover.ts)
  "tf-setup-choice": { name: "the setup choice", kinds: ["CHOOSE_TF_FACTION"] }, // key: the player and which choice (home system, starting units)
} as const satisfies Record<string, { name: string; kinds: readonly GameUpdateData["action"][] }>;

export type StepId = keyof typeof STEPS;
// What a screen names: the step, or the step and whose (which) choice it is.
export type StepRef = StepId | readonly [StepId, string];
export const choiceOf = (ref: StepRef): string => (typeof ref === "string" ? ref : `${ref[0]}:${ref[1]}`);
const rowOf = (choice: string): { name: string; kinds: readonly string[] } | undefined => (STEPS as Record<string, { name: string; kinds: readonly string[] }>)[choice.split(":")[0]!];

type Entry = { timestampMillis?: number; data: unknown };
export type StepShown = { shown: string[]; seq: number; top: string | null; asked?: string }; // `asked`: handover.ts

// What the phone sends with a save for a choice: the saves for that same choice in its log, how many saves the game
// had and its newest log entry (as `same`, `seq` and `top` in sameSave.ts: a phone that has seen everything is never refused).
const NAMED = 12;
export const stepShown = (log: Entry[], choice: string, seq: number): StepShown => ({
  shown: log.filter((e) => tapOf(e.data)?.choice === choice).slice(0, NAMED).map(entryKey),
  seq,
  top: log[0] ? entryKey(log[0]) : null,
});

// A move's take-back can be logged as an entry of the step's own kind (an expedition slot emptied): it fills nothing.
const emptied = (data: unknown) => { const d = data as { action: string; event?: { factionId?: unknown } }; return d.action === "COMMIT_TO_EXPEDITION" && !d.event?.factionId; };

// The save of this turn that fills the same choice and that the phone didn't name. Not one of the same tap.
export function unseenChoice<T extends Entry>(turn: T[], data: unknown, shown: string[]): T | undefined {
  const tap = tapOf(data), row = tap?.choice ? rowOf(tap.choice) : undefined;
  if (!tap?.choice || !row) return undefined;
  return turn.find((e) => {
    const was = tapOf(e.data);
    return !!was && was.choice === tap.choice && row.kinds.includes((e.data as { action: string }).action) && was.id !== tap.id && !shown.includes(entryKey(e)) && !emptied(e.data);
  });
}

// What that save recorded, for the refused phone ("Now: ..."): ids as stored, like the guard's other words.
export function chosenAlready(e: Entry): string {
  const d = e.data as { action: string; event?: Record<string, unknown> }, ev = d.event ?? {}, row = rowOf(tapOf(e.data)?.choice ?? "");
  const said = (() => {
    switch (d.action) {
      case "REPEAL_AGENDA": return `${ev.agenda} was already repealed`;
      case "UPDATE_PLANET_STATE": return `${ev.planet} was already chosen`;
      case "ADD_ATTACHMENT": return `${ev.attachment} is already on ${ev.planet}`;
      case "ADD_TECH": return `${ev.faction} already gained ${ev.tech}`;
      case "CHOOSE_STARTING_TECH": return `${ev.faction} already chose ${ev.tech}`;
      case "REMOVE_TECH": return `${ev.faction} already returned ${ev.tech}`;
      case "PURGE_TECH": return `${ev.techId} was already purged`;
      case "SELECT_FACTION": return `${ev.faction} was already chosen`;
      case "SELECT_SUB_COMPONENT": return `${ev.subComponent} was already chosen`;
      case "SCORE_OBJECTIVE": return `${ev.faction} already scored ${ev.objective}`;
      case "UNSCORE_OBJECTIVE": return ev.key ? `${ev.faction} already returned ${ev.key}'s ${ev.objective}` : `${ev.faction} already gave ${ev.objective} away`;
      case "LOSE_RELIC": return `${ev.faction} already gave ${ev.relic} away`;
      case "KEEP_CARD": return `“Not this time” was already answered, so ${ev.card} stays ${ev.nobody ? "with nobody" : `with ${ev.faction}`}`;
      case "PURGE_SYSTEM": return `system ${ev.systemId} was already purged`;
      case "PURGE_RELIC": return `${ev.relic} was already purged`;
      case "GAIN_RELIC": return `${ev.faction} already gained ${ev.relic}`;
      case "PLAY_RELIC": return `${ev.relic} was already used`;
      case "SET_SPEAKER": return `${ev.newSpeaker} was already made speaker`;
      case "SET_TYRANT": return `${ev.newTyrant} was already made tyrant`;
      case "GIFT_OF_PRESCIENCE": return `${ev.faction} was already given the 0 token`;
      case "PLAY_ADJUDICATOR_BAAL": return `system ${ev.systemId} was already replaced`;
      case "COMMIT_TO_EXPEDITION": return `${ev.factionId} already committed to the expedition`;
      case "CLAIM_PLANET": return `${ev.faction} already took ${ev.planet}`;
      case "REVEAL_OBJECTIVE": return `${ev.objective} was already revealed`;
      case "PLAY_ACTION_CARD": return ev.card === "Thieve" ? `${ev.target} already played Thieve` // Thieve's target is the thief
        : `${ev.card} was already played${ev.target && ev.target !== "None" ? ` on ${ev.target}` : ""}`;
      case "SELECT_ELIGIBLE_OUTCOMES": return `${ev.outcomes} was already chosen`;
      case "CHOOSE_SUB_FACTION": return `${ev.subFaction} was already chosen`;
      case "CHOOSE_TF_FACTION": return `${ev.subFaction} was already chosen for ${ev.factionId}`;
      case "LOSE_TF_CARD": return `${ev.faction} already discarded ${ev.ability ?? ev.genome ?? ev.paradigm ?? ev.upgrade}`;
      default: return "that choice was already made";
    }
  })();
  return `${said} (${row?.name ?? "one choice"})`;
}
