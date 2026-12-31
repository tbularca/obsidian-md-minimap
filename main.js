/* Markdown Minimap (2026-12-01):
   a minimap beside every note, with a toggle and its sub-settings in
   Settings > Markdown Minimap, where a sample note shows them at work.

   How the toggle works: CSS_NOTE_MINIMAP is a <style> element, present in
   the page only while the toggle is on, rebuilt from the settings on every
   change; the code (NoteMinimaps) follows the toggle too. Turning it off
   or disabling the plugin removes every strip at once.

   Why the CSS lives here and not in .css files: Obsidian Sync copies only
   manifest.json, main.js, styles.css and data.json of a plugin (isPluginFile,
   Obsidian 1.15.0 app.js), so a css/ folder would not reach other devices.

   ## The minimap

   Minimap for notes (2026-12-01): a strip on the left or right edge (Side setting) of every note
   tab, drawn from the note's text, with a frame over the part the tab
   shows; a click or a drag on it scrolls the note, and a button in the tab
   header shows or hides it; details above class NoteMinimaps.

   Figures in the minimap (2026-12-26, ticket #176): each SVG figure
   of the note as a faint block with a coloured edge on its left, with its
   own toggle and an opacity slider; details above MINIMAP_BLOCK_COLOR.

   Colors (2026-12-26): every part of the minimap can get another
   color, on the Colors page of the settings (MinimapSettingTab), in a
   window with a live preview; details above MINIMAP_COLOR_PARTS.

   Row height, characters per row, figure height, scroll speed, the label,
   the glide and what a new note starts with (2026-12-30, ticket
   #192): settings; details above MINIMAP_ROW_HEIGHT and NoteMinimaps.

   ## Files and checking a change

   Settings are read and written with loadData() / saveData(): the file
   data.json beside this one. The settings keys are the `key` fields of the
   GROUPS table, minimapColors (MINIMAP_COLOR_PARTS), disabledCommands
   (PluginCommands) and noteState (NoteFlags). Earlier versions of the
   settings are in settings-backups.json (SettingsBackups).

   There is no node on this machine. `gjs main.js` parses the whole file
   before running it: a SyntaxError means broken code, while
   "ReferenceError: require is not defined" means the syntax is fine.
   The pure functions have gjs tests in the repository,
   obsidian-md-minimap/tests/ (not tracked there):
   tests/run_tests.sh [main.js] runs them, on this copy before an export.
   Every commit of the repository (the vault's .export/plugin_export.py
   makes them) raises the version in manifest.json, in "version" and at
   the end of "description", and starts its message with it (2026-12-02): the minor number when the commit adds or changes a feature
   (1.0.0 -> 1.1.0), only the patch number when it holds fixes alone
   (1.1.0 -> 1.1.1). */
const { Plugin, PluginSettingTab, Setting, MarkdownView, Notice, Modal, Component, MarkdownRenderer, SettingGroup, AbstractInputSuggest, setIcon, Platform } = require("obsidian");
/* Obsidian's own MathJax, for $...$ in the minimap's heading label
   (2026-12-06): renderMath(source, display) returns the rendered
   element and finishRenderMath() completes the render; both are in the
   obsidian module's exports (1.15.1 app.js). If an update drops them, the
   label shows the TeX source between $ signs and nothing else breaks. */
const { renderMath, finishRenderMath } = require("obsidian");
// CodeMirror 6, the editor's own copy: Obsidian 1.15.1 resolves these names for plugins (app.js module map)
const { EditorView } = require("@codemirror/view");
/* The editor's folded ranges (folded headings and lists), for the minimap.
   Obsidian 1.15.1 maps @codemirror/language for plugins and it exports
   foldedRanges (app.js module map). Read in a try: if an update drops it,
   the minimap shows folded lines and nothing else breaks. */
const foldedRanges = (() => {
  try {
    return require("@codemirror/language").foldedRanges ?? null;
  } catch (error) {
    return null;
  }
})();

// ---- shared: code-fence ----
const CODE_FENCE = /^\s*(```|~~~)/; // inside a code block, # and --- are code, not structure
// ---- end shared: code-fence ----

// ---- shared: viewport-marker-look ----
/* The look of the marker over the part in view (2026-12-01). color-mix() keeps the fill a tint of the
   accent colour (Obsidian's own CSS uses color-mix).
   Strength (2026-12-01: up to 100% it was too faint): up to 100% it
   is the opacity (0 to 1, hence the division by 100); from 100% to 150%
   the opacity stays 1 and the boost (0 to 1) thickens the border and the
   bar and darkens the fill, up to the *_MAX values below. */
const VIEWPORT_MARKER_BORDER_PX = 1; // frame border at 100% and below
const VIEWPORT_MARKER_BORDER_MAX_PX = 3; // frame border at 150%
const VIEWPORT_MARKER_FILL_PCT = 10; // frame fill (share of accent colour) at 100% and below
const VIEWPORT_MARKER_FILL_MAX_PCT = 35; // frame fill at 150%
const VIEWPORT_MARKER_BAR_PX = 3; // bar width at 100% and below
const VIEWPORT_MARKER_BAR_MAX_PX = 6; // bar width at 150%
const VIEWPORT_MARKER_BOOST_SPAN = 0.5; // strength above 100% that reaches the *_MAX values (150% - 100%)

// Linear step from `low` (boost 0) to `high` (boost 1), rounded to 2 decimals so the CSS gets 1.8px, not 1.7999999999999998px
const lerp = (low, high, boost) => Math.round((low + (high - low) * boost) * 100) / 100;

/* The marker's look at a strength in % (see above): opacity, frame border
   in px, frame fill in % of the accent colour, bar width in px. Shared by
   the PDF marker and the frame of the note minimap, so both look the same. */
function viewportMarkerLook(strengthPct) {
  const strength = strengthPct / 100;
  const boost = Math.min(Math.max((strength - 1) / VIEWPORT_MARKER_BOOST_SPAN, 0), 1);
  return {
    opacity: Math.min(strength, 1),
    border: lerp(VIEWPORT_MARKER_BORDER_PX, VIEWPORT_MARKER_BORDER_MAX_PX, boost),
    fill: lerp(VIEWPORT_MARKER_FILL_PCT, VIEWPORT_MARKER_FILL_MAX_PCT, boost),
    bar: lerp(VIEWPORT_MARKER_BAR_PX, VIEWPORT_MARKER_BAR_MAX_PX, boost),
  };
}

// The frame's border, corners and fill, one declaration per line, indented for a rule body
const viewportFrameRules = ({ border, fill }) =>
  [
    `border: ${border}px solid var(--interactive-accent);`,
    "border-radius: 2px;",
    `background-color: color-mix(in srgb, var(--interactive-accent) ${fill}%, transparent);`,
  ].join("\n  ");
// ---- end shared: viewport-marker-look ----

// ---- shared: window-frames ----
/* Popout windows (2026-12-01: a note in a popout kept a blank
   minimap). A tab dragged out or opened in a new window lives in another
   window, with its own rendering: frames, ResizeObserver and computed style
   must come from that window, or they never see its elements change size.
   Obsidian gives every node its window as el.win (1.15.1 app.js: Node.win =
   this.doc.defaultView || window), and fires the workspace events
   "window-open" and "window-close" (app.js) around a popout. */
const windowOf = (el) => el.win ?? window;

/* One requestAnimationFrame per window for a set of changed items (tabs):
   each item is handled by its own window's next frame, once, however many
   times it was asked for. run(item, flag) does the work; flag is true if
   any of the requests for that item asked for it (e.g. a full repaint). */
class WindowFrames {
  constructor(run) {
    this.run = run;
    this.pending = new Map(); // window -> Map(item -> flag): what its next frame handles
    this.requests = new Map(); // window -> its pending requestAnimationFrame id
  }

  request(win, item, flag = false) {
    let items = this.pending.get(win);
    if (!items) {
      items = new Map();
      this.pending.set(win, items);
    }
    items.set(item, flag || items.get(item) === true);
    if (this.requests.has(win)) return;
    const id = win.requestAnimationFrame(() => {
      this.requests.delete(win);
      const due = this.pending.get(win) ?? new Map();
      this.pending.delete(win);
      for (const [dueItem, dueFlag] of due) this.run(dueItem, dueFlag);
    });
    this.requests.set(win, id);
  }

  /* Drop an item (its tab closed); a window left with nothing to do loses
     its request, so a closed popout is not kept alive by it */
  forget(item) {
    for (const [win, items] of [...this.pending]) {
      items.delete(item);
      if (items.size > 0) continue;
      this.pending.delete(win);
      if (this.requests.has(win)) win.cancelAnimationFrame(this.requests.get(win));
      this.requests.delete(win);
    }
  }

  cancelAll() {
    for (const [win, id] of this.requests) win.cancelAnimationFrame(id);
    this.requests.clear();
    this.pending.clear();
  }
}
// ---- end shared: window-frames ----

// ---- shared: markdown-views ----
const MARKDOWN_VIEW_TYPE = "markdown"; // MarkdownView's view type (1.15.1 app.js: var Zs="markdown")
// The CodeMirror fields (view.editor.cm) the minimap and the paragraph numbers read; missing after
// an update: the feature leaves that editor alone (the minimap shows no frame while editing)
function isUsableEditor(cm) {
  return (
    !!cm &&
    !!cm.scrollDOM &&
    !!cm.contentDOM &&
    !!cm.state?.doc &&
    typeof cm.lineBlockAtHeight === "function" &&
    typeof cm.lineBlockAt === "function"
  );
}
// ---- end shared: markdown-views ----

// ---- shared: note-flags ----
/* Per-note on/off flags kept across restarts (2026-12-02): the paths
   of the notes that have a flag, saved in data.json under
   settings[NOTE_STATE_KEY][name]. They are not settings: a reset,
   an import and a restore keep them (replaceSettings in the plugin-settings
   block), and no backup or export has them. A renamed note keeps its flag,
   a deleted one loses it. NOTE_STATE_KEY is in the settings-tab block. */
class NoteFlags {
  // name: the list's key under NOTE_STATE_KEY; onRename: called when a flagged note was renamed
  constructor(plugin, name, onRename) {
    this.plugin = plugin;
    this.name = name;
    const saved = plugin.settings[NOTE_STATE_KEY]?.[name];
    this.paths = new Set(Array.isArray(saved) ? saved : []);
    plugin.registerEvent(
      plugin.app.vault.on("rename", (file, oldPath) => {
        if (!this.paths.delete(oldPath)) return;
        this.paths.add(file.path);
        this.save();
        onRename();
      })
    );
    plugin.registerEvent(
      plugin.app.vault.on("delete", (file) => {
        if (this.paths.delete(file.path)) this.save();
      })
    );
  }

  has(path) {
    return this.paths.has(path);
  }

  // Flag the note, or take its flag away, and save
  toggle(path) {
    if (!this.paths.delete(path)) this.paths.add(path);
    this.save();
  }

  /* Written straight to data.json: plugin.save() would also apply every
     tweak again, which a note flag does not need */
  save() {
    const settings = this.plugin.settings;
    settings[NOTE_STATE_KEY] = { ...settings[NOTE_STATE_KEY], [this.name]: [...this.paths].sort() };
    this.plugin.saveData(settings).catch((error) => console.error(`${this.plugin.manifest.name}: could not save`, error));
  }
}
// ---- end shared: note-flags ----

// ---- shared: styled-tooltips ----
/* Tooltips with a layout (2026-12-02), such as
   the settings' full explanations. A tooltip's text is plain (setText,
   1.15.1 app.js), so its lines cannot be styled by CSS alone. A tooltip
   created with STYLED_TOOLTIP_CLASS (setTooltip's classes option) is
   rebuilt as one element per line: left-aligned, a block title (a line
   ending in ":") bold in the accent colour, a check or an x at a line's
   end green or red, an empty line kept one line
   tall. Obsidian adds the tooltip to document.body, or sets new text in
   the one already shown; both are childList changes, which the observers
   see as a microtask, before the next paint. Same lines and font size, so
   the tooltip keeps the size Obsidian placed it by. Inline styles, so it
   needs no tweak's CSS to be on. Always on: only body's own children are
   watched (not its subtree, which would see every change in the app).
   Settings opens in a window of its own, with its own body, which watch()
   adds (2026-12-30).
   A tooltip already rebuilt has no text left to rebuild (styleTooltip),
   so a second observer of this class leaves it alone. */
const STYLED_TOOLTIP_CLASS = "interface-tweaks-styled-tooltip";

class StyledTooltips {
  constructor(plugin) {
    this.tooltipEl = null; // the styled tooltip being watched for new text
    this.bodyObserver = new MutationObserver((mutations) => this.onBodyChange(mutations));
    this.tooltipObserver = new MutationObserver(() => this.styleTooltip(this.tooltipEl));
    this.watch(document);
    plugin.register(() => {
      this.bodyObserver.disconnect();
      this.tooltipObserver.disconnect();
    });
  }

  /* Watch a window's document too. Asked for again, it changes nothing (MDN,
     MutationObserver.observe), and a closed window is not kept alive. */
  watch(doc) {
    this.bodyObserver.observe(doc.body, { childList: true });
  }

  // A styled tooltip was added: style it and watch it for new text while it shows
  onBodyChange(mutations) {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!node.instanceOf(HTMLElement) || !node.classList.contains(STYLED_TOOLTIP_CLASS)) continue;
        this.tooltipObserver.disconnect();
        this.tooltipEl = node;
        this.styleTooltip(node);
        this.tooltipObserver.observe(node, { childList: true });
      }
    }
  }

  // Rebuild the text as lines (see above); the arrow element Obsidian adds stays last
  styleTooltip(tooltipEl) {
    if (!tooltipEl?.classList.contains(STYLED_TOOLTIP_CLASS)) return;
    const textNodes = [...tooltipEl.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE);
    if (textNodes.length === 0) return; // already rebuilt: this was our own change
    const text = textNodes.map((node) => node.textContent).join("");
    for (const node of textNodes) node.remove();
    tooltipEl.style.textAlign = "left";
    const arrowEl = tooltipEl.querySelector(".tooltip-arrow");
    for (const line of text.split("\n")) {
      // A no-break space keeps an empty line one line tall
      const lineEl = createDiv({ text: line === "" ? " " : line });
      // A requirement line ends in a check or an x (TweaksSettingTab.requirementLines): green or red
      const endMark = [MET_MARK, MISSING_MARK].find((mark) => line.endsWith(` ${mark}`));
      if (endMark) {
        lineEl.setText(line.slice(0, -endMark.length));
        const markEl = lineEl.createSpan({ text: endMark });
        markEl.style.color = endMark === MET_MARK ? "var(--text-success)" : "var(--text-error)";
      }
      if (line.endsWith(":")) {
        lineEl.style.fontWeight = "var(--font-bold)";
        lineEl.style.color = "var(--text-accent)";
      }
      tooltipEl.insertBefore(lineEl, arrowEl);
    }
  }
}
// ---- end shared: styled-tooltips ----

// ---- shared: color-value ----
/* A color in the settings (2026-12-30). A color value is:
   - a string: any CSS color, or the name of one of the plugin's presets
     (id -> { name, css }); the same in light and dark mode, at full strength;
   - or { base, light, dark, strength }: base as above; light and dark, both
     optional, replace it in that mode; strength, a whole percent, mixes the
     color with transparent.
   No value, or one with an invalid part, means the default color. */
const COLOR_FULL_STRENGTH = 100; // %

/* Whether the text is one CSS color. CSS.supports closes an open "rgb(" or
   comment by itself; in a style sheet it would swallow the rules after it.
   It also accepts nearly anything beside a var(), so only the characters of
   a color pass, and no address: the text can come from an imported file. */
function isCssColor(text) {
  const isClosed = text.split("(").length === text.split(")").length && !text.includes("/*");
  const isPlain = /^[\p{L}\w\s#%.,()+*/-]+$/u.test(text) && !/url\(/i.test(text);
  return isClosed && isPlain && CSS.supports("color", text);
}

// A color value as { base, light, dark, strength }, all four filled in; null when there is none or it is invalid
function colorParts(value, presets = {}) {
  const { base, light, dark, strength } = typeof value === "string" ? { base: value } : (value ?? {});
  const [baseText, lightText, darkText] = [base, light ?? base, dark ?? base].map((color) =>
    typeof color === "string" ? color.trim() : ""
  );
  const isColor = (text) => Object.hasOwn(presets, text) || isCssColor(text);
  if (![baseText, lightText, darkText].every(isColor)) return null;
  const percent = strength ?? COLOR_FULL_STRENGTH;
  if (!Number.isInteger(percent) || percent < 0 || percent > COLOR_FULL_STRENGTH) return null;
  return { base: baseText, light: lightText, dark: darkText, strength: percent };
}

// The parts as the shortest color value: a plain string when only one color is set
function shortColorValue({ base, light, dark, strength }) {
  // A base neither mode uses says nothing: the light color takes its place
  const usedBase = base === light || base === dark ? base : light;
  const value = { base: usedBase };
  if (light !== usedBase) value.light = light;
  if (dark !== usedBase) value.dark = dark;
  if (strength !== COLOR_FULL_STRENGTH) value.strength = strength;
  return Object.keys(value).length === 1 ? usedBase : value;
}

/* A color value as one CSS color, which follows light and dark mode by
   itself: light-dark() reads the color-scheme that .theme-light and
   .theme-dark set (1.16.2 app.css). null: no value, use the default. */
function colorCss(value, presets = {}) {
  const parts = colorParts(value, presets);
  if (parts === null) return null;
  const cssOf = (text) => (Object.hasOwn(presets, text) ? presets[text].css : text);
  const light = cssOf(parts.light);
  const dark = cssOf(parts.dark);
  const color = light === dark ? light : `light-dark(${light}, ${dark})`;
  if (parts.strength === COLOR_FULL_STRENGTH) return color;
  return `color-mix(in srgb, ${color} ${parts.strength}%, transparent)`;
}

/* The numbers behind a CSS color, for a canvas or WebGL, which know neither
   variables nor modes: { hex: "#rrggbb", alpha: 0 to 1 }, as the color looks
   inside el now; null when a variable in it is missing, or el is in no
   window. It costs a style calculation: keep the result until "css-change".
   Relative color syntax makes the browser answer in one form, color(srgb ...);
   background-color, because it is not inherited, so a missing variable gives
   no color instead of the parent's. */
const RESOLVED_COLOR = /^color\(srgb (\S+) (\S+) (\S+?)(?: \/ (\S+))?\)$/;

function resolveCssColor(el, css) {
  const probeEl = el.createSpan();
  probeEl.style.display = "none";
  probeEl.style.backgroundColor = `rgb(from ${css} r g b / alpha)`;
  const match = RESOLVED_COLOR.exec(el.win.getComputedStyle(probeEl).backgroundColor);
  probeEl.remove();
  if (match === null) return null;
  // A wide-gamut color can lie outside 0 to 1
  const toByte = (level) => Math.round(Math.min(Math.max(Number(level), 0), 1) * 255);
  const bytes = match.slice(1, 4).map(toByte);
  return {
    hex: `#${bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("")}`,
    alpha: match[4] === undefined ? 1 : Number(match[4]),
  };
}
// ---- end shared: color-value ----

// ---- shared: settings-tab ----
/* The settings framework (2026-12-02; pages and boxes 2026-12-30): a
   page per group with an example on top, info buttons, the reset-all modal,
   requirement lines; since the same day also reset arrows only where there
   is something to reset, a page for the commands, export, import and
   earlier versions of the settings, and links to GitHub.
   Defined outside this block: GROUPS (its settings), ITEMS and DEFAULTS
   (built from GROUPS), GROUPS_HEADING (the title above the groups on the
   first page), RESET_ALL_TEXT (what the reset-all window says) and REPO_URL
   (the repository on GitHub, without a slash at the end); the tab reads plugin.settings,
   plugin.manifest, plugin.backups, plugin.pluginCommands and calls
   plugin.save() and plugin.replaceSettings(). */

/* GROUPS: every tweak, grouped as in the settings. The settings pages, the
   defaults and the <style> elements are all built from this table, so a new
   tweak is one new item there (plus its CSS builder or its code).

   A group: name, desc (one line under its name on the first page), items
   and, where the settings can be shown at work, preview: the example at the
   top of its page (SettingsPreview). A preview:
   - draw: a function (plugin, sampleEl) that fills sampleEl and returns
     { refresh, release, shrink }, all optional. refresh brings the sample
     in line with the settings; release frees what the sample holds outside
     its elements; shrink(share) is for `stays`. draw runs before the page is in
     the window, so sizes and
     computed colors are read in refresh, which runs right after;
   - isShown: a function (plugin), false while there is nothing to show;
     without it the example always shows;
   - stays: true keeps it in view while the settings under it are scrolled,
     in a small version that shrink lays out (keepInView), for a page
     longer than the window.

   An item:
   - key: its name in the settings (data.json);
   - name, desc: the texts of its row in the settings;
   - type: "dropdown" for a choice from `options` (value: label); without a
     type the item is an on/off toggle;
   - default: the dropdown's starting option; for a toggle, `false` starts it
     off (a toggle without `default` starts on);
   - heading: the title above the item's box, one to three words in sentence
     case. It names the subject of that box and of the ones after it, up to
     the next heading, and is not the name of the first row. An item with a
     heading starts a new box;
   - endsExample: true on an item with a heading, when its settings and the ones
     under it change nothing in the example above: it leaves there (`stays`);
   - css: a function (settings) => CSS text, in the page while the item is on;
   - sliders, dropdowns, colors, lists: settings shown under the toggle
     while it is on, each with its own key, name and default, and optional
     short and desc like an item's. A slider also has unit, min, max, step; a
     dropdown options.

   A color: a swatch that opens ColorWindow. Its value is a color value
   (colorParts). default: what is saved without a choice, usually nothing;
   defaultColor: the color value used then. part: the setting is an object of
   color values and this is the one under that name (key.part), there only
   while it is not on its default. presets, hasStrength, title: as in
   ColorWindow; drawPreview: as there, called with (boxEl, plugin).

   A list: an array, with a row to add an entry and a box with the entries,
   which can be dragged and deleted. It has
   - clean: a function (text, plugin) that gives the entry's text as saved,
     "" when there is nothing usable in it;
   - choices: a function (plugin), the texts offered while typing;
   - placeholder, addText (the reason shown for an empty field), emptyText
     (shown in an empty list);
   - for entries that are more than their text: textOf(entry); idOf(text),
     equal for texts that mean the same; add(text, plugin), which saves the
     new entry itself; describe(entry, plugin), a line under its name;
     drawEntry(row, entry, replace, plugin), controls on its row, where
     replace(changed) saves the entry changed; fullText(entry), all of the
     entry in words, where a change of the settings is listed. */

const MET_MARK = "✓"; // check mark
const MISSING_MARK = "✗"; // ballot x

// Key of the per-note flags in data.json (NoteFlags): not settings, so Reset all keeps them
const NOTE_STATE_KEY = "noteState";

// The settings shown under an item's toggle
const subSettings = (item) => [
  ...(item.dropdowns || []),
  ...(item.sliders || []),
  ...(item.colors || []),
  ...(item.lists || []),
];

/* A default as a new value: an array or object from DEFAULTS itself would be
   shared with the settings, and a change to one would change the other */
const freshDefault = (value) => structuredClone(value);

// The color value saved for a color setting (see GROUPS); null while it is on its default
function savedColor(settings, { key, part, default: savedDefault }) {
  const saved = part === undefined ? settings[key] : settings[key]?.[part];
  return saved === undefined || saved === savedDefault ? null : saved;
}

// What to save under the color setting's key once its color is value; null: back to the default
function settingWithColor(settings, { key, part, default: savedDefault }, value) {
  if (part === undefined) return value ?? freshDefault(savedDefault);
  const colors = { ...settings[key] };
  if (value === null) delete colors[part];
  else colors[part] = value;
  return Object.keys(colors).length > 0 ? colors : undefined; // undefined: the key is left out of data.json
}

// The operations on a list setting; each gives a new array, since code that follows a list compares arrays
const listWithout = (entries, index) => entries.toSpliced(index, 1);
const listReplaced = (entries, index, entry) => entries.with(index, entry);
const listMoved = (entries, from, to) => entries.toSpliced(from, 1).toSpliced(to, 0, entries[from]);

const listTextOf = (list, entry) => (list.textOf ? list.textOf(entry) : entry);

// Why a cleaned text cannot become an entry of the list, or null when it can
function listRefusal(list, entries, text) {
  if (text === "") return list.addText;
  const idOf = list.idOf ?? ((entryText) => entryText);
  const isListed = entries.some((entry) => idOf(listTextOf(list, entry)) === idOf(text));
  return isListed ? `${text} is already in the list.` : null;
}

const LIST_INPUT_WIDTH = "12em"; // a wider one wraps the row when it shows an error, limited to half the box (1.16.2 app.css)
const RESET_ICON = "lucide-rotate-ccw";
const MISSING_PLUGIN_OPACITY = "0.5"; // a row with a missing requirement
const INFO_ICON = "info"; // the button whose tooltip holds a setting's full explanation (Lucide, in Obsidian 1.15.1)
const INFO_TOOLTIP_DELAY_MS = 500; // hover time before that tooltip shows (2026-12-02)
const WIDE_TOOLTIP_CLASS = "mod-wide"; // Obsidian's wider tooltip, 400 px (1.15.1 app.css: .tooltip.mod-wide)
const WARNING_BUTTON_CLASS = "mod-warning"; // Obsidian's red button (1.15.1 app.css: button.mod-warning)
const SLIDER_SAVE_DELAY_MS = 300; // a dragged slider is saved once it rests this long (saveSliderSoon)
const CSS_UNIT = /^(?:px|r?em|%)$/; // written right after the number; any other unit is a word

// A slider's value with its unit: "28px", "6 letters"
const SLIDER_VALUE_SELECTOR = ".slider-value"; // the text Obsidian prints beside a slider (1.16.2 app.css)
const sliderText = ({ unit }, value) => `${value}${CSS_UNIT.test(unit) ? "" : " "}${unit}`;

/* A round thumb on a slider, on Android only (2026-12-31: "the marker
   on the bars is too tall, make it a ball"). There Obsidian's own is a line
   4 px wide and 44 px tall (1.16.2 app.css: .is-android); its track stays. */
const ROUND_THUMB_PX = 26;

function roundSliderThumb(sliderEl) {
  if (!Platform.isAndroidApp) return;
  sliderEl.setCssProps({
    "--slider-thumb-width": `${ROUND_THUMB_PX}px`,
    "--slider-thumb-height": `${ROUND_THUMB_PX}px`,
    "--slider-thumb-radius": "50%",
    "--slider-thumb-scale-active": "1.15",
  });
}

/* A color input on a row. Obsidian's component reports a color only once
   the picker closes ("change", 1.15.1 app.js); the element's own "input"
   event reports it while it is dragged (MDN: input type="color"). */
function addLiveColorPicker(row, color, onPick) {
  row.addColorPicker((picker) => picker.setValue(color).onChange(onPick));
  const inputEl = row.controlEl.querySelector('input[type="color"]');
  inputEl?.addEventListener("input", () => onPick(inputEl.value));
}

/* The choices of a list's text field, shown under it while it is typed in
   (AbstractInputSuggest, public API). A click on one, or Enter, adds it. */
class ListSuggest extends AbstractInputSuggest {
  // getChoices(): the texts to offer; onPick(text): one was chosen
  constructor(app, inputEl, getChoices, onPick) {
    super(app, inputEl);
    this.getChoices = getChoices;
    this.onPick = onPick;
    this.choices = null; // collected at the first letter, and anew after the field was left
    inputEl.addEventListener("blur", () => (this.choices = null));
  }

  // The choices with the typed text in them, those that start with it first
  getSuggestions(query) {
    const typed = query.trim().toLowerCase();
    const positionOf = (choice) => choice.toLowerCase().indexOf(typed);
    this.choices ??= this.getChoices();
    const matching = this.choices.filter((choice) => positionOf(choice) >= 0);
    return matching.sort((first, second) => positionOf(first) - positionOf(second) || first.localeCompare(second));
  }

  renderSuggestion(choice, el) {
    el.setText(choice);
  }

  selectSuggestion(choice) {
    this.choices = null; // the one picked may be no choice any more
    this.setValue(choice);
    this.close();
    this.onPick(choice);
  }
}

/* A setting's explanation as text: GROUPS gives it as an array of lines
   (what it does, then titled blocks, "" between blocks); "" for none */
const descText = (desc) => (Array.isArray(desc) ? desc.join("\n") : desc || "");

// The one line of explanation a row shows: its summary, else the explanation's first line
const shortText = (short, desc) => short ?? descText(desc).split("\n")[0];

// Turn an Obsidian settings box (.setting-items, 1.16.2 app.css) into the box of an example: an outline, no fill
function outlinePreviewBox(boxEl) {
  boxEl.style.backgroundColor = "transparent";
  boxEl.style.border = "1px solid var(--background-modifier-border)";
}

// Room for the settings under an example that stays in view, about two rows; with less, it scrolls away
const ROOM_UNDER_EXAMPLE_PX = 240;
const SMALL_EXAMPLE_PADDING_PX = 8; // inside the box of a small example
const SMALL_EXAMPLE_ZOOM = 0.88; // of a small example that has no sizes of its own (2026-12-30: a bit smaller)
const PAGE_END_PX = 40; // this near its end, a page counts as scrolled to the last settings
const SMALL_EXAMPLE_GAP_PX = 4; // between the title bar and that box, where the heading was
const EXAMPLE_GLIDE_MS = 90; // in this time an example covers about two thirds of the way to its new size
const EXAMPLE_FRAME_MAX_MS = 40; // a late frame counts as this long, so the glide does not jump
const EXAMPLE_GLIDE_END = 0.004; // of the whole way: this near, it is there
const MOBILE_FADE_MS = 150; // of an example that changes its size or is sent away, on a phone or tablet
const MOBILE_SWITCH_BACK_PX = 12; // the small example gives way to the full one this much later than it came
const STAYING_EXAMPLE = "data-staying-example"; // on the box of every example of the page that stays

const EXAMPLE_ROOM = "data-example-room"; // on the empty element at the end of a page (addRoom)
const EXAMPLE_END = "data-example-end"; // on the first box of settings that change nothing in the example above

// Mark the box of a row as such; the row can be drawn before it is in its box
function markExampleEnd(row) {
  const mark = () => row.settingEl.closest(".setting-group")?.setAttribute(EXAMPLE_END, "");
  mark();
  Promise.resolve().then(mark);
}

// A size on its way from full (share 0) to small (share 1)
const sizeBetween = (full, small, share) => full + (small - full) * share;

/* Keep an example's box in view, right under the page's title bar, which
   Obsidian holds at the top the same way (.setting-page-titlebar, 1.16.2
   app.css), and make it smaller while the page is scrolled (2026-12-30: big at the top, then gradually the small version, which
   stays). It loses as many px as the page has moved, and its margin takes
   them over: the rows under it keep their places on the page, and none is
   covered before the example has its small size. In a low window it keeps
   its size and scrolls away with the rest.

   One step of a mouse wheel moves the page by a large part of that way, so
   the example glides to its new size over a few frames. Until it is there
   its margin still makes up for its height. With reduced motion it has the
   new size at once.

   On a page with several examples, the next one pushes this one out under
   the title bar and takes its place, so the one in view is the one of the
   settings under it. Settings that change nothing in it send it away as they
   reach it (2026-12-30; `endsExample` in GROUPS): it glides out, and comes back
   when they have gone down again.

   A page that ends before its last example has its small size gets the
   missing room at its end, or the example would stop half way.

   On a phone or tablet nothing is laid out again on the way (2026-12-31: "jumpy, jittery and laggy"): the page scrolls there without
   waiting for this code, so a size set on every frame is always late. The
   example scrolls away at its full size until only the height of the small
   one is left in view, where it sticks; there the small one takes its place,
   once, with a short fade. The next example slides over this one, and one
   that is sent away fades out.

   shrinkSample(share) lays the sample out between its full size (0) and its
   small one (1); its height has to follow the share evenly. Called once the
   page is in the window; returns { update, release }: update after the
   sample changed, release undoes it all. */
