# Markdown Minimap

An Obsidian plugin that draws a minimap beside every note, on the left or the right, in editing and in Reading view. Each line of the note is a bar as long as the line; headings, code, quotes and callouts, and the frontmatter get their own colours from the theme. Each SVG figure shows as a faint block with a coloured edge on its left, and every colour can be changed. A frame covers the part of the note on screen.

![Dragging down the minimap scrolls the note; then a closer look at the strip. The text of the note is blurred](images/minimap.gif)

## How to use it

- Click or drag the strip, or scroll the wheel over it, to move through the note.
- Hovering the strip names the heading there.
- The list button in the tab header, or the command Markdown Minimap: Toggle minimap, shows or hides the strip for that note. The choice is remembered after a restart.
- An embedded SVG figure of the vault (`![[figure.svg]]` or `![alt](figure.svg)`) shows as a faint block with a coloured edge on its left, about seven rows tall and as wide as the text. Other image types stay a line of text.
- Lines the note does not show (a collapsed callout's body, a folded heading or list, the frontmatter under a collapsed Properties block, `%%` comments in Reading view) take no room on the strip; a collapsed Properties block keeps one row.

## Settings

Settings > Markdown Minimap has two tabs, Minimap and Colors.

The Minimap tab has two toggles. Minimap for notes turns the strip on; while it is on:

| Setting | What it changes |
|---|---|
| Side | The edge of the note the strip sits on; the text keeps that much space free |
| Strip width | How wide the strip is |
| Minimap text opacity | How strongly the note's lines are drawn |
| Marker strength | How strongly the frame is drawn |
| Reading view tracking | How often Reading view's exact top line is read while scrolling: exact (0%) to light (100%) |

Figures in the minimap shows the SVG figures as blocks; off, the line of a figure looks like a line of text. While it is on:

| Setting | What it changes |
|---|---|
| Figure opacity | How strongly the blocks' edges are drawn; the blocks follow, much fainter |

### Colors

The Colors tab has one row for each part of the minimap. A part can have its default colour, Obsidian's accent, one of the theme's own colours (red, orange, yellow, green, cyan, blue, purple, pink, gray), which follow light and dark mode, or a custom colour. A change shows at once in every open note and affects only the hue: how strongly a part is drawn stays with the sliders. Reset all colors puts every part back to its default.

| Part | Where it shows |
|---|---|
| Text | The bars of plain text |
| Headings | The bars of headings |
| Code | The bars in code blocks |
| Code background | The band behind code blocks |
| Quotes and callouts | The bars and the left edge |
| Frontmatter | The bars of the note's properties |
| Figure edge, Figure block | The two parts of a figure, listed while figures are on |
| Frame | The border and fill of the frame over the part in view |
| Text cursor | The line of the text cursor, while editing |

Each setting shows a one-line summary; the info button beside it, where there is more to say, shows the full explanation.

How the minimap works, and which Obsidian internals it relies on, is explained above the class `NoteMinimaps` in `main.js`; the colours, above `MINIMAP_COLOR_PARTS`.

## Install

1. Copy `main.js` and `manifest.json` into `<vault>/.obsidian/plugins/obsidian-md-minimap/`.
2. In Obsidian, open Settings > Community plugins and enable Markdown Minimap.

The plugin has no build step: `main.js` is the source. Settings are saved by Obsidian in `data.json` next to it, which this repository does not track.

## Where it is developed

The plugin is developed inside the vault, in `.obsidian/plugins/obsidian-md-minimap/`. This repository is a copy synced from there; changes made here directly are overwritten by the next sync.
