# When something breaks during a game

Print this before the game and write the game's code here: **GAME = ____________** (the last part of the game's address). `SITE` is `https://ti.kautiontape.com`. How it works: [recovery.md](recovery.md).

- **Nobody reloads.** A phone with the game open keeps showing it when the server, the database or the internet is gone, and works again by itself when they come back. A reloaded page shows nothing until they do.
- **Nothing saved is lost.** Every change a phone showed as saved is in the database, and a copy of the game goes to the bucket after each one. Only a tap that answered "Not saved" needs tapping again.
- **A restore can be undone.** The list keeps the game as it was before a restore, as "Before the restore by …". Restoring that puts things back.

| What you see | Case |
|---|---|
| The game is wrong: wrong turn, things missing, a mistake many steps back | 1 |
| The game screen stopped working right after a new release | 2 |
| Every tap says "Not saved" at once, and the site loads on no device | 3, then 5 |
| Taps say "Saving…", then "Not saved" after 20 seconds; pages never finish loading | 4 |
| Phones on the house Wi-Fi fail, a phone on mobile data works | 5 |

## 1. The game is wrong

One wrong tap: **Undo** on the phone. Each tap takes back one change, as far back as you go on.

More than that, or a damaged game:

1. On any phone: **Table** tab, **Restore an earlier moment**. Or open `SITE/restore/GAME`.
2. Pick the moment by its time and last change ("Sol scored Diversify Research"). Newest is on top.
3. Type your name, tap **Put the game back**. It says how many changes will be gone.
4. Every phone shows "The game was put back" within seconds, without a reload. Tap OK and carry on.

Wrong moment: restore "Before the restore by …" from the same list. If the list says a restore didn't finish, tap **Finish it**.

The same from a terminal, if the screen doesn't work (a game with a password needs the screen, on a phone that has entered it):

```sh
curl -s 'SITE/api/fork/restore/GAME?text=1'     # the moments, newest first, in UTC (table time + 5 h)
curl -s -X POST -H 'Content-Type: application/json' -d '{"to":"NAME-FROM-THE-LIST","by":"Shawn"}' SITE/api/fork/restore/GAME
```

`"to":"newest"` takes the top one. Sending the same command again finishes a restore that stopped halfway.

## 2. A bad release

Phones that already have the game open may still work; leave them open. Put the release from before it back on ktn. Tonight that is `sha-072fd82`; in general it is `sha-` plus the first seven characters of the last good commit on `ktn`.

```sh
ssh ktn
cd /opt/services/ti-assistant
docker pull ghcr.io/kautiontape/ti-assistant:sha-072fd82
docker tag ghcr.io/kautiontape/ti-assistant:sha-072fd82 ghcr.io/kautiontape/ti-assistant:latest
docker compose up -d --force-recreate app
docker logs --tail 20 ti-assistant              # "Ready" within a few seconds
```

Then reload the phones once. Don't push to `ktn` until the fix is ready: every push deploys the newest build. `sha-072fd82` is from before the restore screen existed: with it running there is no restore and no new copies (Undo works, and the copies already made stay in the bucket). So if the game is damaged too, do case 1 first, then roll back.

## 3. The server is down

```sh
ssh ktn 'docker ps -a --filter name=ti-assistant'                    # is it running?
ssh ktn 'cd /opt/services/ti-assistant && docker compose up -d'       # start it
ssh ktn 'docker logs --tail 50 ti-assistant'                          # it keeps stopping after a release: case 2
```

Once it is up the phones work again without a reload. If ktn can't be reached at all, nothing can be fixed from the table: play on from the phones' screens, which show the game as last saved, and on paper.

## 4. The database is down

The app is up but can't read or write the game, and nothing can be saved or restored until Google's database answers again (`status.cloud.google.com`, Firestore). Open `SITE/api/fork/restore/GAME/sheet` on a laptop: the table sheet comes from the newest copy and doesn't need the database. Print it or leave it open, and play on from it on paper. When the database is back the phones work again without a reload; enter what happened meanwhile, or only the points.

If the database comes back without the game: open `SITE/restore/GAME` and restore the newest moment. That rebuilds the game with its seats, notes and messages, and seated phones stay seated.

## 5. No internet at the table

The site isn't in the house, so a phone on mobile data still reaches it. Make one phone a hotspot and put the others on it; they carry on without a reload. With no connection at all, the phones keep their last screen: play on from them and on paper.

## Finishing on paper

One person keeps the record. Start from the table sheet or, without it, from any phone's **Table** tab. The sheet has each player's points and where they came from, the public objectives and who scored them, the laws, the strategy cards, the speaker, the order of play, who has passed, and each player's technologies and planets.

Write down as you go: round and phase; who holds which strategy card and who has passed; each objective scored and by whom; other points (Custodians, Imperial, Support for the Throne, agendas, relics); laws; the speaker. Planets, technologies and cards lie on the table and need no writing down. When the site is back, entering the points and the round is enough to have the result on record.