function keepInView(rowEl, shrinkSample) {
  const groupEl = rowEl.closest(".setting-group");
  const itemEl = rowEl.closest(".setting-item");
  const pageEl = rowEl.closest(".vertical-tab-content"); // the part that scrolls
  if (!groupEl || !itemEl || !pageEl) return { update: () => {}, release: () => {} };
  const titleBarEl = pageEl.querySelector(".setting-page-titlebar");
  const headingEl = groupEl.querySelector(":scope > .setting-item-heading");
  const { win } = groupEl;
  const { isMobile, isPhone } = Platform;
  const heightOf = (el) => el.getBoundingClientRect().height;

  let share = null; // as laid out now
  let sizes = null; // set by measure
  let gone = 0; // how far it is out at settings that change nothing in it: 0 in its place, 1 out of view
  groupEl.setAttribute(STAYING_EXAMPLE, "");
  // One for all examples of the page. It stays when they are released: the page
  // may only be drawn again in its place
  const roomEl = pageEl.querySelector(`[${EXAMPLE_ROOM}]`) ?? pageEl.createDiv({ attr: { [EXAMPLE_ROOM]: "" } });

  /* What ends this example: the next one that stays, or the settings that
     change nothing in it. top: where it is now, in px from the top of the page's view */
  const nextEnd = () => {
    const boxEls = [...pageEl.querySelectorAll(`[${STAYING_EXAMPLE}], [${EXAMPLE_END}]`)].filter((el) => heightOf(el) > 0);
    const nextEl = boxEls[boxEls.indexOf(groupEl) + 1];
    if (!nextEl) return { top: Infinity, isExample: false };
    const top = nextEl.getBoundingClientRect().top - pageEl.getBoundingClientRect().top;
    return { top, isExample: nextEl.hasAttribute(STAYING_EXAMPLE) };
  };
  const isLastExample = () => [...pageEl.querySelectorAll(`[${STAYING_EXAMPLE}]`)].at(-1) === groupEl;
  const setShare = (newShare) => {
    if (newShare === share) return;
    share = newShare;
    const isFull = share === 0;
    itemEl.style.padding = isFull ? "" : `${sizeBetween(sizes.padding, SMALL_EXAMPLE_PADDING_PX, share)}px`;
    // The box's corners are rounder on mobile: with less room at the sides they would cut the sample
    if (isMobile) itemEl.style.paddingInline = isFull ? "" : `${sizes.paddingInline}px`;
    if (headingEl) {
      Object.assign(headingEl.style, {
        height: isFull ? "" : `${sizeBetween(sizes.heading, 0, share)}px`,
        minHeight: isFull ? "" : "0",
        marginBottom: isFull ? "" : `${sizeBetween(sizes.headingGap, SMALL_EXAMPLE_GAP_PX, share)}px`,
        overflow: isFull ? "" : "hidden",
        opacity: isFull ? "" : String(Math.max(0, 1 - 2 * share)), // gone before its box cuts the letters
      });
    }
    shrinkSample(share);
  };

  // The end of place on a phone or tablet: only styles that stay the same
  // while the page scrolls, except at the few points where something switches
  const placeOnMobile = ({ hasRoom, isOut }) => {
    const { top, start, way, full } = sizes;
    const shadows = ["0 var(--size-4-2) var(--size-4-2) 0 var(--settings-background)"];
    // A phone's title bar is see-through (1.16.2 app.css): the rows that have
    // passed the example would show behind the title
    if (isPhone && share === 1) shadows.push(`0 -${top}px 0 0 var(--settings-background)`);
    Object.assign(groupEl.style, {
      position: hasRoom ? "sticky" : "",
      top: hasRoom ? `${share === 0 ? top - way : top}px` : "",
      opacity: isOut ? "0" : "",
      visibility: isOut ? "hidden" : "",
      transition: `opacity ${MOBILE_FADE_MS}ms, visibility ${MOBILE_FADE_MS}ms`,
      zIndex: hasRoom ? "1" : "",
      backgroundColor: hasRoom ? "var(--settings-background)" : "",
      boxShadow: hasRoom ? shadows.join(", ") : "",
    });
    if (pageEl.scrollTop < start) return;
    // The full example passes under the title bar; the small one lies over the bar's shadow
    if (titleBarEl) titleBarEl.style.zIndex = share === 0 || isPhone ? "2" : "";
    if (!isOut) pageEl.style.scrollPaddingTop = hasRoom ? `${top + full - way}px` : "";
  };

  // ms: the time since the last step of a glide; without it, straight to the
  // size for this place on the page
  const place = (ms = Infinity) => {
    // A value on its way to a goal, after this step; exactly the goal once it is near
    const glided = (value, goal) => {
      const left = (goal - value) * Math.exp(-ms / EXAMPLE_GLIDE_MS);
      return Math.abs(left) < EXAMPLE_GLIDE_END ? goal : goal - left;
    };
    const { top, start, way, full, gap } = sizes;
    const small = full - way;
    const hasRoom = pageEl.clientHeight - top - small >= ROOM_UNDER_EXAMPLE_PX;
    const scrolled = pageEl.scrollTop - start; // since the example reached the title bar
    let goal = hasRoom && way > 0 ? Math.min(1, Math.max(0, scrolled / way)) : 0;
    // One of the two sizes; back to the full one a little later, so a finger
    // resting at that point does not switch it to and fro
    if (isMobile) goal = goal > 0 && scrolled >= way - (share === 1 ? MOBILE_SWITCH_BACK_PX : 1) ? 1 : 0;
    const newShare = glided(share, goal);
    // Too much room first: with too little for a moment, a page near its end is
    // scrolled back by the browser
    if (newShare !== share) groupEl.style.marginBottom = `${full + gap}px`;
    setShare(newShare);
    sizes.height = heightOf(groupEl);
    /* The next box's margin joins this one, so its size is added to what the
       example gave up. Set before the page's length is read below */
    groupEl.style.marginBottom = share > 0 ? `${full - sizes.height + gap}px` : "";
    const next = nextEnd();
    // On mobile the full example, too, shows only the height of the small one once it sticks
    const shownHeight = isMobile ? small : sizes.height;
    const overlap = hasRoom ? Math.max(0, top + shownHeight - next.top) : 0;
    // The last settings of a page cannot come up to the example: they count as
    // reached at the page's end
    const scrollLeft = pageEl.scrollHeight - pageEl.clientHeight - pageEl.scrollTop;
    const isAtLast = next.top < Infinity && scrollLeft <= PAGE_END_PX && pageEl.scrollTop > start && share === goal;
    const goneGoal = !next.isExample && hasRoom && (overlap > 0 || isAtLast) ? 1 : 0;
    gone = glided(gone, goneGoal);
    const pushed = next.isExample ? overlap : gone * shownHeight; // px it is moved up
    if (isMobile) {
      placeOnMobile({ hasRoom, isOut: pushed >= shownHeight });
      return true;
    }
    Object.assign(groupEl.style, {
      position: hasRoom ? "sticky" : "",
      top: hasRoom ? `${top - pushed}px` : "",
      // What is above the title bar's lower edge is cut off; its shadow, under it, is not
      clipPath: pushed > 0 ? `inset(${pushed}px 0 calc(-1 * var(--size-4-4)))` : "",
      visibility: pushed >= sizes.height ? "hidden" : "",
      zIndex: hasRoom ? "1" : "", // over the rows that pass under it
      backgroundColor: hasRoom ? "var(--settings-background)" : "",
      boxShadow: hasRoom ? "0 var(--size-4-2) var(--size-4-2) 0 var(--settings-background)" : "",
    });
    // A row reached with the keyboard stops under the example that is in view
    // now, not behind it
    const isInView = pageEl.scrollTop >= start && pushed < sizes.height;
    if (isInView) pageEl.style.scrollPaddingTop = hasRoom ? `${top + small}px` : "";
    return share === goal && gone === goneGoal;
  };

  // Only for the last example, and not on a page that ends before the example
  // reaches the title bar
  const addRoom = () => {
    if (!isLastExample()) return;
    const { start, way, top, full } = sizes;
    const scrollMax = pageEl.scrollHeight - roomEl.offsetHeight - pageEl.clientHeight;
    const missing = Math.ceil(start + way - scrollMax);
    const stays = pageEl.clientHeight - top - (full - way) >= ROOM_UNDER_EXAMPLE_PX;
    const isNeeded = stays && missing > 0 && scrollMax > start;
    // Never less than the page is scrolled into now: while a page is drawn
    // again, its last example can still be missing
    const room = Math.max(isNeeded ? missing : 0, Math.ceil(pageEl.scrollTop - scrollMax));
    roomEl.style.height = room > 0 ? `${room}px` : "";
  };

  // Lay the example out at both ends to learn its two heights
  const measure = () => {
    share = null;
    setShare(0);
    Object.assign(groupEl.style, { position: "", marginBottom: "" });
    const top = titleBarEl?.offsetHeight ?? 0;
    const full = heightOf(groupEl);
    const nextEl = groupEl.nextElementSibling;
    sizes = {
      top,
      full,
      gap: nextEl ? parseFloat(win.getComputedStyle(nextEl).marginTop) || 0 : 0,
      padding: parseFloat(win.getComputedStyle(itemEl).paddingTop) || 0,
      paddingInline: parseFloat(win.getComputedStyle(itemEl).paddingInlineStart) || 0,
      heading: headingEl?.offsetHeight ?? 0,
      headingGap: headingEl ? parseFloat(win.getComputedStyle(headingEl).marginBottom) || 0 : 0,
      // How far the page is scrolled when the example reaches the title bar
      start: groupEl.getBoundingClientRect().top - pageEl.getBoundingClientRect().top + pageEl.scrollTop - top,
      pageWidth: pageEl.clientWidth,
      pageHeight: pageEl.clientHeight,
    };
    // Room for the page to stay as tall as it was, or a page scrolled to its
    // end would move
    groupEl.style.marginBottom = `${full}px`;
    setShare(1);
    sizes.way = full - heightOf(groupEl);
    place();
    addRoom(); // after place: only now is the page as long as it stays
    sizes.pageLength = pageEl.scrollHeight;
  };

  /* Measured again only if the window, the sample or the length of the page
     is not as it was left. The length changes with the rows a toggle shows or
     hides, also with those above the example */
  const isAsMeasured = () =>
    pageEl.clientWidth === sizes.pageWidth &&
    pageEl.clientHeight === sizes.pageHeight &&
    Math.abs(pageEl.scrollHeight - sizes.pageLength) <= 1 &&
    Math.abs(heightOf(groupEl) - sizes.height) < 1;

  let frame = null; // of the glide, asked for
  let lastTime = null; // of its last frame; null while it rests
  const glide = (time) => {
    frame = null;
    if (!isAsMeasured()) {
      measure();
      lastTime = null;
      return;
    }
    const FIRST_FRAME_MS = 16;
    const isThere = place(lastTime === null ? FIRST_FRAME_MS : Math.min(EXAMPLE_FRAME_MAX_MS, time - lastTime));
    lastTime = isThere ? null : time;
    if (!isThere) askFrame();
  };
  const askFrame = () => {
    frame ??= win.requestAnimationFrame(glide);
  };
  const placeAndFade = () => {
    const oldShare = share;
    place();
    const isMotionOk = !win.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (share !== oldShare && isMotionOk) itemEl.animate([{ opacity: 0.2 }, { opacity: 1 }], MOBILE_FADE_MS);
  };
  // On a scroll, a new size or a changed sample
  const update = () => {
    if (!isAsMeasured()) measure();
    else if (isMobile) placeAndFade();
    else if (win.matchMedia("(prefers-reduced-motion: reduce)").matches) place();
    else askFrame();
  };
  const observer = new win.ResizeObserver(update);
  measure();
  observer.observe(pageEl);
  observer.observe(groupEl);
  pageEl.addEventListener("scroll", update, { passive: true });
  const release = () => {
    observer.disconnect();
    if (frame !== null) win.cancelAnimationFrame(frame);
    pageEl.removeEventListener("scroll", update);
    setShare(0);
    groupEl.removeAttribute(STAYING_EXAMPLE);
    const cleared = ["position", "top", "clipPath", "visibility", "zIndex", "backgroundColor", "boxShadow", "marginBottom", "opacity", "transition"];
    for (const property of cleared) groupEl.style[property] = "";
    pageEl.style.scrollPaddingTop = "";
    if (isMobile && titleBarEl) titleBarEl.style.zIndex = "";
  };
  return { update, release };
}

/* The example at the top of a group's page (2026-12-30): a sample
   drawn with the plugin's own CSS and functions, so it shows what a change
   does while a control is dragged. The page is not drawn again for that,
   so the control keeps its focus.

   Settings opens in a window of its own by default (Obsidian 1.16.2), and
   Obsidian copies the main window's <style> elements there as they change.
   It does so in a MutationObserver callback, a microtask; a refresh is a
   microtask asked for after the change, so it runs once the copy is there. It
   also runs in a covered window, which gets no animation frames. */
class SettingsPreview {
  // minHeight: px kept free until the sample is drawn, so a page drawn again does not jump
  constructor(plugin, sample, rowEl, minHeight) {
    this.plugin = plugin;
    this.sample = sample;
    this.isQueued = false; // a refresh is on its way
    this.isReleased = false;
    this.parts = {}; // what sample.draw returned
    this.staying = null; // what keepInView returned
    this.rowEl = rowEl;
    rowEl.style.minHeight = ""; // from the last example in this row (release)
    this.el = rowEl.createDiv();
    Object.assign(this.el.style, { width: "100%", minWidth: "0", minHeight: `${minHeight}px` });
    try {
      this.parts = sample.draw(plugin, this.el) ?? {};
    } catch (error) {
      this.fail(error);
    }
    // The theme changed: a canvas has to be painted in the new colors
    this.themeRef = plugin.app.workspace.on("css-change", () => this.refreshSoon());
    this.refreshSoon();
  }

  // Between full (share 0) and small (1): the sample's own way, or all of it a
  // little smaller
  shrink(share) {
    if (this.parts.shrink) this.parts.shrink(share);
    else this.el.style.zoom = share === 0 ? "" : String(sizeBetween(1, SMALL_EXAMPLE_ZOOM, share));
  }

  // Refresh once, however many changes come in the same step
  refreshSoon() {
    if (this.isQueued || this.isReleased) return;
    this.isQueued = true;
    Promise.resolve().then(() => {
      this.isQueued = false;
      return this.refresh();
    });
  }

  async refresh() {
    if (this.isReleased) return;
    try {
      await this.parts.refresh?.();
    } catch (error) {
      this.fail(error);
    }
    if (this.isReleased) return; // the page was left while the sample was drawn
    this.el.style.minHeight = "";
    if (!this.sample.stays) return;
    if (this.staying === null) this.staying = keepInView(this.el, (share) => this.shrink(share));
    else this.staying.update();
  }

  // A sample that throws gives way to a line of text; the settings under it go on working
  fail(error) {
    if (this.isReleased) return;
    console.error(`${this.plugin.manifest.name}: could not draw the example`, error);
    this.releaseParts();
    this.el.setText("The example could not be drawn.");
  }

  // Back to its full size and its place on the page
  stopStaying() {
    this.staying?.release();
    this.staying = null;
  }

  releaseParts() {
    const { release } = this.parts;
    this.parts = {};
    try {
      release?.();
    } catch (error) {
      console.error(`${this.plugin.manifest.name}: could not release the example`, error);
    }
  }

  release() {
    if (this.isReleased) return;
    this.isReleased = true;
    this.plugin.app.workspace.offref(this.themeRef);
    this.stopStaying();
    this.releaseParts();
    // The row stays as tall: Obsidian notes the page's scroll position after
    // this, for the way back to the page
    this.rowEl.style.minHeight = `${this.rowEl.offsetHeight}px`;
    this.el.remove();
  }
}

/* The plugin's tab in Settings, drawn from GROUPS (2026-12-30: "a lot
   more professional"). The first page has a box with one row per group,
   which shows how many of its tweaks are on and opens the group's own
   page; then the page of the commands, the boxes that export, import,
   restore and reset the settings, and the links to GitHub. On a group's page the rows
   stand in boxes: a tweak with settings of its own (subSettings) has a box
   where these show under its toggle while it is on, and a box more for the
   entries of a list; the others share one. Above them, a group with a `preview` has its example
   (SettingsPreview). The titles above the boxes are Obsidian's own group
   headings (`heading`), hidden together with their box. A setting that is not on its default has a reset
   arrow (addResetArrow). Every row shows a one-line summary,
   and its info button the full explanation on hover (describeRow).

   The pages are declared, not drawn by hand (getSettingDefinitions, public
   API since Obsidian 1.13.0): Obsidian draws the boxes, the arrows, the
   page titles and the back button, and its own settings search finds the
   rows. Each row is filled by its `render`. update() draws the open page
   again in place; refreshDomState() only shows or hides rows. */
class TweaksSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.sliderSaveTimer = null; // pending save of a dragged slider (saveSliderSoon)
    this.preview = null; // the SettingsPreview of the open page
    this.previewHeights = new Map(); // sample -> px, its height when it was released last (drawPreview)
    this.listInputs = new Map(); // a list's key -> the text field of its row, as drawn now
    this.resetArrows = new Set(); // per arrow on the page, a function that shows or hides it (addResetArrow)
  }

  /* Obsidian calls hide() when the tab is left, the Settings window closes
     or the tab is removed (1.15.1 app.js: closeActiveTab and openTab call
     tab.hide()): a slider save still waiting is done now, never lost. The
     example and the arrows are released here too: Obsidian does not promise
     to run a row's cleanup when the window itself goes (obsidian.d.ts, render). */
  hide() {
    this.flushSliderSave();
    this.releasePreview();
    this.resetArrows.clear();
    super.hide();
  }

  getSettingDefinitions() {
    return [
      { type: "group", id: "groups", heading: GROUPS_HEADING, items: GROUPS.map((group) => this.groupPage(group)) },
      { type: "group", id: "commands", heading: "Commands", items: [this.commandsPage()] },
      { type: "group", id: "files", heading: "Import and export", items: [this.exportRow(), this.importRow()] },
      { type: "group", id: "reset", heading: "Restore and reset", items: [this.restoreRow(), this.resetAllRow()] },
      { type: "group", id: "footer", items: [this.footerRow()] },
    ];
  }

  groupPage(group) {
    return {
      type: "page",
      name: group.name,
      desc: group.desc,
      displayValue: () => this.groupValue(group),
      items: [...this.previewBox(group), ...this.groupBoxes(group)],
    };
  }

  // The box with the group's example, first on its page; none for a group without a `preview`
  previewBox(group) {
    const sample = group.preview;
    if (!sample) return [];
    return [
      {
        type: "group",
        id: "preview",
        heading: "Example",
        visible: () => sample.isShown?.(this.plugin) ?? true,
        items: [
          {
            name: "Example",
            id: "preview",
            searchable: false, // Obsidian's settings search leaves it out
            render: (row, box) => this.drawPreview(sample, row, box),
          },
        ],
      },
    ];
  }

  // Fill the example's row; returns its cleanup, which Obsidian runs before a redraw and when the page is left
  drawPreview(sample, row, box) {
    this.releasePreview();
    row.infoEl.style.display = "none";
    row.controlEl.style.display = "none";
    outlinePreviewBox(box.listEl);
    const height = this.previewHeights.get(sample) ?? 0;
    const preview = new SettingsPreview(this.plugin, sample, row.settingEl, height);
    this.preview = preview;
    return () => {
      if (this.preview === preview) this.releasePreview();
    };
  }

  releasePreview() {
    if (this.preview === null) return;
    this.preview.stopStaying(); // the height kept for the next one is the full one
    this.previewHeights.set(this.preview.sample, this.preview.el.offsetHeight);
    this.preview.release();
    this.preview = null;
  }

  // A setting on the open page changed: its example follows
  refreshPreview() {
    this.preview?.refreshSoon();
  }

  // What a group's row says on its right: "3 of 5 on"; nothing for a group with no toggle
  groupValue(group) {
    const toggles = group.items.filter((item) => item.type !== "dropdown");
    if (toggles.length === 0) return "";
    const countOn = toggles.filter((item) => this.plugin.settings[item.key]).length;
    if (toggles.length === 1) return countOn === 1 ? "On" : "Off";
    return `${countOn} of ${toggles.length} on`;
  }

  // The boxes of a group's page, in GROUPS order
  groupBoxes(group) {
    const boxes = [];
    let sharedBox = null; // the box that takes the next tweak without sub-settings
    for (const item of group.items) {
      if (subSettings(item).length > 0) {
        boxes.push(...this.itemBoxes(item));
        sharedBox = null;
        continue;
      }
      if (sharedBox === null || item.heading !== undefined) {
        sharedBox = { type: "group", id: item.key, heading: item.heading, items: [] };
        boxes.push(sharedBox);
      }
      sharedBox.items.push(this.itemRow(item));
    }
    return boxes;
  }

  /* The boxes of a tweak with settings of its own. The entries of a list
     need a box of the type "list" (public API since Obsidian 1.13.0), which
     gives them the drag handle, the delete button and the keys: arrows to go
     from one to the next, Alt + arrows to move it, Delete. The row that adds
     an entry stands above it: the first list's at the end of the tweak's
     box, any other list's in a box of its own. */
  itemBoxes(item) {
    const boxes = [
      { type: "group", id: item.key, heading: item.heading, items: [this.itemRow(item), ...this.subRows(item)] },
    ];
    (item.lists || []).forEach((list, index) => {
      const addRow = this.subRow(item, list, (row) => this.drawListAdd(row, list));
      if (index === 0) {
        boxes[0].items.push(addRow);
      } else {
        const isOn = () => Boolean(this.plugin.settings[item.key]);
        boxes.push({ type: "group", id: `${list.key}-add`, visible: isOn, items: [addRow] });
      }
      boxes.push(this.listBox(item, list));
    });
    return boxes;
  }

  itemRow(item) {
    return {
      id: item.key,
      name: item.name,
      desc: shortText(item.short, item.desc),
      aliases: subSettings(item).map((sub) => sub.name), // so the search finds them while the toggle is off
      render: (row) => {
        if (item.endsExample) markExampleEnd(row);
        return this.drawItem(row, item);
      },
    };
  }

  // The rows under an item's toggle; its lists are in itemBoxes
  subRows(item) {
    return [
      ...(item.dropdowns || []).map((sub) => this.subRow(item, sub, (row) => this.drawDropdown(row, sub))),
      ...(item.sliders || []).map((sub) => this.subRow(item, sub, (row) => this.drawSlider(row, sub))),
      ...(item.colors || []).map((sub) => this.subRow(item, sub, (row) => this.drawColor(row, sub))),
    ];
  }

  // One row under an item's toggle, shown while it is on, filled by draw(row)
  subRow(item, sub, draw) {
    return {
      id: sub.part === undefined ? sub.key : `${sub.key}.${sub.part}`,
      name: sub.name,
      visible: () => Boolean(this.plugin.settings[item.key]),
      render: (row) => {
        draw(row);
        const isChanged = this.isEntryChanged(subEntry(sub));
        return this.addResetArrow(row, `Reset ${sub.name} to its default`, isChanged, () => this.resetSettings([sub]));
      },
    };
  }

  // The page with one row per command, made from the commands the plugin has added (PluginCommands)
  commandsPage() {
    const { pluginCommands } = this.plugin;
    const ids = [...pluginCommands.commands.keys()];
    return {
      type: "page",
      id: "commands",
      name: "Commands and shortcuts",
      desc: "Turn commands on or off and see their shortcuts.",
      displayValue: () => {
        const countOn = ids.filter((id) => pluginCommands.idsInObsidian.has(id)).length;
        if (ids.length === 1) return countOn === 1 ? "On" : "Off";
        return `${countOn} of ${ids.length} on`;
      },
      items: [{ type: "group", id: "commands", heading: "Palette commands", items: ids.map((id) => this.commandRow(id)) }],
    };
  }

  /* A command: its shortcut, a button to the Hotkeys settings and a switch.
     The button is locked while the command is off, since Obsidian does not
     list it then. Obsidian draws a tab again each time it is opened, so a
     shortcut changed in Hotkeys is right on the way back. */
  commandRow(id) {
    const { pluginCommands } = this.plugin;
    const { command, desc } = pluginCommands.commands.get(id);
    return {
      id: `command-${id}`,
      name: command.name,
      desc,
      render: (row) => {
        const isOn = pluginCommands.idsInObsidian.has(id);
        const shortcut = pluginCommands.shortcutOf(id);
        if (shortcut !== null) {
          // The look of a shortcut in Obsidian's own Hotkeys settings (1.16.2 app.css)
          const shortcutEl = row.controlEl.createSpan({ cls: "setting-hotkey mod-empty", text: shortcut || "No shortcut" });
          shortcutEl.style.alignSelf = "center";
          if (!isOn) shortcutEl.style.opacity = MISSING_PLUGIN_OPACITY;
        }
        row.addExtraButton((button) => {
          button
            .setIcon("keyboard")
            .setTooltip(`Change the shortcut of ${command.name}`)
            .setDisabled(!isOn)
            .onClick(() => pluginCommands.openHotkeys(id));
          // setDisabled leaves it looking active; this attribute has the app's look (1.16.2 app.css)
          if (!isOn) button.extraSettingsEl.setAttribute("aria-disabled", "true");
        });
        row.addToggle((toggle) => {
          toggle.setValue(isOn).onChange((value) => this.switchCommand(id, value));
          toggle.toggleEl.setAttribute("aria-label", `${command.name}: in the command palette`);
        });
      },
    };
  }

  async switchCommand(id, isOn) {
    const others = this.plugin.settings[DISABLED_COMMANDS_KEY].filter((other) => other !== id);
    await this.setAndSave(DISABLED_COMMANDS_KEY, isOn ? others : [...others, id]);
    this.update();
  }

  exportRow() {
    return {
      id: "export",
      name: "Export settings",
      desc: "Save all settings in a file. Lists in it can hold names of folders and files from this vault.",
      render: (row) => {
        row.addButton((button) => button.setButtonText("Export").onClick(() => this.exportSettings()));
      },
    };
  }

  importRow() {
    return {
      id: "import",
      name: "Import settings",
      desc: "Read the settings from an exported file. You see what changes first.",
      render: (row) => {
        row.addButton((button) => button.setButtonText("Import").onClick(() => this.chooseImport(row.settingEl.doc)));
      },
    };
  }

  restoreRow() {
    return {
      id: "restore",
      name: "Restore an earlier version",
      desc: `The last ${BACKUPS_MAX} versions, saved before the first change of a day and before every reset, import and restore.`,
      render: (row) => {
        row.addButton((button) => button.setButtonText("Choose").onClick(() => this.chooseBackup()));
      },
    };
  }

  resetAllRow() {
    return {
      id: "reset-all",
      name: "Reset all settings",
      desc: "Put every setting of this plugin back to its default.",
      render: (row) => {
        row.addButton((button) => button.setButtonText("Reset all").setDestructive().onClick(() => this.askResetAll()));
      },
    };
  }

  // The box about the plugin itself: a row of buttons that open its GitHub pages
  footerRow() {
    const pages = [
      { text: "Open an issue", icon: "bug", url: `${REPO_URL}/issues/new` },
      { text: "Source code", icon: "github", url: REPO_URL },
      { text: "License", icon: "scale", url: `${REPO_URL}/blob/HEAD/LICENSE` },
      { text: `v${this.plugin.manifest.version}`, icon: null, url: `${REPO_URL}/releases` },
    ];
    return {
      id: "footer",
      name: "About this plugin",
      searchable: false, // nothing to set here: Obsidian's settings search leaves it out
      render: (row) => {
        row.infoEl.style.display = "none";
        row.controlEl.style.display = "none";
        const buttonsEl = row.settingEl.createDiv();
        Object.assign(buttonsEl.style, {
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "center",
          gap: "var(--size-4-2)",
          width: "100%",
        });
        for (const page of pages) this.addPageButton(buttonsEl, page);
        return () => buttonsEl.remove(); // Obsidian keeps the row when it draws the page again
      },
    };
  }

  // A button that opens a web page; icon: a Lucide icon in Obsidian 1.16.2, or null
  addPageButton(parentEl, { text, icon, url }) {
    const buttonEl = parentEl.createEl("button", { attr: { "aria-label": `${text}: opens GitHub in the browser` } });
    buttonEl.style.gap = "var(--size-4-2)";
    if (icon !== null) setIcon(buttonEl.createSpan({ attr: { style: "display: flex" } }), icon);
    buttonEl.createSpan({ text });
    buttonEl.addEventListener("click", () => window.open(url));
  }

  notify(text) {
    new Notice(`${this.plugin.manifest.name}: ${text}`);
  }

  async exportSettings() {
    this.flushSliderSave();
    const { app, manifest } = this.plugin;
    try {
      const name = `${manifest.id}-settings-${localDay(new Date())}.json`;
      const path = await saveTextFile(app, name, exportText(this.plugin));
      if (path !== null) this.notify(`settings exported to ${path}`);
    } catch (error) {
      this.notify(`the settings could not be exported (${error.message}).`);
    }
  }

  /* Ask for the file to import. The field is made in the window the button
     is in: a browser opens the file dialog only for a window that was just
     clicked (MDN, user activation). */
  chooseImport(doc) {
    const inputEl = doc.createElement("input");
    inputEl.type = "file";
    inputEl.accept = ".json";
    inputEl.addEventListener("change", () => this.importFile(inputEl.files[0]));
    inputEl.click();
  }

  async importFile(file) {
    let text;
    try {
      text = await file.text();
    } catch (error) {
      this.notify(`the file could not be read (${error.message}).`);
      return;
    }
    const { refusal, settings, unknownCount } = readExport(text, this.plugin.manifest);
    if (refusal !== undefined) {
      this.notify(`nothing was imported. ${refusal}`);
      return;
    }
    const lines = [`From ${file.name}. The current settings are backed up first; Restore an earlier version brings them back.`];
    if (unknownCount > 0) {
      const counted = unknownCount === 1 ? "1 setting in the file is" : `${unknownCount} settings in the file are`;
      lines.push(`${counted} not known to this version and left out.`);
    }
    const changes = settingChanges(this.plugin, this.plugin.settings, settings);
    if (changes.length === 0) {
      this.notify(["the file has the settings you already have, so nothing changes.", ...lines.slice(1)].join(" "));
      return;
    }
    new ConfirmWindow(this.app, {
      title: `Import ${this.plugin.manifest.name} settings?`,
      lines,
      changes,
      confirmText: "Import",
      onConfirm: () => this.replaceAll(settings, "import", "settings imported."),
    }).open();
  }

  async chooseBackup() {
    this.flushSliderSave();
    try {
      const backups = await this.plugin.backups.list();
      const restore = (settings) => this.replaceAll(settings, "restore", "earlier settings restored.");
      new RestoreWindow(this.plugin, backups, restore).open();
    } catch (error) {
      this.notify(`the earlier versions could not be read (${error.message}).`);
    }
  }

  askResetAll() {
    const defaults = freshDefault(DEFAULTS);
    const changes = settingChanges(this.plugin, this.plugin.settings, defaults);
    if (changes.length === 0) {
      this.notify("every setting is already on its default.");
      return;
    }
    new ConfirmWindow(this.app, {
      title: `Reset all ${this.plugin.manifest.name} settings?`,
      lines: [RESET_ALL_TEXT],
      changes,
      confirmText: "Reset all",
      isWarning: true,
      onConfirm: () => this.replaceAll(defaults, "reset", "all settings reset to their defaults."),
    }).open();
  }

  // Put other settings in place of all of them, after a backup (Plugin.replaceSettings), and say so
  async replaceAll(settings, reason, doneText) {
    this.flushSliderSave();
    try {
      await this.plugin.replaceSettings(settings, reason);
      this.notify(doneText);
    } catch (error) {
      this.notify(error.message);
    }
    this.update();
    this.refreshPreview();
  }

  // Save a setting, then show or hide what depends on it (sub-settings, the example) and bring the example up to date
  async setAndSave(key, value) {
    this.plugin.settings[key] = value;
    this.refreshResetArrows();
    await this.plugin.save();
    this.refreshDomState();
    this.refreshPreview();
  }

  /* The item's own row: a dropdown, or else a toggle, with its explanation
     (describeRow) and, when it has settings under it, the reset arrow of
     its whole box. Returns the arrow's cleanup. */
  drawItem(row, item) {
    this.describeRow(row, item.short, [...(item.desc || []), ...this.requirementLines(item)]);
    if (item.type === "dropdown") {
      row.addDropdown((dropdown) =>
        dropdown
          .addOptions(item.options)
          .setValue(this.plugin.settings[item.key])
          .onChange((value) => this.setAndSave(item.key, value))
      );
    } else {
      row.addToggle((toggle) =>
        toggle.setValue(this.plugin.settings[item.key]).onChange((value) => this.setAndSave(item.key, value))
      );
    }
    const removeArrow = subSettings(item).length > 0 ? this.addBoxArrow(row, item) : undefined;
    this.markRequirements(row, item);
    return removeArrow;
  }

  /* The requirements of a tweak (see `requires` above GROUPS) as tooltip
     lines, after its explanation (2026-12-02: moved from the title
     into the info button): a "Requires:" block and an "Optional:" block
     ("docx with X", for a `part`), each line ending in a check or an x,
     which StyledTooltips colours green or red. Checked each time the page
     is drawn, so reopening it is enough. */
  requirementLines(item) {
    if (!item.requires) return [];
    const mark = (requirement) => (requirement.isMet(this.app) ? MET_MARK : MISSING_MARK);
    const required = item.requires.filter((requirement) => !requirement.part);
    const optional = item.requires.filter((requirement) => requirement.part);
    const lines = [];
    if (required.length > 0) {
      lines.push("", "Requires:", ...required.map((requirement) => `${requirement.text} ${mark(requirement)}`));
    }
    if (optional.length > 0) {
      lines.push(
        "",
        "Optional:",
        ...optional.map((requirement) => `${requirement.part} with ${requirement.text} ${mark(requirement)}`)
      );
    }
    return lines;
  }

  /* A missing requirement that is not a `part` dims the row and locks its
     toggle (2026-12-01); the saved value is kept, so the tweak works
     again once the requirement is back. Obsidian's CSS gives a disabled
     setting row no look of its own, hence the opacity. Both are set either
     way, since a redraw reuses the row. */
  markRequirements(row, item) {
    const missing = (item.requires || []).some((requirement) => !requirement.part && !requirement.isMet(this.app));
    row.settingEl.style.opacity = missing ? MISSING_PLUGIN_OPACITY : "";
    row.setDisabled(missing); // Setting.setDisabled also disables the toggle or dropdown
  }

  /* A row's explanation (2026-12-02: a clean page): one line, the
     summary (short) or else the explanation's first line; and, when there
     is more to say, an info button whose tooltip, after
     INFO_TOOLTIP_DELAY_MS, holds the full explanation (setTooltip's delay
     option, 1.15.1 app.js), laid out by StyledTooltips in Obsidian's wide
     tooltip (mod-wide, 1.15.1 app.css). Added before the row's control, so
     the button sits left of it. desc: the item's explanation, an array of
     lines (see GROUPS). */
  describeRow(row, short, desc) {
    const full = descText(desc);
    const oneLine = shortText(short, desc);
    if (oneLine) row.setDesc(oneLine);
    if (!full || full === oneLine) return;
    row.addExtraButton((button) => {
      button.setIcon(INFO_ICON).setTooltip(full, {
        delay: INFO_TOOLTIP_DELAY_MS,
        classes: [STYLED_TOOLTIP_CLASS, WIDE_TOOLTIP_CLASS],
      });
      // The tooltip shows in the window Settings is in, known only once the row is there
      const { extraSettingsEl } = button;
      extraSettingsEl.addEventListener("mouseover", () => this.plugin.styledTooltips.watch(extraSettingsEl.doc));
    });
  }

  /* A slider's or dropdown's row: "Default: ..." on its line and, when the
     sub-setting has an explanation (desc, lines like an item's), the info
     button with it (2026-12-02) */
  describeSubRow(row, subSetting, defaultText) {
    const line = `Default: ${defaultText}`;
    if (subSetting.desc) {
      this.describeRow(row, line, subSetting.desc);
    } else {
      row.setDesc(line);
    }
  }

  // A color: a swatch that opens the window with its live preview
  drawColor(row, sub) {
    const { name, title, defaultColor, presets, hasStrength, drawPreview } = sub;
    this.describeRow(row, sub.short, sub.desc);
    addColorButton(row, this.app, {
      title: title ?? name,
      value: savedColor(this.plugin.settings, sub),
      defaultColor,
      presets,
      hasStrength,
      drawPreview: (boxEl) => drawPreview(boxEl, this.plugin),
      onSave: (value) => this.setAndSave(sub.key, settingWithColor(this.plugin.settings, sub, value)),
    });
  }

  // The row that adds an entry to a list: a text field with choices, and why a text is refused
  drawListAdd(row, list) {
    this.describeRow(row, list.short, list.desc);
    row.addText((text) => {
      const { inputEl } = text;
      inputEl.style.width = LIST_INPUT_WIDTH;
      text.setPlaceholder(list.placeholder).onChange(() => row.setErrorMessage(null));
      const isNew = (choice) => listRefusal(list, this.plugin.settings[list.key], choice) === null;
      new ListSuggest(
        this.app,
        inputEl,
        () => list.choices(this.plugin).filter(isNew),
        () => this.addTyped(row, list, inputEl)
      );
      inputEl.addEventListener("keydown", (event) => {
        // An Enter that chose one of the suggestions is already handled
        if (event.key === "Enter" && !event.isComposing && !event.defaultPrevented) this.addTyped(row, list, inputEl);
      });
      this.listInputs.set(list.key, inputEl);
    });
    row.addButton((button) => button.setButtonText("Add").onClick(() => this.addTyped(row, list, this.listInputs.get(list.key))));
  }

  // Add what is typed in a list's field, or say on the row why not
  addTyped(row, list, inputEl) {
    const entries = this.plugin.settings[list.key];
    const text = list.clean(inputEl.value, this.plugin);
    const refusal = listRefusal(list, entries, text);
    row.setErrorMessage(refusal);
    if (refusal !== null) return;
    if (list.add) {
      list.add(text, this.plugin);
      return;
    }
    this.saveList(list, [...entries, text]);
    this.listInputs.get(list.key)?.focus(); // the rows are new; the next entry can be typed at once
  }

  // The entries of a list, in a box where Obsidian lets them be dragged and deleted (itemBoxes)
  listBox(item, list) {
    const entries = this.plugin.settings[list.key];
    const timesSeen = new Map(); // text -> how often so far: old settings can hold the same entry twice
    const entryRow = (entry, index) => {
      const text = listTextOf(list, entry);
      const nth = timesSeen.get(text) ?? 0;
      timesSeen.set(text, nth + 1);
      const replace = (changed) => this.saveList(list, listReplaced(entries, index, changed));
      return {
        id: `${list.key}:${nth}:${text}`, // not its index: a dragged row stays the same row in its new place
        name: text,
        desc: list.describe?.(entry, this.plugin),
        searchable: false, // the settings search is for settings, not for what is in them
        render: (row) => {
          list.drawEntry?.(row, entry, replace, this.plugin);
        },
      };
    };
    return {
      type: "list",
      id: list.key,
      visible: () => Boolean(this.plugin.settings[item.key]),
      emptyState: list.emptyText,
      items: entries.map(entryRow),
      onDelete: (index) => this.saveList(list, listWithout(entries, index)),
      onReorder: (from, to) => this.saveList(list, listMoved(entries, from, to)),
    };
  }

  /* Save a list and draw its rows again. Drawn first: Obsidian puts the
     focus on the moved row right after onReorder. The example comes after
     the save, which brings the plugin's CSS up to date. */
  async saveList(list, entries) {
    this.plugin.settings[list.key] = entries;
    const saved = this.plugin.save();
    this.update();
    await saved;
    this.refreshPreview();
  }

  // A choice between a few options, under its toggle (e.g. the PDF viewport marker's style)
  drawDropdown(row, dropdown) {
    this.describeSubRow(row, dropdown, dropdown.options[dropdown.default]);
    row.addDropdown((control) =>
      control
        .addOptions(dropdown.options)
        .setValue(this.plugin.settings[dropdown.key])
        .onChange((value) => this.setAndSave(dropdown.key, value))
    );
  }

  // Obsidian prints the value beside the slider (setDisplayFormat, public API since 1.13.0)
  drawSlider(row, slider) {
    this.describeSubRow(row, slider, sliderText(slider, slider.default));
    row.addSlider((control) => {
      roundSliderThumb(control.sliderEl);
      control
        .setLimits(slider.min, slider.max, slider.step)
        .setValue(this.plugin.settings[slider.key])
        .setDisplayFormat((value) => sliderText(slider, value))
        .setInstant(true)
        .onChange((value) => {
          this.plugin.settings[slider.key] = value;
          this.plugin.applyCss(); // the look follows the slider at once
          this.refreshPreview();
          this.refreshResetArrows();
          this.saveSliderSoon();
        });
    });
    // Beside a long name "6 letters" would break into two lines
    const valueEl = row.controlEl.querySelector(SLIDER_VALUE_SELECTOR);
    if (valueEl) valueEl.style.whiteSpace = "nowrap";
  }

  /* setInstant(true) fires onChange on every step of a drag. Writing
     data.json and rerunning the full apply() each time is wasted work, so
     they wait until the slider rests for SLIDER_SAVE_DELAY_MS. */
  saveSliderSoon() {
    window.clearTimeout(this.sliderSaveTimer);
    this.sliderSaveTimer = window.setTimeout(() => this.flushSliderSave(), SLIDER_SAVE_DELAY_MS);
  }

  // The waiting slider save, if any, done now
  flushSliderSave() {
    if (this.sliderSaveTimer === null) return;
    window.clearTimeout(this.sliderSaveTimer);
    this.sliderSaveTimer = null;
    this.plugin.save();
  }

  // Whether an entry (settingEntries) is off its default now, as a function; the default is read once
  isEntryChanged({ read }) {
    const standard = read(DEFAULTS);
    return () => !isSameValue(read(this.plugin.settings), standard);
  }

  /* A reset arrow, there only while isChanged() (2026-12-30). It is
     the first of the row's controls and hidden with `visibility`, which
     keeps its place, so nothing moves as it comes and goes; hidden like
     that, it takes no focus and no screen reader reads it. label: its
     tooltip, which names the setting. Returns the cleanup for the row's
     `render`. */
  addResetArrow(row, label, isChanged, reset) {
    let followSettings;
    row.addExtraButton((button) => {
      const { extraSettingsEl } = button.setIcon(RESET_ICON).setTooltip(label).onClick(reset);
      row.controlEl.prepend(extraSettingsEl);
      followSettings = () => {
        extraSettingsEl.style.visibility = isChanged() ? "" : "hidden";
      };
    });
    followSettings();
    this.resetArrows.add(followSettings);
    return () => this.resetArrows.delete(followSettings);
  }

  // A setting on the open page changed: the arrows follow
  refreshResetArrows() {
    for (const followSettings of this.resetArrows) followSettings();
  }

  // The arrow of a tweak with settings under it: it puts back everything in its box
  addBoxArrow(row, item) {
    const checks = itemEntries(item).map((entry) => this.isEntryChanged(entry));
    const isChanged = () => checks.some((isEntryOff) => isEntryOff());
    return this.addResetArrow(row, `Reset ${item.name} and its settings to their defaults`, isChanged, () => this.resetBox(item));
  }

  // Asked first when a list or several settings would go
  resetBox(item) {
    const { settings } = this.plugin;
    const changes = itemEntries(item)
      .map((entry) => changeOf(entry, settings, DEFAULTS))
      .filter((change) => change !== null);
    const resetAll = () => this.resetSettings([{ key: item.key, default: DEFAULTS[item.key] }, ...subSettings(item)]);
    const hasList = (item.lists ?? []).length > 0;
    if (!hasList && changes.length <= 1) {
      resetAll();
      return;
    }
    new ConfirmWindow(this.app, {
      title: `Reset ${item.name}?`,
      lines: ["These settings go back to their defaults."],
      changes,
      confirmText: "Reset",
      isWarning: true,
      onConfirm: resetAll,
    }).open();
  }

  // Put settings back to their defaults; each is { key, part, default }, as under a toggle in GROUPS
  async resetSettings(subs) {
    const { settings } = this.plugin;
    for (const sub of subs) {
      settings[sub.key] = sub.part === undefined ? freshDefault(sub.default) : settingWithColor(settings, sub, null);
    }
    await this.plugin.save();
    this.update();
    this.refreshPreview();
  }
}
// ---- end shared: settings-tab ----

