<h1 align="center">Markdown Minimap</h1>

<p align="center">A minimap beside every note, on the left or the right, in editing and in Reading view.</p>

<p align="center">
  <a href="#features">Features</a> &nbsp;·&nbsp;
  <a href="#how-to-use-it">How to use it</a> &nbsp;·&nbsp;
  <a href="#settings">Settings</a> &nbsp;·&nbsp;
  <a href="#backup">Backup</a> &nbsp;·&nbsp;
  <a href="#install">Install</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/minimap-dark.gif">
    <img src="images/minimap-light.gif" alt="Dragging down the minimap scrolls the note; hovering names the headings; the wheel and a click move the note too">
  </picture>
</p>

## Features

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/features-dark.svg">
    <img src="images/features-light.svg" alt="Two cards: a note with its minimap, and the list of colors, one for each part">
  </picture>
</p>

Markdown Minimap is an Obsidian plugin. Each line of the note is a bar as long as the line, and a frame covers the part of the note on screen. Headings, code, quotes and callouts, and the frontmatter get their own colors from the theme. Each SVG figure shows as a faint block with a colored edge on its left. Every color can be changed.

## How to use it

- Click or drag the strip, or scroll the wheel over it, to move through the note.
- Point at the strip to see the name of the heading there.
- The list button in the tab header, or the command Markdown Minimap: Toggle minimap, shows or hides the strip for that note. The choice is remembered after a restart; every other note follows the setting Notes start with the minimap.
- An embedded SVG figure of the vault (`![[figure.svg]]` or `![alt](figure.svg)`) shows as a faint block with a colored edge on its left, seven rows tall unless you change it and as wide as the text. Other image types stay a line of text.
- Lines the note does not show (a collapsed callout's body, a folded heading or list, the frontmatter under a collapsed Properties block, `%%` comments in Reading view) take no room on the strip; a collapsed Properties block keeps one row.

## Settings

Settings > Markdown Minimap has two pages about the minimap, Minimap and Colors, and one for the command. At the top of each, a sample note with its strip follows the settings while you change them; scroll its text, or the wheel over its strip, and the frame moves along. A setting about movement plays a short move there when you change it. The sample stays in view, in a smaller version, while you scroll down the page. On a phone or tablet it scrolls away and then stays in that smaller version, without the steps between.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/settings-dark.gif">
    <img src="images/settings-light.gif" alt="Changing the width of the strip and the height of its rows; the sample note follows">
  </picture>
</p>

The Minimap page has four toggles. Minimap for notes turns the strip on, and has these settings under it:

<details>
<summary><b>Settings of the strip</b></summary>

| Setting | What it changes |
|---|---|
| Side | The edge of the note the strip sits on; the text keeps that much space free |
| Notes start with the minimap | What a note has until you show or hide its minimap yourself: shown or hidden |
| Strip width | How wide the strip is |
| Row height | How tall one row of the strip is, 2 to 6 px; lower rows fit more of a long note |
| Characters per row | How much text one row stands for, 40 to 160; a longer line continues on the next row |
| Scroll speed on the strip | How far the wheel moves the note over the strip; at 100%, twice as far as over the note |
| Minimap text opacity | How strongly the note's lines are drawn |
| Marker strength | How strongly the frame is drawn |
| Reading view tracking | How often Reading view's exact top line is read while scrolling: exact (0%) to light (100%) |

</details>

Figures in the minimap shows the SVG figures as blocks; off, the line of a figure looks like a line of text. It has two settings:

<details>
<summary><b>Settings of the figures</b></summary>

| Setting | What it changes |
|---|---|
| Figure opacity | How strongly the blocks' edges are drawn; the blocks follow, much fainter |
| Figure height | How many rows a figure takes, 3 to 20 |

</details>

Heading name on hover shows the label with the heading's name beside the strip. Smooth frame lets the frame glide to its new place on a fast scroll; off, it jumps straight there.

### Colors

The Colors page has one row for each part of the minimap. Its swatch opens a window with a live preview in light and in dark mode; nothing changes in your notes before Save. A part can have:

- its default color;
- Obsidian's accent or one of the theme's own colors (red, orange, yellow, green, cyan, blue, purple, pink, gray), which follow light and dark mode;
- a custom color, picked or typed as any CSS color (`#d8cc96`, `teal`, `rgb(200, 120, 120)`). While a typed color is not valid, Save is dimmed; pressing it takes you to the field, which says what is wrong.

Separate light and dark colors gives each mode its own choice. Strength makes the color fainter: it multiplies with the opacity the part has from the sliders of the Minimap page, so 100% leaves that as it is. Reset all colors puts every part back to its default.

<details>
<summary><b>The parts that have a color</b></summary>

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

</details>

Each setting shows a one-line summary; the info button beside it, where there is more to say, shows the full explanation.

A reset arrow stands on a setting only while it differs from its default. The one beside a tweak's switch puts back everything in its box, and asks first when a list or several settings would go.

### Command

The page Commands and shortcuts shows the shortcut of Toggle minimap, opens Obsidian's Hotkeys settings at it, and switches the command off and on. Off, it leaves the command palette and its shortcut does nothing; the button in the tab header still works. While a command is off, the button to its hotkey is locked and dimmed.

## Backup

On the first page of the settings:

- **Export settings** saves all settings in a file, in a place you choose. Its lists can hold names of folders and files from your vault, so look at it before you share it.
- **Import settings** reads such a file. A window lists what will change, with the old and the new value, before anything does.
- **Restore an earlier version** offers the last 10 versions. One is saved before the first change of a day, and before every reset, import and restore. They are in `settings-backups.json`, beside `data.json`; Obsidian Sync does not copy that file.
- **Reset all settings** lists what goes back to its default and saves a version first, so you can return to it.

The notes whose minimap you showed or hid yourself are not settings: no export or saved version has them, and a reset, an import and a restore leave them as they are.

The buttons at the bottom of the page open an issue, the source code, the license and the releases on GitHub.

## Install

Needs Obsidian 1.13.1 or later.

1. Copy `main.js` and `manifest.json` into `<vault>/.obsidian/plugins/obsidian-md-minimap/`.
2. In Obsidian, open Settings > Community plugins and enable Markdown Minimap.

## Development

How the minimap works, and which Obsidian internals it relies on, is explained above the class `NoteMinimaps` in `main.js`; the colors, above `MINIMAP_COLOR_PARTS`.

The plugin has no build step: `main.js` is the source. Settings are saved by Obsidian in `data.json` next to it, which this repository does not track.

The plugin is developed inside the vault, in `.obsidian/plugins/obsidian-md-minimap/`. This repository is a copy synced from there; changes made here directly are overwritten by the next sync.

## Credits

The people and projects this plugin builds on are listed in [CREDITS.md](CREDITS.md).

## License

[MIT](LICENSE)
