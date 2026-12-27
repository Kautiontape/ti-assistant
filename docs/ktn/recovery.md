# Copies of a game, and putting one back

**What:** after every save the server writes a copy of the game to the bucket. Any copy can be put back, from a screen or from a command, and putting one back can be undone. A printable table sheet is made from the newest copy without the database.
**Surface:** `src/fork/server/saves.ts`, `savesModel.ts`, `restore.ts`, `tableSheet.ts`; `app/api/fork/restore/`; `app/[locale]/restore/`, `src/fork/restore/`; `src/fork/play/Restored.tsx`. Hooks: `afterUpdate.ts` (the copy), `guard.ts` (saves refused around a restore), `useWrite.ts` (one field on every /play save), seams S15 and S16 (the clock).
**Upstream potential:** No. It needs the fork's bucket.

What to do when something breaks during a game is on one page: [emergency.md](emergency.md).

## The copies

| Path in the bucket | What |
|---|---|
| `saves/<gameId>/<name>.json.gz` | One moment of the game: the game document, the timers and the whole action log, gzipped JSON. Never overwritten. |
| `saves-private/<gameId>/<name>.json.gz` | What only a rebuild needs: seats and their keys, the password hash, notes, direct messages, Discord settings. No route reads these back to a browser. |

- **When.** `forkAfterUpdate` calls `copyGame` after each accepted save, once the phone has its answer. The save's speed doesn't depend on the bucket.
- **The name** is the game document's `updateTime` (Firestore's clock, in microseconds, 17 digits). A later state of the game always has a later name, whichever copy is written first, so the newest name is the newest game. The copy is written with "only if no such object exists", so a name is written once.
- **What is read.** The game, the timers and the log are read in one read-only transaction, so a copy is one state of the game and never half of a save.
- **Quick saves.** Copies of one game run one at a time. Saves that arrive while a copy is being written share one more copy afterwards, which holds all of them. So six phones answering at once make two or three copies, and the newest copy is at most one save behind while the bucket answers.
- **The bucket is down.** The save goes through as usual. The copy is tried again after 20 seconds, then at the next save, for up to 15 minutes. The retry is in the server's memory: after a restart the next save makes the copy. The restore screen says when the last copy was made and whether the game has changed since. The next copy that works is a whole one.
- **Labels.** Each copy's object metadata holds the round, the phase, the number of log entries and the last change in words ("Sol scored Diversify Research"), so the list of moments is one bucket listing and needs no database.
- **Damaged moments.** Each copy's metadata also names the restore the game last came from. A moment with far fewer log entries than the last good one before it (20 or more, and a quarter or more) is marked "looks damaged" on the screen and in the terminal list, and so are the moments after it, until another moment is put back or the entries return (`markDamaged`). Undo takes entries off one by one, choosing another action takes off a turn's, and a restore puts a shorter log back; none of these is marked. Damage that leaves the log alone isn't noticed.
- **Not copied until the next save:** changes made through upstream's `changeOption` and `updateFaction` routes (game options, a faction's colour or name), and the clock between saves. A note or message written after the last save is in the private copy made with the next save.
- **Size.** A copy is about 3 KB at the start of a game, 20 KB in round 3 (345 log entries, measured) and about 60 KB at the end of a six-player game (1,060 entries). A whole six-player game is about 33 MB of copies, less when quick saves share a copy. Copies older than 14 days are deleted by the app, at most twice a day, when a copy is made (`pruneOldCopies`), except each game's newest copy and newest private copy. Those two stay for good, long after the game, its notes and its messages have expired in the database: they are what a game can still be rebuilt from. To remove a game's for good, delete `saves/<gameId>/` and `saves-private/<gameId>/` in the bucket by hand. There is no bucket lifecycle rule to set.
- **Cost.** Each copy reads the whole log from Firestore, about 560,000 document reads over a six-player game, about 20 to 35 cents. Reading only the entries since the last copy would cut that to a few cents; it is not built, because a copy that depends on the one before it is harder to trust.

## Putting a moment back

`restoreGame(gameId, moment, by)` in `restore.ts`. There are two kinds, chosen by whether the game document exists:

- **Rewind** (the game is there): the game document, its log and its timers become the chosen moment's. Seats, notes, messages, the password and Discord settings are not touched.
- **Rebuild** (the game is missing from the database): the same, plus the private things from the newest private copy, each written only where the database has none. Every document of the game then expires 30 days from now at the earliest (`deleteAt`; the copy's own date has passed when an expired game is rebuilt). Going back to an older moment later keeps the live game's date. A game that is still there but whose day has passed, or comes within two days, gets the 30 days too, with what is left of its private things; notes or seats the database had already deleted don't come back, since the seat may be somebody else's by now. In a rebuild, a seat somebody has taken since stays theirs, and the notes and messages of the player who had it aren't written back; nor are those of a seat nobody has. What a rebuild brings back is in the game's newest private copy: a copy made after the database had begun to delete an expired game may lack seats or the password, and without its password a game can be changed by anyone with its code. A game inside its 30 days isn't affected by any of this.

The steps, in order. Each can be run again after a crash, and the screen offers "Finish it" when it finds one cut short, and "Cancel the restore" when that one hadn't reached step 3.

1. A mark on the game, `state.forkRestore` (`running: true`). From here every save is refused (409) until the restore ends, so no save is half in and half out.
2. A copy of the game as it is now, labelled "Before the restore by <who>". Restoring that copy undoes the restore. If it can't be written, the mark is removed and nothing is changed. When it is written, the mark gets `before` (its name) and `writing: true`, in one transaction.
3. The log: entries the moment doesn't have are deleted, entries that differ are written, in batches of 400. A run cut short leaves a mix of the two logs, and the next run compares again and finishes.
4. The timers, stamped with the restore's id (`restored`).
5. The game document, last: the moment's, with `sequenceNum` one above both the live game's and the copy's (a rebuild has no live game: 1,000 above the newest copy's), and `state.forkRestored = { id, to, by, at, kind, before }`. The mark is gone with it.