// ---- shared: settings-values ----
/* The settings as values to check, compare and name (2026-12-30): for
   the reset arrows, and for the windows that say what a reset, an import or
   a restore will change.
   Defined outside this block: settingsFrom(raw), which makes valid settings
   of anything read from data.json, an export or a backup; and
   OTHER_SETTINGS, the settings that are not in GROUPS: key -> its entries
   (settingEntries), {} when there are none. */
const DISABLED_COMMANDS_KEY = "disabledCommands"; // the ids of the commands turned off (PluginCommands)
const CHANGE_LIST_MAX = 5; // entries of a list named in a change; the others are counted
const CHANGE_TEXT_MAX = 120; // characters of a value in a change

const isPlainObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

// Equal by content. A key that holds undefined counts as missing, as it is in data.json.
function isSameValue(first, second) {
  if (first === second) return true;
  if (Array.isArray(first) && Array.isArray(second)) {
    return first.length === second.length && first.every((entry, index) => isSameValue(entry, second[index]));
  }
  if (!isPlainObject(first) || !isPlainObject(second)) return false;
  const keys = new Set([...Object.keys(first), ...Object.keys(second)]);
  return [...keys].every((key) => isSameValue(first[key], second[key]));
}

// A copy of the settings as data.json would hold them, without the per-note flags, which name the owner's notes
function settingsCopy(settings) {
  const { [NOTE_STATE_KEY]: _, ...copied } = settings;
  return JSON.parse(JSON.stringify(copied));
}

/* A saved number as its slider could give it: out of range, the nearest
   limit; a fraction is rounded where the slider has only whole numbers */
function sliderValue({ min, max, step }, saved) {
  const inRange = Math.min(max, Math.max(min, saved));
  return Number.isInteger(min) && Number.isInteger(step) ? Math.round(inRange) : inRange;
}

/* A copy of raw saved data in which every setting of GROUPS has a value of
   the right type; one of the wrong type is left out, so its default takes
   its place. A slider's number is brought into its range (sliderValue). List
   entries and colors are checked by each plugin or where they are used. */
function withRightTypes(raw) {
  const data = isPlainObject(raw) ? structuredClone(raw) : {};
  const keepIf = (key, isRight) => {
    if (!isRight(data[key])) delete data[key];
  };
  const isOptionOf = (options) => (value) => Object.keys(options).includes(value);
  for (const item of ITEMS) {
    keepIf(item.key, item.type === "dropdown" ? isOptionOf(item.options) : (value) => typeof value === "boolean");
    for (const { key, options } of item.dropdowns ?? []) keepIf(key, isOptionOf(options));
    for (const slider of item.sliders ?? []) {
      keepIf(slider.key, Number.isFinite);
      if (slider.key in data) data[slider.key] = sliderValue(slider, data[slider.key]);
    }
    for (const { key } of item.lists ?? []) keepIf(key, Array.isArray);
    for (const { key, part } of item.colors ?? []) {
      keepIf(key, (value) => isPlainObject(value) || (part === undefined && typeof value === "string"));
    }
  }
  keepIf(DISABLED_COMMANDS_KEY, Array.isArray);
  if (DISABLED_COMMANDS_KEY in data) {
    const ids = data[DISABLED_COMMANDS_KEY].filter((id) => typeof id === "string");
    data[DISABLED_COMMANDS_KEY] = [...new Set(ids)];
  }
  return data;
}

const isKnownSetting = (key) => Object.hasOwn(DEFAULTS, key) || Object.hasOwn(OTHER_SETTINGS, key);

/* An entry stands for one setting in a comparison:
   - name: what the user knows it by;
   - read(settings): its value, made so that two values that mean the same
     are equal: a color on its default and one never chosen, for example;
   - textOf(value): the value in words; for an array, one entry of it. */

const switchText = (isOn) => (isOn ? "On" : "Off");

// A color's two modes and strength in words; null: there is none, the theme's own shows
function colorText(parts, presets = {}) {
  if (parts === null) return "the theme's own color";
  const nameOf = (color) => (Object.hasOwn(presets, color) ? presets[color].name : color);
  const { light, dark, strength } = parts;
  const colors = light === dark ? nameOf(light) : `${nameOf(light)} (light mode), ${nameOf(dark)} (dark mode)`;
  return strength === COLOR_FULL_STRENGTH ? colors : `${colors}, strength ${strength}%`;
}

function colorEntry(sub) {
  const { name, defaultColor, presets } = sub;
  return {
    name,
    read: (settings) => {
      const parts = colorParts(savedColor(settings, sub), presets) ?? colorParts(defaultColor, presets);
      return parts && { light: parts.light, dark: parts.dark, strength: parts.strength };
    },
    textOf: (parts) => colorText(parts, presets),
  };
}

// The entry of a setting under a toggle (see GROUPS)
function subEntry(sub) {
  const read = (settings) => settings[sub.key];
  if ("options" in sub) return { name: sub.name, read, textOf: (value) => sub.options[value] };
  if ("min" in sub) return { name: sub.name, read, textOf: (value) => sliderText(sub, value) };
  if ("clean" in sub) return { name: sub.name, read, textOf: sub.fullText ?? ((entry) => listTextOf(sub, entry)) };
  return colorEntry(sub);
}

// The entries of an item: its own toggle or dropdown, then the settings under it
function itemEntries(item) {
  const textOf = item.type === "dropdown" ? (value) => item.options[value] : switchText;
  const own = { name: item.name, read: (settings) => settings[item.key], textOf };
  const subs = subSettings(item).map((sub) => {
    const entry = subEntry(sub);
    return { ...entry, name: `${item.name}: ${entry.name}` };
  });
  return [own, ...subs];
}

function settingEntries(plugin) {
  const commandsEntry = {
    name: "Commands turned off",
    read: (settings) => [...(settings[DISABLED_COMMANDS_KEY] ?? [])].sort(),
    textOf: (id) => plugin.pluginCommands.nameOf(id),
  };
  return [...ITEMS.flatMap(itemEntries), ...Object.values(OTHER_SETTINGS).flat(), commandsEntry];
}

const shortened = (text) => (text.length > CHANGE_TEXT_MAX ? `${text.slice(0, CHANGE_TEXT_MAX)}...` : text);

/* A list in words, as it is on one side of a change: its entries the other
   side does not have, then how many are on both. When only the order
   differs, the entries as they stand. */
function changedListText(entries, otherEntries, textOf) {
  if (entries.length === 0) return "none";
  const isInBoth = (entry) => otherEntries.some((other) => isSameValue(other, entry));
  const own = entries.filter((entry) => !isInBoth(entry));
  const isReordered = own.length === 0 && entries.length === otherEntries.length;
  const named = isReordered ? entries : own;
  const texts = named.slice(0, CHANGE_LIST_MAX).map(textOf);
  if (named.length > CHANGE_LIST_MAX) texts.push(`${named.length - CHANGE_LIST_MAX} more`);
  if (named.length < entries.length) texts.push(`${entries.length - named.length} the same`);
  return texts.join(", ");
}

function changeOf({ name, read, textOf }, from, to) {
  const [before, after] = [read(from), read(to)];
  if (isSameValue(before, after)) return null;
  const isList = Array.isArray(before) && Array.isArray(after);
  const textOfSide = (value, other) => shortened(isList ? changedListText(value, other, textOf) : textOf(value));
  return { name, from: textOfSide(before, after), to: textOfSide(after, before) };
}

// What differs between two settings objects, in the order of the pages: [{ name, from, to }], all texts
function settingChanges(plugin, from, to) {
  const isUnknown = (key) => !isKnownSetting(key) && key !== NOTE_STATE_KEY;
  // Left by another version: they have no name, so their key stands for it
  const unknownKeys = [...new Set([...Object.keys(from), ...Object.keys(to)])].filter(isUnknown);
  const unknownEntries = unknownKeys.map((key) => ({
    name: key,
    read: (settings) => settings[key],
    textOf: (value) => JSON.stringify(value) ?? "not set",
  }));
  const entries = [...settingEntries(plugin), ...unknownEntries];
  return entries.map((entry) => changeOf(entry, from, to)).filter((change) => change !== null);
}
// ---- end shared: settings-values ----

// ---- shared: settings-backups ----
/* Earlier versions of the settings (2026-12-30), in the file
   settings-backups.json beside data.json:
     { format: 1, backups: [{ savedAt, reason, version, settings }] }
   newest first, at most BACKUPS_MAX. savedAt: ISO 8601, UTC; reason: a key
   of BACKUP_REASONS; version: the plugin's. They never hold the per-note
   flags (settingsCopy). Obsidian Sync does not copy the file (it is not one
   of the four of isPluginFile, see the header), so each device has its own. */
const BACKUPS_FILE = "settings-backups.json";
const BACKUPS_FORMAT = 1;
const BACKUPS_MAX = 10;
const BACKUP_REASONS = {
  daily: "Before the first change of that day",
  reset: "Before a reset of all settings",
  import: "Before an import",
  restore: "Before an earlier version was restored",
};
const EXPORT_FORMAT = 1;

// A date as YYYY-MM-DD, by the clock of this device
function localDay(date) {
  const parts = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  return parts.map((part) => String(part).padStart(2, "0")).join("-");
}

// The backups in the file's text; null when it is damaged or in a format this version does not know
function parseBackups(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return null;
  }
  const isBackup = (backup) =>
    isPlainObject(backup) &&
    isPlainObject(backup.settings) &&
    Object.hasOwn(BACKUP_REASONS, backup.reason) &&
    !Number.isNaN(Date.parse(backup.savedAt));
  const isKnown = isPlainObject(data) && data.format === BACKUPS_FORMAT && Array.isArray(data.backups);
  return isKnown && data.backups.every(isBackup) ? data.backups : null;
}

class SettingsBackups {
  constructor(plugin) {
    this.plugin = plugin;
    this.path = `${plugin.manifest.dir}/${BACKUPS_FILE}`;
    this.queue = Promise.resolve(); // the last job on the file; the next one waits for it
    this.lastSaved = settingsCopy(plugin.settings); // as in data.json, to know what a save changes
    this.daily = null; // { day, settings, isDone }: today's daily backup
  }

  // Run a job on the file after those already asked for, so two never read and write it at the same time
  inTurn(job) {
    const result = this.queue.then(job);
    this.queue = result.catch(() => {}); // whoever asked for the job handles its error
    return result;
  }

  list() {
    return this.inTurn(async () => (await this.read()).backups);
  }

  /* Back up settings, the current ones unless given. Resolves once they are
     in the file and verified; rejects when that failed. */
  add(reason, settings = this.plugin.settings) {
    const backup = {
      savedAt: new Date().toISOString(),
      reason,
      version: this.plugin.manifest.version,
      settings: settingsCopy(settings),
    };
    return this.inTurn(() => this.put(backup));
  }

  async put(backup) {
    const { backups, text } = await this.read();
    if (backups.length > 0 && isSameValue(backups[0].settings, backup.settings)) return;
    const dayOf = ({ savedAt }) => localDay(new Date(savedAt));
    const isSameDaily = (other) => other.reason === "daily" && dayOf(other) === dayOf(backup);
    if (backup.reason === "daily" && backups.some(isSameDaily)) return;
    await this.write([backup, ...backups].slice(0, BACKUPS_MAX), text);
  }

  // The backups, and the file's text (null: there is no file). A file that cannot be used is set aside first.
  async read() {
    let text;
    try {
      text = await this.plugin.app.vault.adapter.read(this.path);
    } catch (error) {
      // Only a missing file is an empty list: taking an unreadable one for it would overwrite its backups
      if (error.code === "ENOENT") return { backups: [], text: null };
      throw error;
    }
    const backups = parseBackups(text);
    if (backups !== null) return { backups, text };
    await this.setAside();
    return { backups: [], text: null };
  }

  async setAside() {
    const { adapter } = this.plugin.app.vault;
    const pathOf = (number) => this.path.replace(/\.json$/, `.damaged-${number}.json`);
    let number = 1;
    while (await adapter.exists(pathOf(number))) number += 1;
    await adapter.rename(this.path, pathOf(number));
    new Notice(
      `${this.plugin.manifest.name}: the file with the backups of the settings could not be read. It is kept as ${pathOf(number)}, and a new one is started.`
    );
  }

  // Write the file and read it back; when it does not hold what was written, its old text (oldText) goes back
  async write(backups, oldText) {
    const { adapter } = this.plugin.app.vault;
    const data = { format: BACKUPS_FORMAT, backups };
    try {
      await adapter.write(this.path, JSON.stringify(data, null, 2));
      const readBack = JSON.parse(await adapter.read(this.path));
      if (!isSameValue(readBack, data)) throw new Error("the file does not hold what was written");
    } catch (error) {
      await this.putBack(oldText);
      throw error;
    }
  }

  async putBack(oldText) {
    const { adapter } = this.plugin.app.vault;
    try {
      if (oldText !== null) await adapter.write(this.path, oldText);
      else if (await adapter.exists(this.path)) await adapter.remove(this.path);
    } catch (error) {
      console.error(`${this.plugin.manifest.name}: could not put the old backups back`, error);
    }
  }

  /* Called before every save. The first one of a day that changes a setting
     backs up the settings as they were before it. "The first" is remembered
     only while the plugin runs. When the backup fails, the next change of
     that day tries again, still with those settings. */
  followSave(settings) {
    const before = this.lastSaved;
    this.lastSaved = settingsCopy(settings);
    if (isSameValue(before, this.lastSaved)) return;
    const day = localDay(new Date());
    if (this.daily?.day !== day) this.daily = { day, settings: before, isDone: false };
    const { daily } = this;
    if (daily.isDone) return;
    daily.isDone = true;
    this.add("daily", daily.settings).catch((error) => {
      daily.isDone = false;
      console.error(`${this.plugin.manifest.name}: could not save the daily backup of the settings`, error);
    });
  }
}

// The text of an export file
function exportText({ manifest, settings }) {
  const data = {
    format: EXPORT_FORMAT,
    plugin: manifest.id,
    version: manifest.version,
    exportedAt: new Date().toISOString(),
    settings: settingsCopy(settings),
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

/* Read an export file for the plugin with this manifest: { settings,
   unknownCount }, valid settings and how many in the file this version does
   not know (left out); or { refusal }, why the file cannot be used. */
function readExport(text, { id, name }) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return { refusal: "This file is not JSON, so it holds no settings." };
  }
  if (!isPlainObject(data) || typeof data.plugin !== "string" || !Number.isInteger(data.format)) {
    return { refusal: "This file is not an export of a plugin's settings." };
  }
  if (data.plugin !== id) return { refusal: `This file has the settings of ${data.plugin}, not of ${name}.` };
  if (data.format > EXPORT_FORMAT) return { refusal: `This file was made by a newer version of ${name}. Update the plugin first.` };
  const raw = isPlainObject(data.settings) ? data.settings : {};
  const settings = settingsCopy(settingsFrom(raw));
  // After settingsFrom, which gives a setting saved under an older name its new one
  const unknownKeys = Object.keys(settings).filter((key) => !isKnownSetting(key));
  const usedKeys = Object.keys(raw).filter((key) => key !== NOTE_STATE_KEY && !unknownKeys.includes(key));
  if (usedKeys.length === 0) return { refusal: "This file has no settings in it." };
  for (const key of unknownKeys) delete settings[key];
  return { settings, unknownCount: unknownKeys.length };
}

/* Save a text where the user chooses, in the system's dialog (the one
   Obsidian opens for its PDF export: electron.remote, internal, 1.16.2
   app.js). A phone has none: there the file goes into the vault's top
   folder, under a free name. Returns the path, or null after a Cancel. */
async function saveTextFile(app, name, text) {
  const dialog = window.electron?.remote?.dialog;
  if (dialog?.showSaveDialog) {
    const { canceled, filePath } = await dialog.showSaveDialog({
      defaultPath: name,
      filters: [{ name: "JSON files", extensions: ["json"] }],
      properties: ["showOverwriteConfirmation"],
    });
    if (canceled || !filePath) return null;
    await require("fs").promises.writeFile(filePath, text, "utf8");
    return filePath;
  }
  const { adapter } = app.vault;
  let path = name;
  for (let number = 1; await adapter.exists(path); number += 1) path = name.replace(/\.json$/, ` ${number}.json`);
  await adapter.write(path, text);
  return path;
}
// ---- end shared: settings-backups ----

// ---- shared: plugin-commands ----
/* The plugin's commands, each of which can be turned off (2026-12-30). A command turned off is taken out of Obsidian, so it is not
   in the palette and its shortcut does nothing. Turned on, it is added under
   the same id, which is how Obsidian's hotkeys file knows it, so a shortcut
   set there works again; the plugin never touches that file. The commands
   turned off are the setting disabledCommands. An id in it that no command
   has stays there and does nothing. */
class PluginCommands {
  constructor(plugin) {
    this.plugin = plugin;
    this.commands = new Map(); // id -> { command, desc }, in the order they were added
    this.idsInObsidian = new Set(); // the ones turned on
  }

  // Use it instead of Plugin.addCommand. command: as for that one; desc: one line about it, for the settings
  add(desc, command) {
    this.commands.set(command.id, { command, desc });
    this.follow();
  }

  // Add and remove commands, so that Obsidian has those that are on
  follow() {
    const disabledIds = this.plugin.settings[DISABLED_COMMANDS_KEY];
    for (const [id, { command }] of this.commands) {
      const isOn = !disabledIds.includes(id);
      if (isOn === this.idsInObsidian.has(id)) continue;
      if (isOn) {
        this.plugin.addCommand({ ...command }); // a copy: Obsidian writes the full id and name into it
        this.idsInObsidian.add(id);
      } else {
        this.plugin.removeCommand(id);
        this.idsInObsidian.delete(id);
      }
    }
  }

  nameOf(id) {
    return this.commands.get(id)?.command.name ?? id;
  }

  /* The command's shortcut as Obsidian writes it (hotkeyManager is internal,
     1.16.2 app.js): "" without one, null when it cannot be read */
  shortcutOf(id) {
    try {
      return this.plugin.app.hotkeyManager.printHotkeyForCommand(`${this.plugin.manifest.id}:${id}`) ?? "";
    } catch (error) {
      return null;
    }
  }

  // Obsidian's Hotkeys settings, showing only this command (openTabById and setQuery are internal, 1.16.2 app.js)
  openHotkeys(id) {
    const fullName = `${this.plugin.manifest.name}: ${this.nameOf(id)}`;
    try {
      this.plugin.app.setting.openTabById("hotkeys").setQuery(fullName);
    } catch (error) {
      new Notice(`Open Settings > Hotkeys and search for "${fullName}".`);
    }
  }
}
// ---- end shared: plugin-commands ----

// ---- shared: settings-windows ----
/* The question asked before settings are replaced (2026-12-01 for the
   reset; 2026-12-30 with the list of changes). An Obsidian Modal, not
   window.confirm(), so it looks like the rest of the app. options:
   - title; lines: paragraphs above the list;
   - changes: from settingChanges, listed as "old value → new value";
   - confirmText, onConfirm: the button that does it; isWarning: it is red.
   Cancel, Esc and a click outside close it with no change. */
class ConfirmWindow extends Modal {
  constructor(app, options) {
    super(app);
    this.options = options;
  }

  onOpen() {
    const { title, lines, changes, confirmText, isWarning, onConfirm } = this.options;
    this.titleEl.setText(title);
    this.modalEl.addClass(SCROLLABLE_CONTENT_CLASS); // a long list scrolls, the buttons stay in view
    for (const line of lines) this.contentEl.createEl("p", { text: line });
    const group = new SettingGroup(this.contentEl).setHeading(changes.length === 1 ? "1 change" : `${changes.length} changes`);
    for (const { name, from, to } of changes) {
      group.addSetting((row) => {
        row.setName(name).setDesc(`${from} → ${to}`);
        row.descEl.style.overflowWrap = "anywhere"; // a path or an unknown value can be one long word
      });
    }
    const buttonsEl = this.modalEl.createDiv({ cls: "modal-button-container" }); // Obsidian's modal button row
    buttonsEl.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    const confirmEl = buttonsEl.createEl("button", { text: confirmText, cls: isWarning ? WARNING_BUTTON_CLASS : ACCENT_BUTTON_CLASS });
    confirmEl.addEventListener("click", () => {
      this.close();
      onConfirm();
    });
  }

  onClose() {
    this.contentEl.empty();
  }
}

// The saved versions, newest first. onRestore(settings): one was chosen and its changes confirmed.
class RestoreWindow extends Modal {
  constructor(plugin, backups, onRestore) {
    super(plugin.app);
    this.plugin = plugin;
    this.backups = backups;
    this.onRestore = onRestore;
  }

  onOpen() {
    this.titleEl.setText(`Restore earlier ${this.plugin.manifest.name} settings`);
    this.modalEl.addClass(SCROLLABLE_CONTENT_CLASS);
    if (this.backups.length === 0) {
      this.contentEl.createEl("p", {
        text: "There is no earlier version yet. One is saved before the first change of a day, and before every reset, import and restore.",
      });
      return;
    }
    const group = new SettingGroup(this.contentEl);
    for (const backup of this.backups) group.addSetting((row) => this.drawBackup(row, backup));
  }

  drawBackup(row, { savedAt, reason, version, settings }) {
    const restored = settingsCopy(settingsFrom(settings));
    const changes = settingChanges(this.plugin, this.plugin.settings, restored);
    const when = new Date(savedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    const difference =
      changes.length === 0 ? "Same as now" : `${changes.length} ${changes.length === 1 ? "setting differs" : "settings differ"} from now`;
    row.setName(when).setDesc(`${BACKUP_REASONS[reason]}. Version ${version}. ${difference}.`);
    row.addButton((button) =>
      button
        .setButtonText("Restore")
        .setTooltip(`Restore the settings of ${when}`)
        .setDisabled(changes.length === 0)
        .onClick(() => this.ask(when, changes, restored))
    );
  }

  ask(when, changes, restored) {
    new ConfirmWindow(this.app, {
      title: `Restore the settings of ${when}?`,
      lines: ["The current settings are backed up first, so you can come back to them the same way."],
      changes,
      confirmText: "Restore",
      onConfirm: () => {
        this.close();
        this.onRestore(restored);
      },
    }).open();
  }

  onClose() {
    this.contentEl.empty();
  }
}
// ---- end shared: settings-windows ----

// ---- shared: preview-dialog ----
/* The windows that pick a color (2026-12-30), laid out so the effect
   of a choice shows before it is saved: on the left a "Live preview" in an
   outlined box, on the right the settings, in boxes under short headings,
   and the buttons at the bottom. The preview is always whole: in a low
   window it gets smaller, and only the settings scroll (fitPreviewDialog).
   In a narrow window or on a phone the columns do not fit side by
   side and wrap, the preview first.

   ColorWindow is the whole window for one color, addColorButton a button
   that opens it, ColorSettings the rows inside it, for a window that asks
   for more than a color. */
const PREVIEW_DIALOG_WIDTH = "720px"; // Obsidian's --dialog-max-width still keeps it inside the window
const PREVIEW_DIALOG_COLUMN_WIDTH = "260px"; // columns that would get narrower wrap
const PREVIEW_ZOOM_STEP = 0.05; // the preview is tried smaller by this much until it fits
const PREVIEW_ZOOM_MIN = 0.5; // smaller cannot be read: from here on the window scrolls
const ACCENT_BUTTON_CLASS = "mod-cta"; // Obsidian's accent button (1.15.1 app.css)
const LEFT_BUTTON_CLASS = "mod-secondary"; // at the other end of the button row (1.16.2 app.css)
const SCROLLABLE_CONTENT_CLASS = "mod-scrollable-content"; // a tall preview scrolls, the buttons stay in view (1.16.2 app.css)
const COLOR_START = "#d8cc96"; // where the color settings start when there is neither a value nor a default
const COLOR_TEXT_WIDTH = "8em"; // the text field of a color: "#rrggbb" and a little more
const CUSTOM_COLOR_ID = "custom..."; // the choice beside the presets; no CSS color or preset is called so
const INVALID_COLOR_TEXT = "Not a CSS color. Examples: #d8cc96, teal, rgb(200, 120, 120)";

// Lay out a modal; returns the two elements to fill: the preview and the settings (a SettingGroup per box)
function layOutPreviewDialog(modal) {
  modal.modalEl.addClass(SCROLLABLE_CONTENT_CLASS);
  modal.modalEl.style.width = PREVIEW_DIALOG_WIDTH;
  const columnsEl = modal.contentEl.createDiv();
  Object.assign(columnsEl.style, { display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: "var(--size-4-4)" });
  const addColumn = () => {
    const columnEl = columnsEl.createDiv();
    Object.assign(columnEl.style, { flex: `1 1 ${PREVIEW_DIALOG_COLUMN_WIDTH}`, minWidth: "0" });
    return columnEl;
  };
  const previewColumnEl = addColumn();
  const previewBoxEl = new SettingGroup(previewColumnEl).setHeading("Live preview").listEl;
  outlinePreviewBox(previewBoxEl);
  const previewEl = previewBoxEl.createDiv();
  previewEl.style.padding = "var(--size-4-4)";
  const settingsEl = addColumn();
  // In a microtask: by then the window is on the page and filled
  Promise.resolve().then(() => fitPreviewDialog(modal, { columnsEl, previewColumnEl, previewEl, settingsEl }));
  return { previewEl, settingsEl };
}

/* Keep the whole preview in view (2026-12-30): with the columns side
   by side and more in them than the window has room for, the preview is
   drawn smaller and the settings scroll in their own column. Follows the
   size of the window, of the preview and of the settings until the window
   closes. */
function fitPreviewDialog({ containerEl, contentEl }, { columnsEl, previewColumnEl, previewEl, settingsEl }) {
  if (!contentEl.isConnected) return; // closed at once
  const fit = () => {
    const { scrollTop } = settingsEl; // lost while the column is not limited
    previewEl.style.zoom = "";
    Object.assign(settingsEl.style, { maxHeight: "", overflowY: "", paddingInlineEnd: "" });
    const isSideBySide = settingsEl.getBoundingClientRect().top < previewColumnEl.getBoundingClientRect().bottom;
    const { paddingTop, paddingBottom } = contentEl.win.getComputedStyle(contentEl);
    const room = Math.floor(contentEl.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom));
    if (!isSideBySide || columnsEl.offsetHeight <= room) return;
    if (settingsEl.offsetHeight > room) {
      Object.assign(settingsEl.style, { maxHeight: `${room}px`, overflowY: "auto", paddingInlineEnd: "var(--size-4-2)" });
      settingsEl.scrollTop = scrollTop;
    }
    let zoom = 1;
    while (previewColumnEl.offsetHeight > room && zoom > PREVIEW_ZOOM_MIN) {
      zoom -= PREVIEW_ZOOM_STEP;
      previewEl.style.zoom = String(zoom);
    }
  };
  const observer = new contentEl.win.ResizeObserver(() => {
    if (contentEl.isConnected) fit();
    else observer.disconnect();
  });
  // containerEl covers the whole window, so it follows its size
  for (const el of [containerEl, previewEl, settingsEl]) observer.observe(el);
  fit(); // a covered window gets no call from the observer
}

