# When something breaks during a game

Print this before the game and write the game's code here: **GAME = ____________** (the last part of the game's address). `SITE` is `https://ti.kautiontape.com`. How it works: [recovery.md](recovery.md).

- **Nobody reloads.** A phone with the game open keeps showing it when the server, the database or the internet is gone, and works again by itself afterwards. A reloaded page shows nothing until then; if it still doesn't, reload it once more.
- **Nothing saved is lost.** Every change a phone showed as saved is in the database, and in a copy outside it. Only a tap that answered "Not saved" needs tapping again.
- **A restore can be undone.** The list keeps the game as it was before a restore, as "Before the restore by …". Restoring that puts things back.

| What you see | Case |
|---|---|
| The game is wrong: wrong turn, things missing, a mistake many steps back | 1 |
| The game screen stopped working right after a new release | 2 |
| A phone on mobile data works; or phones say "This phone is offline" | 5 |
| Mobile data fails too, every tap says "Not saved" at once | 3 |
| Mobile data fails too, taps say "Saving…", then "Not saved" up to 20 seconds later | 4 |
| "Not saved" at once, but the site loads and a new page says "No game with the code" | 4, last lines |

## 1. The game is wrong

One wrong tap: **Log** tab, **Undo**. Each tap takes back one change.

More than that, or a damaged game: nobody taps anything until it is put back.
1. On any phone: **Table** tab, **Restore an earlier moment**. Or `SITE/restore/GAME`.
2. Pick the moment by its time and last change ("Sol scored Diversify Research"). Newest is on top. If anybody tapped after the damage, the top ones are damaged too and usually say "Looks damaged" (far fewer log entries): pick one from before them.
3. Type your name, tap **Put the game back**. It says about how many changes will be gone.
4. Tap **Back to the game**. Every phone shows "The game was put back", without a reload. Tap OK and carry on.

Wrong moment: restore "Before the restore by …", near the top of the same list. Phones stuck on "Putting the game back…": after 15 seconds they offer **Open Restore**; there, tap **Finish it**. "The copies can't be reached": wait, nobody taps, try again. If **Cancel the restore** is offered, nothing had changed yet: tap it to play on.

The same from a terminal, if the screen doesn't work (a game with a password needs the screen, on a phone that has entered it):

```sh
curl -s 'SITE/api/fork/restore/GAME?text=1'     # the moments, newest first, in UTC (table time + 5 h)
curl -s -X POST -H 'Content-Type: application/json' -d '{"to":"NUMBER-FROM-THE-LIST","by":"Shawn"}' SITE/api/fork/restore/GAME
```

Skip moments marked `LOOKS DAMAGED`. Sending the same command again finishes a restore that stopped halfway; `-d '{"cancel":true}'` cancels one that hadn't changed anything yet.

## 2. A bad release

Phones with the game open may still work; leave them open. Put the release from before it back on ktn. Tonight that is `sha-072fd82`; in general it is `sha-` plus the first seven characters of the last good commit on `ktn`.

```sh
ssh ktn
cd /opt/services/ti-assistant
docker pull ghcr.io/kautiontape/ti-assistant:sha-072fd82
docker tag ghcr.io/kautiontape/ti-assistant:sha-072fd82 ghcr.io/kautiontape/ti-assistant:latest
docker compose up -d --force-recreate app
docker logs --tail 20 ti-assistant              # "Ready" within a few seconds
```

Then reload the phones once. Don't push to `ktn` until the fix is ready: every push deploys the newest build. `sha-072fd82` can't restore and makes no copies, so do case 1 first if the game is damaged too, or if a restore stopped halfway: that release would save new changes onto the half-restored game.

## 3. The server is down

```sh
ssh ktn 'docker ps -a --filter name=ti-assistant'                    # is it running?
ssh ktn 'cd /opt/services/ti-assistant && docker compose up -d'       # start it
ssh ktn 'docker logs --tail 50 ti-assistant'                          # it keeps stopping after a release: case 2
```

If ktn can't be reached: play on from the phones' screens and on paper.

## 4. The database is down

Nothing can be saved until Google's database answers again (`status.cloud.google.com`, Firestore). Open `SITE/api/fork/restore/GAME/sheet` on a laptop: the table sheet comes from the newest copy and doesn't need the database. Print it or leave it open and play on paper. When it is back, enter what happened meanwhile, or only the points.

If the database comes back without the game: open `SITE/restore/GAME` and restore the newest moment that doesn't look damaged. Seats, notes and messages come back too.

## 5. No internet at the table

Make one phone a hotspot and put the others on it. With no connection at all, play on from the phones' screens and on paper.

## Finishing on paper

One person keeps the record, starting from the table sheet or, without it, from any phone's **Table** tab. The sheet has everything on record, also the seats round the table, but not hands, tokens or trade goods. Write down as you go: round and phase; who holds which strategy card and who has passed; each objective scored and by whom; other points (Custodians, Imperial, Support for the Throne, agendas, relics); laws; the speaker. Planets, technologies and cards lie on the table. When the site is back, entering the points and the round is enough for the record.