Then a normal copy is made, so the restored game is the newest moment.

**Cancelling.** Until `writing` is on the mark nothing in the game has changed, so the restore can be dropped: `cancelRestore` takes the mark off in a transaction. It needs the database but no bucket, which is the case it is for: the server died just after step 1, the bucket is down, and every save is refused. It is safe while the restore is still running, because the mark is read and written in transactions on both sides: either the cancel comes first and the restore stops before the log, or `writing` comes first and the cancel is refused. A try after one that got as far as the log carries `writing` from its first moment, so it can't be cancelled either. That one has to be finished, and finishing needs the bucket.

**How far Undo reaches, for comparison.** Undo takes back one change each time and can be repeated back to the start of the game (348 of 348 changes on a test game). A restore is for going back many changes at once, and for a game that is damaged or missing.

**Who may.** Anyone who can change the game: the same check as a save (`canEditGame`, so a password game needs its password). There is no other key. A password game that is missing from the database has lost its password document too, so a rebuild of one is only taken from a device whose session had entered the password (`lostPasswordGame`); while the bucket can't say whether it had one, the answer is 503. A restore is safe to offer this widely because it is undone by restoring the "before" copy, and a rebuild only happens when the game is missing.

**The database isn't answering.** A restore asks the database one thing first and gives up after 6 seconds with "The database isn't answering, so nothing was changed". Without that its writes would wait and run whenever the database came back. The list of moments and the table sheet don't need the database.

**Saves at the same time.** The restore's two transactions (steps 1 and 5) wait in the game's line of saves (`saveLine.ts`, seam S16), and each of its writes is tried again when a save's transaction holds the document.

**Open phones.** The store on a phone ignores server updates while its own `sequenceNum` is ahead; the bumped number in step 5 is what makes every open phone take the restored game without a reload. `RestoreWatch` (`Restored.tsx`) closes every open window (`closeWindows` in `src/fork/ui/back.ts`, so also a splice or a card's text), covers the screen while a restore runs, then says who put the game back and to when. A device shows that once per restore: it remembers the last one it closed (`play-restored-<gameId>`). A phone also keeps its screen when the game document is deleted (one line in `DBListener.tsx`, seam S15; upstream's listener threw there), and takes the game again when it is rebuilt.

**Saves around a restore.** Every /play save names the restore its screen has seen (`restored`, the id from `state.forkRestored`, or 0). `guard.ts` refuses a save that names an older one: "the game was put back to an earlier moment by <who>, and this screen was from before that". Upstream's screens don't send the field and are let through. Names, colours and options go through two upstream routes of their own (`updateFaction`, `changeOption`); those refuse with 409 while the mark is on (seam S17).

**The clock.** Upstream's rule is that a game's time never goes back (seam S15): a phone keeps its own clock when it is ahead and sends it every 15 seconds. A restore is the exception. The timers carry the restore's id; a phone whose clock doesn't carry the same id takes the server's, and `timerUpdate` ignores a clock that doesn't carry it.

**Discord.** A restore posts nothing. The next save reconciles the game's thread as usual.

## The routes

| Route | What |
|---|---|
| `GET /api/fork/restore/<gameId>` | The state of the copies and the list of moments, newest first, as JSON. `?text=1` gives plain lines for a terminal. Works without the database (it then says the database didn't answer). |
| `POST /api/fork/restore/<gameId>` | Body `{"to": "<moment name>", "by": "<who>"}`. Puts that moment back. `"newest"` takes the top one, whatever state it is in: after a tap on a damaged game that is the damaged game, so pick by name. `{"cancel": true, "by": "<who>"}` cancels a restore that hasn't reached the log. |
| `GET /api/fork/restore/<gameId>/sheet` | The table sheet from the newest copy, or `?at=<moment>`. Reads only the bucket. |
| `/restore/<gameId>` | The restore screen. Linked from the Table tab ("Restore an earlier moment") and from the "no such game" screen. |

The list is shared for 5 seconds between everybody who asks for one game's (`recentMoments`), and a new copy drops it, so many open restore screens cost the bucket one listing.

None of them is under a path nginx blocks, and none needs a new setting.

## The table sheet

One self-contained HTML page (`tableSheet.ts`), made from a copy alone: round, phase, speaker, whose turn and the seats round the table from the speaker; each player in order of play with points, strategy card and whether they have passed; where each player's points came from; the public objectives and who scored them; laws; and each player's technologies, planets, relics and leaders. In a browser the time it was saved is the browser's; the file itself says UTC. It prints on one or two sheets. It is the starting point for finishing a game on paper.