/* Two elements to draw in, { light, dark }, each in a box that looks like
   Obsidian in that mode, whichever it is in now. The theme sets its variables on <body> and .theme-light or
   .theme-dark, and most of them are worked out on <body>, so a <div> with
   the class would keep the other mode's text and background. Each box is
   therefore a <body> element of its own, which every such rule matches;
   document.body stays the page's. Its inline style has the user's accent
   color and font size. */
function addModeBoxes(previewEl) {
  const pageBodyEl = previewEl.doc.body;
  Object.assign(previewEl.style, { display: "grid", gap: "var(--size-4-2)" });
  const addBox = (mode, name) => {
    previewEl.createDiv({ cls: "setting-item-description", text: name });
    const boxEl = previewEl.createEl("body");
    boxEl.className = pageBodyEl.className;
    boxEl.classList.remove("theme-light", "theme-dark");
    boxEl.classList.add(`theme-${mode}`);
    boxEl.style.cssText = pageBodyEl.style.cssText;
    // What app.css gives the page's body as the root of the window
    Object.assign(boxEl.style, {
      position: "relative",
      contain: "none",
      width: "auto",
      height: "auto",
      minWidth: "0",
      overflow: "hidden",
      padding: "var(--size-4-3)",
      border: "1px solid var(--background-modifier-border)",
      borderRadius: "var(--radius-m)",
    });
    return boxEl.createDiv(); // a plain element to draw in, without what themes give <body>
  };
  return { light: addBox("light", "Light mode"), dark: addBox("dark", "Dark mode") };
}

/* The rows that choose a color value: the color, or one for light and one
   for dark mode, and its strength. options:
   - value: the saved color value; null or an invalid one: the default;
   - defaultColor: the color value used without one; with it, a button on
     the heading goes back to the default. Left out: there is no default;
   - presets: id -> { name, css }, offered in a dropdown;
   - hasStrength: false leaves the strength row out (a saved one is kept);
   - modeBoxes: from addModeBoxes, where each mode's colors are read;
   - onChange(css): called with the CSS color after every change;
   - onValidity(isValid), optional: called when a text becomes no color, or
     a color again.
   css and value give the choice at any time; value is null on the default. */
class ColorSettings {
  constructor(parentEl, { value, defaultColor, presets = {}, hasStrength = true, modeBoxes, onChange, onValidity }) {
    this.presets = presets;
    this.modeBoxes = modeBoxes;
    this.onChange = onChange;
    this.onValidity = onValidity;
    this.defaultParts = colorParts(defaultColor, presets); // null: there is no default
    this.draft = colorParts(value, presets) ?? this.startParts();
    this.isSplit = this.draft.light !== this.draft.dark; // one color per mode
    this.invalidFields = new Set(); // the fields whose text is no color
    const group = new SettingGroup(parentEl).setHeading("Color");
    this.rowsEl = group.listEl;
    this.addRows(group, hasStrength);
    this.showDraft();
  }

  startParts() {
    return { ...(this.defaultParts ?? colorParts(COLOR_START)) };
  }

  get css() {
    return colorCss(this.draft, this.presets);
  }

  get isDefault() {
    return this.defaultParts !== null && colorCss(this.defaultParts, this.presets) === this.css;
  }

  get value() {
    return this.isDefault ? null : shortColorValue(this.draft);
  }

  get isValid() {
    return this.invalidFields.size === 0;
  }

  addRows(group, hasStrength) {
    if (this.defaultParts !== null) {
      group.addExtraButton((button) => {
        this.defaultButton = button;
        button.setIcon(RESET_ICON).setTooltip("Back to the default color").onClick(() => this.backToDefault());
      });
    }
    this.fields = [
      this.addField(group, "base", "Color"),
      this.addField(group, "light", "Light"),
      this.addField(group, "dark", "Dark"),
    ];
    group.addSetting((row) =>
      row.setName("Separate light and dark colors").addToggle((toggle) => {
        this.splitToggle = toggle;
        toggle.setValue(this.isSplit).onChange((isSplit) => this.setSplit(isSplit));
      })
    );
    if (!hasStrength) return;
    group.addSetting((row) =>
      row.setName("Strength").addSlider((slider) => {
        this.strengthSlider = slider;
        slider
          .setLimits(0, COLOR_FULL_STRENGTH, 1)
          .setValue(this.draft.strength)
          .setDisplayFormat((percent) => sliderText({ unit: "%" }, percent))
          .setInstant(true)
          .onChange((percent) => {
            if (percent === this.draft.strength) return;
            this.draft.strength = percent;
            this.changed();
          });
        roundSliderThumb(slider.sliderEl);
      })
    );
  }

  // One color of the draft (part: base, light or dark): the presets, a text field for any CSS color, a picker
  addField(group, part, name) {
    const field = { part };
    group.addSetting((row) => {
      field.row = row.setName(name);
      if (Object.keys(this.presets).length > 0) {
        const names = Object.entries(this.presets).map(([id, preset]) => [id, preset.name]);
        row.addDropdown((dropdown) => {
          field.presetEl = dropdown.selectEl;
          dropdown
            .addOptions({ ...Object.fromEntries(names), [CUSTOM_COLOR_ID]: "Custom" })
            // Custom starts from the preset's color, which the picker shows
            .onChange((id) => this.setColor(field, id === CUSTOM_COLOR_ID ? field.pickerEl.value : id));
        });
      }
      row.addText((text) => {
        field.textEl = text.inputEl;
        text.inputEl.style.width = COLOR_TEXT_WIDTH;
        text.inputEl.setAttribute("aria-label", `${name}: CSS color`);
        text.onChange((color) => this.setColor(field, color));
      });
      addLiveColorPicker(row, COLOR_START, (color) => this.setColor(field, color));
      field.pickerEl = row.controlEl.querySelector('input[type="color"]');
    });
    return field;
  }

  setColor(field, color) {
    const isValid = colorParts(color, this.presets) !== null;
    this.markField(field, isValid);
    if (!isValid) return;
    this.draft[field.part] = color.trim();
    if (field.part === "base") this.useBaseInBothModes();
    this.changed();
  }

  markField(field, isValid) {
    field.row.setErrorMessage(isValid ? null : INVALID_COLOR_TEXT);
    if (isValid) this.invalidFields.delete(field);
    else this.invalidFields.add(field);
    this.onValidity?.(this.isValid);
  }

  // Put the cursor in the first field whose text is no color
  focusInvalid() {
    const [field] = this.invalidFields;
    field?.textEl.focus();
  }

  useBaseInBothModes() {
    this.draft.light = this.draft.base;
    this.draft.dark = this.draft.base;
  }

  setSplit(isSplit) {
    if (isSplit === this.isSplit) return;
    this.isSplit = isSplit;
    this.useBaseInBothModes();
    this.redraw();
  }

  backToDefault() {
    this.draft = this.startParts();
    this.isSplit = this.draft.light !== this.draft.dark;
    this.redraw();
  }

  // Other rows show now: an error in a hidden one would block Save
  redraw() {
    for (const field of this.fields) this.markField(field, true);
    this.changed();
  }

  changed() {
    this.showDraft();
    this.onChange(this.css);
  }

  /* Only the rows in use are in the box, at its top: a hidden first row would
     leave the divider of the next one at the edge */
  placeFields() {
    const isUsed = ({ part }) => (part === "base") !== this.isSplit;
    const isInBox = ({ row }) => row.settingEl.parentElement === this.rowsEl;
    if (this.fields.every((field) => isInBox(field) === isUsed(field))) return; // moving a row would take its focus
    for (const { row } of this.fields) row.settingEl.remove();
    this.rowsEl.prepend(...this.fields.filter(isUsed).map(({ row }) => row.settingEl));
  }

  // Bring the rows in line with the draft; a field being typed in, or with an invalid text, keeps its text
  showDraft() {
    this.placeFields();
    for (const field of this.fields) {
      const { part, presetEl, textEl, pickerEl } = field;
      const color = this.draft[part];
      const isPreset = Object.hasOwn(this.presets, color);
      if (presetEl) presetEl.value = isPreset ? color : CUSTOM_COLOR_ID;
      textEl.toggle(!isPreset);
      if (!textEl.isActiveElement() && !this.invalidFields.has(field)) textEl.value = color;
      const resolved = resolveCssColor(this.modeBoxes[part] ?? this.rowsEl, colorCss(color, this.presets));
      if (resolved) pickerEl.value = resolved.hex;
    }
    // Hidden with `visibility`, which keeps its place and takes it out of Tab's way
    if (this.defaultButton) this.defaultButton.extraSettingsEl.style.visibility = this.isDefault ? "hidden" : "";
    // setValue calls onChange, which returns at once for the value it already has
    this.splitToggle.setValue(this.isSplit);
    this.strengthSlider?.setValue(this.draft.strength);
  }
}

/* The window for one color. Nothing reaches the plugin before Save; Cancel,
   Esc and a click outside only close it. options: those of ColorSettings
   (value, defaultColor, presets, hasStrength) and
   - title: the window's title;
   - drawPreview(boxEl): draws the sample in one of the two mode boxes and
     returns { show, release }. show(css) shows the sample in a CSS color, at
     the start and on every change; a canvas gets its numbers from
     resolveCssColor(boxEl, css). release, optional, frees what the sample
     holds outside its elements. The sample's CSS must reach only the sample;
   - onSave(value): the color value to save, null for the default;
   - removeText, onRemove: a red button that removes the thing itself. */
class ColorWindow extends Modal {
  constructor(app, options) {
    super(app);
    this.options = options;
    this.samples = []; // what drawPreview returned, one per mode
  }

  onOpen() {
    const { title, drawPreview, onSave, removeText, onRemove, ...colorOptions } = this.options;
    this.titleEl.setText(title);
    const { previewEl, settingsEl } = layOutPreviewDialog(this);
    const modeBoxes = addModeBoxes(previewEl);
    this.samples = [modeBoxes.light, modeBoxes.dark].map((boxEl) => drawPreview(boxEl));
    const show = (css) => {
      for (const sample of this.samples) sample.show(css);
    };
    const settings = new ColorSettings(settingsEl, {
      ...colorOptions,
      modeBoxes,
      onChange: show,
      onValidity: (isValid) => blockSave(!isValid),
    });
    show(settings.css);

    const remove = () => {
      this.close();
      onRemove();
    };
    const save = () => {
      if (!settings.isValid) return settings.focusInvalid(); // the field says why
      this.close();
      onSave(settings.value);
    };
    const { blockSave } = addDialogButtons(this, { removeText, onRemove: onRemove ? remove : null, onSave: save });
  }

  onClose() {
    for (const sample of this.samples) sample.release?.();
    this.samples = [];
    this.contentEl.empty();
  }
}

/* A swatch on a settings row that opens the window. options: ColorWindow's;
   onSave is called after the swatch has taken the new color. */
function addColorButton(row, app, options) {
  const { title, defaultColor, presets } = options;
  let { value } = options;
  const buttonEl = row.controlEl.createEl("button", { attr: { "aria-label": title } });
  Object.assign(buttonEl.style, {
    flex: "none",
    width: "var(--size-4-8)",
    height: "var(--size-4-6)",
    padding: "0",
    border: "1px solid var(--background-modifier-border-hover)",
  });
  // Not boxShadow: Obsidian draws the ring of a focused button with it (1.16.2 app.css)
  for (const name of ["--input-shadow", "--input-shadow-hover"]) buttonEl.style.setProperty(name, "none");
  const paint = () => {
    buttonEl.style.background = colorCss(value, presets) ?? colorCss(defaultColor, presets) ?? "transparent";
  };
  paint();
  const onSave = (picked) => {
    value = picked;
    paint();
    options.onSave(picked);
  };
  buttonEl.addEventListener("click", () => new ColorWindow(app, { ...options, value, onSave }).open());
}

/* The button row: Cancel and Save, and on the left Remove, when there is
   something to remove. blockSave(isBlocked) dims Save; it still takes a
   press, so onSave can point to what is wrong. */
function addDialogButtons(modal, { removeText, onRemove, onSave }) {
  const buttonsEl = modal.modalEl.createDiv({ cls: "modal-button-container" }); // Obsidian's modal button row
  const addButton = (text, cls, onClick) => {
    const buttonEl = buttonsEl.createEl("button", { text, cls });
    buttonEl.addEventListener("click", onClick);
    return buttonEl;
  };
  if (onRemove) addButton(removeText, `${WARNING_BUTTON_CLASS} ${LEFT_BUTTON_CLASS}`, onRemove);
  addButton("Cancel", "mod-cancel", () => modal.close());
  const saveEl = addButton("Save", ACCENT_BUTTON_CLASS, onSave);
  return { blockSave: (isBlocked) => saveEl.setAttribute("aria-disabled", String(isBlocked)) };
}
// ---- end shared: preview-dialog ----

// ---- shared: sample-note ----
/* A note in Reading view, to be filled by fillSampleNote; returns its view
   element. A tab's element (.workspace-leaf) goes around it, since the side
   margins of a note are set only inside one; what makes that element fill a
   tab is taken back here. */
function createSampleNote(parentEl) {
  const leafEl = parentEl.createDiv({ cls: "workspace-leaf" });
  Object.assign(leafEl.style, { display: "block", height: "auto", overflow: "visible", backgroundColor: "transparent" });
  leafEl.style.setProperty("contain", "none", "important"); // app.css has contain: strict !important
  const viewEl = leafEl.createDiv({ cls: "markdown-preview-view markdown-rendered" });
  // The box has its own space around the note; the text a little smaller than in a note, so more of it fits
  Object.assign(viewEl.style, {
    height: "auto",
    paddingBlock: "0",
    scrollbarGutter: "auto",
    fontSize: "calc(var(--font-text-size) * 0.875)",
  });
  return viewEl;
}

/* Put rendered blocks into a sample note, each in a <div class="el-p">,
   "el-ul"..., as Reading view does: the space between two blocks depends on
   it. Before them, the empty element Reading view starts with, which
   takes the space above the first block away. */
function fillSampleNote(viewEl, blockEls) {
  const sectionEl = createDiv({ cls: "markdown-preview-section" });
  sectionEl.createDiv({ cls: "markdown-preview-pusher" });
  for (const blockEl of blockEls) sectionEl.createDiv({ cls: `el-${blockEl.tagName.toLowerCase()}` }).append(blockEl);
  viewEl.replaceChildren(sectionEl);
}
// ---- end shared: sample-note ----

// ---- shared: rendered-sample ----
/* A sample note's Markdown rendered by Obsidian (MarkdownRenderer, public
   API), so the post-processors run on it as on any note, other plugins'
   too. Returns its blocks, for fillSampleNote, and the component that holds
   what the renderer attached to them: unload it when they go. */
const SAMPLE_NOTE_PATH = "Example.md"; // a note in no folder

async function renderSampleBlocks(app, markdown) {
  const component = new Component();
  component.load();
  const renderedEl = createDiv();
  try {
    await MarkdownRenderer.render(app, markdown, renderedEl, SAMPLE_NOTE_PATH, component);
  } catch (error) {
    component.unload();
    throw error;
  }
  return { blockEls: [...renderedEl.children], component };
}
// ---- end shared: rendered-sample ----

/* The sliders whose value the code computes with: their range and default,
   used by the row in GROUPS and by minimapNumber. All in whole steps. */
const MINIMAP_ROW_HEIGHT = { min: 2, max: 6, step: 1, default: 3 }; // px; under 2 there is no room for a gap
const MINIMAP_ROW_CHARS = { min: 40, max: 160, step: 10, default: 90 };
const MINIMAP_FIGURE_ROWS = { min: 3, max: 20, step: 1, default: 7 }; // 2026-12-26: about 6 to 8 rows
const MINIMAP_SCROLL_SPEED = { min: 25, max: 300, step: 25, default: 100 }; // % of MINIMAP_WHEEL_SPEED
const MINIMAP_BAR_SHARE = 2 / 3; // of a row's height, taken by a text bar; the rest is the gap to the next row

// A saved slider value as a whole number in its range; the default when it is no number
function minimapNumber(value, { min, max, default: fallback }) {
  return Number.isFinite(value) ? clamp(Math.round(value), min, max) : fallback;
}

/* The sizes the strip is laid out and drawn with, from the settings:
   - rowPx: height of one row (CSS px);
   - barPx: height of a text bar in its row, whole px so it stays sharp;
   - rowChars: characters per row, a longer line wraps onto more rows;
   - maxIndent: indent cap in characters, so a deeply indented line keeps
     room for its text;
   - blockRows: rows a figure takes.
   parseMinimap keeps them with the lines it wrapped by them
   (parsed.metrics), so a strip is always drawn with the sizes it was laid
   out with. */
function minimapMetrics(settings) {
  const rowPx = minimapNumber(settings.minimapRowHeight, MINIMAP_ROW_HEIGHT);
  const rowChars = minimapNumber(settings.minimapRowChars, MINIMAP_ROW_CHARS);
  return {
    rowPx,
    barPx: Math.round(rowPx * MINIMAP_BAR_SHARE),
    rowChars,
    maxIndent: Math.floor(rowChars / 2),
    blockRows: minimapNumber(settings.minimapFigureHeight, MINIMAP_FIGURE_ROWS),
  };
}

/* Figures in the minimap (2026-12-26, ticket #176): a line that
   embeds an SVG figure is drawn as a flat block with an edge on its left,
   like a callout, as many rows tall as the Figure height slider says. Its look, chosen by the owner
   from four live previews, all in one place. The Figure opacity slider is
   the edge's opacity; the block's is MINIMAP_BLOCK_FILL_SHARE of it (0.4
   and 0.044 at the default; 2026-12-26: fainter than the preview,
   which had 0.5). */
const MINIMAP_BLOCK_COLOR = "var(--text-normal)";
const MINIMAP_BLOCK_EDGE_COLOR = "color-mix(in srgb, var(--color-cyan) 55%, var(--text-normal))";
const MINIMAP_BLOCK_FILL_SHARE = 0.11;
const MINIMAP_BLOCK_OPACITY_PCT = 40; // the slider's default

/* The colors of the minimap's parts (2026-12-26: "all the colors of
   the minimap, with some standard colors, the main accent of obsidian or
   adding custom ones"). settings.minimapColors holds the parts that are not
   on their default: part id -> a color value (colorParts), whose names are
   those of minimapColorPresets; anything else in it counts as the default.
   Each part keeps its size and its opacity, which the strength of a color
   value multiplies.

   A part: id; name and short, the texts of its row; desc, more to say, for
   the info button; css, its default color (all variables checked in 1.15.1
   app.css); fallback, instead of css in a theme without its variables;
   figures: only drawn while figures are on; isElement: an element, colored
   in CSS_NOTE_MINIMAP, while the others are drawn on the strip's canvas,
   which needs resolved colors (NoteMinimaps.partColors). */
const MINIMAP_COLOR_PARTS = [
  { id: "text", name: "Text", short: "The bars of plain text.", css: "var(--text-normal)" },
  { id: "heading", name: "Headings", short: "The bars of headings.", css: "var(--text-accent)" },
  { id: "code", name: "Code", short: "The bars in code blocks.", css: "var(--code-normal)" },
  { id: "codeBand", name: "Code background", short: "The band behind code blocks.", css: "var(--code-background)" },
  {
    id: "quote",
    name: "Quotes and callouts",
    short: "The bars and the left edge.",
    desc: ["The bars of quotes and callouts and the edge on their left change together."],
    css: "var(--blockquote-border-color)",
  },
  { id: "frontmatter", name: "Frontmatter", short: "The bars of the note's properties.", css: "var(--text-faint)" },
  {
    id: "figureEdge",
    name: "Figure edge",
    short: "The edge on the left of a figure.",
    css: MINIMAP_BLOCK_EDGE_COLOR,
    fallback: MINIMAP_BLOCK_COLOR,
    figures: true,
  },
  {
    id: "figureBlock",
    name: "Figure block",
    short: "The faint block of a figure.",
    desc: ["Its strength follows the Figure opacity slider and stays much fainter than the edge."],
    css: MINIMAP_BLOCK_COLOR,
    figures: true,
  },
  {
    id: "frame",
    name: "Frame",
    short: "The frame over the part in view.",
    desc: ["The border and the fill change together.", "The Marker strength slider sets how strongly they are drawn; the color's own strength lowers it further."],
    css: "var(--interactive-accent)",
    isElement: true,
  },
  {
    id: "cursor",
    name: "Text cursor",
    short: "The line of the text cursor, while editing.",
    css: "var(--text-accent)",
    isElement: true,
  },
];
// The choices beside "Default" and "Custom": the theme's own colors, so they follow light and dark mode
const MINIMAP_COLOR_PRESETS = {
  accent: { name: "Obsidian accent", css: "var(--interactive-accent)" },
  red: { name: "Red", css: "var(--color-red)" },
  orange: { name: "Orange", css: "var(--color-orange)" },
  yellow: { name: "Yellow", css: "var(--color-yellow)" },
  green: { name: "Green", css: "var(--color-green)" },
  cyan: { name: "Cyan", css: "var(--color-cyan)" },
  blue: { name: "Blue", css: "var(--color-blue)" },
  purple: { name: "Purple", css: "var(--color-purple)" },
  pink: { name: "Pink", css: "var(--color-pink)" },
  gray: { name: "Gray", css: "var(--text-muted)" },
};
const MINIMAP_DEFAULT_COLOR = "default"; // the name of a part's own color among its presets

// The presets of a part: its own color, then the ones every part has
const minimapColorPresets = (part) => ({
  [MINIMAP_DEFAULT_COLOR]: { name: "Default", css: part.css },
  ...MINIMAP_COLOR_PRESETS,
});

// A part's color as CSS, with the theme's variables in it. saved: settings.minimapColors
function minimapColorCss(part, saved) {
  return colorCss(saved?.[part.id], minimapColorPresets(part)) ?? part.css;
}

/* The same for a canvas, which knows no variables, as it looks inside el
   now. When the theme lacks a variable, the part's default color, then its
   fallback; "" when that is missing too. */
function minimapCanvasColor(el, part, saved) {
  for (const css of new Set([minimapColorCss(part, saved), part.css, part.fallback ?? part.css])) {
    const color = resolveCssColor(el, css);
    if (color === null) continue;
    return color.alpha === 1 ? color.hex : `rgb(from ${color.hex} r g b / ${color.alpha})`;
  }
  return "";
}

// The colors of the parts drawn on the canvas: part id -> color. Costs a style calculation for each
function minimapCanvasColors(el, saved) {
  const parts = MINIMAP_COLOR_PARTS.filter((part) => !part.isElement);
  return Object.fromEntries(parts.map((part) => [part.id, minimapCanvasColor(el, part, saved)]));
}

/* Minimap for notes (2026-12-01): the look of the strip class NoteMinimaps
   (end of file) puts on the left or right of a note tab (the Side setting,
   2026-12-01). Its top and height come from the code (those of the
   tab's content); the width is the slider's, and the same width is kept
   free on that side of the content. The frame has the
   PDF marker's look at this tweak's own strength; pointer-events: none
   lets the strip under it take the clicks and drags. */
const CSS_NOTE_MINIMAP = (settings) => {
  const look = viewportMarkerLook(settings.minimapMarkerStrength);
  const right = settings.minimapSide === "right";
  const cssOf = (partId) => minimapColorCss(MINIMAP_COLOR_PARTS.find(({ id }) => id === partId), settings.minimapColors);
  /* The frame's rules (shared code) are written in the accent color: another
     color takes its place in them. Never set as --interactive-accent itself:
     a color made from the accent would refer to itself, and such a variable
     has no value (CSS Variables 1). */
  const frameRules = viewportFrameRules(look).replaceAll("var(--interactive-accent)", () => cssOf("frame"));
  return `
.interface-tweaks-minimap {
  position: absolute;
  ${right ? "right" : "left"}: 0;
  width: ${settings.minimapWidth}px;
  overflow: hidden;
  border-inline-${right ? "start" : "end"}: 1px solid var(--background-modifier-border);
  background-color: var(--background-primary);
  user-select: none;
  touch-action: none;
}

/* Taller than the strip by MINIMAP_PAINT_MARGIN_PX above and below, and
   moved by transform while scrolling: painted again only after it moved a
   margin's worth (NoteMinimaps.draw) */
.interface-tweaks-minimap canvas {
  display: block;
  position: absolute;
  left: 0;
  top: -${MINIMAP_PAINT_MARGIN_PX}px;
  width: 100%;
  height: calc(100% + ${2 * MINIMAP_PAINT_MARGIN_PX}px);
  will-change: transform;
}

.interface-tweaks-minimap-frame {
  position: absolute;
  top: 0; /* moved by transform: translateY (NoteMinimaps.draw) */
  left: 0;
  right: 0;
  will-change: transform; /* its own layer, so a move repaints nothing else */
  /* 2026-12-02: the frame moved in steps on a fast scroll while the
     note scrolled smoothly. The note scrolls off the main thread; the
     frame's position is set on it (draw), late and unevenly while
     CodeMirror draws new lines there. A transition of transform on an
     element with its own layer can be run off the main thread (MDN, "CSS
     and JavaScript animation performance"), so it carries the frame on
     between two updates. Linear: the glide already eases (glideStep). */
  transition: ${settings.minimapSmoothScroll ? `transform ${MINIMAP_FRAME_TRANSITION_MS}ms linear` : "none"};
  box-sizing: border-box;
  pointer-events: none;
  opacity: ${look.opacity};
  ${frameRules}
}

.interface-tweaks-minimap {
  cursor: pointer;
}

.interface-tweaks-minimap.interface-tweaks-minimap-over-frame {
  cursor: grab;
}

.interface-tweaks-minimap.interface-tweaks-minimap-dragging {
  cursor: grabbing;
}

/* While dragging, the frame stays exactly under the pointer */
.interface-tweaks-minimap-dragging .interface-tweaks-minimap-frame {
  transition: none;
}

/* A note just opened in the tab (NoteMinimaps.openingStep): the frame
   stays hidden until the scroll Obsidian restores is in place (visibility
   keeps its box, so nothing shifts), and snaps there instead of sliding
   from the last note's place. The lines show at once: 2026-12-02,
   with everything hidden a big note's strip came after its text, since
   Reading view ends a render only once the whole note is done. */
.interface-tweaks-minimap-opening .interface-tweaks-minimap-frame {
  visibility: hidden;
  transition: none;
}

.interface-tweaks-minimap-cursor {
  position: absolute;
  left: 0;
  right: 0;
  min-height: 2px;
  pointer-events: none;
  background-color: ${cssOf("cursor")};
  opacity: 0.35;
}

.interface-tweaks-minimap-label {
  display: none;
  position: absolute;
  ${right ? "right" : "left"}: calc(${settings.minimapWidth}px + var(--size-4-2));
  transform: translateY(-50%);
  max-width: 40%;
  padding: var(--size-4-1) var(--size-4-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-ui-smaller);
  color: var(--text-normal);
  background-color: var(--background-secondary);
  border: 1px solid var(--background-modifier-border);
  border-radius: var(--radius-s);
  box-shadow: var(--shadow-s);
  pointer-events: none;
  z-index: var(--layer-tooltip);
}

.interface-tweaks-minimap-label.interface-tweaks-minimap-label-shown {
  display: block;
}
`;
};

const COLORS_GROUP = "Colors"; // the settings page of MinimapSettingTab

/* ---- The example of the settings pages (`preview` in GROUPS) ----
   A short note in Reading view with its strip. The strip is parsed, laid
   out, painted and styled by the functions and the CSS of the real one. The
   frame covers the part of the text in view and follows its scroll: each
   block's height and number of source lines go to readingLineAtHeight,
   which reads the real Reading view the same way.
   On a scrolled page (shrink) the note is a low window on the same text,
   its letters as large as before; the strip shows nearly all its rows, unless
   they are set taller.
   The settings of movement have nothing to show in a still note, so a change
   of one plays a short move (showChange): a step of the wheel on the strip,
   a jump, a steady scroll, or the heading's name. */
const MINIMAP_SAMPLE_HEIGHT_PX = 260; // at the default sizes the whole sample fits on a strip this tall
const MINIMAP_SAMPLE_SMALL_HEIGHT_PX = 112; // of the small version: at the default sizes nearly the whole strip shows
const MINIMAP_SAMPLE_FADE = "28px"; // the text fades out where the box cuts it
const MINIMAP_SAMPLE_CURSOR_LINE = 7; // counted from 0: the paragraph under the title
const MINIMAP_SAMPLE_FIGURE = "figure.svg";
const MINIMAP_SAMPLE_WHEEL_PX = 50; // half a step of a common mouse wheel: the note is short
const MINIMAP_SAMPLE_START_MS = 250; // at the top this long, so the start of the move is seen
const MINIMAP_SAMPLE_STAY_MS = 1200; // where a move ended, before the text goes back
const MINIMAP_SAMPLE_SCROLL_MS = 1600; // the steady scroll through the whole note
const MINIMAP_SAMPLE_LABEL_MS = 2500; // the heading's name stays this long
// Not shown in the text: there for its color on the strip
const MINIMAP_SAMPLE_FRONTMATTER = ["---", "title: Sample note", "tags: example", "---"].join("\n");
const MINIMAP_SAMPLE_BLOCKS = [
  "# A sample note",
  "The strip beside this note is its minimap. Every line of text is a bar, as long as the line, and the frame covers the part in view. Scroll the text and the frame moves with it.",
  "## Code",
  ["```js", "function addTax(price) {", "  const tax = price * 0.2;", "  return price + tax;", "}", "```"].join("\n"),
  "## Figure",
  `![[${MINIMAP_SAMPLE_FIGURE}]]`,
  "The figure above is a faint block on the strip, with a colored edge.",
  "> [!note] A callout\n> Quotes and callouts have an edge too.",
  "## List",
  "- The first item\n- The second item, a little longer\n- The third item",
  "A last paragraph, long enough to fill more than one row of the strip, so that the shape of a real text shows on it as well.",
];
const MINIMAP_SAMPLE_TEXT = [MINIMAP_SAMPLE_FRONTMATTER, ...MINIMAP_SAMPLE_BLOCKS].join("\n\n");
// The figure as shown: a plain gray drawing, which suits light and dark mode
const MINIMAP_SAMPLE_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="120" fill="none" stroke="#8a8f98" stroke-width="2">',
  '<rect x="1" y="1" width="358" height="118" rx="6"/><path d="M30 95C110 95 130 30 200 30S280 70 330 25"/></svg>',
].join("");

// A sample's parse, with its figure "found", as NoteMinimaps.parseText and placeFigures lay a note out
function parseMinimapSample(settings, text = MINIMAP_SAMPLE_TEXT) {
  const parsed = parseMinimap(text, minimapMetrics(settings), settings.minimapFigures);
  const lines = minimapLinesWithFigures(parsed.lines, parsed.embedLines, new Set([MINIMAP_SAMPLE_FIGURE]), parsed.metrics);
  return { ...parsed, lines, rowStart: minimapRowStart(lines, new Set()) };
}

/* The shown blocks as the sections of a Reading view's renderer, with the
   fields readingLineAtHeight reads. A block reaches to the next one, and its
   lines include the blank one after it. The frontmatter has lines but no
   height, so the frame leaves it out. */
