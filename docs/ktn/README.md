# ktn fork notes

This is the Kautiontape fork of [ti-assistant/ti-assistant](https://github.com/ti-assistant/ti-assistant),
served at https://ti.kautiontape.com from ktn. `ktn` is the deployed (default)
branch; `main` is an exact mirror of upstream. Build, deploy and sync are in
[ci-cd.md](ci-cd.md). Seat keys and private notes (`app/api/fork/seat/`,
`app/api/fork/notes/`, `src/fork/notes/`) and direct messages (`app/api/fork/messages/`, `src/fork/dms/`) are in [seats-and-notes.md](seats-and-notes.md). The copy made after every save, restoring a game from one and the table sheet (`app/api/fork/restore/`, `app/[locale]/restore/`, `src/fork/restore/`) are in [recovery.md](recovery.md); what to do when something breaks mid-game is the one page [emergency.md](emergency.md).

## The rule

New code goes in new places. Upstream files are only edited at the seams
listed below, so an upstream merge can only conflict in those spots.

- Fork-only paths: `deploy/ktn/`, `docs/ktn/`, `.github/`, `src/fork/`,
  `app/[locale]/play/`, `app/[locale]/draft/`, `app/[locale]/start/`, `app/[locale]/restore/`, `app/api/fork/`, `sidecar/`,
  `prototype/` (design prototypes, published as private claude.ai pages; never deployed).
- New UI imports upstream's engine (`src/util/api/events.ts`,
  `useDataUpdate`, the `src/context/*DataHooks.ts` hooks, `src/components/*`)
  instead of changing it.
- Adding a seam means adding a row here in the same commit.

## Seams

