# Seats, private notes and direct messages

`/play` has two kinds of "who is this phone". They are kept apart on purpose.

- **The seat on the phone** (`play-seat-<gameId>` in localStorage) sets what the phone
  leads with: whose turn it highlights, who "You" is. It never limits where anyone can act.
  Anyone can still do anything for anyone, on any phone, or on the shared screen.
- **The seat key** (this page) proves to the server that a phone holds a seat. It only
  gates reading *private* things: the player's notes and direct messages.

A phone with no key (watching, a shared screen, a server that can't be reached) plays
exactly the same. It just has no notes.

## How a seat is claimed

1. In the "This device" sheet, pick a seat. That only sets the phone's focus; nothing
   is claimed, so a mis-tap costs nobody their seat.
2. **Free seat:** the seat panel (in "This device", "Your notes" and "Messages") asks
   "Keep private notes and messages for X on this phone?". "Set up X on this phone"
   claims it (`POST /api/fork/seat/<gameId>` with `{faction, newKey}`): the phone makes a random
   secret key, the server a 6-digit PIN; the server stores only their SHA-256 hashes, and
   returns the key and PIN. The key goes in localStorage `play-seat-key-<gameId>`. The phone
   keeps the key (in the set-aside slot of step 5) *before* it asks, so if the claim is saved
   but its answer is lost (a restart, a Wi-Fi drop), "Try again" or a second claim finds the
   seat already opens to this phone, instead of asking it for a PIN nobody has seen; the PIN
   then comes from "Show a PIN for another phone". A claim without `newKey` (a phone still
   running an older app) gets a key made by the server, as before. The PIN is shown once:
   "Another phone can join this seat with PIN 123456". This phone is the seat's **owner**
   (its key is the record's `keyHash`). Once the seat is set up, the owner's seat panel
   offers "Show a PIN for another phone" if it was missed; that replaces the PIN (phones
   that already joined stay in).
3. **Taken seat:** the phone is asked for the PIN (`{faction, pin}`). If it is right, the
   server returns a *second* key for the same seat (keys are stored as hashes, so the
   first one can't be handed out again). Both phones keep working. A seat holds at most 8
   keys; the oldest joined ones drop off after that (never the owner's). A joined phone
   reads the seat like the owner but can't show a PIN or sign anyone out ("Only the phone
   that set up this seat can do that.", 403).
   **"Sign out other phones"** (owner only, shown once another phone has joined; POST
   `{faction, signOutOthers: true}` with the owner's key), after a confirm, drops every
   joined key and sets a new PIN, shown once like a claim's. The old PIN no longer joins.
   If the owner's phone is lost (or its key cleared), nobody can show a new PIN, sign
   phones out or free the seat; phones that joined keep reading it (assumed; a seat's
   first phone was always the only way to show a PIN).
4. Wrong PINs: 5 per 10 minutes per game, seat and client, and 30 per 10 minutes per game
   and seat from anyone, counted in memory (a restart resets them). The client is the
   `CF-Connecting-IP` header (the site is behind Cloudflare, so nginx's `X-Real-IP` is a
   Cloudflare address shared by everyone), else `X-Real-IP`, else the first
   `X-Forwarded-For` hop, else "unknown". Anyone reaching the server directly can fake
   `CF-Connecting-IP`, but still stops at the seat's 30. Over either limit the server
   answers 429 ("Too many wrong PINs from here." or "… for this seat.") until the window
   passes. A guesser locks out only their own client, so the owner's second phone can
   usually still join. A successful join resets that seat's 10-minute count and the joiner's client
   count. Phones on one Wi-Fi share a client, so the owner showing a new PIN
   (or signing others out) clears every count for the seat, each client's too (assumed:
   guesses at the old PIN say nothing about the new one). Each try is checked and counted
   in one step before the server looks at the seat, so tries sent at once can't get past
   the limit.
   On top of that, a seat takes at most 50 wrong PINs a day (UTC), counted in the seat
   record (`misses: { day, n }`, in the claim transaction, so a restart doesn't reset it
   and a retried transaction doesn't count twice). Past that every client gets 429 "This
   seat has had too many wrong PINs today. The phone that set it up can show a new PIN.",
   even with the right PIN, until the next day or until the owner shows a new PIN or signs
   the other phones out, which resets it. A joined phone can't reset it.
5. A phone that changes seat keeps the old one: the old key is set aside on the phone
   (`play-seat-key-<gameId>-<faction>`) and comes back if it switches back (that is not a
   new claim), so switching never costs the seat or its PIN.
6. **"Not my seat"** in the seat panel gives the seat up (`DELETE` on the seat route), after
   a confirm. On the owner's phone it frees the whole seat, every joined phone too. Only a
   seat with no notes and no messages can be freed; otherwise the server's refusal is shown
   and the seat stays. On a phone that joined ("Remove this phone from X's seat? The phone
   that set it up keeps it."), only that phone's key goes, even if the seat has notes or
   messages: they stay with the owner. In "This device" the phone then goes back to
   "Nobody's: just watching".

`GET /api/fork/seat/<gameId>` returns `{ faction, claimed }`: the seat this phone's key
opens (or `null`) and which seats have been set up on any phone (nothing else about them).
For the key's own seat it adds `owner` (true on the phone that set it up) and, for the
owner only, `others` (how many phones joined).
The phone uses `claimed` to tell a free seat (the confirm) from a taken one (the PIN box).
The "Whose phone is this?" picker marks each set-up seat "set up on this phone" (a key on
this phone opens it) or "set up on another phone", and shows no marks when the server can't
be reached.

The server code is `src/fork/server/seats.ts`, with the PIN limits, the daily cap, the
owner's rights and what a claim does to a seat record in `src/fork/server/seatClaim.ts`.
/play's state is `forkPrivate/<gameId>.seats`
(`{ [factionId]: { keyHash, pinHash, claimedAt, moreKeyHashes?, misses? } }`; `keyHash` is the owner's key, `moreKeyHashes` the joined phones', `misses` today's wrong PINs). Routes read the key
from the `X-Seat-Key` header with `seatsForRequest(gameId, req)`, which returns the faction the
key opens (if any), the name its data is stored under, and which seats are set up. The download
uses the shorter `seatFromRequest`, which returns the faction or `undefined`. Features that read private things (notes, DMs) use that and never take a seat from a URL or body.

The Twilight's Fall draft's seats (`src/fork/tfdraft/seats.ts`, state in
`forkDrafts/<id>/private/hands.seats`; see `README.md`) use that module too, so
everything in steps 3 and 4 above holds for them: the same limits (keyed
`tfdraft:<id>:<player>`, so they never mix with a game's `play:<gameId>:<faction>`), the
same daily cap, the same key made by the phone before it claims (kept in
`tfdraft-newkey-<id>-<player>` until the server answers) and the same owner-only new PIN and "Sign out other phones". Only the
draft's checks, messages and PIN salt (`tfdraft:<id>`) differ, and a draft seat
can't be given up. One difference in practice: a phone that opens someone else's free seat (to see
their cards or pick for them) is asked first, and then sets that seat up, so it is the seat's owner, and the
player's own phone joins with the PIN. The PIN sheet says so (assumed: acting for
someone is allowed, and the owner is whoever set the seat up).

### The Firmament and the Obsidian are one seat

Puppets of the Blade turns the Firmament into the Obsidian mid-game, and Undo turns it back.
It is the same player, so the same seat (`src/fork/notes/sides.ts`, used by the server and
the phone): the key, PIN, notes and messages keep working, and nobody else can claim the
"new" seat. Nothing is moved in the database. The seat, its notes and its messages stay
stored under the name it was set up with, and the routes answer with the name that is in the
game now and accept either. Wrong PINs count for both names together. On the phone, a key set
aside, unsaved notes, a half-written message and what has been read are found under either
name. A game from before this rule, where both names were set up, keeps them as two seats.

## Notes

- Text up to 20,000 characters, plus up to 12 sketches. A sketch is a list of strokes
  (colour, width, points) on a blank page or over the map. They are stored as vectors, not
  pictures: at most 300 strokes, 500 points per stroke and 20,000 points in all.
- Stored in `forkNotes/<gameId>__<factionId>` (the sketches as one JSON string).
  `deploy/ktn/firebase/firestore.rules` has no rule for `forkNotes` or `forkPrivate`, so a
  browser can't read either. `deleteAt` is copied from the game, and
  `deploy/ktn/firebase/setup-ttl.sh` turns on the TTL policy for `forkNotes`
  (**run it once**; it's idempotent). The game's newest private copy in the bucket holds
  its notes and messages too and doesn't expire ([recovery.md](recovery.md)).
- `GET`/`PUT /api/fork/notes/<gameId>` read and write the caller's own notes only, found
  from the key. No key, or a key that opens no seat, is a 403. A save names the seat its notes
  are for (`?seat=`) and gets a 409 if the key is for another one. The writer's key is checked
  against the seat in the same transaction as the write (`stillHolds` in `seats.ts`), so a seat
  given up meanwhile can't be left with a note.
- The phone saves 0.8 s after the last change and shows "Saved". If the server can't be
  reached, the latest version is kept in localStorage (`play-notes-draft-<gameId>`, one per seat) and
  retried every 5 seconds and when the phone is back online. A save names the saved copy
  it was made from (`?base=`, that copy's `savedAt`, or `none`). If another phone of the seat
  has saved since, the server answers 409 with the copy that is there and the sheet asks which
  to keep. A page that sends no `base` (one from before December 2026) saves as before: the
  later save wins. A version kept on the phone from earlier remembers which saved copy it was
  made from (`base`, its `savedAt`); if the notes were saved again since (and not by this
  phone's own save whose answer was lost, `sent`), the sheet asks which to keep instead of
  putting the old version over them.

## Direct messages

One-to-one messages between two seats. There is no table channel and no group chat: players
talk over the table in public, and only secrets go to a DM.

- **Who can send:** a phone with a seat key, to any other seat in the game that a phone has
  set up. A free seat can be set up by anyone with the game code, and whoever does reads its
  messages, so a message to one is refused (409, checked in the send's transaction) and the
  sheet says so instead of offering a box: the player opens the game, picks their seat and
  taps "Set up X on this phone". (Until December 2026 such a message was accepted and waited
  for whoever took the seat.) The sender is the seat the key opens,
  never anything in the URL or body. Up to 1000 characters a message, 20 messages a minute
  per seat and game (in memory, like the PIN limit), 300 messages or 120,000 characters per
  conversation. No sending once the game is over.
- **Stored in** `forkMessages/<gameId>__<a>__<b>` (the two factions, sorted), one document per
  pair holding the conversation as an array `{f, t, at, id?}`. Capped as above so it stays far
  under Firestore's 1 MB limit. Like `forkNotes`, `firestore.rules` has no rule for it, and
  `deleteAt` is copied from the game; `setup-ttl.sh` turns on its TTL policy (**run it once**).
- `GET`/`POST /api/fork/messages/<gameId>`: GET returns the caller's own conversations (one
  read per other seat) and `claimed`, the seats that are set up; POST `{to, text, id}` sends. No key, or a key that opens no seat, is a 403.
  `id` is made by the phone for each message: the same id from the same seat is stored once, and
  a repeat (the first answer was lost) gets the stored line. It is never sent to a phone. The
  writer's key is checked against the seat in the same transaction as the write, so a seat given
  up meanwhile can't be left with a message.
- **Live updates:** phones can't listen to server-only documents, so they poll: every 6 s
  while the Messages sheet is open, every 30 s otherwise (the unread count on the Table tab),
  not at all while the page is hidden. What a phone has read is kept in localStorage
  (`play-dm-seen-<gameId>-<seat>`), so the unread count is per phone.
- **A half-written message** stays on the phone (`sessionStorage`,
  `play-dm-draft-<gameId>-<seat>-<other>`) when the sheet closes or the page reloads, until
  it is sent.
- **A seat with messages is kept**: "Not my seat" is refused for it (like a seat with
  notes), so whoever claims it next can't read them.

### When messages open

- **During the game:** only the two seats in a conversation can read it. Not the other
  players, not the game document, the log, the replay, the download or Discord.
- **Once the game has been over for 10 minutes** (phase END, `DM_OPEN_GRACE_MS` in
  `src/fork/dms/model.ts`; the 10 minutes are the run's assumed choice, Shawn may change
  `DM_OPEN_GRACE_MS`): every conversation is readable by any phone that holds a seat key
  for the game (any seat, claimed on that phone), in the sheet's "All messages" view in time
  order. A person with only the game code and no key still can't; but at that point a free
  seat can be claimed, which is how the code alone has always worked. Opening them at the
  end is deliberate: Shawn wanted them open and will decide later if that is too invasive.
  To close them again, change `readSeat`/`readAll` use in `app/api/fork/messages/[gameId]/route.ts`.
- **Why the wait:** without it, anyone with a seat could end the game, read every
  conversation and go straight back to the game (and a mis-tapped End did the same to every
  phone with Messages open). The server keeps `forkPrivate/<gameId>.endedAt`, its own time
  when it first saw the game over; `endState` in `src/fork/server/messages.ts` keeps it in
  step with the live phase (set at END, removed otherwise), run by `afterUpdate.ts` after
  every save and by every reader, so a reader that finds END without it starts the wait then.
  Messages are open only while the game is in END and `endedAt` is 10 minutes old. Going
  back to the game closes them again; the next end starts a new wait. The GET's `over` means
  "open". Sending stays refused from the moment the game ends. The game-over screen says when
  they open ("in about N minutes", counted from the END_GAME log entry), the End confirm
  says they will, and "Back to the game" asks first.
- **The export:** the permanent copy (`exportGame.ts`) includes a `messages` list only while
  they are open, and `forkPrivate.exportedMessages` remembers whether the file holds them. A
  game exports when it ends (without them), and again when they open: a timer in
  `afterUpdate.ts` (lost on a restart), the daily job, or a download, whichever comes first.
  It exports again if it changes (a photo too). If the game goes back on after they opened,
  `afterUpdate` exports at once without them, so the app and the file agree. Downloading it
  in the app (`/api/fork/download/<gameId>`, Table tab, "Download the export") keeps the list
  only while they are open and for a phone whose seat key opens a seat in the game, the same
  rule as "All messages"; anyone else gets the file without it.

## What is private, and what is not

Private: a seat's notes and sketches, its direct messages (until the game has been over for 10 minutes), and the seat's key and PIN hashes. They are not in
the game document, the log, the replay, the download (`/api/<id>/download`) or the Discord
posts. The daily export (`src/fork/server/exportGame.ts`) copies the game and its log, plus the direct messages once they are open.

They are also copied to the bucket under `saves-private/<gameId>/`, with the game's password hash and Discord settings, so that a game lost from the database can be rebuilt with its seats, notes and messages ([recovery.md](recovery.md)). No route reads that path back to a browser; `fs-recovery-rebuild.mjs` asks 46 routes, as nobody and as another seat, and none answers with any of it. Anyone who can read the bucket can read them, as with the Firestore project.

Not private:

- Anyone with the PIN can read the seat's notes and messages, and the PIN is shown on screen.
  A phone that joined with it keeps reading until the owner signs the other phones out.
- A seat's notes can be read by anyone who can read the Firestore project or the server
  (they are not encrypted).
- Acting: anyone can still act for anyone. Seats never restrict that.
- Seats are not accounts. Someone at the table who sees a phone's screen sees its notes.