function minimapSampleSections(viewEl, sectionEls) {
  const viewTop = viewEl.getBoundingClientRect().top - viewEl.scrollTop;
  const tops = sectionEls.map((el) => el.getBoundingClientRect().top - viewTop);
  const section = (source, height) => ({ computed: true, shown: true, lines: source.split("\n").length + 1, height });
  return [
    section(MINIMAP_SAMPLE_FRONTMATTER, 0),
    ...MINIMAP_SAMPLE_BLOCKS.map((source, index) =>
      section(source, (tops[index + 1] ?? viewEl.scrollHeight) - (index === 0 ? 0 : tops[index]))
    ),
  ];
}

/* A settings page hides every h1 and styles h2 to h4 as its own (1.16.2
   app.css, .vertical-tab-content): give a sample's heading the look it has in a
   note, from the theme's variables for its level */
function restoreHeadingLook(headingEl) {
  const level = headingEl.tagName.toLowerCase(); // "h1"
  Object.assign(headingEl.style, {
    display: "block",
    padding: "0",
    marginBlockEnd: "var(--p-spacing)",
    color: `var(--${level}-color)`,
    fontSize: `var(--${level}-size)`,
    fontWeight: `var(--${level}-weight)`,
  });
}

function drawMinimapSample(plugin, sampleEl) {
  const noteEl = sampleEl.createDiv();
  Object.assign(noteEl.style, { position: "relative", overflow: "hidden" });
  const textEl = noteEl.createDiv();
  const viewEl = createSampleNote(textEl);
  Object.assign(viewEl.style, {
    paddingInline: "0 var(--size-4-3)", // the end side has the scrollbar
    fontSize: "var(--font-ui-small)",
  });
  const stripEl = noteEl.createDiv({ cls: MINIMAP_CLASS });
  // The wheel and the heading's name work on it, a click does not: no pointing hand
  Object.assign(stripEl.style, { top: "0", cursor: "default" });
  const canvasEl = stripEl.createEl("canvas");
  const cursorEl = stripEl.createDiv({ cls: MINIMAP_CURSOR_CLASS }); // here so its color shows; a real strip has it while editing
  const frameEl = stripEl.createDiv({ cls: MINIMAP_FRAME_CLASS });
  const labelEl = noteEl.createDiv({ cls: MINIMAP_LABEL_CLASS });

  /* What NoteMinimaps reads and keeps of a tab in paint, showLabel, glide and
     readingViewport; parsed is set by every refresh, geometry and renderer
     by placeFrame */
  const state = {
    win: windowOf(stripEl),
    stripEl,
    canvasEl,
    labelEl,
    labelText: null,
    labelCache: new Map(),
    size: { top: 0, height: MINIMAP_SAMPLE_HEIGHT_PX },
    parsed: null,
    geometry: null,
    previewEl: viewEl,
    renderer: null,
    opening: null,
    shownTop: null,
    frameHeight: null,
    glideTime: null,
    trackSample: null,
    trackRate: null,
    settleTimer: null,
  };
  const setHeight = (height) => {
    state.size.height = height;
    for (const el of [noteEl, viewEl, stripEl]) el.style.height = `${height}px`;
  };
  setHeight(MINIMAP_SAMPLE_HEIGHT_PX);
  // The real strips' code, except that "draw again" draws this one
  const minimaps = Object.create(plugin.noteMinimaps, { markChanged: { value: () => askFrame() } });
  let sectionEls = []; // the shown blocks, once rendered
  let component = null; // of the rendered text (renderSampleBlocks)
  let resizeObserver = null;
  let rendering = null;
  let isReleased = false;
  let frameId = null; // of the frame asked for
  let moveTimer = null; // the next part of the move that shows a setting
  let scrollTopBefore = null; // where the text was before that move, or null
  let lastSettings = null; // as they were at the last refresh

  // isSnap: go straight to the exact place, as a real strip does on a new size or text
  const placeFrame = (isSnap) => {
    const { scrollTop, clientHeight, scrollHeight } = viewEl;
    const isAtEnd = scrollTop + clientHeight >= scrollHeight - 1; // the browser rounds the two sizes
    const fadeTop = scrollTop > 0 ? MINIMAP_SAMPLE_FADE : "0px";
    const fadeBottom = isAtEnd ? "0px" : MINIMAP_SAMPLE_FADE;
    viewEl.style.maskImage = `linear-gradient(transparent, black ${fadeTop}, black calc(100% - ${fadeBottom}), transparent)`;
    if (!plugin.settings.noteMinimap || clientHeight === 0) return;

    const sections = minimapSampleSections(viewEl, sectionEls);
    state.renderer = { sections, getScroll: () => readingLineAtHeight({ sections }, scrollTop) };
    const { rowStart, metrics } = state.parsed;
    const { top, bottom } = minimaps.readingViewport(state, isSnap);
    const height = minimapFrameHeight(rowStart, top, bottom, state.size.height, metrics.rowPx);
    const jumps = isSnap || !plugin.settings.minimapSmoothScroll;
    minimaps.glide(state, rowAtLine(rowStart, top) * metrics.rowPx, height, { jumpTop: jumps, jumpHeight: jumps, holdHeight: false });
    const frame = minimapGeometryAt(rowStart, state.shownTop, state.frameHeight, state.size.height, metrics.rowPx);
    state.geometry = frame;
    frameEl.style.transform = `translateY(${frame.top}px)`;
    frameEl.style.height = `${frame.height}px`;
    // Tall rows make the sample longer than its strip, which then scrolls; the canvas is painted that far (paintStrip)
    for (const el of [canvasEl, cursorEl]) el.style.transform = `translateY(${-frame.offset}px)`;
  };

  const askFrame = () => {
    if (frameId !== null || isReleased) return;
    frameId = state.win.requestAnimationFrame(() => {
      frameId = null;
      placeFrame(false);
    });
  };

  const moveLater = (run, ms) => {
    state.win.clearTimeout(moveTimer);
    moveTimer = state.win.setTimeout(run, ms);
  };
  const endMove = () => {
    state.win.clearTimeout(moveTimer);
    minimaps.hideLabel(state);
    if (scrollTopBefore !== null) viewEl.scrollTop = scrollTopBefore;
    scrollTopBefore = null;
  };
  // From the top of the text: move(), then back to where the text was
  const playMove = (move) => {
    scrollTopBefore ??= viewEl.scrollTop;
    viewEl.scrollTop = 0;
    moveLater(() => {
      move();
      moveLater(endMove, MINIMAP_SAMPLE_STAY_MS);
    }, MINIMAP_SAMPLE_START_MS);
  };
  // Through the whole text at one speed, as with a finger on a touchpad
  const playScroll = () => {
    scrollTopBefore ??= viewEl.scrollTop;
    const { performance } = state.win;
    const start = performance.now();
    const step = () => {
      const share = Math.min(1, (performance.now() - start) / MINIMAP_SAMPLE_SCROLL_MS);
      viewEl.scrollTop = share * (viewEl.scrollHeight - viewEl.clientHeight);
      moveLater(share < 1 ? step : endMove, share < 1 ? 0 : MINIMAP_SAMPLE_STAY_MS);
    };
    step();
  };
  const playLabel = () => {
    const { rowStart, metrics } = state.parsed;
    const { line } = state.parsed.headings[1]; // the first one under the title
    minimaps.showLabel(state, rowStart[line] * metrics.rowPx - state.geometry.offset + metrics.rowPx);
    moveLater(endMove, MINIMAP_SAMPLE_LABEL_MS);
  };

  // Play the move of the setting that differs from the last refresh, if it has one
  const showChange = () => {
    const { settings } = plugin;
    const old = lastSettings;
    lastSettings = { ...settings };
    if (old === null || !settings.noteMinimap) return;
    const hasChanged = (key) => settings[key] !== old[key];
    if (hasChanged("minimapHeadingLabel")) {
      endMove();
      if (settings.minimapHeadingLabel) playLabel();
      return;
    }
    if (state.win.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const wheelStep = { deltaY: MINIMAP_SAMPLE_WHEEL_PX, deltaMode: 0, ctrlKey: false, preventDefault: () => {} };
    if (hasChanged("minimapScrollSpeed")) playMove(() => minimaps.scrollByWheel(viewEl, wheelStep));
    else if (hasChanged("minimapSmoothScroll")) playMove(() => (viewEl.scrollTop = viewEl.scrollHeight));
    else if (hasChanged("minimapTrackingLightness")) playScroll();
  };

  const renderText = async () => {
    const figure = `![figure](data:image/svg+xml,${encodeURIComponent(MINIMAP_SAMPLE_SVG)})`;
    const markdown = MINIMAP_SAMPLE_BLOCKS.join("\n\n").replace(`![[${MINIMAP_SAMPLE_FIGURE}]]`, figure);
    const rendered = await renderSampleBlocks(plugin.app, markdown);
    if (isReleased) {
      rendered.component.unload();
      return;
    }
    component = rendered.component;
    rendered.blockEls.filter((blockEl) => /^H[1-6]$/.test(blockEl.tagName)).forEach(restoreHeadingLook);
    fillSampleNote(viewEl, rendered.blockEls);
    sectionEls = rendered.blockEls.map((blockEl) => blockEl.parentElement);
    // The text wraps anew when the page or the strip changes width, and grows when the figure has loaded
    resizeObserver = new (windowOf(viewEl).ResizeObserver)(() => placeFrame(true));
    resizeObserver.observe(viewEl.firstElementChild);
    viewEl.addEventListener("scroll", () => placeFrame(false), { passive: true });
  };

  const paintStrip = () => {
    const width = stripEl.clientWidth;
    if (width === 0) return; // a hidden page has no size
    // The canvas is larger than the strip, as in NoteMinimaps.draw
    const canvasHeight = state.size.height + 2 * MINIMAP_PAINT_MARGIN_PX;
    state.win = windowOf(stripEl); // the page is drawn before it is in its window
    plugin.noteMinimaps.paint(state, width, canvasHeight, -MINIMAP_PAINT_MARGIN_PX);
    const { rowStart, metrics } = state.parsed;
    const [cursorRow, nextRow] = rowStart.slice(MINIMAP_SAMPLE_CURSOR_LINE);
    cursorEl.style.top = `${cursorRow * metrics.rowPx}px`;
    cursorEl.style.height = `${(nextRow - cursorRow) * metrics.rowPx}px`;
  };

  stripEl.addEventListener("pointermove", (event) => {
    if (state.geometry) plugin.noteMinimaps.showLabel(state, event.clientY - stripEl.getBoundingClientRect().top);
  });
  stripEl.addEventListener("pointerleave", () => plugin.noteMinimaps.hideLabel(state));
  // The user takes over: a move that plays ends where it is
  for (const name of ["wheel", "pointerdown"]) {
    const takeOver = () => {
      if (scrollTopBefore === null) return;
      state.win.clearTimeout(moveTimer);
      scrollTopBefore = null;
    };
    noteEl.addEventListener(name, takeOver, { capture: true, passive: true });
  }
  // passive: false, as in NoteMinimaps.follow
  stripEl.addEventListener("wheel", (event) => plugin.noteMinimaps.scrollByWheel(viewEl, event), { passive: false });

  const refresh = async () => {
    const { settings } = plugin;
    stripEl.toggle(settings.noteMinimap);
    // The text keeps the strip's width free on its side, as a note does, and stays a little away from it
    const reserved = settings.noteMinimap ? `calc(${settings.minimapWidth}px + var(--size-4-4))` : "0";
    const isRight = settings.minimapSide === "right";
    textEl.style.marginInline = isRight ? `0 ${reserved}` : `${reserved} 0`;
    state.parsed = parseMinimapSample(settings);
    if (settings.noteMinimap) paintStrip();
    rendering ??= renderText();
    await rendering;
    if (isReleased) return;
    placeFrame(true);
    showChange();
  };
  // Between the full height (share 0) and the small one (1), the strip painted
  // anew (keepInView)
  const shrink = (share) => {
    setHeight(sizeBetween(MINIMAP_SAMPLE_HEIGHT_PX, MINIMAP_SAMPLE_SMALL_HEIGHT_PX, share));
    if (state.parsed === null) return;
    if (plugin.settings.noteMinimap) paintStrip();
    placeFrame(true);
  };
  const release = () => {
    isReleased = true;
    state.win.cancelAnimationFrame(frameId);
    state.win.clearTimeout(moveTimer);
    state.win.clearTimeout(state.settleTimer);
    resizeObserver?.disconnect();
    component?.unload();
  };
  return { refresh, release, shrink };
}

/* ---- The preview in the window of a part's color ----
   A piece of a strip with every part on it, larger than in a note, so the
   thin bars show their color. It is painted and styled like the real one,
   under a class of its own, so its CSS reaches no real strip. */
const MINIMAP_PREVIEW_CLASS = "interface-tweaks-preview-minimap";
const MINIMAP_PREVIEW_ZOOM = 2;
const MINIMAP_PREVIEW_TEXT = [
  "---",
  "title: Sample note",
  "---",
  "# A sample note",
  "A paragraph long enough to fill more than one row of the strip, with the text cursor in it, so its line shows too.",
  "```js",
  "function addTax(price) {",
  "  return price * 1.2;",
  "}",
  "```",
  "> [!note] A callout",
  "> Its text, with an edge on the left.",
  `![[${MINIMAP_SAMPLE_FIGURE}]]`,
  "A line of plain text under neither the frame nor the text cursor, so its color shows as it is.",
].join("\n");
// Lines of it, counted from 0
const MINIMAP_PREVIEW_CURSOR_LINE = 4;
const MINIMAP_PREVIEW_FRAME_LINES = { first: 3, last: 7 }; // the frame covers some lines of code, not all

// drawPreview of a part (ColorWindow)
function drawMinimapColorPreview(boxEl, plugin, part) {
  const { settings } = plugin;
  const parsed = parseMinimapSample(settings, MINIMAP_PREVIEW_TEXT);
  const { rowStart, metrics } = parsed;
  const stripHeight = minimapTotalPx(rowStart, metrics.rowPx);
  const styleEl = boxEl.createEl("style");
  const stripEl = boxEl.createDiv({ cls: MINIMAP_PREVIEW_CLASS });
  Object.assign(stripEl.style, {
    position: "relative",
    width: "100%",
    height: `${stripHeight}px`,
    border: "none",
    pointerEvents: "none",
    zoom: MINIMAP_PREVIEW_ZOOM,
  });
  const canvasEl = stripEl.createEl("canvas");
  canvasEl.style.imageRendering = "pixelated"; // the bars stay sharp when enlarged

  const cover = (cls, firstLine, lastLine) => {
    const el = stripEl.createDiv({ cls: cls.replace(MINIMAP_CLASS, MINIMAP_PREVIEW_CLASS) });
    el.style.top = `${rowStart[firstLine] * metrics.rowPx}px`;
    el.style.height = `${(rowStart[lastLine + 1] - rowStart[firstLine]) * metrics.rowPx}px`;
  };
  cover(MINIMAP_CURSOR_CLASS, MINIMAP_PREVIEW_CURSOR_LINE, MINIMAP_PREVIEW_CURSOR_LINE);
  cover(MINIMAP_FRAME_CLASS, MINIMAP_PREVIEW_FRAME_LINES.first, MINIMAP_PREVIEW_FRAME_LINES.last);

  const show = (color) => {
    const minimapColors = { ...settings.minimapColors, [part.id]: color };
    const css = CSS_NOTE_MINIMAP({ ...settings, minimapColors });
    styleEl.textContent = css.replaceAll(MINIMAP_CLASS, MINIMAP_PREVIEW_CLASS);
    // The canvas is larger than the strip, as in NoteMinimaps.draw
    const canvasHeight = stripHeight + 2 * MINIMAP_PAINT_MARGIN_PX;
    const state = { win: windowOf(stripEl), stripEl, canvasEl, parsed };
    const colors = minimapCanvasColors(stripEl, minimapColors);
    plugin.noteMinimaps.paint(state, stripEl.clientWidth, canvasHeight, -MINIMAP_PAINT_MARGIN_PX, colors);
  };
  return { show };
}

const GROUPS = [
  {
    name: "Minimap",
    desc: "The strip beside each note: side, width, strength and figures.",
    preview: { draw: drawMinimapSample, stays: true },
    items: [
      {
        key: "noteMinimap",
        heading: "Strip",
        name: "Minimap for notes",
        short: "A map of the note beside it, with a frame over the part in view.",
        desc: [
          "A strip beside every note, drawn from its text, with a frame over the part in view.",
          "",
          "How to use:",
          "Click or drag the strip, or scroll the wheel on it, to move through the note.",
          "Hovering names the heading there.",
          "The list button in the tab header, or the command Toggle minimap, shows or hides it for that note, remembered after a restart.",
          "",
          "Settings:",
          "The Reading view tracking slider trades exactness for less work while scrolling in Reading view.",
        ],
        css: CSS_NOTE_MINIMAP,
        dropdowns: [
          {
            key: "minimapSide",
            name: "Side",
            options: { left: "Left", right: "Right" },
            default: "left",
            desc: [
              "The edge of the note the strip sits on.",
              "The text keeps that much space free on that side, so nothing is hidden under the strip.",
            ],
          },
          {
            key: "minimapNewNotes",
            name: "Notes start with the minimap",
            options: { shown: "Shown", hidden: "Hidden" },
            default: "shown",
            desc: [
              "What a note has until you show or hide its minimap yourself, with the button in the tab header or the command Toggle minimap.",
              "A note you did that for keeps its own choice.",
            ],
          },
        ],
        sliders: [
          {
            key: "minimapWidth",
            name: "Strip width",
            unit: "px",
            min: 60,
            max: 160,
            step: 5,
            default: 90,
            desc: ["How wide the strip is.", "The same width is kept free beside the text."],
          },
          {
            key: "minimapRowHeight",
            name: "Row height",
            unit: "px",
            ...MINIMAP_ROW_HEIGHT,
            desc: [
              "How tall one row of the strip is, with the gap under it.",
              "Lower rows fit more of a long note on the strip at once.",
            ],
          },
          {
            key: "minimapRowChars",
            name: "Characters per row",
            unit: "characters",
            ...MINIMAP_ROW_CHARS,
            desc: [
              "How much text one row stands for. A longer line continues on the next row.",
              "The strip looks most like the note when this is close to the length of the note's own lines.",
            ],
          },
          {
            key: "minimapScrollSpeed",
            name: "Scroll speed on the strip",
            unit: "%",
            ...MINIMAP_SCROLL_SPEED,
            desc: [
              "How far the mouse wheel moves the note while the pointer is on the strip.",
              "At 100% it moves twice as far as over the note itself.",
              "",
              "The example plays half a step of the wheel while you change this.",
            ],
          },
          // 100% = the first look (plain text at 0.45 alpha); 30% by default, subtler (2026-12-01)
          {
            key: "minimapTextOpacity",
            name: "Minimap text opacity",
            unit: "%",
            min: 10,
            max: 100,
            step: 5,
            default: 30,
            desc: [
              "How strongly the note's lines are drawn on the strip.",
              "It scales every line kind alike: text, headings, code, quotes and the frontmatter.",
            ],
          },
          {
            key: "minimapMarkerStrength",
            name: "Marker strength",
            unit: "%",
            min: 50,
            max: 150,
            step: 5,
            default: 90,
            desc: [
              "How strongly the frame over the part in view is drawn.",
            ],
          },
          // How often Reading view's exact top line is read while scrolling (NoteMinimaps.readingViewport; 2026-12-02)
          {
            key: "minimapTrackingLightness",
            name: "Reading view tracking: exact (0%) to light (100%)",
            unit: "%",
            min: 0,
            max: 100,
            step: 10,
            default: 30,
            desc: [
              "Reading view only: how often the minimap asks Obsidian exactly which line is at the top while you scroll. Each exact read costs real work.",
              "",
              "0% (exact):",
              "An exact read on every frame. The frame is always exactly right.",
              "",
              "100% (light):",
              "An exact read at most every 150 ms. In between, the frame moves by how far you scrolled, at the speed of the last two exact reads.",
              "",
              "When you stop scrolling, one more exact read puts the frame in place.",
              "Editing mode is not affected: there the top line is cheap to find.",
              "",
              "The example scrolls through its note once while you change this.",
            ],
          },
        ],
      },
      // An item of its own: the framework has no toggle under a toggle (subSettings)
      {
        key: "minimapFigures",
        heading: "Embedded figures",
        name: "Figures in the minimap",
        short: "Each SVG figure of the note as a faint block with a colored edge.",
        desc: [
          "Each embedded SVG figure of the vault shows on the strip, where the note has it, as a faint block as wide as the text, with a colored edge on its left.",
          "",
          "Off:",
          "The line of a figure is drawn as a line of text.",
          "",
          "Works while Minimap for notes is on.",
        ],
        sliders: [
          {
            key: "minimapFigureOpacity",
            name: "Figure opacity",
            unit: "%",
            min: 10,
            max: 100,
            step: 5,
            default: MINIMAP_BLOCK_OPACITY_PCT,
            desc: ["How strongly the edge is drawn; the block follows it, much fainter.", "The text opacity slider does not change them."],
          },
          {
            key: "minimapFigureHeight",
            name: "Figure height",
            unit: "rows",
            ...MINIMAP_FIGURE_ROWS,
            desc: ["How many rows of the strip a figure takes, whatever its size in the note."],
          },
        ],
      },
      {
        key: "minimapHeadingLabel",
        heading: "Pointer and scrolling",
        name: "Heading name on hover",
        short: "The heading under the pointer, named beside the strip.",
        desc: [
          "While the pointer is on the strip, a label beside it names the heading a click there leads to.",
          "",
          "Works while Minimap for notes is on.",
        ],
      },
      {
        key: "minimapSmoothScroll",
        name: "Smooth frame",
        short: "The frame glides to its new place instead of jumping there.",
        desc: [
          "On a fast scroll, the frame glides to its new place and size.",
          "",
          "Off:",
          "The frame jumps straight there.",
          "",
          "Works while Minimap for notes is on.",
        ],
      },
    ],
  },
  // A page with no items: MinimapSettingTab makes its rows, since the framework shows colors only under a toggle
  {
    name: COLORS_GROUP,
    desc: "A color for each part of the minimap.",
    preview: { draw: drawMinimapSample, isShown: (plugin) => plugin.settings.noteMinimap, stays: true },
    items: [],
  },
];

const ITEMS = GROUPS.flatMap((group) => group.items);

const MINIMAP_COLORS_KEY = "minimapColors";

// The color of a part as a color setting of the framework (above GROUPS)
const minimapColorSetting = (part) => ({
  key: MINIMAP_COLORS_KEY,
  part: part.id,
  name: part.name,
  short: part.short,
  desc: part.desc ?? [part.short],
  defaultColor: MINIMAP_DEFAULT_COLOR,
  presets: minimapColorPresets(part),
  drawPreview: (boxEl, plugin) => drawMinimapColorPreview(boxEl, plugin, part),
});

/* Default value of every settings key: a dropdown starts on its `default`
   option, a toggle is on unless its item says `default: false`, a slider,
   a text field or a dropdown under a toggle has its own `default`. */
const DEFAULTS = Object.fromEntries([
  ...ITEMS.map((item) => [item.key, item.type === "dropdown" ? item.default : item.default !== false]),
  ...ITEMS.flatMap((item) => subSettings(item).map((sub) => [sub.key, sub.default])),
  [DISABLED_COMMANDS_KEY, []],
]);

// The settings the Colors page makes its rows from, for the settings-values block
const OTHER_SETTINGS = {
  [MINIMAP_COLORS_KEY]: MINIMAP_COLOR_PARTS.map((part) => {
    const color = minimapColorSetting(part);
    return { ...colorEntry(color), name: `${COLORS_GROUP}: ${part.name}` };
  }),
};

const GROUPS_HEADING = "Settings"; // the title above the groups on the first settings page
const REPO_URL = "https://github.com/tbularca/obsidian-md-minimap";

const STYLE_ID_PREFIX = "obsidian-md-minimap-"; // id of a tweak's <style> = prefix + its key

// What the reset-all window says above the list of changes (TweaksSettingTab.askResetAll)
const RESET_ALL_TEXT =
  "Every toggle, slider, dropdown and color of the minimap goes back to its default; notes whose minimap you showed or hid yourself stay that way. The current settings are backed up first; Restore an earlier version brings them back.";

/* The settings with the Colors page (2026-12-26): one row per part
   of the minimap (MINIMAP_COLOR_PARTS), a color of the framework
   (`colors`, above GROUPS). */
class MinimapSettingTab extends TweaksSettingTab {
  groupValue(group) {
    if (group.name !== COLORS_GROUP) return super.groupValue(group);
    const saved = this.plugin.settings.minimapColors;
    const isChanged = (part) => colorParts(saved?.[part.id], minimapColorPresets(part)) !== null;
    const countChanged = MINIMAP_COLOR_PARTS.filter(isChanged).length;
    return countChanged === 0 ? "Default" : `${countChanged} changed`;
  }

  groupBoxes(group) {
    if (group.name !== COLORS_GROUP) return super.groupBoxes(group);
    const { settings } = this.plugin;
    return [
      {
        type: "group",
        id: "colors-off",
        visible: () => !settings.noteMinimap,
        items: [{ name: "The minimap is off", desc: "Turn on Minimap for notes, on the Minimap page, to change its colors." }],
      },
      { type: "group", id: "colors-reset", heading: "All parts", visible: () => settings.noteMinimap, items: [this.resetColorsRow()] },
      {
        type: "group",
        id: "colors",
        heading: "Single parts",
        visible: () => settings.noteMinimap,
        items: MINIMAP_COLOR_PARTS.map((part) => this.colorRow(part)),
      },
    ];
  }

  resetColorsRow() {
    const short = "Every part below back to its default color.";
    return {
      id: "reset-colors",
      name: "Reset all colors",
      desc: short,
      render: (row) => {
        this.describeRow(row, short, [
          "Each part of the minimap can have its own color. Changes show at once in every open note.",
          "",
          "The choices:",
          "Default is the color the part has on its own.",
          "Obsidian accent is the accent color set in Obsidian's Appearance settings.",
          "Red to Gray are the theme's own colors, so they follow light and dark mode.",
          "Custom is a color you pick or type; it stays the same in light and dark mode.",
          "Separate light and dark colors gives each mode its own choice.",
          "",
          "Opacity:",
          "How strongly a part is drawn is set by the sliders on the Minimap page. The strength of its color, 100% at first, lowers it further.",
        ]);
        row.addButton((button) => button.setButtonText("Reset all colors").onClick(() => this.resetColors()));
      },
    };
  }

  // A part's row, there only while the strip shows the part
  colorRow(part) {
    const color = minimapColorSetting(part);
    const toggle = { key: part.figures ? "minimapFigures" : "noteMinimap" };
    return this.subRow(toggle, color, (row) => this.drawColor(row, color));
  }

  async resetColors() {
    await this.setAndSave(MINIMAP_COLORS_KEY, undefined); // undefined: the key is left out of data.json
    this.update();
  }
}

// Older saved settings name the Reading view slider minimapReadingLightness
function migrateOldSettings(data) {
  if ("minimapReadingLightness" in data && !("minimapTrackingLightness" in data)) {
    data.minimapTrackingLightness = data.minimapReadingLightness;
  }
  delete data.minimapReadingLightness;
}

/* Valid settings from raw saved data: data.json, an export or a backup.
   Works on a copy and never throws; what cannot be used gets its default. */
function settingsFrom(raw) {
  const data = isPlainObject(raw) ? structuredClone(raw) : {};
  migrateOldSettings(data);
  if (!isPlainObject(data[MINIMAP_COLORS_KEY])) delete data[MINIMAP_COLORS_KEY];
  return Object.assign(freshDefault(DEFAULTS), withRightTypes(data));
}

module.exports = class MarkdownMinimap extends Plugin {
  // Start: load the settings, then set up every tweak
  async onload() {
    this.setUpSettings(await this.loadData());
    this.styleEls = new Map(); // key -> <style>, only while the minimap is on

    this.applyCss();
    this.addPaletteCommands(); // before the settings, which list the commands
    this.addSettingTab(new MinimapSettingTab(this.app, this));
    this.styledTooltips = new StyledTooltips(this); // the settings' info tooltips use it
    // Minimap for notes: one strip per note tab while on
    this.noteMinimaps = new NoteMinimaps(this);
    /* Last, after every setup above: enabled while Obsidian runs, the layout
       is already ready and onLayoutReady calls back at once, so apply()
       must find the minimap in place */
    this.app.workspace.onLayoutReady(() => this.apply());
  }

  // ---- shared: plugin-settings ----
  /* Take in the saved settings (raw: what loadData gave), with what follows
     them: their backups and the commands. First in onload. */
  setUpSettings(raw) {
    this.settings = settingsFrom(raw);
    this.backups = new SettingsBackups(this);
    this.pluginCommands = new PluginCommands(this);
  }

  // Add, refresh or remove the <style> element of every tweak that has CSS
  applyCss() {
    for (const item of ITEMS) {
      if (!item.css) continue;
      let styleEl = this.styleEls.get(item.key);
      if (this.settings[item.key]) {
        if (!styleEl) {
          styleEl = document.createElement("style");
          styleEl.id = STYLE_ID_PREFIX + item.key;
          document.head.appendChild(styleEl);
          this.styleEls.set(item.key, styleEl);
        }
        styleEl.textContent = item.css(this.settings); // rebuilt every time, so slider values apply at once
      } else if (styleEl) {
        styleEl.remove();
        this.styleEls.delete(item.key);
      }
    }
  }

  // Every save goes through here, so the backups see each change of the settings
  async saveData(settings) {
    this.backups.followSave(settings);
    await super.saveData(settings);
  }

  async save() {
    await this.saveData(this.settings);
    if (this.isUnloaded) return; // turned off while the file was written: nothing may be set up again
    this.pluginCommands.follow();
    this.apply();
  }

  /* Put other settings in place of all of them, for a reset, an import or a
     restore (reason: a key of BACKUP_REASONS). The current ones are backed
     up first; when that fails, this throws and nothing has changed. The
     settings object is changed in place, not replaced, so any code that read
     plugin.settings earlier sees the new values. The per-note flags
     (NoteFlags) are not settings: the current ones stay. The errors are
     sentences for the user. */
  async replaceSettings(settings, reason) {
    try {
      await this.backups.add(reason);
    } catch (error) {
      console.error(`${this.manifest.name}: could not back up the settings`, error);
      throw new Error(`nothing was changed, because the current settings could not be backed up (${error.message}).`);
    }
    const current = this.settings;
    const noteState = current[NOTE_STATE_KEY];
    for (const key of Object.keys(current)) delete current[key];
    Object.assign(current, freshDefault(settings));
    if (noteState !== undefined) current[NOTE_STATE_KEY] = noteState;
    await this.save();
    // Obsidian's saveData does not report a failed write (1.16.2 app.js: writeJson), so read it back
    const saved = settingsCopy((await this.loadData()) ?? {});
    if (!isSameValue(saved, settingsCopy(current))) {
      throw new Error("the settings were changed, but could not be saved: a restart brings the old ones back.");
    }
  }
  // ---- end shared: plugin-settings ----

  // Bring the minimap in line with the current settings
  apply() {
    // save() applies once data.json is written, which can be after the plugin was turned off
    if (this.isUnloaded) return;
    this.applyCss();
    if (this.noteMinimaps) this.noteMinimaps.setEnabled(this.settings.noteMinimap);
  }

  /* Command palette entry for the header button (2026-12-02), so it
     can get a hotkey ("Markdown Minimap: Toggle minimap"; 1.15.1 app.js,
     addCommand). Listed only while the minimap is on and a note is active
     (checkCallback); does what the button does. */
  addPaletteCommands() {
    this.pluginCommands.add("Shows or hides the minimap of the active note.", {
      id: "toggle-minimap",
      name: "Toggle minimap",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!this.noteMinimaps?.enabled || !view?.file) return false;
        if (!checking) this.noteMinimaps.toggleView(view);
        return true;
      },
    });
  }

  // Stop: undo the minimap
  onunload() {
    this.isUnloaded = true;
    // Removes every strip, header button, listener and observer, and gives back the reserved width
    if (this.noteMinimaps) this.noteMinimaps.setEnabled(false);
    for (const styleEl of this.styleEls.values()) styleEl.remove();
    this.styleEls.clear();
  }
};