| # | Where | What and why | Upstream PR? |
|---|-------|--------------|--------------|
| S1 | `src/util/server.ts` (`getAdminCredential`) | Use `GOOGLE_APPLICATION_CREDENTIALS` when set; otherwise read upstream's key file at runtime instead of importing it, so builds don't need the key. The credential is read once and awaited before `getApps()`, so parallel first requests on a fresh server can't both initialise the app. | Candidate |
| S2 | `src/data/DBConnection.ts` | Firebase web config from `NEXT_PUBLIC_FIREBASE_*`, defaulting to upstream's project. `NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST` overrides the dev emulator address (`off` disables it). `NEXT_PUBLIC_FIRESTORE_EMULATOR_TUNNEL` (a bare hostname) is where a dev page opened from anywhere but localhost finds the emulator, over HTTPS. A production build made with `NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST` set (local end-to-end runs only) uses the emulator too. | Candidate |
| S3 | `src/components/Header/Header.tsx`, `src/components/QRCode/QRCodeButtonWrapper.tsx`, `app/[locale]/archive/[gameId]/layout.tsx` | `NEXT_PUBLIC_BASE_URL` for share links and QR codes, falling back to upstream's URLs. | Candidate |
| S4 | `app/api/[gameId]/dataUpdate/route.ts`, `src/util/api/gameLog.ts` (`getHandler`), `src/util/api/opposite.ts` (`getOppositeHandler`), `src/components/LogEntry.tsx`, `src/util/types/api.d.ts` (`GameUpdateData`) | Fork action registry: each switch falls back to `src/fork/actions/registry.ts` for actions it doesn't know, LogEntry draws them with `ForkLogEntry`, and the union gains `ForkUpdateData` (`src/fork/actions/types.d.ts`). One import and one line per file (two in `opposite.ts`, where the fork is asked first: upstream throws on an undo-style entry that shouldn't be in the log, which `ORPHANS` in the registry lets Undo drop), marked `ktn seam S4`. A new fork action never touches these files again. | No (fork-only actions) |
| S7 | `app/[locale]/inner-layout.tsx` | Wraps upstream's NavBar in `HideOnPlay` (`src/fork/play/HideOnPlay.tsx`), so `/play` can use its own top bar. Three lines: one import and the wrapper's open and close tags. | No (fork-only screen) |
| S8 | `proxy.ts` | The site's base address (`/<locale>`) shows the fork's start page (`src/fork/home/StartPage.tsx`, route `app/[locale]/start/`) instead of upstream's home: a rewrite from `forkStart` in `src/fork/home/proxy.ts`. One import and one changed `return`, marked `ktn seam S8`. Upstream's home links Archive, Stats, Supporters and "Help support", which this copy doesn't run. Also the app's own body limit for `/api`, behind nginx's (review NEW-SEC-1): `forkApi` in `src/fork/server/apiLimit.ts` answers 413 to a request whose Content-Length is over nginx's limit for its path (256k; 512k for notes), before upstream's routes such as `enterPassword`, `timerUpdate` and `setPause` parse it, and sends every other `/api` request on to its route. One more import, two lines at the top of `proxy()`, and the matcher's `api` exclusion narrowed to `api/fork/photos/`. The photo upload stays outside the proxy because the proxy copies a matched request's body and keeps only its first 10 MB. A chunked body has no Content-Length, so for upstream's routes it still relies on nginx's `client_max_body_size`. | No (fork-only page and limit) |
| S9 | `app/api/[gameId]/dataUpdate/route.ts` | After every successful save, `after(() => forkAfterUpdate(gameId))` (`src/fork/server/afterUpdate.ts`): Discord posts, the export at game end and the copy of the game that a restore goes back to (`saves.ts`, [recovery.md](recovery.md)) run once the phone has its answer. Inside the save's transaction, `forkGuard` (`src/fork/server/guard.ts`) refuses with 409 a write whose `expect` (what the phone saw: phase, round, whose turn and which one, no action or combat yet, a combat still open, the agenda not yet resolved, the strategy card a Follow or Skip answers and the answer it replaces, the vote or rider a phone replaces, the phase and round an objective is revealed in, the entry an undo means, how often a point was scored, who holds the strategy cards being swapped, that no component or edict was recorded yet, how many splice picks were made, who holds the Twilight's Fall card being taken (`owner`, null for nobody), the last map tile change) no longer holds, so two phones tapping the same thing at once apply it once. Whatever sent it, it also refuses a save for a faction that isn't in the game, a second "End the game", a second score of an objective that counts once, taking back a point the player doesn't have, a Twilight's Fall card the player already has or that is already face up, putting back a face-up card someone has taken, and an undo-style action with nothing left to take back. It refuses every save while the game is being put back to an earlier moment (`state.forkRestore`), and a /play save from a screen that was opened before the last restore (the save's `restored` isn't `state.forkRestored.id`; `restoreRefusal` in `savesModel.ts`). A save with no guard of its own names the log entries the phone showed that say the same (`same`, with `seq` and `top`); the guard refuses one the phone hadn't shown (`src/fork/actions/sameSave.ts`). A save whose tap id and `step` are already logged is answered `saved already` (`src/fork/actions/repeat.ts`). Two imports, `after` added to the `next/server` import, and three lines, marked `ktn seam S9`. | Candidate (the double-advance race is upstream's too) |
| S10 | `src/components/QRCode/QRCodeButtonWrapper.tsx` | The QR button in the nav bar on upstream's game pages opens `/play/<id>`, the phone-first screen, instead of upstream's `/game/<id>`: `forkJoinUrl` (`src/fork/play/joinUrl.ts`, also behind the Table tab's share link and QR). One import and one changed call, marked `ktn seam S10`; upstream's base address stays its own (S3). `Header.tsx` still builds a QR to `/game/<id>` but upstream no longer draws it, so it's left alone. | No (fork-only screen) |
| S11 | `src/util/model/resolveAgenda.ts` | Repealing a law no longer marks voting as started: `RepealAgendaHandler` set `votingStarted` for every repeal, so after Judicial Abolishment, New Constitution or a law repealed between agendas, the second agenda opened with its vote already running and no step for riders, Political Secret, Veto or Hack Election. Now only the undo of a resolve reopens the vote, and putting a law back (`resolvedBy: "UNDO"`) no longer closes it, so undoing those two agendas returns to the open vote. (Undoing a law repealed by hand is S18.) Two changed lines, marked `ktn seam S11`. Upstream's screens read the same flag and get the same fix; a resolve or an undo without a law works as before. | Candidate |
| S12 | `src/util/model/resolveAgenda.ts` (Mutiny), `src/util/factions.ts` (`computeScoredVPs`, `computeVPs`) | Mutiny voted down takes a point from each player who voted For. Upstream kept a player on 0 from going below by adding a point by hand, and also stopped its running sum at 0 part-way through the objectives, so that player ended on 1, undoing the resolve left the point, and the end check and Discord could differ by one from /play's race. Now a player on 0 isn't one of those who lose a point, nothing is added by hand (so an undo restores everything), and the sum has no floor part-way; only the total in `computeVPs` and /play has one (0, or the points by hand if those are below 0). Upstream's own point displays (`FactionVPs`, `FactionSummary`, `MobileObjectiveGrid`) add the parts themselves and can show -1 if such a player later loses their only other point. A game that resolved Mutiny before this change adds up right too, but undoing that old resolve still leaves its extra point. One changed branch and two changed lines, marked `ktn seam S12`. Only games with Mutiny voted down change, on upstream's screens too. | Candidate |
| S13 | `src/util/model/endGame.ts` | "Back to the game" (and undoing "End the game") goes back to `reopenedPhase` (`src/fork/actions/finalPhase.ts`): the stored `finalPhase`, or, when that is missing or `END`, the phase the strategy cards say. Two phones ending the game together used to store `END`, and no button could reopen the game. `forkGuard` (S9) now refuses the second one; this is for a game already stuck. One import and one changed line, marked `ktn seam S13`. | Candidate |
| S14 | `src/util/model/resolveAgenda.ts` (Covert Legislation, and undoing New Constitution) | The hidden agenda resolves through a second `ResolveAgendaHandler`, which read the same log and so paid the vote's riders a second time: Imperial Rider gave 2 points once anyone had scored one before, or after an undo. It now gets the log without the riders (`withoutRiders`), and so does `/play`'s undo of the hidden agenda (`src/fork/actions/agendaUndo.ts`), which used to take the second point back: the two belong together. Undoing New Constitution, which puts its laws back the same way, gets it too: a winning Imperial Rider kept its point. One helper and two changed arguments, marked `ktn seam S14`. | Yes |
| S15 | `src/context/DBListener.tsx`, `src/context/DataStore.tsx` (`initialize`) | A phone keeps up when it taps before its first live update, or just after somebody else's change. While a tap is being saved the store holds the server's updates back, until the game document has caught up. The log comes separately and just before it, so it was held back and never applied: the phone kept its own log, without the others' newest entries, until the next change from another phone (its own next tap didn't help). Now the game document brings the server's latest log with it. Also, the page's first copy was one object used both as the screen's and as the server's, so the first tap changed both: the first live update then took that tap out of the log, and a refused tap stayed on screen. The clock had the same fault, and one more: a phone whose own clock was ahead of the server's stored time, as it usually is between two saves of the clock, passed over somebody's Pause or Resume until a later save, up to 15 seconds on. Now the time still never goes back, but whether the clock is paused is always the server's to say (`withServerTimers`). One exception to "never goes back": a restore stamps the timers document (`restored`), and a phone whose clock doesn't carry that stamp takes the server's (`timersFromBefore`, `src/fork/server/savesModel.ts`, one line and one import; [recovery.md](recovery.md)). And the listener leaves the phone's game alone when the game document is gone from the database (it threw there), so the screen stays and takes the game again once it is rebuilt (two lines). Two variables, one helper, the two lines that set them and four changed lines, marked `ktn seam S15`, and one type import. Upstream's screens get the same fixes. | Candidate |
| S16 | `app/api/[gameId]/dataUpdate/route.ts`, `timerUpdate/route.ts`, `setPause/route.ts` | Saves of one game wait for each other in the server's memory, first come first served (`saveLine`, `src/fork/server/saveLine.ts`). Each is a transaction on the same documents, and two at once make the database throw one out and try again a second or more later: six phones answering Technology together waited up to 18 seconds. A save that hangs lets the next one go after 4 seconds, and no request waits in line longer than 10, so a phone, which gives up after 20 (`useWrite.ts`), never says "Not saved" of a save still in line. This only saves time: the transaction still keeps the data right, also with a second server process. In `dataUpdate` the reads that need only the phase also go to the database together instead of one after another (`allRead`, same file); `updateActionLog`'s two reads moved to `getLogToUpdate` for that. `setPause` reads its body before the transaction, which could only read it on its first try and lost the tap on a retry. `timerUpdate` also leaves the timers alone when the clock it is sent is from before the last restore (`timersFromBefore`, one more import and one check; [recovery.md](recovery.md)). One import per file, and the lines marked `ktn seam S16`. | Candidate (the reads and `setPause`; the line suits a single process only) |
| S17 | `app/api/[gameId]/updateFaction/route.ts`, `changeOption/route.ts` | A name, a colour or an option is refused with 409 while the game is being put back to an earlier moment (it was answered "saved" and then lost, [recovery.md](recovery.md)), and a name or colour for a faction that isn't in the game is refused too: upstream wrote the name without looking, which added a player with nothing but a name (the Firmament, renamed to the Obsidian while the save was under way), and "Start the action phase" then failed for good. Both checks are `settingRefused` (`src/fork/server/settingGuard.ts`), inside a transaction: the name and the option were blind writes and now save in one, in the game's line of saves (S16). Two imports per file, and the lines marked `ktn seam S17`. | Candidate (the faction check) |
| S18 | `src/util/api/opposite.ts` (`getOppositeHandler`, `REPEAL_AGENDA`) | Undoing a repeal (a law repealed by hand on the Table tab or upstream's header, the Repeal Law card, a law Miscount Disclosed sent back to be voted on again) puts the law back through `ResolveAgendaHandler`. Upstream sent it as a new resolve, so in the agenda phase the open vote closed and the agenda number went up: an agenda was skipped. It is now marked `resolvedBy: "UNDO"`, which that handler already knows (S11): the law and what came with it return, the vote and the agenda number stay. One changed line, marked `ktn seam S18`. No other undo goes through this case. | Candidate |
| S19 | `src/util/model/resolveAgenda.ts` (`getActionLogAction` of both handlers), `src/util/api/opposite.ts` (`REPEAL_AGENDA`) | A repeal took the law's own resolve out of the log whenever it found it in the current turn, as an undo does. The log's turn goes back to the last resolve, so repealing by hand the law that passed as the first agenda removed the line between the two agendas: every phone went back to the first one with both votes mixed, the second was off the screen, and there was nothing to undo. It broke Miscount Disclosed the same way when that elected the law just passed. The other way round, voting again on a law repealed in the same turn removed the repeal and logged no resolve. Now only an undo (`repealedBy`/`resolvedBy: "UNDO"`) removes an entry; a repeal or a resolve by the table is a line of its own, and one Undo takes back just that. Undoing a repeal also no longer pays the riders played on the agenda that is on the table (S14's `withoutRiders`). Two added conditions, one import and one changed argument, marked `ktn seam S19`. | Candidate |
| S20 | `src/util/model/commitToExpedition.ts` (`getUpdates`) | Every commit that left all six expedition slots taken gave Thunder's Edge to whoever had most, and opening a slot took it from its owner, so a slot corrected late in the game (the Table tab, or upstream's panel) took the planet from the player who had conquered it since, and undoing the correction didn't give it back. Now a commit gives it only when nobody has it, as when the sixth slot is first filled, and only taking that commit back takes it away again (`edgeStays`, `src/fork/actions/edge.ts`). A commit that leaves all six taken and finds an owner carries `edge: false` in its log entry, so that its undo knows; every other commit is stored as before. One import and two added conditions, marked `ktn seam S20`. | Candidate |
| S21 | `src/util/model/claimPlanet.ts` (both handlers' `getUpdates`) | The Custodians point went to whoever took Mecatol Rex when nobody held it. Taken off a player by hand and claimed again later, it moved the point from the player who had earned it, and undoing that claim left nobody with it. Now it is given once, while nobody has it (`tokenGone`, `src/fork/actions/custodians.ts`). A later claim from nobody carries `custodians: false` in its log entry, so its undo moves no point and the Log doesn't mention the token; every other claim is stored as before. Upstream's own turn card still says "+1 VP for Custodians Token" in that case (`TacticalAction.tsx`, not changed); the points are right there too. One import, one added condition and one changed line, marked `ktn seam S21`. | Candidate |
| S22 | `src/util/model/scoreObjective.ts` (both handlers' `getActionLogAction`) | A Support for the Throne given and then moved in the same turn left only the new holder in the log, because taking it off the first holder deleted the entry that gave it. Undo of the move then left nobody with it, and one more Undo undid something else. With a `key`, which only this card has, both entries now stay, so the Log shows the whole move and Undo goes back one step at a time. Undo's own handlers, which do remove the entry, are in `src/fork/actions/support.ts` and are chosen in `getForkOpposite` (seam S4). Discord says when a holder loses it, since the post about the one who got it now stays too. The question of S25 reads the two lines of one turn as cancelled (`withoutPairs`, `src/fork/actions/handover.ts`). One added line in each handler, marked `ktn seam S22`. | Candidate |
| S23 | `src/util/model/playComponent.ts` (the relic branch of both handlers), `app/api/[gameId]/dataUpdate/route.ts` (`PLAY_COMPONENT`) | Book of Latvinia used as a component action gives what its card says: 1 point with all 4 technology specialties, otherwise the speaker token. Upstream has the code for it, but its relic branch returns first, so the card was purged and nothing else happened. The server works out which of the two it is when the use is saved and writes it into the log entry (`scored`, or upstream's own `prevFaction`); the save, Undo, "Take it back" and a replay of the log do what the entry says (`src/fork/actions/latvinia.ts`). An entry from before this says neither, so it still only purges the card, and no older game changes. Neither is given when the game doesn't track planets. One import per file, and three lines marked `ktn seam S23`; upstream's code below its early return is left as it is, unreached. Upstream's own component page gets the same effect. | Candidate |
| S24 | `src/util/model/selectEligibleOutcomes.ts` (`getActionLogAction`) | The speaker can change Covert Legislation's kind of outcome before the vote without losing the cards recorded since the first choice. Upstream rewound the turn to that choice, so Assassinate Representative, a rider or Hack Election recorded in between left the log and nobody was told. Before voting starts only the choice itself is now replaced (it becomes the newest log entry); once voting has started it still rewinds, as the votes were cast on the old outcomes, and so does taking the choice back ("None", which upstream's own page sends first when it is changed there). /play takes off a rider on an outcome the new kind doesn't have, in the same tap, and names it before and after (`CovertOutcomes` in `NowAgenda.tsx`); Undo doesn't bring that rider back. A rider left over with the kind unchanged is taken off alone, without the outcomes being sent again, and Undo in the message puts it back. | Candidate |
| S25 | `app/api/[gameId]/dataUpdate/route.ts` (after `forkGuard`) | The table is asked when a card on it should perhaps go to another player with its point: Support for the Throne, when its holder takes a planet from the giver or starts a combat with them; Shard of the Throne, when a player takes a legendary planet or a home planet from its holder (as a law, when a player wins a combat against its holder); the law The Crown of Emphidia, when a player takes a home planet from its holder. The server works that out when the capture or combat is saved and writes it into the log entry (`hands`, `markHandover` in `src/fork/actions/handover.ts`). Every phone's Now screen then shows a question until somebody answers it: one tap moves the card, with the saves the table's own ways to do it use, the other ("Not this time", the fork's own `KEEP_CARD`, which only writes the log) leaves it. Nothing moves without that tap. What is still open is read from the log, so Undo, a restore and a replay need nothing of their own, and an entry from before this never asks. One import and one line, marked `ktn seam S25`. | No (the question is only on /play) |

Planned, not yet added:

- **S6, archive fix.** `processGames` in `app/[locale]/stats/processor.ts` fires
  every game at once with unawaited writes. Better sent upstream than carried here.

## Upstream internals `/play` imports

Not seams (no upstream file is edited), but if an upstream merge breaks the
build in `src/fork/play/`, these are where to look. Beyond the event
constructors and data hooks:

- Rules helpers: `computeRemainingVotes`, `canFactionVote`, `getTargets` and
  `translateOutcome` from `src/components/VoteBlock/VoteBlock.tsx`;
  `computeVotes` from the page file
  `app/[locale]/game/[gameId]/main/phase/agenda/AgendaPhase.tsx`; `computeVPs`
  (`src/util/factions.ts`); `getSelectedActionFromLog` (`src/util/api/data.ts`);
  `getClaimedPlanets`, `getActiveAgenda` and `getAllVotes`
  (`src/util/actionLog.ts`); `getCurrentPhasePreviousLogEntries`
  (`src/util/api/actionLog.ts`); `sortStrategyCards`; `getStrategyCardsForFaction`.
- `setupPhaseComplete` from the page file
  `app/[locale]/game/[gameId]/main/phase/setup/SetupPhase.tsx`, for when the
  game can start; the starting-technology choices are copied from
  `StartingComponents.tsx` (`startingTechChoices` in `logic.ts`).
- Upstream's timers: `TimerContext` (from `TimerProvider` in the shared
  layout), `useSetGlobalPause` and the `timers` document. `/play` activates
  the game timer and the active player's timer as upstream's `GameTimer` and
  `FactionTimer` do (`src/fork/play/Clock.tsx`).
- The results views (`src/fork/play/Results.tsx`) run upstream's replay worker,
  `main/phase/results/game-log.worker.tsx`, by URL, with the starting state
  built as `ResultsPhase.tsx` builds it (copied into `src/fork/play/results.ts`,
  since that page doesn't export it). The copy includes upstream's mapping that
  starts Obsidian as Firmament (Puppets of the Blade renames it mid-game), so
  the worker keys the rounds before the rename as Firmament; `useReplay` copies
  those onto Obsidian, which is the id the views read, and merges the two turn
  counts (turns summed, the longer longest turn). As upstream's `Timers.tsx`
  does, the time view, the Table tab's clock and the game-over times (NowEnd)
  add Firmament's timers, turns and fights into Obsidian's time. Turbopack's dev server can't start the worker (upstream's
  results page fails there too); `next dev --webpack` and production builds
  can.
- `DBConnection` and `useUndo`, for undo's check against the server's newest
  entries.
- `RepealAgendaHandler` (`src/util/model/resolveAgenda.ts`), which the fork
  actions `UNRESOLVE_AGENDA` and `UNREVEAL_SUB_AGENDA`
  (`src/fork/actions/agendaUndo.ts`) run when /play undoes a resolve that had
  riders or Covert Legislation's hidden agenda. Upstream's own undo misses both
  because `RESOLVE_AGENDA` is a turn boundary; if upstream fixes that, drop the
  fork actions.
- The Map tab draws upstream's `GameMap` (`src/components/Map/`) with the same
  inputs as the footer's map (`getMapString`, `getWormholeNexusSystemNumber`,
  `fracturePlanetsOwned`). It reads taps from the tile images' alt text
  (`System 25 Tile`, set in `SystemImage.tsx`), so if upstream changes that text,
  tapping a system stops opening its sheet. The planet-to-tile match is copied
  from `PlanetOverlay.tsx` (`planetsInSystem` in `src/fork/play/logic.ts`).
- Log-entry shapes: `/play` reads `END_TURN`'s `prevFaction`, and relies on
  upstream storing each event as sent except for `REVEAL_OBJECTIVE`,
  `HIDE_OBJECTIVE` and `REMOVE_TECH`, which are rebuilt from `event` alone
  (`src/fork/play/useWrite.ts` handles those).
- Some upstream rules are copied rather than imported, because upstream keeps
  them inline in components: the claim rule (`ActionPhase.tsx`), status-phase
  scoring and reveal (`StatusPhase.tsx`), Checks and Balances
  (`StrategyPhase.tsx`), the voting order (`VotingColumn.tsx`), which bonus
  votes a player is offered and which riders a player may play (`VoteBlock.tsx`),
  and which planets Rapid Mobilization offers (`RapidMobilization.tsx`, copied
  as `rapidMobilizationPlanets`). Each copy in `src/fork/play/logic.ts` names
  its source.

## Upstream internals `/draft` uses

The Milty draft (`src/fork/draft/`) adds no seam. It keeps drafts in its own
collection, `forkDrafts`, which browsers may read one document at a time
(`deploy/ktn/firebase/firestore.rules`). If an upstream merge breaks it, look at:

- Upstream's `create-game` route handler, which `src/fork/draft/server.ts`
  calls in-process with `{factions, speaker, options}`. It relies on the
  `factions` array order becoming `mapPosition` (P1 first), `speaker` being an
  index into that array, and each faction needing `id`, `name` and `color`.
- `getDefaultMapString` and `getFactionSystemNumber` (`src/util/map.ts`). The
  draft's maps are milty.shenanigans.be's, laid over upstream's templates:
  the standard map for 6 players, the "warp" maps for 4, 5, 7 and 8 (whose
  hyperlanes it keeps), and Milty's own map for 3. `miltyLayout()` in
  `src/fork/draft/milty.ts` throws if upstream's template stops matching, and
  `draft-gen-check.mjs` checks every count. The game gets `map-style` "warp"
  for 4, 5, 7 and 8 players.
- `getSystems` (`server/data/systems.ts`), to check slices entered by hand.
- `BASE_OPTIONS` (`server/data/options.ts`), `getFactions`, base data through
  `DatabaseFnsContext.getBaseValue`, and `GameMap` for the preview.
- Copied rather than imported: the hex spiral (`hexGrid.ts`), optimal value
  (`computeNearbyValues` in `MapBuilder.tsx`), the faction filter and colour
  choice (`setup-page.tsx`). The anomaly list in `milty.ts` comes from the
  tile art, since upstream's data has none.

## Upstream internals `/draft/tf` uses

The Twilight's Fall draft (`src/fork/tfdraft/`, routes `app/[locale]/draft/tf/`
and `app/api/fork/tfdraft/`) adds no seam. Its drafts are `forkDrafts`
documents with `format: "twilightsFall"`, so the existing read rule and TTL
cover them. Dealt hands and secret picks sit in `forkDrafts/{id}/private/hands`,
which no rule lets a browser read; the API hands each player their own cards.
That document also holds the draft's seat keys (`seats`,
`src/fork/tfdraft/seats.ts`) and the server-only seed for Council Keleres' draw
(a draft made before the seed existed gets one on its next change). When the
game is created the document keeps only the seats' key hashes, so a phone
holding a seat that asks for its cards gets 410 "The game has been created."
while any other phone gets the usual 403. Tapping a name in "Who's holding this
phone?" asks before it sets that seat up, as /play does. A phone claims a seat with
`POST {action: "claim", player, newKey}`: it makes the key itself and keeps it before it
asks, so a lost answer doesn't lock the player out, and gets a 6-digit PIN back (a taken
seat needs its PIN). It sends the key as `X-Seat-Key` to read that seat's hand and make its
secret and home picks.
The PIN rules are /play's, from the same code (`src/fork/server/seatClaim.ts`;
see `seats-and-notes.md`): the same wrong-PIN limits per client and per seat,
the same daily cap (in the seat record's `misses`), and the same owner. Only
the phone that claimed the seat first may show a new PIN (`newPin`; phones that
joined stay in) or sign the other phones out (`signOutOthers`, with a new PIN);
a joined phone gets 403 "Only the phone that set up this seat can do that."
The "Show a PIN" sheet offers "Sign out other phones" once another phone has joined.
Public picks and undo stay open to anyone; each undo is noted in the draft's
`undoLog` with what it took back and, if the phone sent a key, its seat
(`by`). The TTL doesn't reach that
document: it carries `deleteAt`, but `setup-ttl.sh` has no policy for the
`private` collection group, so an abandoned draft's hands, and a finished draft's key hashes, stay until someone
adds `private` to its list and runs it again. If an upstream merge
breaks it, look at:

- Upstream's `create-game` route, called in-process as the Milty draft does,
  with the Kings as factions and `"TWILIGHTS FALL"` added to the expansions.
- Upstream's `dataUpdate` route, called in-process with `CHOOSE_TF_FACTION`
  (Planet, then Unit) for each King. The Planet choice gives the King that
  faction's home planets, and `getFactionSystemNumber` draws its home tile in
  the King's P# spot. If one of these saves fails, the draft remembers the game it
  made (`made`: its id and a hash of what it was made from) and the next "Create
  the game" finishes that one, so a retry doesn't leave another game and Discord
  thread behind. It sends only the choices the game doesn't have yet: upstream
  answers a repeated `CHOOSE_TF_FACTION` by taking its log entry out. Picks changed
  in between make a new game.
- `getDefaultMapString` for each player count (standard at 3 and 6, warp at
  4, 5, 7 and 8), through the Milty draft's `miltyLayout` in
  `src/fork/draft/milty.ts`, which throws if upstream's template stops matching
  Milty's map. The game gets the same map style.
- Not from upstream: the reference-card priority numbers (`cards.ts`, from the
  rulebook's list) and the Nucleus and Milty EQ layouts (`layouts.ts`, which
  drop places from Milty's slices and deal them before the draft).

## Things that need no seam

- **Cron.** `/api/process-games` only checks that an `X-Appengine-Cron` header
  exists. nginx strips that header and blocks the path; the `cron` service in
  `deploy/ktn/docker-compose.yml` calls it on the Docker network.
- **Docker.** Everything lives in `deploy/ktn/`, so upstream adding its own
  Dockerfile won't collide.

## Local development

Same as upstream's README (Firestore emulator on port 8020). On a machine with a
system libvips (Arch has one), install with `SHARP_IGNORE_GLOBAL_LIBVIPS=1 npm ci`
or sharp tries to compile itself and fails.

A production build against the emulator (for end-to-end runs on a small bundle):
build with `NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST=127.0.0.1:8020 NEXT_PUBLIC_TI_PROJECT=demo-ti npm run build`,
then start with `FIRESTORE_EMULATOR_HOST=127.0.0.1:8020 NEXT_PUBLIC_TI_PROJECT=demo-ti GOOGLE_CLOUD_PROJECT=demo-ti
GOOGLE_APPLICATION_CREDENTIALS=<file> npx next start -p 3000`. In production the server always loads a credential
(S1), so `<file>` is a stand-in such as
`{"type":"authorized_user","client_id":"x","client_secret":"x","refresh_token":"x"}`; nothing is sent with it
while the emulator is set. The build writes `build/` beside `next dev`'s `build/dev`, so stop the dev server first
only to save memory.
