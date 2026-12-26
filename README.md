# Markdown Minimap

An Obsidian plugin that draws a minimap beside every note, on the left or the right, in editing and in Reading view. Each line of the note is a bar as long as the line; headings, code, quotes and callouts, and the frontmatter get their own colours from the theme. A frame covers the part of the note on screen.

Until December 2026 the minimap was part of the Interface Tweaks plugin (up to 2.10.3); it now has its own plugin, with the same behaviour and the same settings keys. It works with or without [Interface Tweaks](../obsidian-interface-tweaks) and [Vault Tweaks](../obsidian-vault-tweaks).

## How to use it

- Click or drag the strip, or scroll the wheel over it, to move through the note.
- Hovering the strip names the heading there.
- The list button in the tab header, or the command Markdown Minimap: Toggle minimap, shows or hides the strip for that note. The choice is remembered after a restart.
- Lines the note does not show (a collapsed callout's body, a folded heading or list, the frontmatter under a collapsed Properties block, `%%` comments in Reading view) take no room on the strip; a collapsed Properties block keeps one row.

## Settings

Settings > Markdown Minimap has one toggle and, while it is on:

| Setting | What it changes |
|---|---|
| Side | The edge of the note the strip sits on; the text keeps that much space free |
| Strip width | How wide the strip is |
| Minimap text opacity | How strongly the note's lines are drawn |
| Marker strength | How strongly the frame is drawn (the look of Interface Tweaks' PDF viewport marker) |
| Reading view tracking | How often Reading view's exact top line is read while scrolling: exact (0%) to light (100%) |

Each setting shows a one-line summary; the info button beside it shows the full explanation.

How the minimap works, and which Obsidian internals it relies on, is explained above the class `NoteMinimaps` in `main.js`. Code shared with our other plugins ([Graph Tweaks](../obsidian-graph-tweaks) is the fourth) sits between `// ---- shared: <name>` marker comments and is kept identical in every plugin that uses it.

## Install

1. Copy `main.js` and `manifest.json` into `<vault>/.obsidian/plugins/obsidian-md-minimap/`.
2. In Obsidian, open Settings > Community plugins and enable Markdown Minimap.

The plugin has no build step: `main.js` is the source. Settings are saved by Obsidian in `data.json` next to it, which this repository does not track.

## Upgrading from Interface Tweaks 2.10.x

Markdown Minimap reads only its own `data.json`, so the minimap settings saved by Interface Tweaks 2.10.x do not carry over: the plugin starts from its defaults. After the upgrade, set again in Settings > Markdown Minimap the toggle Minimap for notes and, under it, Side, Strip width, Minimap text opacity, Marker strength and Reading view tracking. Notes whose minimap you had hidden show it again; hide it once more with the list button in the tab header.

The old values stay in Interface Tweaks' `data.json`, unused by Interface Tweaks 3.x: the keys `noteMinimap`, `minimapSide`, `minimapWidth`, `minimapTextOpacity`, `minimapMarkerStrength`, `minimapTrackingLightness`, and the list `noteState.minimapHidden`.

## Where it is developed

The plugin is developed inside the vault, in `.obsidian/plugins/obsidian-md-minimap/`. This repository is a copy synced from there; changes made here directly are overwritten by the next sync.
