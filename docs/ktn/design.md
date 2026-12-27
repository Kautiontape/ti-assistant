# Fork design kit

The fork's screens (`/play`, `/draft`) share one kit: `src/fork/ui/kit.tsx`
and `src/fork/ui/kit.module.scss`. There is no UI library. Adding one would
change upstream's `package.json` and lockfile, which conflict on every
upstream dependency bump. Behaviour that a library would give (dialogs,
popovers) is built on plain React and fixed positioning.

Screen layout (top bar, columns, tabs, map, draft slices) stays in each
screen's own module, today `src/fork/play/play.module.scss`. Every root element
carries `kit.root` and its screen's `.root`.

## One look per job

| Job | Look | Component | Examples |
|---|---|---|---|
| Act: does the step, or asks to confirm it | A rectangle with a verb. One primary (filled) per step; the rest are secondary. Dashed when acting for another player. | `Button` | Tactical, End turn, Pass, Confirm, Take it back, Do it for Sol |
| Open: shows the next step's options or more about something | A full-width row with a chevron (›), or an arrow (↗) for another page or a file to save (`download`). A row that opens more in place turns its chevron down while open. | `RowLink` in `Rows`; `More` for text or options that open in place | Points changed?, Take a planet, Start a combat, a player in the race; The steps of the phase, Advanced options |
| Pick and act: a list where a tap acts at once | A row with an accent verb at the end | `RowAction` | planets to take, objectives to score, techs to research |
| Choose: sets something on this screen; never writes to the game | Pills with a radio mark, under a question; the chosen one is filled. Rows with a radio mark for long lists. A switch for on or off. − and + either side of a number; `step` sets how far one tap moves it (0.5 for the draft's slice limits). | `Choices`, `Switch`, `Stepper` | Whose points changed?, Against whom?, the map overlay, theme, how many slices |
| Learn: a game thing's text | The name with a dotted underline; opens a popout (a bottom sheet on a phone, beside the name on a wider screen, a preview on mouse hover) | `Cite` | techs, relics, leaders and abilities in a player's sheet |
| State: shows status | A flat, borderless tag; never tappable. "Now" has a dot. | `Tag` | Passed, Speaker, Played, Up: Sol |

Two kinds of change confirm before writing, with a sentence that says who gains
what: transfers between players (Support for the Throne, Checks and Balances,
Thunder's Edge on a tie, a new speaker) and anything chosen from pills.

## Strategy cards

`CardTag` draws a card in its colour (upstream's `card.color`): filled while
it's available (unpicked in the strategy phase, unplayed in the action phase),
an outline once it's picked, played or out of play. A tap shows its text.
Inside a row or button it's drawn `still`, since a button can't hold another.

## Colours

- Player colours are `--p-<colour>`. TI has no white pieces, so black is drawn
  near-white on the dark theme and near-black on the light one.
- Strategy cards are `--sc-<card.color>`, with `-ink` (text on the fill) and
  `-line` (outline). Fills carry their text at 4.5:1 or more; lines sit on the
  panel at 6:1 or more.
- The accent is a neutral tinted blue (Shawn's pick, 2026-10-24): light on the
  dark theme, slate on the light one. The tint keeps it apart from the black
  player's near-white, and it's far from Trade's turquoise, which the earlier
  teal wasn't. Its text and fills hold 8:1 or more in both themes.

## Charts

The results views (`src/fork/play/Results.tsx`) draw plain SVG: 2px lines in
each player's colour, a dot on the chosen round with a 2px ring in the panel
colour, hairline gridlines, axis text in `--faint`. The player colours are the
game's and some sit close together (blue and purple fail a colour-blind check),
so a chart never relies on colour alone: the legend lists every player with
their value, tapping one highlights their line and labels it by name, and each
chart has a table view.

## Toasts

A save shows a toast for 6 seconds, with Undo. A save that did not work says so in a first line of its own, in
bold ("Not saved."), then why in plain words, and last what was tapped, in quotes. It sits above an open sheet,
and stays until it is tapped.

## Sheets

`Sheet` is a bottom sheet on a phone and a centred dialog from 700px. On a
screen 1180px or wider, a sheet about a thing (`dock`: a player, their technology tree, a system)
opens as a column beside the screen, unless the device setting says "Over the
screen". Escape closes it; focus returns to what opened it.

Back (the phone's button or swipe, the browser's arrow) closes the newest open sheet or popout and stays on the page;
with none open it leaves the page. The kit does this for every `Sheet` and every popout that was tapped open, on any
screen and any page (`src/fork/ui/back.ts`): a window adds a step to the browser's history while it is open. So a new
kind of window is a `Sheet`, or calls `useBackCloses`. What is worth keeping when its sheet closes is kept outside the sheet
(notes and half-written messages are), since Back does exactly what ✕ does.

Browsers have a rule against pages that trap Back: a step added before the player has touched the page is skipped by the
Back button. So on a game opened from a link, Back leaves if it is the very first thing the player does, even with "This
device" open. After any tap it closes the window. Nothing in the page can change that.

With details beside the screen, the Map tab has "Expand the map" (Shawn's ask,
2026-10-24): the map spans both columns, and a system's sheet opens over its
right edge. The map's Zoom and Expand buttons sit above it, at the left on a
wide screen, so the docked sheet never covers them.

On a desktop (1180px and wider) the draft has its own layout: a strip of who's up that never leaves the screen, what there is to pick, and a rail where a slice or faction opens (Shawn's choice, 2026-12-23).

## Device settings

Kept in localStorage per device, not per game, in the sheet behind the top
bar's seat button:

- `play-always-actions`: "Always show actions", a switch, for a shared iPad or laptop.
  The Now tab shows whoever is up's controls, and the log marks those writes
  as from the shared screen (`actor.table`).
- `kit-dock`: where details open on a wide screen.
- `kit-text`: text size. Upstream's `site.css` sets the root font size to
  `clamp(16px, 1.25vw, 32px)`, so the kit sizes text from its own `--fs`
  (16px; 15px on a desktop window; 14, 16 or 18px by the setting).
