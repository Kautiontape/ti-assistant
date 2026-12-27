// Fork-only events, added to upstream's GameUpdateData union at seam S4
// (src/util/types/api.d.ts). Global declarations, like upstream's own types.

interface StartCombatEvent {
  faction: FactionId; // the attacker
  defender: FactionId;
  kind: "space" | "ground";
  planet?: PlanetId;
  hands?: Handover[];
}

interface EndCombatEvent {
  faction: FactionId; // the attacker, matching its START_COMBAT
  defender: FactionId;
  winner: FactionId | "None";
  hands?: Handover[];
}

interface StartCombatData { action: "START_COMBAT"; event: StartCombatEvent }
interface UnstartCombatData { action: "UNSTART_COMBAT"; event: StartCombatEvent }
interface EndCombatData { action: "END_COMBAT"; event: EndCombatEvent }
interface UnendCombatData { action: "UNEND_COMBAT"; event: EndCombatEvent }

// Joins upstream's own (src/util/types/api.d.ts): Book of Latvinia gave its point (latvinia.ts, seam S23).
interface PlayComponentEvent { scored?: boolean }

// A card on the table that should perhaps go from one player to another with its point, because of what this entry
// records (handover.ts, seam S25). Set by the server. `law`: the card is a law, not the relic of the same name.
interface Handover {
  card: "Support for the Throne" | "Shard of the Throne" | "The Crown of Emphidia";
  law?: boolean;
  from: FactionId; // who has it
  to: FactionId; // who would get it
}
interface ClaimPlanetEvent { hands?: Handover[] }

// "Not this time": the card stays with the player who has it.
interface KeepCardEvent {
  faction: FactionId;
  card: Handover["card"];
  law?: boolean;
  to: FactionId; // who would have got it
  nobody?: boolean; // it was with nobody by then: a give that stopped half way
}
interface KeepCardData { action: "KEEP_CARD"; event: KeepCardEvent }

// Merged into upstream's event: a claim of Mecatol Rex from nobody that didn't give the Custodians token (custodians.ts).
interface ClaimPlanetEvent {
  custodians?: false;
}

// And into this one: a commit that left all six slots taken and found Thunder's Edge with an owner (edge.ts).
interface CommitToExpeditionEvent {
  edge?: false;
}

// Sent by /play's undo only, never logged (src/fork/actions/agendaUndo.ts).
interface UnresolveAgendaEvent {
  agenda: AgendaId;
  target: string;
  prevSpeaker?: FactionId;
  // The turn's riders and hidden agenda, newest first.
  turn: GameUpdateData[];
}
interface UnresolveAgendaData { action: "UNRESOLVE_AGENDA"; event: UnresolveAgendaEvent }

interface UnrevealSubAgendaEvent {
  subAgenda: AgendaId;
  target: string; // the outcome Covert Legislation resolved with
}
interface UnrevealSubAgendaData { action: "UNREVEAL_SUB_AGENDA"; event: UnrevealSubAgendaEvent }

type ForkUpdateData = StartCombatData | UnstartCombatData | EndCombatData | UnendCombatData | KeepCardData | UnrevealSubAgendaData | UnresolveAgendaData;
