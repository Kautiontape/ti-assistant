// Pure helpers for the /play log's text. No runtime imports, so a node test can load it.

// Who did this (same shape as logic.ts's Actor, recorded by the fork's write layer).
export interface LogActor {
  seat?: FactionId; // the phone's seat, if any
  as?: FactionId; // the faction the action was for, when it isn't the seat's
  id: string; // shared by every entry of one action, for grouped undo
  table?: boolean; // sent from a shared screen ("Always show actions")
}

// The small "who acted" note under a log line, or null when the line already says it.
// `subject` is the faction the line starts with; `name` shortens a faction id; `text`
// is the line's sentence: "By <seat>" is dropped when it already names the seat
// ("received Support for the Throne from Sol", "Naalu gave the 0 token to Hacan"),
// leaving just "On the shared screen" when it came from there.
export function actorNote(actor: LogActor | undefined, subject: FactionId | undefined, name: (id: string) => string, text?: string): string | null {
  if (!actor) return null; // entries from upstream's screens
  const onTable = actor.table ? " on the shared screen" : "";
  if (actor.as && actor.seat) return `${name(actor.seat)} did this for ${name(actor.as)}${onTable}`;
  if (actor.as) return actor.table ? `Done on the shared screen for ${name(actor.as)}` : `A watching phone did this for ${name(actor.as)}`;
  if (actor.seat && actor.seat === subject) return actor.table ? "On the shared screen" : null;
  if (actor.seat && text && names(text, name(actor.seat))) return actor.table ? "On the shared screen" : null;
  if (actor.seat) return `By ${name(actor.seat)}${onTable}`;
  return actor.table ? "On the shared screen" : "From a watching phone";
}

// `who` as a whole word in `text` ("Sol", not the start of "Solar").
function names(text: string, who: string): boolean {
  if (!who) return false;
  const word = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
  for (let at = text.indexOf(who); at >= 0; at = text.indexOf(who, at + 1)) {
    if (!word(text[at - 1]) && !word(text[at + who.length])) return true;
  }
  return false;
}
