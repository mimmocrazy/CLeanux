---
name: CLeanux
description: A system manager for Linux that draws what your computer is made of, to scale, and asks before it changes anything.
colors:
  canvas: "#0f0f11"
  surface-1: "#1b1b1e"
  surface-2: "#232327"
  hairline: "#26262a"
  ink: "#f5f5f7"
  ink-muted: "#acacb4"
  ink-faint: "#8f8f98"
  danger: "#ff6961"
  safe-text: "#69d98d"
  safe-bg: "#192a22"
  check-text: "#f8c153"
  check-bg: "#2d2619"
typography:
  display:
    fontFamily: "Inter Variable, system-ui, sans-serif"
    fontWeight: 600
  body:
    fontFamily: "Inter Variable, system-ui, sans-serif"
    fontWeight: 450
  data:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontWeight: 500
---

<!-- Written in Phase 64, replacing the "Dark Matte" text. The front matter carries the night
     palette; src/app.css is the source, and tests/phase-16c and tests/phase-30 keep the two in step. -->

# Design System: CLeanux

## Overview

**The data is the picture.** Every large coloured shape in the app is something on this machine,
drawn to scale from a measured figure. Around those shapes the interface is quiet: neutral ink, one
typeface, no boxes. Take the data away and no colour is left on the page.

Two themes, night and paper, with the same tokens under the same names.

The mode is Operate: a person comes to look at something, decide,
and leave. A picture earns its place by answering a question faster than the list beside it.

## The three pictures

Each one lives where its data does. A fourth picture needs a fourth kind of data.

| Picture | What it shows | Where |
|---|---|---|
| **Volume** (`DiskSlab`) | One disk as a solid slab, cut into what fills it. The part that can be freed lifts out of it. | Home, Cleaner, Docker's reclaim block |
| **Mosaic** (`DiskMosaic`, `AppMosaic`) | Many things of different sizes, each a tile whose area is its size. | Disk usage, Installed |
| **Stream** (`AppFlow`) | How a total was shared out over time, one band per application. | Running |

`Silhouette`, one solid shape per reading history, is the small version for Home's four instruments.

Rules they all keep:

- **To scale, or not drawn.** Area, width and height come from a measured figure. When a part is too
  small to draw, it is folded into a tile that says how many things it holds.
- **Nothing invented.** Time that was not measured is not interpolated. A size that is unknown is
  counted apart, in words, and never added as zero.
- **The picture and the list are one thing.** Pointing at a row lights its tile and the other way
  round. Picking a tile does what picking its row does.
- **The list is the accessible version.** The canvas is hidden from assistive technology; every
  figure in it also exists as text beside it.
- **The picture never changes the system.** A click selects or navigates. Deleting always goes
  through the action bar and its dialog.

## Colors

- **Neutral**: `canvas` is the page. `surface-1` to `surface-3` are the few things that sit on it: the
  rail, inputs, the action bar. `hairline` separates only where space cannot.
- **Ink** has three weights: `ink` for what is read, `ink-muted` for what explains it, `ink-faint` for
  what may be skipped. All three pass 4.5:1 on the canvas.
- **`--viz-*`** are the parts of a disk. Parts in use are deep and carry white labels. Parts that can
  be freed are bright and carry `--viz-on-freed`. Bright therefore means "you can have this back",
  on every screen.
- **`--flow-*`** are one per application, picked by the hue of its own icon (`viz/appTone.ts`), so the
  colour of a band is one the person already associates with that application.
- **`--metric-*`** are for the four instruments on Home and nothing else.
- **Semantic** colours are separate from all of these: `danger` for a destructive act and a failure,
  `safe` and `check` for how sure the app is about an item.

### Named rules

**Colour is data.** No tinted headings, no coloured washes, no icons in coloured tiles, no accent
stripes. Selection is ink; the active place in the rail and in the tabs is ink.

**Colour is never the only carrier.** Each coloured mark has its name or its figure next to it.

## Typography

Inter with its optical-size axis, for everything. Figures use tabular numerals (`data-figure`
and tables set them) so columns line up without a second typeface. JetBrains Mono appears where the text is a
command, a path or a log line.

- One large statement per screen, in a sentence: "14.2 GB can be freed". It replaces the strip of
  labelled statistics.
- Under it, one line that says what the figure is made of.
- Sentence case everywhere. No capitals as a style, no letter-spaced labels.
- Text sizes come from `--text-xs` to `--text-5xl`; 13px is the smallest.

## Layout

- The rail floats, one sheet lifted off the desk. Everything else lies on the canvas.
- **No cards.** A section is a heading, space, and its rows. `.bleed` lets rows run past the text
  column by their own padding, so words keep the headline's left edge and the hover wash has room.
- `.well` is the one inset: a recessed list inside a dialog, or a block apart from the rows.
- Space is on a 4px grid, `--space-1` to `--space-8`; the page's margin is `--page-gutter`.
- Lists respond to their own container (`@container`), not to the window. At 800×560 each screen keeps
  its figures and its verbs; what goes first is what repeats something else.

## Elevation

Two shadows. `--shadow-raised` is for the rail and the thumb of a segmented control. `--shadow-overlay`
is for what floats over the page: dialogs, menus, drawers, toasts, the action bar and a picture's
label. There is no glow and no blur behind anything.

## Shapes

`--radius-mark` (swatches and small bars), `sm` (controls), `md` (rows, tooltips), `lg` (the rail, the
action bar), `xl` (dialogs), `pill`. An inner radius is smaller than the one around it.

## Motion

Motion says where something came from or where it went. If neither is true, there is none.

- **Continuity.** The slab travels from Home to the Cleaner: it is the same disk. A dialog opens out of
  the button that asked for it and closes back into it. A tile opens into what it holds.
- **Springs that can be interrupted** (`spring.ts`) drive the pictures, the tab marker and the dialogs.
  A second click redirects the movement from where it is, with the speed it has.
- **CSS durations** for the rest: `fast` 120ms, `base` 180ms, `slow` 240ms; `spring` 420ms for a marker
  that settles; `flow` 700ms for a drawing whose data was read again.
- **Rows hold their order** while the pointer is on a live list, so nothing moves out from under a click.
- **Reduced motion** is a full version of the app: everything arrives in place, with no movement.

## Components

- **Buttons**: `btn-primary` is solid ink, at most one per screen. The default is a quiet fill.
  `btn-ghost` is for rows and toolbars. A destructive verb is red text; only the confirming press
  inside a dialog is a red fill.
- **Row verbs** are always visible, in muted ink, and turn full ink with the row. They are not hidden
  until the pointer finds them.
- **Action bar**: appears with a selection, says how much is selected and holds the one verb.
- **Dialogs**: a question that names the act and the amount, the list of what will be touched, then
  Cancel and the verb. Focus starts on Cancel. The verb in the title and on the button is the same.
- **Empty states** say what was looked for and that there is none, with no illustration.
- **Placeholders never look like results**: "Scanning…", a dash, or the word "unknown", in muted ink.

## Do and don't

- Do write the figure as a sentence, with its unit. Don't lay out a row of labelled statistics.
- Do let a picture be large. Don't add a small chart as decoration.
- Do use the application's real icon. Don't draw a stand-in for one.
- Do say how much, then ask. Don't act from a picture, or from one press.
- Don't use `backdrop-filter`: WebKitGTK does not draw it reliably.
- Don't nest a surface in a surface.