/* Minimap for notes (2026-12-01).

   A strip on the left or right edge (Side setting) of every note tab (Markdown view), in editing
   and in Reading view, like the minimap of a code editor but on
   the left by default, where a PDF tab has its thumbnails. It is drawn on a <canvas>
   from the note's text: each source line is a bar as long as the line,
   wrapped onto more rows past the Characters per row slider's value the way
   the editor wraps a long paragraph. Headings, code blocks, quotes and callouts, and the
   frontmatter get their own colour, from the theme's CSS variables or the
   Colors page of the settings (MINIMAP_COLOR_PARTS). The theme's colours
   follow light and dark mode. A line that embeds an SVG figure
   is a faint block (the "Figures in the minimap" toggle, its rows set by
   the Figure height slider), then any other
   text it has as bars. A frame
   (viewportMarkerLook)
   covers the lines on screen, from the top line to the bottom one
   (minimapFrameHeight), and glides to a new place or size; a note just
   opened in the tab shows its frame only once in place (openingStep). Lines the note
   does not show (a collapsed callout's body, a folded heading or list, the
   frontmatter under a collapsed Properties block, which keeps one row,
   %% comments in Reading view) take no rows on the strip, so the strip
   matches the screen (NoteMinimaps.applyLayout). When the note is taller
   than the strip, the strip scrolls with the note, so the
   frame always stays on it. A click off the frame brings the line drawn
   under the pointer to the middle of the tab; dragging the frame moves the
   note with it; the wheel over the strip scrolls the note. A label beside
   the strip names the heading above the line drawn under the pointer, the
   place a click goes to (lineUnderPointer; the "Heading name on hover"
   toggle), and in editing mode a bar
   marks the text cursor's line.

   Place: the strip sits in the view's container (.workspace-leaf-content,
   position: relative in Obsidian 1.15.1 app.css), at the top and height of
   the view's content (.view-content). The content gets the strip's width
   as inline padding on the strip's side (paddingInlineStart or End), so no text is hidden under the strip: app.css
   gives a markdown view's .view-content padding: 0, which an inline style
   overrides, and box-sizing is border-box everywhere. The strip is not
   inside the content on purpose: a zoom button may set CSS
   zoom on every child of the content, which would scale the
   strip past its reserved width.

   Which line is at the top of the tab:
   - Editing (Source and Live Preview): exact, from CodeMirror 6. The
     editor's EditorView is view.editor.cm (1.15.1 app.js: the Editor's
     init sets this.cm = t.cm). The document's visible height range starts
     at scrollDOM.scrollTop minus contentDOM.offsetTop; lineBlockAtHeight
     turns a height into a line block (a folded block spans several
     lines). Obsidian's own source-mode getScroll() measures the same way
     (app.js).
   - Reading view: exact once rendered. The scroll container is the
     renderer's previewEl (.markdown-preview-view), and the renderer's
     getScroll() returns the fractional source line at its top, counted
     over its sections, so a tall figure or formula does not throw it off;
     applyScroll(line) is the inverse (1.15.1 app.js; the view's own
     getScroll and applyScroll call these). Before the sections are
     measured getScroll returns null, and the scroll fraction times the
     number of source lines stands in. getScroll costs real work per call,
     so the "Reading view tracking" slider sets how often it runs while scrolling;
     in between the line is estimated (readingViewport).
   All are internal fields, checked before use: if an update renames them,
   that mode shows no frame (Reading view: falls back to the scroll
   fraction) and nothing breaks.

   When it updates:
   - text: the workspace "editor-change" event (app.js fires it when the
     editor's document changed) and the vault "modify" event read the text
     again once it has been still for MINIMAP_TEXT_DELAY_MS, so the lines
     are parsed once per change, never per keystroke or per frame;
   - another note in the tab, tabs opened, closed or moved, a popout
     opened or closed: "file-open", "layout-change", "active-leaf-change",
     "window-open", "window-close";
   - mode switch: MarkdownView.setMode ends by setting data-mode on the
     view's container (app.js), which a MutationObserver sees;
   - size: a ResizeObserver on the content and on the strip, which also
     catches a tab measured at 0 px while its popout was still being laid
     out;
   - theme: "css-change", which app.js fires when the theme, a snippet or
     dark/light mode changes; the colours are read again then;
   - scroll: the scroll events of the editor and of the Reading view;
   - text cursor: an editor update that set the selection (an
     EditorView.updateListener registered as an editor extension);
   - figures: a file created, renamed or deleted, or the metadata cache
     ready, can change which embeds have a file (watchFiles).
   Each of these only marks its tab as changed; one requestAnimationFrame
   then moves the frame and the canvas (both by transform), and paints the
   canvas again only when the lines or the size changed or the strip's own
   scroll left the painted margin (canvasPlacement); sizes are measured
   only then too (measureSize). Frames, observers, colours
   and pixel ratio come from the tab's own window, so a note in a popout
   works too (windowOf, WindowFrames).

   Header button: view.addAction (app.js: it puts a
   button.clickable-icon.view-action first among the header's actions) with
   lucide-layout-list, the icon of the PDF toolbar's sidebar toggle
   (app.js). While the strip shows, the button has is-active, the class the
   PDF toggle gets, which app.css colours with --icon-color-active. Hiding
   is per note and saved (NoteFlags, 2026-12-02; was per tab while
   Obsidian ran): a hidden note shows no strip in any tab, after a restart
   too. Notes shown by hand are saved as well (2026-12-30), so both
   keep their choice whatever the "Notes start with the minimap" setting
   says for the others. */

const MINIMAP_CLASS = "interface-tweaks-minimap"; // the strip, styled by CSS_NOTE_MINIMAP
const MINIMAP_FRAME_CLASS = "interface-tweaks-minimap-frame";
const MINIMAP_CURSOR_CLASS = "interface-tweaks-minimap-cursor"; // the text cursor's line, editing mode only
const MINIMAP_LABEL_CLASS = "interface-tweaks-minimap-label"; // the heading label beside the strip
const MINIMAP_LABEL_SHOWN_CLASS = "interface-tweaks-minimap-label-shown";
const MINIMAP_OVER_FRAME_CLASS = "interface-tweaks-minimap-over-frame"; // pointer over the frame: grab cursor
const MINIMAP_DRAGGING_CLASS = "interface-tweaks-minimap-dragging"; // frame held: grabbing cursor
const MINIMAP_OPENING_CLASS = "interface-tweaks-minimap-opening"; // a new note: frame hidden until placed (openingStep)
// px per line for a wheel that reports lines (deltaMode 1); a chosen value, one wheel line of text
const MINIMAP_WHEEL_LINE_PX = 40;
// Wheel over the strip moves the note this many times farther than over the note itself, at 100% scroll speed
// (2026-12-09: "make scrolling on the minimap itself a bit faster"; was 1)
const MINIMAP_WHEEL_SPEED = 2;
// Time constant of the frame's glide (glideStep): 95% of the way in 210 ms (2026-12-02: was 50, smoother)
const MINIMAP_GLIDE_MS = 70;
const MINIMAP_GLIDE_SNAP_PX = 0.5; // closer than this, the glide ends on its target
// Longest time one glide step counts (glideStep): two frames at 60 fps, so a scroll from rest starts gently
const MINIMAP_GLIDE_MAX_STEP_MS = 34;
// Light end of the Reading view slider: an exact top line at most this often while scrolling (a chosen value)
const MINIMAP_TRACKING_MAX_INTERVAL_MS = 150;
// Canvas drawn this far above and below the strip (CSS px), so a scroll of up to this much needs no new paint; a chosen value
const MINIMAP_PAINT_MARGIN_PX = 400;
// The frame's CSS transition between two updates (CSS_NOTE_MINIMAP); a chosen value, a few frames at 60 fps
const MINIMAP_FRAME_TRANSITION_MS = 80;
const MINIMAP_ICON = "lucide-layout-list"; // the PDF toolbar's sidebar toggle icon (1.15.1 app.js)
const MINIMAP_BUTTON_TITLE = "Show or hide the minimap";
const MINIMAP_ACTIVE_CLASS = "is-active"; // app.css: .clickable-icon.is-active gets the active icon colour
const MINIMAP_MODE_ATTRIBUTE = "data-mode"; // set by MarkdownView.setMode (see above)
const MINIMAP_TAB_CHARS = 4; // a tab in the indent counts as this many characters
const MINIMAP_PAD_PX = 4; // free space left and right of the bars
const MINIMAP_EDGE_PX = 2; // the accent edge left of quote and callout lines
const MINIMAP_FRAME_MIN_PX = 6; // the frame never gets thinner, so it stays visible and easy to grab
const MINIMAP_TEXT_DELAY_MS = 300; // typing: the lines are read again once the text has been still this long
// Reads of a tab that still returns "" for a non-empty file, one per MINIMAP_TEXT_DELAY_MS (about 6 s in all)
const MINIMAP_EMPTY_READ_RETRIES = 20;
const MINIMAP_HEADING = /^#{1,6}\s/;
// A heading's leading #s and a closing run of #s, if any: not part of its label
// (?<!\s): tried once per run of spaces, not once per space, or 50,000 of them take seconds
const MINIMAP_HEADING_MARKS = /^#{1,6}\s+|(?<!\s)\s+#+\s*$/g;
const MINIMAP_QUOTE = /^\s*>/; // a quote or a callout line (a callout is a quote that starts with [!type])
const MINIMAP_TOP_QUOTE = /^>/; // a top-level quote line (no indent), where a foldable callout and its body sit
// A collapsible callout's first line: "> [!type]+" or "> [!type]-" (data-callout-fold, 1.15.1 app.js)
const MINIMAP_CALLOUT_START = /^>\s*\[![^\]]+\]([+-])/;
const MINIMAP_FRONTMATTER_FENCE = /^---\s*$/; // first and last line of the frontmatter

/* How each kind of line is drawn: its opacity, and fillsRow when its bar
   takes the whole row instead of leaving a gap under it; its colour is the one of the part with its name (MINIMAP_COLOR_PARTS).
   Plain text is fainter, so headings, code and callouts stand out; a
   heading's bar fills its whole row, like bold text.
   These opacities are the look at 100% of the text opacity slider, which
   scales them all (2026-12-01: default 30%, a subtler strip). */
const MINIMAP_LINE_LOOK = {
  text: { alpha: 0.45 },
  heading: { alpha: 1, fillsRow: true },
  code: { alpha: 0.45 },
  quote: { alpha: 0.7 },
  frontmatter: { alpha: 0.6 },
};
const MINIMAP_FIGURE_FILE = /\.svg$/i; // .drawio.svg too
const MINIMAP_WIKI_EMBED = /\[\[([^\[\]]+)\]\]/; // [[target|title]]
// [title](target "tooltip"): the target in <...>, or with no space and only balanced parentheses
const MINIMAP_MARKDOWN_EMBED = /\[[^\[\]]*\]\(\s*(<[^<>]*>|[^\s()<]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+"[^"]*"|\s+'[^']*')?\s*\)/;
// Either one after a "!" that no backslash turns into text; groups: a wiki embed's inner text, a Markdown embed's target
const MINIMAP_EMBED = new RegExp(`(?<!\\\\)!(?:${MINIMAP_WIKI_EMBED.source}|${MINIMAP_MARKDOWN_EMBED.source})`, "g");
const MINIMAP_INLINE_CODE = /(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)/g;
const MINIMAP_INLINE_COMMENT = /%%.*?%%/g;
const MINIMAP_COMMENT_MARK = "%%";
// Opens a comment over several lines: %% at the start, no other % on the line (1.15.1 app.js, the Reading view's parser)
const MINIMAP_COMMENT_START = /^ *%%[^%]*$/;
/* Opens a $$ block: two or more $ at the start, no other $ on the line, so
   $$x$$ on one line is no block. The line that closes it ends with at least
   as many and has no other $ (closesMinimapMath). 1.15.1 app.js, as above. */
const MINIMAP_MATH_START = /^(\${2,})[^$]*$/;
const MINIMAP_MATH_END = /^[^$]*(\${2,}) *$/;
// A list marker (group 1), then the spaces after it (group 2)
const MINIMAP_LIST_ITEM = /^(\s*(?:[-*+]|\d+[.)]))(\s+|$)/;
const MINIMAP_TASK_BOX = /^\[.\]\s+/;
const MINIMAP_RULE = /^\s*([-*_])(?:[ \t]*\1){2,}\s*$/; // ---, ***, - - -
const MINIMAP_ANY_HEADING = /^\s*#{1,6}(?:\s|$)/; // indented or empty too: enough to end a list item
const MINIMAP_BLANK_LINE = /^[\s>]*$/; // nothing but spaces and quote marks
// A fence with its marks (group 1) and the rest of its line (group 2)
const MINIMAP_FENCE_LINE = /^\s*(`{3,}|~{3,})(.*)$/;
const MINIMAP_CODE_INDENT = 4; // an indent of this many characters makes a code block; in a list item, past its text
// What stands before a line's text: quote marks, then a heading's #s or a list marker with its task box
const MINIMAP_LINE_MARKS = /^[\s>]*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?)?/;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/* Set one inline style only when it differs from the last value set here.
   Compared with that remembered value, not with el.style: the browser may
   store a value in another form (a long decimal rounded), which would
   look changed every time. Weak, so a removed element is not kept. */
const lastStyles = new WeakMap(); // element -> { property: value }
function setStyle(el, property, value) {
  let styles = lastStyles.get(el);
  if (!styles) {
    styles = {};
    lastStyles.set(el, styles);
  }
  if (styles[property] === value) return;
  styles[property] = value;
  el.style[property] = value;
}

/* Read a note line by line for what starts or ends on another line: the
   frontmatter (a --- on the first line opens it, the next one closes it),
   fenced code, %% comments and $$ blocks, in which a fence or a %% means
   nothing. Per line: isFrontmatter; isCode, in a fenced block, its fences
   included; isQuoted, that block is in a quote or a callout; isComment,
   nothing of it shows in the Reading view (a comment inside a quote does
   not count, the quote keeps its line); text, the line without comments,
   code and $$ blocks, where an embed is an embed. */
function scanMinimapLines(sources) {
  const isFence = (source) => MINIMAP_FRONTMATTER_FENCE.test(source);
  const closing = isFence(sources[0]) ? sources.findIndex((source, index) => index > 0 && isFence(source)) : 0;
  const bodyStart = closing === 0 ? 0 : closing < 0 ? sources.length : closing + 1;
  const plain = { isFrontmatter: false, isCode: false, isQuoted: false, isComment: false, text: "" };
  /* What the lines so far left open: a fence { marks, depth }, a
     comment { depth }, a $$ block math { marks, depth }, each with the
     quote depth it opened at; items, the open list items, outer ones
     first, each { column, mark }: where its text starts, and the last
     character of its marker, the same in all items of a list; outerItems,
     the items around each open quote, by the quote depth they are at. And
     whether the last line was blank, or left a place where an indented code
     block can start. */
  const scan = {
    fence: null,
    comment: null,
    math: null,
    depth: 0,
    items: [],
    outerItems: [],
    afterBlank: true,
    afterBreak: true,
  };
  return sources.map((source, index) => {
    if (index < bodyStart) return { ...plain, isFrontmatter: true };
    const line = { ...plain, ...scanMinimapLine(scan, source) };
    scan.afterBlank = MINIMAP_BLANK_LINE.test(source);
    return line;
  });
}

// The column a text ends at when it starts at column `start`, a tab going to the next multiple of MINIMAP_TAB_CHARS
function minimapColumns(text, start = 0) {
  let column = start;
  for (const character of text) column += character === "\t" ? MINIMAP_TAB_CHARS - (column % MINIMAP_TAB_CHARS) : 1;
  return column;
}

const minimapIndent = (content) => minimapColumns(content.match(/^\s*/)[0]);

/* The indent a line has past the text of the innermost of its list items
   (items as in scanMinimapLines; all of it outside a list). As in
   Obsidian's parser (1.15.1 app.js), each item takes its own share off,
   and a tab that reaches past the share goes with it whole. */
function minimapIndentPast(content, items) {
  let rest = content.match(/^\s*/)[0];
  for (let level = 0; level < items.length && rest !== ""; level++) {
    const share = items[level].column - (items[level - 1]?.column ?? 0);
    let column = 0;
    let taken = 0;
    while (taken < rest.length && column < share) {
      column = minimapColumns(rest[taken], column);
      taken++;
    }
    rest = rest.slice(taken);
  }
  return minimapColumns(rest);
}

// A line without its quote marks, at most depthMax of them: { depth, content }
function splitMinimapQuote(source, depthMax) {
  let depth = 0;
  let content = source;
  while (depth < depthMax && MINIMAP_QUOTE.test(content)) {
    content = content.slice(content.indexOf(">") + 1);
    depth++;
  }
  // The space after the last > is part of the mark
  return { depth, content: depth > 0 ? content.replace(/^ /, "") : content };
}

/* One line of scanMinimapLines, changing scan for the lines after it. The
   end of the quote or the list item that holds an open block ends the block
   too. */
function scanMinimapLine(scan, source) {
  const open = scan.comment ?? scan.math ?? scan.fence; // a comment can hold a fence
  const { depth, content: line } = splitMinimapQuote(source, open ? open.depth : Infinity);
  if (open && (depth < open.depth || endsMinimapItem(scan, line))) {
    Object.assign(scan, { fence: null, comment: null, math: null, afterBreak: true });
    return scanMinimapLine(scan, source); // read again as a line outside any block
  }

  let content = line;
  if (scan.comment) {
    const end = content.indexOf(MINIMAP_COMMENT_MARK);
    // The Reading view hides the code in a comment, the editor draws it as code
    if (end < 0) return { isComment: depth === 0, ...scanMinimapFence(scan, content, depth) };
    Object.assign(scan, { fence: null, comment: null, afterBreak: true });
    content = content.slice(end + MINIMAP_COMMENT_MARK.length);
    if (content.trim() === "") return { isComment: depth === 0 };
  } else if (scan.math) {
    if (closesMinimapMath(scan.math, content)) Object.assign(scan, { math: null, afterBreak: true });
    return {};
  } else if (scan.fence) {
    return scanMinimapFence(scan, content, depth);
  }

  if (depth !== scan.depth) changeMinimapDepth(scan, source, depth);
  const closedMark = leaveMinimapItems(scan, content);
  // A marker like the closed item's starts the next item of that list,
  // however deep it stands (1.15.1 app.js): "100. a", then a tab and "1. b"
  const isNextItem = closedMark !== null && content.match(MINIMAP_LIST_ITEM)?.[1].at(-1) === closedMark;
  // Any other line indented like code opens no item, fence, comment or $$
  // block, even where it is only paragraph text
  const isDeep = !isNextItem && minimapIndentPast(content, scan.items) >= MINIMAP_CODE_INDENT;
  const isIndentedCode = minimapIndentedCode(scan, content, isDeep);
  const body = isDeep ? content : enterMinimapItems(scan, content);
  // The text of an item that starts here can be indented like code too
  const isBodyDeep = isDeep || (body !== content && minimapIndent(body) >= MINIMAP_CODE_INDENT);
  const code = isBodyDeep ? null : scanMinimapFence(scan, body, depth);
  if (code) return code;
  if (isIndentedCode || content.trim() === "") return {};
  const opening = isBodyDeep ? "" : body.trimStart(); // in a list item a tab may stand before the marks
  const math = opening.match(MINIMAP_MATH_START);
  if (math) {
    scan.math = { marks: math[1], depth };
    return {};
  }
  if (MINIMAP_COMMENT_START.test(opening)) {
    scan.comment = { depth };
    return { isComment: depth === 0 && body === content }; // a list marker before it still shows
  }
  const text = content
    .replace(MINIMAP_INLINE_CODE, (inlineCode) => "`".repeat(inlineCode.length)) // still something shown, but no embed
    .replace(MINIMAP_INLINE_COMMENT, (comment) => " ".repeat(comment.length));
  return { isComment: depth === 0 && text.trim() === "", text };
}

/* Whether a line ends the innermost open list item (1.15.1 app.js, the
   Reading view's list parser): it starts left of the item's text, and
   either comes after a blank line or starts something of its own, which a
   $$ does not. Any other line there goes on with the item, code in it
   included. */
function endsMinimapItem(scan, content) {
  if (scan.items.length === 0 || content.trim() === "") return false;
  const indent = minimapIndent(content);
  if (indent >= scan.items.at(-1).column) return false;
  if (scan.afterBlank) return true;
  /* Obsidian takes an item's indent off before it reads the item's lines,
     so in an outer item a tab may stand before a %%. Left of every item's
     text ("100. a", then a tab and %%) the tab stays, and the %% is text. */
  const isInOuterItem = indent >= scan.items[0].column;
  if (MINIMAP_COMMENT_START.test(isInOuterItem ? content.trimStart() : content)) return true;
  const starts = [MINIMAP_LIST_ITEM, MINIMAP_ANY_HEADING, MINIMAP_RULE];
  return starts.some((start) => start.test(content)) || minimapFenceStart(content) !== null;
}

// Close the list items a line ends; returns the mark of the outermost one, or null when it ends none
function leaveMinimapItems(scan, content) {
  if (!endsMinimapItem(scan, content)) return null;
  // Only the item's column differs from one item to the next, so the line is read once, not once per item
  const indent = minimapIndent(content);
  let closed = null;
  while (scan.items.length > 0 && indent < scan.items.at(-1).column) closed = scan.items.pop();
  return closed.mark;
}

/* Go to another quote depth. A quote can stand in a list item, which goes
   on after it: scan.outerItems keeps the items around the quote. */
function changeMinimapDepth(scan, source, depth) {
  if (depth > scan.depth) {
    // Its > can stand left of the item's text and end it, like any other line
    leaveMinimapItems(scan, splitMinimapQuote(source, scan.depth).content);
    scan.outerItems[scan.depth] = scan.items;
    scan.items = [];
  } else {
    scan.items = scan.outerItems[depth] ?? [];
    scan.outerItems.length = depth;
  }
  Object.assign(scan, { depth, afterBreak: true });
}

/* Open the list items a line starts ("- 1. text" starts two) and return
   the line's text after their markers */
function enterMinimapItems(scan, content) {
  let body = content;
  let column = 0;
  let marker = MINIMAP_RULE.test(body) ? null : body.match(MINIMAP_LIST_ITEM);
  while (marker) {
    const [whole, mark, space] = marker;
    // Over 4 spaces after a marker: the text starts after one, the rest is its own indent
    const kept = space.length > MINIMAP_CODE_INDENT ? mark.length + 1 : whole.length;
    column = minimapColumns(body.slice(0, kept), column);
    scan.items.push({ column, mark: mark.at(-1) });
    body = body.slice(kept);
    marker = body.match(MINIMAP_LIST_ITEM);
  }
  return body === content ? body : body.replace(MINIMAP_TASK_BOX, "");
}

// A fence's marks when a line can open one, or null
function minimapFenceStart(content) {
  const match = content.match(MINIMAP_FENCE_LINE);
  // A backtick after the marks makes it inline code, not a fence (CommonMark 4.5)
  if (!match || (match[1][0] === "`" && match[2].includes("`"))) return null;
  return match[1];
}

/* Whether a line is in a fenced block, its fences included: opens or closes
   scan.fence as the line says, and returns { isCode, isQuoted }, or null
   for a line outside any block */
function scanMinimapFence(scan, content, depth) {
  const isQuoted = depth > 0;
  if (scan.fence) {
    if (closesMinimapFence(scan, content)) Object.assign(scan, { fence: null, afterBreak: true });
    return { isCode: true, isQuoted };
  }
  const marks = minimapFenceStart(content);
  if (marks === null) return null;
  scan.fence = { marks, depth };
  return { isCode: true, isQuoted };
}

/* Whether a line closes a fence: only marks, at least as many and of the
   same kind, indented less than a code block past the text of the list
   item it is in (CommonMark 4.5) */
function closesMinimapFence({ fence: { marks }, items }, content) {
  const text = content.trim();
  const onlyMarks = text.length >= marks.length && text === marks[0].repeat(text.length);
  return onlyMarks && minimapIndentPast(content, items) < MINIMAP_CODE_INDENT;
}

function closesMinimapMath({ marks }, content) {
  const end = content.match(MINIMAP_MATH_END);
  return end !== null && end[1].length >= marks.length;
}

/* Whether a line belongs to an indented code block: it is indented like
   code (isDeep, from scanMinimapLine) and comes after a blank line,
   another block or more of the same block, since it cannot interrupt a
   paragraph (CommonMark 4.4). The items the line ends are closed before.
   Updates scan.afterBreak. */
function minimapIndentedCode(scan, content, isDeep) {
  if (content.trim() === "") {
    scan.afterBreak = true;
    return false;
  }
  const isCode = isDeep && scan.afterBreak;
  scan.afterBreak = isCode || MINIMAP_HEADING.test(content);
  return isCode;
}

/* The kind of every source line: a key of MINIMAP_LINE_LOOK, or "blank".
   scanned: scanMinimapLines of the same lines. */
function minimapKinds(sources, scanned) {
  return sources.map((source, index) => {
    if (scanned[index].isFrontmatter) return "frontmatter";
    if (scanned[index].isCode) return "code";
    if (source.trim() === "") return "blank";
    if (MINIMAP_HEADING.test(source)) return "heading";
    if (MINIMAP_QUOTE.test(source)) return "quote";
    return "text";
  });
}

/* Read a note's text into the minimap's lines, once per text change.
   lines[i]: kind, indent and length in characters, rows (how many strip
   rows line i fills), and inQuote on a code line in a quote. rowStart[i]: the row where line i starts;
   rowStart[lines.length] is the total number of rows, every line shown
   (NoteMinimaps.applyLayout gives hidden lines 0 rows). headings: the line
   and text of every heading, in order, for the hover label. callouts: the
   collapsible callouts, { start, end, fold } (header and last line, "+" or
   "-"). commentLines: the lines of %% comments, which Reading view does
   not show. embedLines: minimapEmbedLines, empty without withFigures.
   metrics: the sizes given (minimapMetrics), kept with the lines. */
function parseMinimap(text, metrics, withFigures = false) {
  /* Reading view gives a file's text with its own line endings, the editor
     with \n. CodeMirror and Obsidian's parser both count \r\n, \n and a
     lone \r as one line break (1.15.1 app.js), so the line numbers agree. */
  const sources = text.split(/\r\n?|\n/);
  const scanned = scanMinimapLines(sources);
  const kinds = minimapKinds(sources, scanned);
  const rowStart = [0];
  const headings = [];
  const lines = sources.map((source, index) => {
    const leading = source.match(/^[ \t]*/)[0];
    const indent = Math.min(leading.replace(/\t/g, " ".repeat(MINIMAP_TAB_CHARS)).length, metrics.maxIndent);
    const length = source.trim().length;
    const rows = Math.max(1, Math.ceil(length / (metrics.rowChars - indent)));
    rowStart.push(rowStart[index] + rows);
    if (kinds[index] === "heading") headings.push({ line: index, text: source.replace(MINIMAP_HEADING_MARKS, "") });
    const line = { kind: kinds[index], indent, length, rows };
    return scanned[index].isQuoted ? { ...line, inQuote: true } : line;
  });
  return {
    lines,
    rowStart,
    headings,
    callouts: minimapCallouts(sources, kinds),
    commentLines: scanned.flatMap(({ isComment }, index) => (isComment ? [index] : [])),
    embedLines: withFigures ? minimapEmbedLines(sources, scanned) : [],
    metrics,
  };
}

/* The collapsible callouts: a top-level quote line "> [!type]+" or
   "> [!type]-" and the quote lines right after it, code in it included.
   Nested ones (> > [!x]) fold with their parent. */
function minimapCallouts(sources, kinds) {
  const callouts = [];
  for (let start = 0; start < sources.length; start++) {
    const match = kinds[start] === "quote" ? sources[start].match(MINIMAP_CALLOUT_START) : null;
    if (!match) continue;
    let end = start;
    while (end + 1 < sources.length && MINIMAP_TOP_QUOTE.test(sources[end + 1])) end++;
    callouts.push({ start, end, fold: match[1] });
    start = end;
  }
  return callouts;
}

/* The frontmatter lines a collapsed Properties block hides: all but the
   first, whose row stays for the block's heading, the one line the note
   still shows there (NoteMinimaps.propertiesCollapsed). */
function collapsedFrontmatterLines(lines) {
  const hidden = [];
  for (let index = 1; index < lines.length && lines[index].kind === "frontmatter"; index++) hidden.push(index);
  return lines[0]?.kind === "frontmatter" ? hidden : [];
}

/* rowStart (see parseMinimap) with the given lines hidden: each takes 0
   rows, so the strip shows what the note shows */
function minimapRowStart(lines, hidden) {
  const rowStart = [0];
  lines.forEach((line, index) => rowStart.push(rowStart[index] + (hidden.has(index) ? 0 : line.rows)));
  return rowStart;
}

// The body lines of the collapsed callouts (its header stays); isCollapsed(callout) says which
function collapsedCalloutLines(callouts, isCollapsed) {
  const hidden = [];
  for (const callout of callouts) {
    if (!isCollapsed(callout)) continue;
    for (let line = callout.start + 1; line <= callout.end; line++) hidden.push(line);
  }
  return hidden;
}

// The text of the last heading at or above a fractional line, or null above the first one
function headingAbove(headings, linePos) {
  let found = null;
  for (const heading of headings) {
    if (heading.line > linePos) break;
    found = heading.text;
  }
  return found;
}

// Inline math in a heading: $...$ on one line, not an escaped \$
const MINIMAP_INLINE_MATH = /(?<!\\)\$([^$\n]+?)(?<!\\)\$/g;

/* A heading's text as the label shows it (2026-12-06: the label
   showed "$O(\log n)$" raw): a list of parts, { math: true, text: TeX }
   for each $...$ and { math: false, text } for the text between, with the
   Markdown marks a heading may carry taken off: [[note|alias]] -> alias,
   [[note]] -> note, [text](url) -> text, **bold** / __bold__ / *italic* ->
   the words, `code` -> the code, and a backslash escape (\#, \$) -> the
   character. Single underscores stay: they are common in identifiers. */
