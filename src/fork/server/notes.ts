import "server-only";
// forkNotes/<gameId>__<factionId>: a seat's private notes. No Firestore rule
// lets a browser read it; it expires with the game (deleteAt; setup-ttl.sh).
import { getFirestoreAdmin } from "../../util/server";
import { cleanNotes, emptyNotes, type Notes } from "../notes/model";

export async function noteRef(gameId: string, faction: string) {
  const db = await getFirestoreAdmin();
  return db.collection("forkNotes").doc(`${gameId}__${faction}`);
}

// The notes in a stored document, and when they were saved (null: there are none yet).
export type Saved = { notes: Notes; savedAt: number | null };
export function savedNotes(d: FirebaseFirestore.DocumentData | undefined): Saved {
  let notes: Notes = emptyNotes();
  if (d) { try { notes = cleanNotes({ text: d.text, sketches: JSON.parse(d.sketches ?? "[]") }) ?? notes; } catch { /* unreadable: start empty */ } }
  return { notes, savedAt: d?.savedAt ?? null };
}