function headingSegments(text) {
  const plain = (source) =>
    source
      .replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1")
      .replace(/\[\[([^\]]*)\]\]/g, "$1")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__)(.+?)\1/g, "$2")
      .replace(/\*(.+?)\*/g, "$1")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/\\([\\`*_{}\[\]()#+\-.!$])/g, "$1");
  const parts = [];
  let last = 0;
  for (const match of text.matchAll(MINIMAP_INLINE_MATH)) {
    if (match.index > last) parts.push({ math: false, text: plain(text.slice(last, match.index)) });
    parts.push({ math: true, text: match[1] });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ math: false, text: plain(text.slice(last)) });
  return parts;
}

/* One MINIMAP_EMBED match as { source, linkpath }, or null when it is
   not an SVG file of the vault. Read as Obsidian reads it (1.15.1 app.js):
   the path ends at #, a no-break space is a space, a Markdown target with
   a ":" is a web address and any other is URI-decoded. A title or a size
   changes nothing: every figure is drawn as wide as the text. */
function minimapFigureEmbed(match) {
  const [source, wikiText, markdownTarget] = match;
  let target;
  if (wikiText !== undefined) {
    const bar = wikiText.indexOf("|");
    target = bar > 0 ? wikiText.slice(0, bar).trim() : wikiText;
    target = target.replace(/\\$/, ""); // in a table the | is written \|
  } else {
    target = markdownTarget.replace(/^<|>$/g, "");
    if (target.includes(":") && !/^\.\.?\//.test(target)) return null;
    try {
      target = decodeURI(target);
    } catch (error) {
      // Not valid URI encoding: the target as written, as Obsidian does
    }
  }
  const linkpath = target.split("#")[0].replace(/\u00A0/g, " ").trim().normalize("NFC");
  if (!MINIMAP_FIGURE_FILE.test(linkpath)) return null;
  return { source, linkpath };
}

/* The lines of a note that embed SVG files: { line, text, embeds,
   isFollowed }, with text = the line without its quote, heading and list
   marks, embeds from minimapFigureEmbed, and isFollowed = the next line
   has text (a line with only quote marks counts as blank). scanned:
   scanMinimapLines of the same lines. */
function minimapEmbedLines(sources, scanned) {
  const found = [];
  scanned.forEach(({ text }, line) => {
    const embeds = [...text.matchAll(MINIMAP_EMBED)].map(minimapFigureEmbed).filter((embed) => embed !== null);
    if (embeds.length === 0) return;
    const isFollowed = !MINIMAP_BLANK_LINE.test(sources[line + 1] ?? "");
    found.push({ line, text: sources[line].replace(MINIMAP_LINE_MARKS, ""), embeds, isFollowed });
  });
  return found;
}

/* parseMinimap's lines with the figures in place. A line with an embed
   whose file exists (its linkpath is in foundPaths, a Set) gets
   figureCount, and figureRows, the rows they take at its top; its
   length and the rows after them count only its other text. A line with no
   file found stays as it is, and lines is not changed. metrics: those the
   lines were parsed with. */
function minimapLinesWithFigures(lines, embedLines, foundPaths, metrics) {
  const placed = [...lines];
  for (const { line, text, embeds, isFollowed } of embedLines) {
    const found = embeds.filter(({ linkpath }) => foundPaths.has(linkpath));
    if (found.length === 0) continue;
    const otherText = found.reduce((rest, { source }) => rest.replace(source, ""), text);
    const length = otherText.trim().length;
    const textRows = Math.ceil(length / (metrics.rowChars - lines[line].indent));
    // The blank row a paragraph has after it, when the note has none there (a caption, more text)
    const figureRows = metrics.blockRows + (isFollowed || textRows > 0 ? 1 : 0);
    placed[line] = { ...lines[line], length, rows: figureRows + textRows, figureRows, figureCount: found.length };
  }
  return placed;
}

/* Where the blocks of a line's figures go (CSS px): the free width split
   into equal columns, one per figure. Returns { left, width } each. */
function minimapBlockPlaces(count, left, freeWidth) {
  const width = Math.max((freeWidth - (count - 1) * MINIMAP_PAD_PX) / count, 1);
  return Array.from({ length: count }, (_, index) => ({ left: left + index * (width + MINIMAP_PAD_PX), width }));
}

/* A position in the note as a fractional source line (12.5 = halfway
   through the 13th line, 0-based 12) -> a fractional row of the strip */
function rowAtLine(rowStart, linePos) {
  const lineCount = rowStart.length - 1;
  const clamped = clamp(linePos, 0, lineCount);
  const index = Math.min(Math.floor(clamped), lineCount - 1);
  return rowStart[index] + (clamped - index) * (rowStart[index + 1] - rowStart[index]);
}

// The inverse: a fractional row -> a fractional source line (binary search over rowStart)
function lineAtRow(rowStart, row) {
  const lineCount = rowStart.length - 1;
  const clamped = clamp(row, 0, rowStart[lineCount]);
  let low = 0;
  let high = lineCount - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (rowStart[middle] <= clamped) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  // A hidden line has 0 rows (applyLayout): its position is its start
  const span = rowStart[low + 1] - rowStart[low];
  return span > 0 ? low + (clamped - rowStart[low]) / span : low;
}

// The functions below turn rows into CSS px and back: rowPx is the height of a row (minimapMetrics)
const minimapTotalPx = (rowStart, rowPx) => rowStart[rowStart.length - 1] * rowPx;

/* The frame's height (CSS px): the strip rows of the lines on screen, from
   line viewTop to line viewBottom, at least MINIMAP_FRAME_MIN_PX and at
   most the strip. 2026-12-02: it follows what the screen shows (a
   figure is a few rows, or one with figures off, a page of
   text many), as the owner preferred; a hidden line takes 0 rows (applyLayout), so a collapsed callout or a fold does
   not stretch it; and it glides to a new height (draw), so a size change
   never pops. (A constant height, the share of the note the tab shows,
   was tried the same day and dropped: collapsed callouts and content that
   changed height made it cover lines not on screen.) */
function minimapFrameHeight(rowStart, viewTop, viewBottom, stripHeight, rowPx) {
  const height = (rowAtLine(rowStart, viewBottom) - rowAtLine(rowStart, viewTop)) * rowPx;
  return Math.min(Math.max(height, MINIMAP_FRAME_MIN_PX), stripHeight);
}

/* Where the strip shows the note when line viewTop (fractional) is at the
   top of the tab: offset = how far the strip's content is scrolled up, top
   and height = the frame on the strip, all in CSS px. The frame's top
   marks viewTop's row. The strip scrolls by the same fraction as the frame
   travels, so the frame's top on the strip is
   fraction * (min(strip, content) - frame). Near the note's end the visible
   lines may take fewer rows than the frame: its top is then held inside
   the strip. */
function minimapGeometry(rowStart, viewTop, frameHeight, stripHeight, rowPx) {
  return minimapGeometryAt(rowStart, rowAtLine(rowStart, viewTop) * rowPx, frameHeight, stripHeight, rowPx);
}

// The same, from the frame's top in the strip's content (CSS px from its first row), as the glide gives it
function minimapGeometryAt(rowStart, contentTop, frameHeight, stripHeight, rowPx) {
  const totalPx = minimapTotalPx(rowStart, rowPx);
  const overflow = Math.max(totalPx - stripHeight, 0);
  const travel = totalPx - frameHeight;
  /* Exact, not whole px: the frame's top is taken from it, and a rounded
     offset made the frame step back and forth by up to 1 px while gliding
     (2026-12-02). The canvas paint rounds it to device px (draw). */
  const offset = travel > 0 ? clamp(contentTop / travel, 0, 1) * overflow : 0;
  const stripTravel = Math.max(Math.min(stripHeight, totalPx) - frameHeight, 0);
  return { offset, top: clamp(contentTop - offset, 0, stripTravel), height: frameHeight };
}

/* Where the taller canvas goes for strip offset `offset` (CSS px), when it
   was last painted around paintedOffset (null: never). paintAt: the offset
   to paint it around now (rounded to device px, so its bars stay sharp),
   or null when it still covers the strip: not forced, painted before, and
   less than MINIMAP_PAINT_MARGIN_PX away. shift: the translateY that puts
   the painted content in place, in whole device px. */
function canvasPlacement(paintedOffset, offset, ratio, force) {
  const toDevicePx = (px) => Math.round(px * ratio) / ratio;
  const covered = paintedOffset !== null && Math.abs(offset - paintedOffset) <= MINIMAP_PAINT_MARGIN_PX;
  const paintAt = force || !covered ? toDevicePx(offset) : null;
  return { paintAt, shift: toDevicePx((paintAt ?? paintedOffset) - offset) };
}

/* One step of the frame's glide (2026-12-02: the frame jittered on a
   fast scroll). The line at the top of the tab moves unevenly on the strip:
   a figure is a few rows but half the tab, and the editor and the Reading view
   correct the heights of lines they had only estimated a frame after
   drawing them, which pulls the top line back. Instead of jumping there,
   the frame covers the share 1 - e^(-elapsed / MINIMAP_GLIDE_MS) of the
   way each frame: the same speed at any frame rate, 95% of the way after
   3 * MINIMAP_GLIDE_MS. Within MINIMAP_GLIDE_SNAP_PX it arrives.
   The elapsed time is capped at MINIMAP_GLIDE_MAX_STEP_MS. 2026-12-02: a fast scroll from rest jumped on its first frame, because
   the time since the last draw was the whole pause, and the share of the
   way for it nearly all of it. */
function glideStep(current, target, elapsedMs) {
  const share = 1 - Math.exp(-Math.min(elapsedMs, MINIMAP_GLIDE_MAX_STEP_MS) / MINIMAP_GLIDE_MS);
  const next = current + (target - current) * share;
  return Math.abs(target - next) < MINIMAP_GLIDE_SNAP_PX ? target : next;
}

/* Dragging: the line the frame's top must show for the frame to sit at
   frameTop on the strip; the inverse of minimapGeometry. */
function lineForFrameTop(rowStart, frameTop, frameHeight, stripHeight, rowPx) {
  const totalPx = minimapTotalPx(rowStart, rowPx);
  const travel = totalPx - frameHeight;
  const stripTravel = Math.min(stripHeight, totalPx) - frameHeight;
  if (travel <= 0 || stripTravel <= 0) return 0;
  const fraction = clamp(frameTop / stripTravel, 0, 1);
  return lineAtRow(rowStart, (fraction * travel) / rowPx);
}

/* Dragging: the strip's offset and the frame's place while the pointer
   holds the frame's top at frameTop. It is the placement minimapGeometry
   gives once the note has scrolled there (top = fraction * stripTravel,
   offset = fraction * overflow), computed from the pointer instead of the
   note's scroll, so the frame follows the pointer exactly. Measured from the
   note, it would lag a frame behind and wobble where CodeMirror estimates
   the height of lines it has not rendered yet. Null when nothing can move. */
function dragGeometry(rowStart, frameTop, frameHeight, stripHeight, rowPx) {
  const totalPx = minimapTotalPx(rowStart, rowPx);
  const stripTravel = Math.min(stripHeight, totalPx) - frameHeight;
  if (stripTravel <= 0) return null;
  const fraction = clamp(frameTop / stripTravel, 0, 1);
  const overflow = Math.max(totalPx - stripHeight, 0);
  return { offset: fraction * overflow, top: fraction * stripTravel, height: frameHeight };
}

/* The line drawn under the pointer at height y (CSS px from the strip's
   top), with the strip's content scrolled up by offset. The hover label
   names the heading above it, and a press off the frame scrolls the note
   to put it mid-tab, so the label, the bars under the pointer and the
   click agree (2026-12-06, ticket #95). */
function lineUnderPointer(rowStart, y, offset, rowPx) {
  return lineAtRow(rowStart, (y + offset) / rowPx);
}

// A height in the editor's document (px from its first line) -> a fractional source line
function editorLineAtHeight(cm, height) {
  const block = cm.lineBlockAtHeight(Math.max(height, 0));
  const doc = cm.state.doc;
  const first = doc.lineAt(block.from).number - 1;
  const last = doc.lineAt(block.to).number - 1;
  const fraction = block.height > 0 ? clamp((height - block.top) / block.height, 0, 1) : 0;
  return first + fraction * (last - first + 1);
}

// The inverse: a fractional source line -> its height in the editor's document
function editorHeightAtLine(cm, linePos) {
  const doc = cm.state.doc;
  const clamped = clamp(linePos, 0, doc.lines);
  const index = Math.min(Math.floor(clamped), doc.lines - 1);
  const block = cm.lineBlockAt(doc.line(index + 1).from);
  const first = doc.lineAt(block.from).number - 1;
  const last = doc.lineAt(block.to).number - 1;
  return block.top + ((clamped - first) / (last - first + 1)) * block.height;
}

// Editing mode: the fractional source lines at the top and bottom of the tab (exact, see above)
function editorViewport(cm) {
  /* Run CodeMirror's pending measure before reading the scroll. 2026-12-02: the strip jittered while the note was resized. A resize
     leaves a measure pending; lineBlockAtHeight runs it (readMeasured,
     1.15.1 app.js), and that measure updates the line heights and moves
     scrollTop to keep the top line in place. Read before it, scrollTop
     was the old one while the heights were new: the top line came out
     wrong on every frame with a measure pending. readMeasured is not in
     CodeMirror's documented API, hence the check. */
  if (typeof cm.readMeasured === "function") cm.readMeasured();
  const docTop = cm.scrollDOM.scrollTop - cm.contentDOM.offsetTop;
  return {
    top: editorLineAtHeight(cm, docTop),
    bottom: editorLineAtHeight(cm, docTop + cm.scrollDOM.clientHeight),
  };
}

/* Reading view: the fractional source line at height y of the scroller's
   content, the way the renderer's getScroll walks its sections (1.15.1
   app.js): topSpace counts as part of the first section, a hidden section
   (folded under a heading, shown false) has no height, and a section's
   lines share its height evenly. null before the sections are measured. */
function readingLineAtHeight(renderer, y) {
  const sections = renderer?.sections;
  if (!Array.isArray(sections) || sections.length === 0) return null;
  let line = 0;
  let top = 0;
  for (let index = 0; index < sections.length; index++) {
    const section = sections[index];
    if (!section.computed) return null;
    const height = (section.shown ? section.height : 0) + (index === 0 ? renderer.topSpace || 0 : 0);
    if (y < top + height) return line + ((y - top) / height) * section.lines;
    line += section.lines;
    top += height;
  }
  return line; // below the last section
}

/* Reading view: the renderer's getScroll, the fractional source line at
   the top of the tab, counted over its sections (exact, see above); null
   before it has measured them, or when an update removed the method. */
function rendererTopLine(renderer) {
  const line = typeof renderer?.getScroll === "function" ? renderer.getScroll() : null;
  return typeof line === "number" && !isNaN(line) ? line : null;
}

// Reading view: the line at the top of the tab, by the scroll fraction until the renderer can tell it
function previewViewTop(renderer, lineCount) {
  const line = rendererTopLine(renderer);
  if (line !== null) return line;
  const { scrollTop, scrollHeight } = renderer.previewEl;
  return scrollHeight ? (scrollTop / scrollHeight) * lineCount : null;
}

/* Reading view between two exact reads (2026-12-02: the light side
   of the "Reading view tracking" slider). getScroll walks the rendered sections
   and measures the list items of the one at the top, every call; light
   mode calls it at most every few frames and, in between, moves the last
   exact line by the scroll since then, at the speed (source lines per px)
   measured between the last two exact reads. */
function estimateTrackedLine(sample, linesPerPx, scrollTop, lineCount) {
  return clamp(sample.line + (scrollTop - sample.scrollTop) * linesPerPx, 0, lineCount);
}

/* The speed for estimateTrackedLine from two exact reads, or null when
   they cannot give one: the scroll moved less than a px, or the line did
   not move the same way (the page was rendered again in between) */
function trackedLinesPerPx(previous, line, scrollTop) {
  const moved = scrollTop - previous.scrollTop;
  if (Math.abs(moved) < 1) return null;
  const rate = (line - previous.line) / moved;
  return rate > 0 ? rate : null;
}

/* Draw one source line on the strip, its first row at y = top (CSS px):
   the band of a code line, the edge of a line in a quote, then one bar per row,
   as long as the characters in that row. The bars start under the line's
   figures, if any, which paintBlocks draws. opacity (0 to 1, the text
   opacity slider) scales every alpha of MINIMAP_LINE_LOOK, the band and
   the edge alike. colors: NoteMinimaps.partColors; metrics: those the
   line was parsed with. */
function paintMinimapLine(context, line, top, width, charPx, colors, opacity, metrics) {
  const { rowPx, barPx, rowChars } = metrics;
  const height = line.rows * rowPx;
  context.globalAlpha = opacity;
  if (line.kind === "code") {
    context.fillStyle = colors.codeBand;
    // As wide as a callout, from its edge to where full bars end (2026-12-30: it stuck out past them)
    context.fillRect(0, top, width - MINIMAP_PAD_PX, height);
  }
  if (line.kind === "quote" || line.inQuote) {
    context.fillStyle = colors.quote;
    context.fillRect(0, top, MINIMAP_EDGE_PX, height);
  }

  const look = MINIMAP_LINE_LOOK[line.kind];
  if (look && line.length > 0) {
    context.globalAlpha = look.alpha * opacity;
    context.fillStyle = colors[line.kind];
    const left = MINIMAP_PAD_PX + line.indent * charPx;
    const charsPerRow = rowChars - line.indent;
    const barHeight = look.fillsRow ? rowPx : barPx;
    const figureRows = line.figureRows ?? 0;
    for (let row = 0; row < line.rows - figureRows; row++) {
      const chars = Math.min(line.length - row * charsPerRow, charsPerRow);
      context.fillRect(left, top + (figureRows + row) * rowPx, chars * charPx, barHeight);
    }
  }
  context.globalAlpha = 1;
}

class NoteMinimaps {
  constructor(plugin) {
    this.app = plugin.app;
    this.plugin = plugin;
    this.enabled = false; // the settings toggle, set by setEnabled()
    // view -> its strip, button, listeners and parsed lines (see follow()): the note tabs being followed
    this.followed = new Map();
    this.metrics = minimapMetrics(plugin.settings); // computed again when the settings change (setEnabled)
    // Notes whose strip the header button hid or showed, saved; a renamed one keeps its choice (isHidden)
    this.hiddenNotes = new NoteFlags(plugin, "minimapHidden", () => this.refreshVisibility());
    this.shownNotes = new NoteFlags(plugin, "minimapShown", () => this.refreshVisibility());
    // Tabs to draw on the next frame of their window; the flag: repaint the canvas too, not only the frame
    this.frames = new WindowFrames((view, repaint) => this.draw(view, repaint));
    this.textChangedViews = new Set(); // tabs whose text is read again when the timer fires
    this.textTimer = null; // the pending text read, or null
    this.colors = new WeakMap(); // window -> part id -> colour (partColors); weak, so a closed popout is not kept
    this.fileEvents = []; // [emitter, event ref] pairs, while figures are on (watchFiles)
    this.filesTimer = null; // the pending look-up of the figures' links, or null

    const workspace = this.app.workspace;
    const onWorkspaceChange = () => this.refresh();
    plugin.registerEvent(workspace.on("layout-change", onWorkspaceChange));
    plugin.registerEvent(workspace.on("active-leaf-change", onWorkspaceChange));
    // A popout opened or closed: follow its note tabs, or drop them (see windowOf)
    plugin.registerEvent(workspace.on("window-open", onWorkspaceChange));
    plugin.registerEvent(workspace.on("window-close", onWorkspaceChange));
    plugin.registerEvent(
      workspace.on("file-open", (file) => {
        this.refresh();
        // The view may load the new file's text a moment after the event: read the tabs showing it again shortly
        for (const view of this.followed.keys()) {
          if (view.file === file) this.queueText(view);
        }
      })
    );
    plugin.registerEvent(
      workspace.on("editor-change", (editor, info) => {
        for (const view of this.followed.keys()) {
          if (view === info || view.editor === editor) this.queueText(view);
        }
      })
    );
    plugin.registerEvent(
      this.app.vault.on("modify", (file) => {
        for (const view of this.followed.keys()) {
          if (view.file === file) this.queueText(view);
        }
      })
    );
    plugin.registerEvent(
      workspace.on("css-change", () => {
        this.refreshColors();
      })
    );
    /* Obsidian 1.15.1 fires no "css-change" for a new accent colour, 1.16.2
       does. Both fire the vault's "config-changed" with the setting's name
       (app.js; not in the public API). refreshColors reads nothing now: the
       next frame does, after every listener ran, so the new variables are
       in place and two events in a row still mean one read and one paint. */
    plugin.registerEvent(
      this.app.vault.on("config-changed", (setting) => {
        if (setting === "accentColor") this.refreshColors();
      })
    );
    /* updateListener runs after every update of an editor (1.15.1 app.js);
       here it serves two jobs for the tab with that editor:
       - a new note loaded: read its text now. 2026-12-02: the strip
         showed up a moment after the note. MarkdownView.setViewData(data,
         true) gives a new file to every mode, and the source mode builds a
         new editor state holding the text and installs it with
         cm.setState, which sends no update; the "file-open" fallback then
         read it only after MINIMAP_TEXT_DELAY_MS. The same set() then
         dispatches two updates with effects only (scroll to the top), so
         an update whose document is another object than the last one seen,
         with no change in it, is a document replaced wholesale. Its text is
         read from that document: the editor gets it in the Reading view
         too, and getViewData() may still return the old note there until
         the Reading view's own set() runs (both 1.15.1 app.js).
       - the text cursor moved (selectionSet: one of the update's
         transactions set the selection): move the cursor marker;
       - a heading or a list folded or unfolded (foldedRanges returns a new
         set): lay the strip out again (relayout). */
    plugin.registerEditorExtension(
      EditorView.updateListener.of((update) => {
        if (!this.enabled) return;
        for (const [view, state] of this.followed) {
          if (state.cm !== update.view) continue;
          const replaced = !update.docChanged && state.cmDoc !== null && update.state.doc !== state.cmDoc;
          state.cmDoc = update.state.doc;
          if (replaced) {
            this.readText(state, update.state.doc.toString(), true);
            continue;
          }
          if (update.selectionSet) this.markChanged(view, false);
          // A heading or list folded or unfolded: a new set of folded ranges (foldedRanges)
          if (foldedRanges && foldedRanges(update.state) !== foldedRanges(update.startState)) this.relayout(view);
        }
      })
    );
  }

  // The theme or the chosen colours changed: read them again and paint every strip on its next frame
  refreshColors() {
    this.colors = new WeakMap();
    for (const view of this.followed.keys()) this.markChanged(view, true);
  }

  /* The settings toggle. On: follow every note tab and apply the width (the
     slider may have changed). Off: remove every strip, button, listener,
     observer, pending frame and timer, and give back the reserved width. */
  setEnabled(enabled) {
    this.enabled = enabled;
    if (!enabled) {
      for (const view of [...this.followed.keys()]) this.unfollow(view);
      this.frames.cancelAll();
      if (this.textTimer !== null) window.clearTimeout(this.textTimer);
      this.textTimer = null;
      this.colors = new WeakMap();
      this.watchFiles(false);
      return;
    }
    this.colors = new WeakMap(); // the chosen colours may have changed (Reset all settings)
    // The figures toggle or a size changed: the tabs followed already are laid out again
    const figuresChanged = this.watchFiles(this.plugin.settings.minimapFigures);
    const metricsChanged = this.updateMetrics();
    if (figuresChanged || metricsChanged) {
      for (const state of this.followed.values()) this.parseText(state);
    }
    this.refresh();
    for (const state of this.followed.values()) this.applyVisibility(state);
  }

  // Compute the strip's sizes from the settings; returns whether one of them changed
  updateMetrics() {
    const last = this.metrics;
    this.metrics = minimapMetrics(this.plugin.settings);
    return Object.keys(last).some((name) => last[name] !== this.metrics[name]);
  }

  // Follow the note tabs open now, drop the ones that closed, read the text of a tab showing another note
  refresh() {
    if (!this.enabled) return;
    const views = this.app.workspace
      .getLeavesOfType(MARKDOWN_VIEW_TYPE)
      .map((leaf) => leaf.view)
      // A tab not shown yet holds a placeholder view until it is opened (then layout-change runs this again)
      .filter((view) => view instanceof MarkdownView);

    for (const view of [...this.followed.keys()]) {
      if (!views.includes(view)) this.unfollow(view);
    }
    for (const view of views) {
      const state = this.followed.get(view);
      if (!state) {
        this.follow(view);
      } else if (
        state.cm !== this.editorOf(view) ||
        state.previewEl !== this.previewElOf(view) ||
        state.win !== windowOf(view.containerEl)
      ) {
        // The editor or the Reading view was replaced, or the tab moved to another window: start over
        this.unfollow(view);
        this.follow(view);
      } else if (state.path !== (view.file?.path ?? null)) {
        this.readText(state);
      }
    }
  }

  // The tab's CodeMirror EditorView, or null (see above)
  editorOf(view) {
    const cm = view.editor?.cm;
    return isUsableEditor(cm) ? cm : null;
  }

  // The Reading view's scroll container, or null (see above)
  previewElOf(view) {
    return view.previewMode?.renderer?.previewEl ?? null;
  }

  // Add a tab's strip, header button, listeners and observers
  follow(view) {
    const cm = this.editorOf(view);
    const previewEl = this.previewElOf(view);
    const win = windowOf(view.containerEl); // the main window or a popout: its frames, observers and style
    const stripEl = view.containerEl.createDiv({ cls: MINIMAP_CLASS });
    const state = {
      view,
      win,
      cm,
      previewEl,
      renderer: view.previewMode?.renderer ?? null, // the Reading view's renderer: getScroll, applyScroll
      stripEl,
      canvasEl: stripEl.createEl("canvas"),
      cursorEl: stripEl.createDiv({ cls: MINIMAP_CURSOR_CLASS }), // under the frame, so the frame stays readable
      frameEl: stripEl.createDiv({ cls: MINIMAP_FRAME_CLASS }),
      // Beside the strip, not in it: the strip is narrow and clips what overflows it
      labelEl: view.containerEl.createDiv({ cls: MINIMAP_LABEL_CLASS }),
      buttonEl: view.addAction(MINIMAP_ICON, MINIMAP_BUTTON_TITLE, () => this.toggleView(view)),
      // One abort() removes every DOM listener below (MDN: addEventListener, option signal)
      abort: new AbortController(),
      resizeObserver: new win.ResizeObserver(() => this.markChanged(view, true)),
      modeObserver: new win.MutationObserver(() => this.onModeChange(view)),
      // A callout, heading or list folded or unfolded in the note (see onFoldChange)
      foldObserver: new win.MutationObserver((mutations) => this.onFoldChange(view, mutations)),
      // The content's inline paddings to give back; the strip's side gets its width
      padding: { start: view.contentEl.style.paddingInlineStart, end: view.contentEl.style.paddingInlineEnd },
      path: null, // the note whose lines are parsed
      parsed: null, // parseMinimap() of its text
      textLines: [], // parseMinimap's lines, without figures (see placeFigures)
      foundFigures: "", // the linkpaths whose files placeFigures found, as text
      labelText: null, // the heading the label shows now (see showLabel)
      labelCache: new Map(), // heading text -> its rendered label content, emptied on a new parse
      emptyReads: 0, // reads in a row that found "" in a non-empty file (see readText)
      text: null, // the text parsed last, so an unchanged read is skipped (see readText)
      geometry: null, // the strip's offset and frame as last drawn; null without a frame
      paintedOffset: null, // the strip offset the canvas was painted around (see draw)
      size: null, // { top, width, height } of the strip in CSS px, measured on a repaint (measureSize)
      stripClientTop: null, // the strip's top in the window (getBoundingClientRect), or null: measure on use (stripY)
      // Reading view's last exact viewport: { time, top, bottom, scrollTop } (readingViewport)
      trackSample: null,
      // Reading view's last viewport with an exact top: { path, top, bottom }, held while a resize re-measures (readingExactViewport)
      readingExact: null,
      renderRedrawBooked: false, // a draw is booked for the end of the pending Reading view render (redrawAfterRender)
      trackRate: null, // source lines per scrolled px between the last two exact reads, or null
      settleTimer: null, // the exact read due once a light-mode scroll stops, or null
      cmDoc: cm?.state.doc ?? null, // the editor's document last seen, to spot a new note loaded (see the constructor)
      // Callouts folded or unfolded by a click, as seen in the note: header line -> collapsed (see scanCallouts)
      calloutFolds: new Map(),
      hiddenKey: "", // the hidden lines the strip is laid out with, as text (see applyLayout)
      shownTop: null, // the frame's top in the strip's content as shown, gliding toward the top line (see draw)
      frameHeight: null, // the frame's height as shown, gliding toward the rows on screen (minimapFrameHeight)
      glideTime: null, // when the glide last moved (performance.now, ms)
      glideMode: null, // the mode the glide ran in; a switch jumps
      opening: null, // a new note's step until its frame shows (openingStep), or null
      // While dragging: { grab, height, frameTop } (see onPointerDown); null otherwise
      drag: null,
    };

    const signal = state.abort.signal;
    const onScroll = () => this.markChanged(view, false);
    if (cm) cm.scrollDOM.addEventListener("scroll", onScroll, { signal, passive: true });
    if (previewEl) previewEl.addEventListener("scroll", onScroll, { signal, passive: true });
    stripEl.addEventListener("pointerdown", (event) => this.onPointerDown(state, event), { signal });
    stripEl.addEventListener("pointermove", (event) => this.onPointerMove(state, event), { signal });
    for (const type of ["pointerup", "pointercancel"]) {
      stripEl.addEventListener(type, () => this.onPointerUp(state), { signal });
    }
    stripEl.addEventListener("pointerleave", () => this.onPointerLeave(state), { signal });
    // passive: false, or preventDefault is ignored (MDN: addEventListener, option passive)
    stripEl.addEventListener("wheel", (event) => this.onWheel(state, event), { signal, passive: false });
    /* A tab laid out after it is followed (a popout being created) is first
       measured at 0 px and not drawn; the observer fires again once the
       content gets its height, or the strip its width from the CSS. */
    state.resizeObserver.observe(view.contentEl);
    state.resizeObserver.observe(stripEl);
    state.modeObserver.observe(view.containerEl, { attributes: true, attributeFilter: [MINIMAP_MODE_ATTRIBUTE] });
    // Old values too, so a change can be tested for is-collapsed added or removed
    state.foldObserver.observe(view.contentEl, {
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
      attributeOldValue: true,
    });

    this.followed.set(view, state);
    this.readText(state);
    this.applyVisibility(state);
  }

  // Remove everything follow() added and give back the content's padding
  unfollow(view) {
    const state = this.followed.get(view);
    if (state.settleTimer !== null) state.win.clearTimeout(state.settleTimer);
    state.abort.abort();
    state.resizeObserver.disconnect();
    state.modeObserver.disconnect();
    state.foldObserver.disconnect();
    state.stripEl.remove();
    state.labelEl.remove();
    state.buttonEl.remove();
    view.contentEl.style.paddingInlineStart = state.padding.start;
    view.contentEl.style.paddingInlineEnd = state.padding.end;
    this.followed.delete(view);
    this.frames.forget(view);
    this.textChangedViews.delete(view);
  }

  // The header button: show or hide the strip of this tab's note, in every tab that has it
  toggleView(view) {
    const path = view.file?.path;
    if (!path) return;
    // In one list at a time: out of the one of the choice before, into the one of this choice
    const [chosen, other] = this.isHidden(view) ? [this.shownNotes, this.hiddenNotes] : [this.hiddenNotes, this.shownNotes];
    if (other.has(path)) other.toggle(path);
    if (!chosen.has(path)) chosen.toggle(path);
    this.refreshVisibility();
  }

  refreshVisibility() {
    for (const state of this.followed.values()) this.applyVisibility(state);
  }

  // Whether the tab's note has its strip hidden: by hand, or by the setting for notes never shown or hidden by hand
  isHidden(view) {
    const path = view.file?.path;
    if (this.hiddenNotes.has(path)) return true;
    return this.plugin.settings.minimapNewNotes === "hidden" && !this.shownNotes.has(path);
  }

  // Show the strip and reserve its width, or hide it and give the width back; the button follows
  applyVisibility(state) {
    const hidden = this.isHidden(state.view);
    state.stripEl.style.display = hidden ? "none" : "";
    // The strip's side gets its width, the other side its own padding back (the Side setting may have changed)
    const stripSide = this.plugin.settings.minimapSide === "right" ? "end" : "start";
    for (const side of ["start", "end"]) {
      const reserved = !hidden && side === stripSide;
      const property = side === "start" ? "paddingInlineStart" : "paddingInlineEnd";
      state.view.contentEl.style[property] = reserved ? `${this.plugin.settings.minimapWidth}px` : state.padding[side];
    }
    state.buttonEl.classList.toggle(MINIMAP_ACTIVE_CLASS, !hidden);
    state.drag = null;
    this.hideLabel(state);
    if (!hidden) this.markChanged(state.view, true);
  }

  /* Parse the tab's text now (getViewData: the editor's text, or the
     Reading view's). 2026-12-01: a tab in a popout being created is
     followed before its note is loaded, so getViewData() returns "" and the
     strip stayed blank (1 line parsed, 131 in the same note in the main
     window). An empty read of a file that is not empty on disk is therefore
     read again shortly, up to MINIMAP_EMPTY_READ_RETRIES times. text: the
     note's text when the caller already has it (a new note loaded into
     the editor, see the constructor). newDocument: that text is a note
     just loaded, so its strip opens (openingStep) even when the path is
     the one parsed last. 2026-12-02: after a click in the file
     explorer, Reading view showed a frame over most of the strip until a
     scroll. The explorer calls openFile and, without waiting for it,
     setActiveLeaf; loadFile sets view.file before it reads the text
     (1.15.1 app.js), so "file-open" ran readText with the new path and
     the old note's text, and the new text then came as the same note:
     drawn at once from an emptied Reading view (see openingStep). */
  readText(state, text = state.view.getViewData(), newDocument = false) {
    const path = state.view.file?.path ?? null;
    // Typing reads the same text twice (editor-change, then the autosave's modify): parse it once
    if (text !== "" && text === state.text && path === state.path) {
      state.emptyReads = 0;
      return;
    }
    const otherNote = path !== state.path;
    state.path = path;
    state.text = text;
    state.labelCache.clear(); // the headings may have changed
    state.labelText = null;
    if (otherNote) state.calloutFolds.clear(); // those were another note's callouts
    this.parseText(state);
    const fileHasText = (state.view.file?.stat?.size ?? 0) > 0;
    if (text === "" && fileHasText && state.emptyReads < MINIMAP_EMPTY_READ_RETRIES) {
      state.emptyReads++;
      this.queueText(state.view);
    } else {
      state.emptyReads = 0;
    }
    // Frame hidden until its restored scroll is in place (openingStep)
    if (otherNote || newDocument) {
      state.opening = "load";
      state.stripEl.classList.add(MINIMAP_OPENING_CLASS);
    }
    // Another note in the tab: it may be one whose strip is hidden (applyVisibility also asks for a draw)
    if (otherNote) {
      this.applyVisibility(state);
    } else {
      this.markChanged(state.view, true);
    }
  }

  // Parse state.text and lay the strip out with its figures and hidden lines; the caller asks for the paint
  parseText(state) {
    state.parsed = parseMinimap(state.text, this.metrics, this.plugin.settings.minimapFigures);
    state.textLines = state.parsed.lines;
    state.foundFigures = "";
    this.placeFigures(state);
    state.hiddenKey = ""; // the new parse shows every line: lay it out again
    this.scanCallouts(state, this.modeOf(state));
    this.applyLayout(state);
  }

  /* Look up the files of the note's embeds, as Obsidian does
     (getFirstLinkpathDest), and give the lines of those found the rows of a
     figure, every line shown. Returns false when it found the same as before. */
  placeFigures(state) {
    const isFound = (linkpath) => {
      const file = this.app.metadataCache.getFirstLinkpathDest(linkpath, state.view.file?.path ?? "");
      return !!file && MINIMAP_FIGURE_FILE.test(file.path); // "a.svg" can also find a note a.svg.md
    };
    const linkpaths = state.parsed.embedLines.flatMap(({ embeds }) => embeds.map(({ linkpath }) => linkpath));
    const foundPaths = new Set([...new Set(linkpaths)].filter(isFound));
    const foundFigures = [...foundPaths].join("|");
    if (foundFigures === state.foundFigures) return false;
    state.foundFigures = foundFigures;
    const { embedLines, metrics } = state.parsed;
    state.parsed.lines = minimapLinesWithFigures(state.textLines, embedLines, foundPaths, metrics);
    state.parsed.rowStart = minimapRowStart(state.parsed.lines, new Set());
    return true;
  }

  /* While figures are on, look their links up again when a file comes, goes
     or moves, and when the metadata cache is ready (a note can open before
     it knows every file). Once per burst, and after the cache handled the
     event too. Returns whether watching started or stopped. */
  watchFiles(watch) {
    if (watch === this.fileEvents.length > 0) return false;
    for (const [emitter, ref] of this.fileEvents) emitter.offref(ref);
    this.fileEvents = [];
    if (this.filesTimer !== null) window.clearTimeout(this.filesTimer);
    this.filesTimer = null;
    if (!watch) return true;
    const relinkSoon = () => {
      if (this.filesTimer !== null) window.clearTimeout(this.filesTimer);
      this.filesTimer = window.setTimeout(() => {
        this.filesTimer = null;
        this.relinkFigures();
      }, MINIMAP_TEXT_DELAY_MS);
    };
    const { vault, metadataCache } = this.app;
    this.fileEvents = ["create", "rename", "delete"].map((name) => [vault, vault.on(name, relinkSoon)]);
    this.fileEvents.push([metadataCache, metadataCache.on("resolved", relinkSoon)]);
    return true;
  }

  // Look the figures up again, and paint the tabs where that changed something
  relinkFigures() {
    for (const [view, state] of this.followed) {
      if (!this.placeFigures(state)) continue;
      state.hiddenKey = "";
      this.applyLayout(state);
      this.markChanged(view, true);
    }
  }

  // Read the tab's text again once it has been still for MINIMAP_TEXT_DELAY_MS (one timer for all tabs)
  queueText(view) {
    if (!this.followed.has(view)) return;
    this.textChangedViews.add(view);
    if (this.textTimer !== null) window.clearTimeout(this.textTimer);
    this.textTimer = window.setTimeout(() => {
      this.textTimer = null;
      for (const changedView of this.textChangedViews) {
        const state = this.followed.get(changedView);
        if (state) this.readText(state);
      }
      this.textChangedViews.clear();
    }, MINIMAP_TEXT_DELAY_MS);
  }

  // Ask for the tab's strip to be drawn on the next frame of its window; repaint: the canvas too, not only the frame
  markChanged(view, repaint) {
    const state = this.followed.get(view);
    if (state) this.frames.request(state.win, view, repaint);
  }

  // "source", "preview", or null when that mode's internal fields are missing
  modeOf(state) {
    const mode = state.view.getMode();
    if (mode === "source" && state.cm) return "source";
    if (mode === "preview" && state.previewEl) return "preview";
    return null;
  }

  /* Lay the strip out as the note shows now: the lines the mode hides
     (hiddenLines) take 0 rows (2026-12-02: with collapsed callouts
     the frame covered lines that were not on screen). Returns true when
     the layout changed; the caller then repaints. */
  applyLayout(state) {
    const mode = this.modeOf(state);
    const hidden = this.hiddenLines(state, mode);
    const key = [...hidden].sort((a, b) => a - b).join(",");
    if (key === state.hiddenKey) return false;
    state.hiddenKey = key;
    state.parsed.rowStart = minimapRowStart(state.parsed.lines, hidden);
    return true;
  }

  /* The source lines the note does not show in this mode:
     - Reading view: the body of a collapsed callout, the sections under a
       folded heading (shown false), and %% comments;
     - Live Preview: the body of a collapsed callout and the editor's folds
       (headings and lists);
     - Source mode: the editor's folds only (callouts are plain text). */
  hiddenLines(state, mode) {
    const hidden = new Set();
    const add = (lines) => lines.forEach((line) => hidden.add(line));
    const { parsed } = state;
    if (mode === "preview" || this.isLivePreview(state, mode)) {
      add(collapsedCalloutLines(parsed.callouts, (callout) => this.calloutCollapsed(state, callout)));
      if (this.propertiesCollapsed(state)) add(collapsedFrontmatterLines(parsed.lines));
    }
    if (mode === "preview") {
      add(parsed.commentLines);
      add(this.readingHiddenSectionLines(state));
    }
    if (mode === "source") add(this.editorFoldedLines(state));
    return hidden;
  }

  /* Whether the note's Properties block is folded to its heading (2026-12-09). A Markdown view keeps the block's editor as
     view.metadataEditor, whose collapsed field setCollapse sets (1.15.1
     app.js); the container's is-collapsed class changes with it, which
     foldObserver already sees, so a fold relays the strip out. Internal:
     a renamed field reads as not collapsed. */
  propertiesCollapsed(state) {
    return state.view.metadataEditor?.collapsed === true;
  }

  // Live Preview, not plain Source mode: CodeMirror's container has is-live-preview (1.15.1 app.css)
  isLivePreview(state, mode) {
    return mode === "source" && !!state.cm.dom.closest(".markdown-source-view")?.classList.contains("is-live-preview");
  }

  /* Whether a callout is collapsed: as last seen in the note (scanCallouts),
     else as its source says ("-" starts collapsed). A callout not drawn yet
     (Reading view and the editor draw only near the screen) has the state
     it will be drawn with. */
  calloutCollapsed(state, callout) {
    return state.calloutFolds.get(callout.start) ?? callout.fold === "-";
  }

  /* Read the collapsed state of the callouts the note shows now: the
     .callout elements with data-callout-fold, collapsed with is-collapsed
     (1.15.1 app.js), each matched to its header line (calloutLine). */
  scanCallouts(state, mode) {
    const containerEl = mode === "preview" ? state.previewEl : state.cm?.contentDOM;
    if (!containerEl) return;
    for (const calloutEl of containerEl.querySelectorAll(".callout[data-callout-fold]")) {
      const line = this.calloutLine(state, mode, calloutEl);
      if (line !== null) state.calloutFolds.set(line, calloutEl.classList.contains("is-collapsed"));
    }
  }

  /* The header line of a drawn callout, or null (a nested one: it folds
     with its parent). Reading view: the renderer's section that holds it
     directly, its first line counted over the sections before it (as
     getScroll counts). Live Preview: CodeMirror's position of the element
     (EditorView.posAtDOM). */
  calloutLine(state, mode, calloutEl) {
    let line = null;
    if (mode === "preview") {
      let start = 0;
      for (const section of state.renderer?.sections ?? []) {
        if (section.el === calloutEl.parentElement) {
          line = start;
          break;
        }
        start += section.lines;
      }
    } else {
      try {
        line = state.cm.state.doc.lineAt(state.cm.posAtDOM(calloutEl)).number - 1;
      } catch (error) {
        return null; // an element CodeMirror does not map
      }
    }
    // Only the header of a top-level collapsible callout
    return state.parsed.callouts.some((callout) => callout.start === line) ? line : null;
  }

  // Reading view: the lines of the sections a folded heading hides (shown false, 1.15.1 app.js)
  readingHiddenSectionLines(state) {
    const lines = [];
    let start = 0;
    for (const section of state.renderer?.sections ?? []) {
      if (section.shown === false) for (let line = start; line < start + section.lines; line++) lines.push(line);
      start += section.lines;
    }
    return lines;
  }

  /* The editor's folded lines: each folded range (foldedRanges) starts at
     the end of the line that stays (a heading, a list item) and hides the
     lines after it up to its end */
  editorFoldedLines(state) {
    if (!foldedRanges || !state.cm) return [];
    const lines = [];
    const doc = state.cm.state.doc;
    foldedRanges(state.cm.state).between(0, doc.length, (from, to) => {
      const first = doc.lineAt(from).number; // 1-based number of the kept line = 0-based index of the next
      const last = doc.lineAt(to).number - 1;
      for (let line = first; line <= last; line++) lines.push(line);
    });
    return lines;
  }

  // Something in the note folded or unfolded: read the callouts again, lay the strip out again
  relayout(view) {
    const state = this.followed.get(view);
    if (!state?.parsed) return;
    const mode = this.modeOf(state);
    this.scanCallouts(state, mode);
    if (this.applyLayout(state)) this.markChanged(view, true);
  }

  /* A class changed in the note: lay out again only when is-collapsed came
     or went (a callout, a heading or a list folded in the note), not for
     the many other class changes of the editor */
  onFoldChange(view, mutations) {
    const folded = mutations.some((mutation) => {
      const was = (mutation.oldValue ?? "").split(" ").includes("is-collapsed");
      return was !== mutation.target.classList?.contains("is-collapsed");
    });
    if (!folded) return;
    this.relayout(view);
    // Reading view may mark the sections a heading hides (shown) after the class: look once more on the next frame
    const state = this.followed.get(view);
    state?.win.requestAnimationFrame(() => this.relayout(view));
  }

  /* The mode changed (data-mode): each mode draws its own callouts with
     their default state, so the states seen in the other one are dropped */
  onModeChange(view) {
    const state = this.followed.get(view);
    if (!state) return;
    state.calloutFolds.clear();
    this.relayout(view);
    this.markChanged(view, false);
  }

  // The element that scrolls the note in this mode
  scrollerOf(state, mode) {
    return mode === "source" ? state.cm.scrollDOM : state.previewEl;
  }

  // The fractional source lines at the top and bottom of the tab, or null; exact: no estimate (a new text or size)
  viewportOf(state, mode, exact) {
    if (mode === "source") return editorViewport(state.cm);
    if (mode === "preview") return this.readingViewport(state, exact);
    return null;
  }

  /* Reading view's lines at the top and bottom of the tab, read exactly at
     most once per interval set by the "Reading view tracking" slider (0%:
     every frame; 100%: MINIMAP_TRACKING_MAX_INTERVAL_MS) and estimated in
     between (estimateTrackedLine moves the top; the bottom keeps its
     distance from it). An estimate also books one exact read for when the
     scroll stops, so the frame never rests on an estimate. Editing mode
     needs none of this: CodeMirror keeps its line heights in memory, so its
     exact read costs next to nothing (2026-12-02: the slider stays
     for Reading view only). */
  readingViewport(state, exact) {
    const lineCount = state.parsed.lines.length;
    const { scrollTop, scrollHeight } = state.previewEl;
    const now = state.win.performance.now();
    const intervalMs = (this.plugin.settings.minimapTrackingLightness / 100) * MINIMAP_TRACKING_MAX_INTERVAL_MS;
    const last = state.trackSample;
    if (exact || !last || now - last.time >= intervalMs) {
      const viewport = this.readingExactViewport(state);
      if (!viewport) return null;
      if (viewport.held) return viewport; // not a new read: the estimates start from real ones only
      if (last) state.trackRate = trackedLinesPerPx(last, viewport.top, scrollTop) ?? state.trackRate;
      state.trackSample = { time: now, line: viewport.top, span: viewport.bottom - viewport.top, scrollTop };
      return viewport;
    }
    this.settleLater(state, intervalMs);
    // No speed measured yet: the note's average (source lines per px of its whole height)
    const fallbackRate = scrollHeight > 0 ? lineCount / scrollHeight : 0;
    const top = estimateTrackedLine(last, state.trackRate ?? fallbackRate, scrollTop, lineCount);
    return { top, bottom: Math.min(top + last.span, lineCount) };
  }

  /* Reading view's exact top and bottom lines, or null before the renderer
     can tell. The bottom: from the sections (readingLineAtHeight), or the
     top plus the share of the note the tab shows when they are not
     measured yet.
     While the renderer cannot tell the top line of a note it told before,
     the last exact viewport is held, and the strip is drawn again when the
     render ends. 2026-12-02: the strip jittered while a note in
     Reading view was resized. A new width makes the renderer mark every
     section unmeasured and render again (onResize: resetCompute, then
     queueRender), and getScroll gives null until that render ends; the
     preview view then scrolls back to the line it was on
     (applyScrollDelayed), 1.15.1 app.js. In between, the scroll fraction
     stood in, often far from that line, so each frame of a resize
     switched between the two. Holding keeps the line Obsidian keeps. Not
     while a note opens: openingStep waits for its first render itself. */
  readingExactViewport(state) {
    const lineCount = state.parsed.lines.length;
    const { scrollTop, clientHeight, scrollHeight } = state.previewEl;
    const exactTop = rendererTopLine(state.renderer);
    const held = state.readingExact;
    const canHold = exactTop === null && state.opening === null && held?.path === state.path;
    if (canHold && this.redrawAfterRender(state)) {
      return { top: held.top, bottom: held.bottom, measured: true, held: true };
    }
    const top = exactTop ?? previewViewTop(state.renderer, lineCount);
    if (top === null) return null;
    const measuredBottom = readingLineAtHeight(state.renderer, scrollTop + clientHeight);
    const bottom = measuredBottom ?? top + (scrollHeight > 0 ? (clientHeight / scrollHeight) * lineCount : 0);
    if (exactTop !== null) state.readingExact = { path: state.path, top, bottom };
    // measured: false when the bottom is the scroll-fraction stand-in (openingStep waits for the render then)
    return { top, bottom, measured: measuredBottom !== null };
  }

  /* Draw again once the pending Reading view render ends, booked once per
     render (a resize asks every frame). false, and nothing booked, when no
     render is pending or the renderer's internal rendered and onRendered
     are missing: the caller then does not hold, so nothing waits on a
     render that never comes. A resize always leaves one pending:
     queueRender sets rendered to [] at once (1.15.1 app.js). */
  redrawAfterRender(state) {
    const renderer = state.renderer;
    const renderPending = Array.isArray(renderer?.rendered) && typeof renderer.onRendered === "function";
    if (!renderPending) return false;
    if (state.renderRedrawBooked) return true;
    state.renderRedrawBooked = true;
    renderer.onRendered(() => {
      state.renderRedrawBooked = false;
      this.markChanged(state.view, false);
    });
    return true;
  }

  // Draw once more after intervalMs without a new estimate: that draw reads the line exactly
  settleLater(state, intervalMs) {
    if (state.settleTimer !== null) state.win.clearTimeout(state.settleTimer);
    state.settleTimer = state.win.setTimeout(() => {
      state.settleTimer = null;
      this.markChanged(state.view, false);
    }, intervalMs);
  }

  /* Place the strip over the content's height, move the frame and the
     cursor marker, and paint the canvas when asked or when the size or the
     strip's scroll changed */
  draw(view, repaint) {
    const state = this.followed.get(view);
    if (!state || !state.parsed || this.isHidden(view)) return;
    const { frameEl, canvasEl } = state;
    if (repaint || !state.size) this.measureSize(state);
    if (!state.size) return; // a tab in the background has no size
    const { width, height } = state.size;

    const mode = this.modeOf(state);
    const opening = state.opening !== null; // a new note: exact reads, and the frame snaps (openingStep)
    const viewport = this.viewportOf(state, mode, repaint || opening);
    const { rowStart } = state.parsed;
    const { rowPx } = state.parsed.metrics;
    const hasView = viewport !== null;
    // While dragging, the frame sits where the pointer holds it (see dragGeometry)
    const dragged = state.drag && hasView ? dragGeometry(rowStart, state.drag.frameTop, state.drag.height, height, rowPx) : null;
    const targetTop = rowAtLine(rowStart, viewport?.top ?? 0) * rowPx;
    const targetHeight = minimapFrameHeight(rowStart, viewport?.top ?? 0, viewport?.bottom ?? 0, height, rowPx);
    const modeChanged = mode !== state.glideMode;
    /* A new text or size, or a mode switch, moves the canvas at once, so
       the frame snaps with it: top and height, and without its CSS
       transition. 2026-12-02: the minimap jittered while a note was
       resized. Each resize frame repainted the lines in place, while the
       frame slid there over MINIMAP_FRAME_TRANSITION_MS and its height
       glided for several frames more; the strip's offset is computed from
       that height (minimapGeometryAt), so the lines kept moving after the
       resize stopped. */
    const snap = repaint || modeChanged;
    const jumps = snap || opening || !this.plugin.settings.minimapSmoothScroll;
    this.glide(state, targetTop, targetHeight, {
      /* The top also jumps during a drag; both while a new note opens, so
         it shows with its own size, not the last note's growing into it */
      jumpTop: jumps || !!dragged,
      jumpHeight: jumps,
      holdHeight: !!dragged, // under the pointer the frame keeps the size it was grabbed with
    });
    state.glideMode = mode;
    // The glide goes on from where the pointer left the frame, so a release does not move it
    if (dragged) state.shownTop = dragged.top + dragged.offset;
    const measured = minimapGeometryAt(rowStart, state.shownTop, state.frameHeight, height, rowPx);
    const geometry = dragged ?? measured;
    state.geometry = hasView ? geometry : null;
    /* Each style written only when it changed: a write, even of the same
       value, makes the browser check the frame's style again, and this
       runs every frame of a scroll. A transform, not top: it moves by
       fractions of a px without a new layout (the CSS gives the frame its
       own layer). */
    setStyle(frameEl, "display", hasView ? "" : "none");
    /* Written with the transform it applies to: a transition takes its
       duration from the style after the change (CSS Transitions 1), so
       "none" here makes this move a snap; the next draw gives the CSS
       transition back for the moves after it */
    setStyle(frameEl, "transition", snap ? "none" : "");
    setStyle(frameEl, "transform", `translateY(${geometry.top}px)`);
    setStyle(frameEl, "height", `${geometry.height}px`);

    /* The canvas holds the strip's content from paintedOffset - margin to
       paintedOffset + height + margin. It is painted again only when asked,
       resized, or scrolled more than the margin away from paintedOffset;
       otherwise a transform moves it, by whole device px so its bars stay
       sharp (the frame is off by at most half of one). */
    const ratio = this.pixelRatio(state);
    const canvasHeight = height + 2 * MINIMAP_PAINT_MARGIN_PX;
    const mustPaint = repaint || this.canvasSizeChanged(state, width, canvasHeight);
    const placement = canvasPlacement(state.paintedOffset, geometry.offset, ratio, mustPaint);
    if (placement.paintAt !== null) {
      state.paintedOffset = placement.paintAt;
      this.paint(state, width, canvasHeight, placement.paintAt - MINIMAP_PAINT_MARGIN_PX);
    }
    setStyle(canvasEl, "transform", `translateY(${placement.shift}px)`);
    this.placeCursor(state, mode, state.paintedOffset - placement.shift);
    if (opening) this.openingStep(state, mode, viewport);
  }

  /* A new note in the tab, shown only once in place (2026-12-02:
     going back to a note showed the strip at the top, then moving to where
     the note had been scrolled; and the frame changed size right after
     every switch, gliding from the last note's height). Obsidian restores a
     note's scroll after loading its text: the leaf's setViewState awaits
     view.setState, which loads the text (setViewData, where readText sees
     the new note), then calls setEphemeralState({ scroll }) (1.15.1
     app.js). Editing mode scrolls there in CodeMirror's next measure
     (applyScroll: scrollIntoView, then scrollTop in a nested
     requestMeasure, all in the same measure pass), an animation frame that
     may run after this draw's; Reading view scrolls once its render is
     done (applyScrollDelayed -> renderer.onRendered). So while opening the
     frame is hidden (MINIMAP_OPENING_CLASS; the lines show), every draw snaps
     (draw), and each draw takes one step:
     - "load", the first draw: wait for the restore. Reading view with a
       render pending: behind Obsidian's own scroll callback (onRendered
       runs its callbacks in order); otherwise the next frame, which comes
       after CodeMirror's measure of this one. While the text is still ""
       (a note still loading, readText reads it again), wait for it here:
       the text's arrival draws again (2026-12-02: a new tab in
       Reading view showed the empty strip, then a frame over the whole
       strip until a scroll. Read before its first render, the Reading
       view has no sections and scrolls no further than it shows, so the
       fallback in readingExactViewport puts the bottom line at the note's
       end; once the strip is shown, nothing draws again when that render
       ends).
     - "restore": the scroll is in place and this draw snapped to it. Show
       the frame one frame later, not now: a transition takes its duration
       from the style after the change (CSS Transitions 1, "Starting of
       transitions"), so removing the class along with a snap would slide
       the frame there after all. Except in Reading view when this draw's
       viewport is not measured (readingExactViewport fell back to the
       scroll fraction) and a render is pending again: wait for that render
       once more ("remeasure"), then go on. 2026-12-02: after every
       switch the frame was about twice too tall until a scroll. The
       renderer can mark every section unmeasured right after a render it
       completed and render once more: its clear(), run on every note
       loaded, zeroes renderedWidth, so the next renderer.onResize (the
       workspace's requestResize, a 0 ms timer) runs resetCompute and
       queueRender (1.15.1 app.js); nothing draws the strip again when
       that render ends.
     - "reveal": show it.
     The renderer's rendered and onRendered are internal: without them,
     the next frame. */
  openingStep(state, mode, viewport) {
    // Draw again once a pending Reading view render ends; false (nothing booked) when none is pending
    const afterRender = () => {
      const renderer = state.renderer;
      const renderPending =
        mode === "preview" && Array.isArray(renderer?.rendered) && typeof renderer.onRendered === "function";
      if (renderPending) renderer.onRendered(() => this.markChanged(state.view, false));
      return renderPending;
    };
    if (state.opening === "load") {
      if (state.emptyReads > 0) return; // still loading (see above)
      state.opening = "restore";
      if (!afterRender()) this.markChanged(state.view, false);
    } else if (state.opening === "restore" && viewport?.measured === false && afterRender()) {
      state.opening = "remeasure";
    } else if (state.opening === "restore" || state.opening === "remeasure") {
      state.opening = "reveal";
      this.markChanged(state.view, false);
    } else {
      state.opening = null;
      state.stripEl.classList.remove(MINIMAP_OPENING_CLASS);
    }
  }

  /* Place the strip over the content and measure both. Only on a repaint
     (a resize, a new text, the theme, showing the strip), never per scroll
     frame: a scroll changes no size, and reading one makes the browser lay
     out the page in the middle of the editor's own work on that thread. */
  measureSize(state) {
    const contentEl = state.view.contentEl;
    const height = contentEl.offsetHeight;
    state.stripEl.style.top = `${contentEl.offsetTop}px`; // the strip sits where the content starts
    state.stripEl.style.height = `${height}px`;
    const width = state.stripEl.clientWidth;
    // A tab in the background measures 0: measured again on the next draw
    state.size = width && height ? { top: contentEl.offsetTop, width, height } : null;
    state.stripClientTop = null; // its place in the window too: measured again on the next pointer event (stripY)
  }

  /* One glide step of the frame's shown top and height toward their
     targets (CSS px, see glideStep); while either has not arrived, ask for
     the next frame. jumpTop, jumpHeight: go straight there (as on the first
     draw); holdHeight: keep the height (while dragging). */
  glide(state, targetTop, targetHeight, { jumpTop, jumpHeight, holdHeight }) {
    const now = state.win.performance.now();
    const elapsed = state.glideTime === null ? 0 : now - state.glideTime;
    state.glideTime = now;
    const step = (shown, target, jump) => (jump || shown === null ? target : glideStep(shown, target, elapsed));
    state.shownTop = step(state.shownTop, targetTop, jumpTop);
    if (!holdHeight) state.frameHeight = step(state.frameHeight, targetHeight, jumpHeight);
    const moving = state.shownTop !== targetTop || (!holdHeight && state.frameHeight !== targetHeight);
    if (moving) this.markChanged(state.view, false);
  }

  /* Editing mode: a bar over the rows of the text cursor's line
     (selection.main.head: the moving end of the main selection, CodeMirror
     6). Hidden in the Reading view, and when the parsed text is behind the
     editor's (it is read again MINIMAP_TEXT_DELAY_MS after typing stops). */
  placeCursor(state, mode, offset) {
    const { cursorEl, cm } = state;
    const { rowStart, metrics } = state.parsed;
    const line = mode === "source" ? cm.state.doc.lineAt(cm.state.selection.main.head).number - 1 : -1;
    if (line < 0 || line >= rowStart.length - 1) {
      setStyle(cursorEl, "display", "none");
      return;
    }
    // Runs every frame of a scroll: each style written only when it changed (setStyle)
    setStyle(cursorEl, "display", "");
    setStyle(cursorEl, "top", `${rowStart[line] * metrics.rowPx - offset}px`);
    setStyle(cursorEl, "height", `${(rowStart[line + 1] - rowStart[line]) * metrics.rowPx}px`);
  }

  // The canvas is sized in device pixels, so it is sharp on a HiDPI screen (MDN: Window.devicePixelRatio)
  pixelRatio(state) {
    return state.win.devicePixelRatio || 1;
  }

  canvasSizeChanged(state, width, height) {
    const ratio = this.pixelRatio(state);
    return state.canvasEl.width !== Math.round(width * ratio) || state.canvasEl.height !== Math.round(height * ratio);
  }

  /* Paint the strip's content from offset px down, height px tall (offset may
     be below 0: blank above the first row). previewColors: used instead of
     the ones partColors gives */
  paint(state, width, height, offset, previewColors = null) {
    const { canvasEl } = state;
    const ratio = this.pixelRatio(state);
    // Setting a size clears the canvas and its transform, so only when it changed
    if (canvasEl.width !== Math.round(width * ratio)) canvasEl.width = Math.round(width * ratio);
    if (canvasEl.height !== Math.round(height * ratio)) canvasEl.height = Math.round(height * ratio);
    const context = canvasEl.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0); // draw in CSS px
    context.clearRect(0, 0, width, height);

    const colors = previewColors ?? this.partColors(state);
    const opacity = this.plugin.settings.minimapTextOpacity / 100;
    const { lines, rowStart, metrics } = state.parsed;
    const charPx = (width - 2 * MINIMAP_PAD_PX) / metrics.rowChars;
    const bottomRow = (offset + height) / metrics.rowPx;
    // Only the lines on the strip: from the one at its top edge to the last one starting above its bottom
    const firstLine = Math.floor(lineAtRow(rowStart, offset / metrics.rowPx));
    for (let index = firstLine; index < lines.length && rowStart[index] < bottomRow; index++) {
      if (rowStart[index + 1] === rowStart[index]) continue; // a hidden line (applyLayout) has no rows to draw
      const top = rowStart[index] * metrics.rowPx - offset;
      paintMinimapLine(context, lines[index], top, width, charPx, colors, opacity, metrics);
      if (lines[index].figureCount) this.paintBlocks(context, lines[index], { top, width, charPx, ratio, colors, metrics });
    }
  }

  /* Draw a line's figures: for each a flat block and, over its left side, an
     edge, on whole device px. place: the line's top, the strip's width and
     the width of a character, in CSS px, the pixel ratio, the colours
     (partColors) and the metrics. */
  paintBlocks(context, line, { top, width, charPx, ratio, colors, metrics }) {
    const left = MINIMAP_PAD_PX + line.indent * charPx;
    const { rowPx, barPx, blockRows } = metrics;
    const height = blockRows * rowPx - (rowPx - barPx); // the same gap under it as under a text bar
    const toDevicePx = (px) => Math.round(px * ratio) / ratio;
    const edgeOpacity = this.plugin.settings.minimapFigureOpacity / 100;
    for (const block of minimapBlockPlaces(line.figureCount, left, width - MINIMAP_PAD_PX - left)) {
      const box = [toDevicePx(block.left), toDevicePx(top), toDevicePx(block.width), toDevicePx(height)];
      context.fillStyle = colors.figureBlock;
      context.globalAlpha = edgeOpacity * MINIMAP_BLOCK_FILL_SHARE;
      context.fillRect(...box);
      // An edge colour that could not be read ("") is ignored and keeps the block's colour (MDN: fillStyle)
      context.fillStyle = colors.figureEdge;
      context.globalAlpha = edgeOpacity;
      context.fillRect(box[0], box[1], toDevicePx(MINIMAP_EDGE_PX), box[3]);
    }
    context.globalAlpha = 1;
  }

  /* The colours of the canvas's parts in the tab's window, part id ->
     colour, read once per theme or settings change (minimapCanvasColors). A
     popout gets its styles copied in as it opens (app.js), so a read with a
     colour still missing is not kept: the next paint reads again. */
  partColors(state) {
    const cached = this.colors.get(state.win);
    if (cached) return cached;
    const colors = minimapCanvasColors(state.stripEl, this.plugin.settings.minimapColors);
    if (Object.values(colors).every((value) => value !== "")) this.colors.set(state.win, colors);
    return colors;
  }

  /* Scroll the note so a fractional source line is at the top of the tab.
     Reading view: the renderer's applyScroll, the inverse of its getScroll
     (1.15.1 app.js: it sets previewEl.scrollTop at once and returns false
     before its sections are measured); the scroll fraction stands in when
     it cannot. */
  scrollToLine(state, linePos) {
    const mode = this.modeOf(state);
    if (mode === "source") {
      state.cm.scrollDOM.scrollTop = state.cm.contentDOM.offsetTop + editorHeightAtLine(state.cm, linePos);
    } else if (mode === "preview") {
      const applied = typeof state.renderer?.applyScroll === "function" && state.renderer.applyScroll(linePos);
      if (!applied) {
        state.previewEl.scrollTop = (linePos / state.parsed.lines.length) * state.previewEl.scrollHeight;
      }
      // The line is known exactly here: light mode estimates from it, not from the line before the jump
      if (applied) {
        const span = state.trackSample?.span ?? 0; // the bottom keeps its last distance from the top
        state.trackSample = { time: state.win.performance.now(), line: linePos, span, scrollTop: state.previewEl.scrollTop };
      }
    }
  }

  /* The pointer's height on the strip, in CSS px from its top. The strip's
     place in the window is measured on the first pointer event after the
     sizes (measureSize, on a resize or a new text) and reused on every
     pointer move after it, which then needs no layout read; a press
     (fresh) measures it again, so a click or a drag is exact even after
     the pane moved without changing size. */
  stripY(state, event, fresh = false) {
    if (fresh || state.stripClientTop === null) state.stripClientTop = state.stripEl.getBoundingClientRect().top;
    return event.clientY - state.stripClientTop;
  }

  /* Press on the frame: start dragging it from where it was grabbed (the
     strip's height stands for the whole note, like a scrollbar). Press
     elsewhere: the note jumps so the line drawn under the pointer, the one
     the hover label named, is about in the middle of the tab; no drag
     follows.
     History: until 2026-12-02 a press scrolled to the drawn line; 2026-12-02, made it centre the frame with the scrollbar mapping, to
     reach any part of the note in one click; 2026-12-06 (ticket
     #95): that click landed far from the heading the label named (hover at
     300 px on a 1000-line note: label line 100, click line 485), so a
     click goes to the drawn line again, and dragging the frame or the
     wheel reaches the rest of the note. 2026-12-07: the drawn line
     lands mid-tab instead of at the top, so the text around it shows. */
  onPointerDown(state, event) {
    if (event.button !== 0 || !state.geometry) return;
    event.preventDefault(); // no text selection, no focus taken from the editor
    const y = this.stripY(state, event, true);
    const { top, height, offset } = state.geometry;
    const onFrame = y >= top && y <= top + height;
    if (!onFrame) {
      /* The frame's height is the rows on screen, so the top line sits
         half a frame above the clicked one. Approximate: the frame never
         goes below MINIMAP_FRAME_MIN_PX, and near the note's top
         lineAtRow clamps to the first line. */
      const topY = y - height / 2;
      this.scrollToLine(state, lineUnderPointer(state.parsed.rowStart, topY, offset, state.parsed.metrics.rowPx));
      this.markChanged(state.view, false);
      return;
    }
    state.drag = { grab: y - top, height, frameTop: top };
    state.stripEl.classList.add(MINIMAP_DRAGGING_CLASS);
    // Moves outside the strip keep coming here until the button is released (MDN: setPointerCapture)
    state.stripEl.setPointerCapture(event.pointerId);
  }

  // Drag the frame, or show which cursor a press would get; the heading label follows the pointer either way
  onPointerMove(state, event) {
    if (!state.geometry) return;
    const y = this.stripY(state, event);
    if (state.drag) {
      this.dragTo(state, y);
    } else {
      const { top, height } = state.geometry;
      state.stripEl.classList.toggle(MINIMAP_OVER_FRAME_CLASS, y >= top && y <= top + height);
    }
    this.showLabel(state, y);
  }

  // Put the frame's top under the pointer, minus the grab, and scroll the note to match
  dragTo(state, y) {
    const { drag } = state;
    drag.frameTop = y - drag.grab;
    const { rowStart, metrics } = state.parsed;
    const line = lineForFrameTop(rowStart, drag.frameTop, drag.height, state.size?.height ?? 0, metrics.rowPx);
    this.scrollToLine(state, line);
    // A scroll already at the note's end fires no scroll event; the frame still follows the pointer
    this.markChanged(state.view, false);
  }

  // Released: the frame goes back to showing the note's measured viewport
  onPointerUp(state) {
    if (!state.drag) return;
    state.drag = null;
    state.stripEl.classList.remove(MINIMAP_DRAGGING_CLASS);
    this.markChanged(state.view, false);
  }

  // The pointer left the strip (during a drag, only once the button is released: pointer capture)
  onPointerLeave(state) {
    if (state.drag) return;
    state.stripEl.classList.remove(MINIMAP_OVER_FRAME_CLASS);
    this.hideLabel(state);
  }

  // The wheel over the strip scrolls the note, as over the note itself
  onWheel(state, event) {
    const mode = this.modeOf(state);
    if (mode) this.scrollByWheel(this.scrollerOf(state, mode), event);
  }

  /* Scroll an element by a wheel event on its strip, as fast as the Scroll
     speed slider says. deltaMode says the unit of deltaY: px, lines or
     pages (MDN: WheelEvent.deltaMode). Ctrl + wheel is left alone: it is
     the zoom (Obsidian's own, or a plugin's). */
  scrollByWheel(scrollEl, event) {
    if (event.ctrlKey) return;
    event.preventDefault();
    const unitPx = [1, MINIMAP_WHEEL_LINE_PX, scrollEl.clientHeight][event.deltaMode] ?? 1;
    const speedPct = minimapNumber(this.plugin.settings.minimapScrollSpeed, MINIMAP_SCROLL_SPEED);
    scrollEl.scrollTop += event.deltaY * unitPx * MINIMAP_WHEEL_SPEED * (speedPct / 100);
  }

  /* The label beside the strip: the last heading at or above the line
     drawn under the pointer (lineUnderPointer), the line a click there
     scrolls to, so a click's target is known before the click. Hidden above the first heading and
     while the "Heading name on hover" toggle is off. Its top is
     the pointer's height; the CSS puts it beside the strip and centres it
     on that height. */
  showLabel(state, y) {
    const { labelEl, geometry, parsed } = state;
    if (!this.plugin.settings.minimapHeadingLabel) return; // one shown already was hidden with the toggle (applyVisibility)
    const line = lineUnderPointer(parsed.rowStart, y, geometry.offset, parsed.metrics.rowPx);
    const text = headingAbove(parsed.headings, line);
    if (text === null) {
      this.hideLabel(state);
      return;
    }
    if (state.labelText !== text) {
      state.labelText = text;
      labelEl.replaceChildren(this.labelContent(state, text));
    }
    labelEl.style.top = `${state.size.top + clamp(y, 0, state.size.height)}px`;
    labelEl.classList.add(MINIMAP_LABEL_SHOWN_CLASS);
  }

  /* The label's content for one heading: its text with the Markdown marks
     off and each $...$ rendered by Obsidian's MathJax (headingSegments).
     Rendered once per heading and kept in state.labelCache, so moving the
     pointer over the strip never renders the same heading twice; a node
     put back with replaceChildren moves, so one copy is enough. */
  labelContent(state, text) {
    const cached = state.labelCache.get(text);
    if (cached) return cached;
    const content = state.win.document.createElement("span");
    let renderedMath = false;
    for (const part of headingSegments(text)) {
      if (part.math && typeof renderMath === "function") {
        try {
          content.append(renderMath(part.text, false));
          renderedMath = true;
          continue;
        } catch (error) {
          // TeX MathJax cannot read: show the source as written below
        }
      }
      content.append(part.math ? `$${part.text}$` : part.text);
    }
    if (renderedMath && typeof finishRenderMath === "function") finishRenderMath();
    state.labelCache.set(text, content);
    return content;
  }

  hideLabel(state) {
    state.labelEl.classList.remove(MINIMAP_LABEL_SHOWN_CLASS);
  }
}

