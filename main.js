/* Markdown Minimap (2026-12-01; its own plugin since 2026-12-02):
   a minimap beside every note, with a toggle and its sub-settings in
   Settings > Markdown Minimap.

   Split from Interface Tweaks 2.10.3 (2026-12-02, ticket #45) into
   three plugins: obsidian-interface-tweaks (Interface Tweaks, general
   tweaks), obsidian-md-minimap (Markdown Minimap) and obsidian-vault-tweaks
   (Vault Tweaks, the tweaks built on this vault's layout). Each works
   alone. Code more than one of them uses is copied into each between
   "// ---- shared: <name>" marker comments and kept identical, which the
   vault's .verificare/plugin_shared_check.py checks.
   Since 2026-12-26 there is a fourth, obsidian-3d-graph (3D Graph):
   the graph view tweak Interface Tweaks 3.5.0 held.
   This plugin started as the note minimap of Interface Tweaks 2.10.3; the
   settings it had there keep their keys.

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
   color, in the Colors tab of the settings (MinimapSettingTab); details
   above MINIMAP_COLOR_PARTS.

   ## Files and checking a change

   Settings are read and written with loadData() / saveData(): the file
   data.json beside this one. The settings keys are the `key` fields of the
   GROUPS table, minimapColors (MINIMAP_COLOR_PARTS) and noteState
   (NoteFlags).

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
const { Plugin, PluginSettingTab, Setting, MarkdownView, Notice, Modal, SearchComponent } = require("obsidian");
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

// ---- shared: code-fence (keep identical in obsidian-interface-tweaks, obsidian-md-minimap, obsidian-vault-tweaks; .verificare/plugin_shared_check.py) ----
const CODE_FENCE = /^\s*(```|~~~)/; // inside a code block, # and --- are code, not structure
// ---- end shared: code-fence ----

// ---- shared: viewport-marker-look (keep identical in obsidian-interface-tweaks, obsidian-md-minimap; .verificare/plugin_shared_check.py) ----
/* The viewport marker's look (2026-12-01), shared by the marker in PDF
   thumbnails (obsidian-interface-tweaks, CSS_PDF_VIEWPORT_MARKER) and the
   frame of the note minimap (obsidian-md-minimap, CSS_NOTE_MINIMAP), so
   both look the same. color-mix() keeps the fill a tint of the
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

// ---- shared: window-frames (keep identical in obsidian-interface-tweaks, obsidian-md-minimap, obsidian-3d-graph; .verificare/plugin_shared_check.py) ----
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

// ---- shared: markdown-views (keep identical in obsidian-interface-tweaks, obsidian-md-minimap; .verificare/plugin_shared_check.py) ----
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

// ---- shared: note-flags (keep identical in obsidian-interface-tweaks, obsidian-md-minimap; .verificare/plugin_shared_check.py) ----
/* Per-note on/off flags kept across restarts (2026-12-02): the paths
   of the notes that have a flag, saved in data.json under
   settings[NOTE_STATE_KEY][name]. They are not settings, so "Reset all"
   keeps them (TweaksSettingTab.resetAll). A renamed note keeps its flag,
   a deleted one loses it. Used by the minimap (hidden notes,
   obsidian-md-minimap) and the paragraph numbers (notes with numbers on,
   obsidian-interface-tweaks), each in its own plugin's data.json.
   NOTE_STATE_KEY is in the settings-tab block, which keeps it on a reset. */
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

// ---- shared: styled-tooltips (keep identical in obsidian-interface-tweaks, obsidian-md-minimap, obsidian-vault-tweaks, obsidian-3d-graph; .verificare/plugin_shared_check.py) ----
/* Tooltips with a layout (2026-12-02): the word count's counts
   (obsidian-interface-tweaks) and the settings' full explanations. A tooltip's text is plain (setText,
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
   Each plugin of the split runs its own copy: the first one to see a
   tooltip rebuilds it, and the others find no text left to rebuild
   (styleTooltip), so they work alone and together. */
const STYLED_TOOLTIP_CLASS = "interface-tweaks-styled-tooltip";

class StyledTooltips {
  constructor(plugin) {
    this.tooltipEl = null; // the styled tooltip being watched for new text
    this.bodyObserver = new MutationObserver((mutations) => this.onBodyChange(mutations));
    this.tooltipObserver = new MutationObserver(() => this.styleTooltip(this.tooltipEl));
    this.bodyObserver.observe(document.body, { childList: true });
    plugin.register(() => {
      this.bodyObserver.disconnect();
      this.tooltipObserver.disconnect();
    });
  }

  // A styled tooltip was added: style it and watch it for new text while it shows
  onBodyChange(mutations) {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!(node instanceof HTMLElement) || !node.classList.contains(STYLED_TOOLTIP_CLASS)) continue;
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

// ---- shared: settings-tab (keep identical in obsidian-interface-tweaks, obsidian-md-minimap, obsidian-vault-tweaks, obsidian-3d-graph; .verificare/plugin_shared_check.py) ----
/* The settings framework, the same in each plugin of the split (2026-12-02, ticket #45): a tab row of groups, info buttons, the
   reset-all modal, requirement lines. Each plugin defines, outside this
   block, GROUPS (its settings), ITEMS and DEFAULTS (built from GROUPS)
   and RESET_ALL_TEXT (the warning in the reset-all modal); the tab reads
   plugin.settings, plugin.save() and plugin.manifest.name. */

/* GROUPS: every tweak, grouped as in the settings tab. The settings tab, the
   defaults and the <style> elements are all built from this table, so a new
   tweak is one new item there (plus its CSS builder or its code).

   An item:
   - key: its name in the settings (data.json);
   - name, desc: the texts of its row in the settings tab;
   - type: "dropdown" for a choice from `options` (value: label); without a
     type the item is an on/off toggle;
   - default: the dropdown's starting option; for a toggle, `false` starts it
     off (a toggle without `default` starts on);
   - css: a function (settings) => CSS text, in the page while the item is on;
   - sliders, texts: numbers and text fields shown under the toggle while it
     is on, each with its own key, name and default (a slider also unit, min,
     max, step; a text field also desc). */

const MET_MARK = "✓"; // check mark
const MISSING_MARK = "✗"; // ballot x

// Key of the per-note flags in data.json (NoteFlags): not settings, so Reset all keeps them
const NOTE_STATE_KEY = "noteState";

// The sliders, text fields and dropdowns shown under an item's toggle
const subSettings = (item) => [...(item.sliders || []), ...(item.texts || []), ...(item.dropdowns || [])];

const SUB_SETTING_INDENT = "2em"; // sliders, text fields and dropdowns sit indented under their toggle
const SUB_SETTING_BAR = "3px solid var(--interactive-accent)"; // left edge that ties a sub-setting to its toggle
const TEXT_INPUT_WIDTH = "22em";
const RESET_ICON = "lucide-rotate-ccw";
const MISSING_PLUGIN_OPACITY = "0.5"; // a row with a missing requirement

const TAB_GAP = "6px"; // space between the tab buttons
const TAB_BAR_MARGIN = "12px"; // space under the search bar and under the tab bar
const ACTIVE_TAB_CLASS = "mod-cta"; // Obsidian's accent button (1.15.1 app.css)
const INFO_ICON = "info"; // the button whose tooltip holds a setting's full explanation (Lucide, in Obsidian 1.15.1)
const INFO_TOOLTIP_DELAY_MS = 500; // hover time before that tooltip shows (2026-12-02)
const WIDE_TOOLTIP_CLASS = "mod-wide"; // Obsidian's wider tooltip, 400 px (1.15.1 app.css: .tooltip.mod-wide)
const WARNING_BUTTON_CLASS = "mod-warning"; // Obsidian's red button (1.15.1 app.css: button.mod-warning)
const SLIDER_SAVE_DELAY_MS = 300; // a dragged slider is saved once it rests this long (saveSliderSoon)

/* The confirmation asked after a click on "Reset all settings" (2026-12-01: a red button, checked after the press). An Obsidian Modal, not
   window.confirm(), so it looks like the rest of the app. onConfirm runs only
   on the red button; Cancel, Esc or a click outside close it with no change. */
class ResetAllModal extends Modal {
  // pluginName: shown in the title (the plugin's manifest name)
  constructor(app, pluginName, onConfirm) {
    super(app);
    this.pluginName = pluginName;
    this.onConfirm = onConfirm;
  }

  onOpen() {
    this.titleEl.setText(`Reset all ${this.pluginName} settings?`);
    this.contentEl.createEl("p", { text: RESET_ALL_TEXT }); // each plugin's own warning
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" }); // Obsidian's modal button row
    buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    const confirmButton = buttons.createEl("button", { text: "Reset all", cls: WARNING_BUTTON_CLASS });
    confirmButton.addEventListener("click", async () => {
      this.close();
      await this.onConfirm();
    });
  }

  onClose() {
    this.contentEl.empty();
  }
}

/* A setting's explanation as text: GROUPS gives it as an array of lines
   (what it does, then titled blocks, "" between blocks); "" for none */
const descText = (desc) => (Array.isArray(desc) ? desc.join("\n") : desc || "");

// Whether a search finds this item: its group, name, description or a sub-setting's name
function itemMatches(group, item, query) {
  const texts = [group.name, item.name, item.short || "", descText(item.desc), ...subSettings(item).map((sub) => sub.name)];
  return texts.some((text) => text.toLowerCase().includes(query));
}

/* The plugin's tab in Settings, drawn from GROUPS (2026-11-22:
   one tab per group, so each page stays short). At the top, always shown
   (2026-12-01): a search field over every group and a red "Reset all
   settings" button. Under it the body (bodyEl): with an empty search, a bar
   with one button per group, then the open group's items; with a search, the
   matching items of every group under their group's heading. A row per item,
   and under an item that is on, a row per dropdown, text field and slider,
   each with a reset button. The open tab and the search text are remembered
   while Obsidian runs (activeGroup, query), not saved. Typing redraws only
   the body, so the search field keeps the focus. 2026-12-02: the
   tabs stand in one row (addTabBar); every row
   shows a one-line summary, and its info button the full explanation on
   hover (describeRow). */
class TweaksSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.activeGroup = 0; // index in GROUPS of the open tab
    this.query = ""; // text in the search field
    this.bodyEl = null; // everything under the top bar, redrawn by drawBody()
    this.itemsEl = null; // where the setting rows go (the body)
    this.sliderSaveTimer = null; // pending save of a dragged slider (saveSliderSoon)
  }

  /* Obsidian calls hide() when the tab is left, the Settings window closes
     or the tab is removed (1.15.1 app.js: closeActiveTab and openTab call
     tab.hide()): a slider save still waiting is done now, never lost */
  hide() {
    this.flushSliderSave();
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    this.addTopBar();
    this.bodyEl = containerEl.createDiv();
    this.drawBody();
  }

  // Search field and reset button: built once per display(), never by drawBody()
  addTopBar() {
    const bar = this.containerEl.createDiv();
    bar.style.display = "flex";
    bar.style.alignItems = "center";
    bar.style.gap = TAB_GAP;
    bar.style.marginBottom = TAB_BAR_MARGIN;

    const search = new SearchComponent(bar)
      .setPlaceholder("Search all settings")
      .setValue(this.query)
      .onChange((value) => {
        this.query = value;
        this.drawBody();
      });
    search.containerEl.style.flexGrow = "1"; // the field takes the width the button leaves

    const resetButton = bar.createEl("button", { text: "Reset all settings", cls: WARNING_BUTTON_CLASS });
    resetButton.addEventListener("click", () => new ResetAllModal(this.app, this.plugin.manifest.name, () => this.resetAll()).open());
  }

  // With a search: the matches of every group. Without: the tab bar, then the open group's settings
  drawBody() {
    this.bodyEl.empty();
    this.itemsEl = this.bodyEl;
    const query = this.query.trim().toLowerCase();
    if (query) {
      this.drawSearchResults(query);
      return;
    }
    this.addTabBar();
    for (const item of GROUPS[this.activeGroup].items) this.addItem(item);
  }

  // Matching items of every group, each group under its own heading
  drawSearchResults(query) {
    let found = 0;
    for (const group of GROUPS) {
      const items = group.items.filter((item) => itemMatches(group, item, query));
      if (items.length === 0) continue;
      found += items.length;
      new Setting(this.itemsEl).setName(group.name).setHeading();
      for (const item of items) this.addItem(item);
    }
    if (found === 0) this.itemsEl.createEl("p", { text: `No setting matches "${this.query.trim()}".` });
  }

  addItem(item) {
    this.addMainRow(item);
    // Sub-settings only while the toggle is on, indented under it
    if (!this.plugin.settings[item.key]) return;
    for (const dropdown of item.dropdowns || []) this.addDropdownRow(dropdown);
    for (const textField of item.texts || []) this.addTextRow(textField);
    for (const slider of item.sliders || []) this.addSliderRow(slider);
  }

  /* Every key back to DEFAULTS. The settings object is changed in place, not
     replaced, so any code that read plugin.settings earlier sees the new values. */
  async resetAll() {
    const settings = this.plugin.settings;
    const noteState = settings[NOTE_STATE_KEY]; // per-note flags are not settings (NoteFlags): kept
    for (const key of Object.keys(settings)) delete settings[key];
    Object.assign(settings, DEFAULTS);
    if (noteState) settings[NOTE_STATE_KEY] = noteState;
    await this.plugin.save();
    this.display();
    new Notice(`${this.plugin.manifest.name}: all settings reset to their defaults.`);
  }

  /* One button per group, in one row, in GROUPS order (2026-12-02);
     the open one is highlighted, a click opens another. A narrow
     window wraps the buttons instead of overflowing. */
  addTabBar() {
    const bar = this.bodyEl.createDiv();
    bar.style.display = "flex";
    bar.style.flexWrap = "wrap";
    bar.style.alignItems = "center";
    bar.style.gap = TAB_GAP;
    bar.style.marginBottom = TAB_BAR_MARGIN;
    GROUPS.forEach((group, index) => {
      const button = bar.createEl("button", { text: group.name });
      if (index === this.activeGroup) button.addClass(ACTIVE_TAB_CLASS);
      button.addEventListener("click", () => {
        this.activeGroup = index;
        this.display();
      });
    });
  }

  async setAndSave(key, value) {
    this.plugin.settings[key] = value;
    await this.plugin.save();
  }

  // The item's own row: a dropdown, or else a toggle, with its explanation (describeRow)
  addMainRow(item) {
    const row = new Setting(this.itemsEl).setName(item.name);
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
        toggle.setValue(this.plugin.settings[item.key]).onChange(async (value) => {
          await this.setAndSave(item.key, value);
          if (subSettings(item).length > 0) this.display(); // show or hide its sub-settings
        })
      );
    }
    this.markRequirements(row, item);
  }

  /* The requirements of a tweak (see `requires` above GROUPS) as tooltip
     lines, after its explanation (2026-12-02: moved from the title
     into the info button): a "Requires:" block and an "Optional:" block
     ("docx with X", for a `part`), each line ending in a check or an x,
     which StyledTooltips colours green or red. Checked each time the tab
     is drawn, so reopening the tab is enough. */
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
     setting row no look of its own, hence the opacity. */
  markRequirements(row, item) {
    const missing = (item.requires || []).some((requirement) => !requirement.part && !requirement.isMet(this.app));
    if (!missing) return;
    row.settingEl.style.opacity = MISSING_PLUGIN_OPACITY;
    row.setDisabled(true); // Setting.setDisabled also disables the toggle or dropdown
  }

  /* A sub-setting row (dropdown, text field, slider) under its toggle.
     2026-12-01: the indent alone did not show they belong to the
     toggle, because the theme draws each row as its own card. So the whole
     card moves right (margin, not padding) and gets an accent bar on its
     left edge. */
  markSubRow(row) {
    row.settingEl.style.marginInlineStart = SUB_SETTING_INDENT;
    row.settingEl.style.borderInlineStart = SUB_SETTING_BAR;
  }

  /* A row's explanation (2026-12-02: a clean page): one line, the
     summary (short) or else the explanation's first line, cut with "..."
     if the window is narrow; and an info button whose tooltip, after
     INFO_TOOLTIP_DELAY_MS, holds the full explanation (setTooltip's delay
     option, 1.15.1 app.js), laid out by StyledTooltips in Obsidian's wide
     tooltip (mod-wide, 1.15.1 app.css). While searching, the full text
     shows in the row instead, since the match may be in it. Added before
     the row's control, so the button sits left of it. desc: the item's
     explanation, an array of lines (see GROUPS). */
  describeRow(row, short, desc) {
    const full = descText(desc);
    if (!full) return;
    if (this.query.trim()) {
      row.setDesc(full);
      row.descEl.style.whiteSpace = "pre-line"; // keep its line breaks
      return;
    }
    const oneLine = short ?? full.split("\n")[0];
    row.setDesc(oneLine);
    // Nothing more to say (2026-12-02): no info button, and the line may wrap, since nothing else shows the rest
    if (full === oneLine) return;
    const descStyle = row.descEl.style;
    descStyle.whiteSpace = "nowrap";
    descStyle.overflow = "hidden";
    descStyle.textOverflow = "ellipsis";
    row.infoEl.style.minWidth = "0"; // lets the text column shrink below its one-line width, so the "..." shows
    row.addExtraButton((button) =>
      button.setIcon(INFO_ICON).setTooltip(full, {
        delay: INFO_TOOLTIP_DELAY_MS,
        classes: [STYLED_TOOLTIP_CLASS, WIDE_TOOLTIP_CLASS],
      })
    );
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

  addTextRow(textField) {
    const row = new Setting(this.itemsEl).setName(textField.name);
    this.markSubRow(row);
    this.describeRow(row, textField.short, textField.desc);
    row.addText((text) => {
      text
        .setValue(this.plugin.settings[textField.key])
        .onChange((value) => this.setAndSave(textField.key, value));
      text.inputEl.style.width = TEXT_INPUT_WIDTH;
    });
    this.addResetButton(row, textField);
  }

  // A choice between a few options, under its toggle (e.g. the PDF viewport marker's style)
  addDropdownRow(dropdown) {
    const row = new Setting(this.itemsEl).setName(dropdown.name);
    this.markSubRow(row);
    this.describeSubRow(row, dropdown, dropdown.options[dropdown.default]);
    row.addDropdown((control) =>
      control
        .addOptions(dropdown.options)
        .setValue(this.plugin.settings[dropdown.key])
        .onChange((value) => this.setAndSave(dropdown.key, value))
    );
    this.addResetButton(row, dropdown);
  }

  addSliderRow(slider) {
    // The row's name shows the current value, so it is rebuilt on every change
    const label = () => `${slider.name}: ${this.plugin.settings[slider.key]} ${slider.unit}`;
    const row = new Setting(this.itemsEl).setName(label());
    this.markSubRow(row);
    this.describeSubRow(row, slider, `${slider.default} ${slider.unit}`);
    row.addSlider((control) =>
      control
        .setLimits(slider.min, slider.max, slider.step)
        .setValue(this.plugin.settings[slider.key])
        .setInstant(true)
        .setDynamicTooltip()
        .onChange((value) => {
          this.plugin.settings[slider.key] = value;
          row.setName(label());
          this.plugin.applyCss(); // the look follows the slider at once
          this.saveSliderSoon();
        })
    );
    this.addResetButton(row, slider);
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

  // A button that puts a slider, a text field or a dropdown back to its default
  addResetButton(row, subSetting) {
    row.addExtraButton((button) =>
      button
        .setIcon(RESET_ICON)
        .setTooltip("Reset to default")
        .onClick(async () => {
          await this.setAndSave(subSetting.key, subSetting.default);
          this.display();
        })
    );
  }
}
// ---- end shared: settings-tab ----

/* Figures in the minimap (2026-12-26, ticket #176): a line that
   embeds an SVG figure is drawn as a flat block with an edge on its left,
   like a callout, MINIMAP_BLOCK_ROWS rows tall. Its look, chosen by the owner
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
   on their default: part id -> a name of MINIMAP_COLOR_PRESETS or
   "#rrggbb"; anything else in it counts as the default (minimapColorChoice).
   A color replaces only the hue: each part keeps its opacity and size.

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
    desc: ["The border and the fill change together.", "Their strength stays with the Marker strength slider."],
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
// The choices beside "Default" and "Custom...": the theme's own colors, so they follow light and dark mode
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
const MINIMAP_CUSTOM_COLOR = /^#[0-9a-f]{6}$/i; // what a color input gives (MDN: input type="color")

// A part's saved choice, a preset's name or "#rrggbb"; null: its default, also for anything not valid
function minimapColorChoice(saved, partId) {
  const choice = saved?.[partId];
  if (typeof choice !== "string") return null;
  return Object.hasOwn(MINIMAP_COLOR_PRESETS, choice) || MINIMAP_CUSTOM_COLOR.test(choice) ? choice : null;
}

// The saved colors with one part changed (choice null: back to its default); undefined when every part is on its default
function minimapColorsWith(saved, partId, choice) {
  const choices = MINIMAP_COLOR_PARTS.map(({ id }) => [id, id === partId ? choice : minimapColorChoice(saved, id)]);
  const changed = choices.filter(([, value]) => value !== null);
  return changed.length > 0 ? Object.fromEntries(changed) : undefined;
}

// A part's color as CSS, with the theme's variables in it
function minimapColorCss(part, saved) {
  const choice = minimapColorChoice(saved, part.id);
  if (choice === null) return part.css;
  return MINIMAP_COLOR_PRESETS[choice]?.css ?? choice;
}

/* The same for a canvas, which knows no variables: each one replaced by
   readVariable(name). When the theme lacks one, the part's default color,
   then its fallback; "" when that is missing too. */
function minimapCanvasColor(part, saved, readVariable) {
  for (const css of [minimapColorCss(part, saved), part.css, part.fallback]) {
    if (!css) continue;
    const names = [...css.matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1]);
    const values = names.map(readVariable);
    if (values.some((value) => value === "")) continue;
    return names.reduce((text, name, index) => text.replace(`var(${name})`, () => values[index]), css);
  }
  return "";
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
  /* The frame's rules (shared code) use --interactive-accent, so another
     color is set as that variable on the frame alone. Never as itself: a
     variable that refers to itself has no value (CSS Variables 1). */
  const frameColor = cssOf("frame");
  const frameAccent = frameColor === "var(--interactive-accent)" ? "" : `--interactive-accent: ${frameColor};\n  `;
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
  transition: transform ${MINIMAP_FRAME_TRANSITION_MS}ms linear;
  box-sizing: border-box;
  pointer-events: none;
  opacity: ${look.opacity};
  ${frameAccent}${viewportFrameRules(look)}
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

const COLORS_GROUP = "Colors"; // the settings tab of MinimapSettingTab
const MINIMAP_SWATCH_SIZE = "18px"; // the color square of a row in it
const MINIMAP_PICKER_START = "#888888"; // a color picker's start when the part's color cannot be read

const GROUPS = [
  {
    name: "Minimap",
    items: [
      {
        key: "noteMinimap",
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
              "It has the look of the PDF viewport marker of Interface Tweaks, at this strength.",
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
            ],
          },
        ],
      },
      // An item of its own: the framework has no toggle under a toggle (subSettings)
      {
        key: "minimapFigures",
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
        ],
      },
    ],
  },
  // A tab with no items: MinimapSettingTab draws its rows, since the framework has no color rows
  { name: COLORS_GROUP, items: [] },
];

const ITEMS = GROUPS.flatMap((group) => group.items);

/* Default value of every settings key: a dropdown starts on its `default`
   option, a toggle is on unless its item says `default: false`, a slider,
   a text field or a dropdown under a toggle has its own `default`. */
const DEFAULTS = Object.fromEntries([
  ...ITEMS.map((item) => [item.key, item.type === "dropdown" ? item.default : item.default !== false]),
  ...ITEMS.flatMap((item) => subSettings(item).map((sub) => [sub.key, sub.default])),
]);

const STYLE_ID_PREFIX = "obsidian-md-minimap-"; // id of a tweak's <style> = prefix + its key

// The warning in the reset-all modal (ResetAllModal, settings-tab block)
const RESET_ALL_TEXT =
  "Every toggle, slider, dropdown and color of the minimap goes back to its default; notes whose minimap is hidden stay hidden. This cannot be undone.";

/* The settings tab with the Colors tab (2026-12-26): one row per
   part of the minimap (MINIMAP_COLOR_PARTS), with its color, a choice and,
   when it is not on its default, a reset button. A search finds the rows
   too. */
class MinimapSettingTab extends TweaksSettingTab {
  drawBody() {
    this.colorDropdowns = new Map(); // part id -> the <select> of its row, as drawn now
    super.drawBody();
    if (!this.query.trim() && GROUPS[this.activeGroup].name === COLORS_GROUP) this.drawColors();
  }

  drawSearchResults(query) {
    const parts = this.colorParts().filter(({ name }) => `${COLORS_GROUP} ${name}`.toLowerCase().includes(query));
    const othersFound = GROUPS.some((group) => group.items.some((item) => itemMatches(group, item, query)));
    // With color rows alone found, the shared part would say that nothing matches
    if (othersFound || parts.length === 0) super.drawSearchResults(query);
    if (parts.length === 0) return;
    new Setting(this.itemsEl).setName(COLORS_GROUP).setHeading();
    for (const part of parts) this.addColorRow(part);
  }

  // The parts the strip shows with the settings as they are
  colorParts() {
    const { noteMinimap, minimapFigures } = this.plugin.settings;
    return noteMinimap ? MINIMAP_COLOR_PARTS.filter((part) => minimapFigures || !part.figures) : [];
  }

  drawColors() {
    const parts = this.colorParts();
    if (parts.length === 0) {
      this.itemsEl.createEl("p", { text: "Turn on Minimap for notes, in the Minimap tab, to change its colors." });
      return;
    }
    const row = new Setting(this.itemsEl).setName("Reset all colors");
    this.describeRow(row, "Every part below back to its default color.", [
      "Each part of the minimap can have its own color. Changes show at once in every open note.",
      "",
      "The choices:",
      "Default is the color the part has on its own.",
      "Obsidian accent is the accent color set in Obsidian's Appearance settings.",
      "Red to Gray are the theme's own colors, so they follow light and dark mode.",
      "Custom... is a color you pick; it stays the same in light and dark mode.",
      "",
      "Opacity:",
      "A color changes only the hue. How strongly a part is drawn stays with the sliders in the Minimap tab.",
    ]);
    row.addButton((button) => button.setButtonText("Reset all colors").onClick(() => this.setColors(undefined)));
    for (const part of parts) this.addColorRow(part);
  }

  addColorRow(part) {
    const choice = minimapColorChoice(this.plugin.settings.minimapColors, part.id);
    const isCustom = choice !== null && MINIMAP_CUSTOM_COLOR.test(choice);
    const row = new Setting(this.itemsEl).setName(part.name);
    this.describeRow(row, part.short, part.desc ?? [part.short]);
    if (isCustom) {
      this.addPicker(row, part, choice);
    } else {
      this.addSwatch(row, part);
    }
    const presets = Object.entries(MINIMAP_COLOR_PRESETS).map(([id, preset]) => [id, preset.name]);
    row.addDropdown((dropdown) => {
      this.colorDropdowns.set(part.id, dropdown.selectEl);
      dropdown
        .addOptions({ default: "Default", ...Object.fromEntries(presets), custom: "Custom..." })
        .setValue(isCustom ? "custom" : (choice ?? "default"))
        .onChange((value) => {
          const picked = value === "custom" ? this.currentHex(part) : value;
          this.setColor(part, value === "default" ? null : picked);
        });
    });
    if (choice === null) return;
    row.addExtraButton((button) =>
      button
        .setIcon(RESET_ICON)
        .setTooltip("Reset to default")
        .onClick(() => this.setColor(part, null))
    );
  }

  /* A color input. Obsidian's component reports a color only once the
     picker closes ("change", 1.15.1 app.js); the element's own "input"
     event reports it while it is dragged (MDN: input type="color"). */
  addPicker(row, part, hex) {
    row.addColorPicker((picker) => picker.setValue(hex).onChange((value) => this.pickColor(part, value)));
    const inputEl = row.controlEl.querySelector('input[type="color"]');
    inputEl?.addEventListener("input", () => this.pickColor(part, inputEl.value));
  }

  // A square in the part's color; its CSS has the theme's variables, so it follows the theme by itself
  addSwatch(row, part) {
    const { style } = row.controlEl.createDiv();
    style.width = MINIMAP_SWATCH_SIZE;
    style.height = MINIMAP_SWATCH_SIZE;
    style.borderRadius = "var(--radius-s)";
    style.border = "1px solid var(--background-modifier-border)";
    style.backgroundColor = minimapColorCss(part, this.plugin.settings.minimapColors);
  }

  // The color a part has now as "#rrggbb", where its color picker starts: painted on one pixel and read back
  currentHex(part) {
    const { containerEl, plugin } = this;
    const style = windowOf(containerEl).getComputedStyle(containerEl);
    const readVariable = (name) => style.getPropertyValue(name).trim();
    const canvasEl = document.createElement("canvas");
    canvasEl.width = 1;
    canvasEl.height = 1;
    const context = canvasEl.getContext("2d");
    if (!context) return MINIMAP_PICKER_START;
    context.fillStyle = MINIMAP_PICKER_START; // stays when the browser cannot read the color
    context.fillStyle = minimapCanvasColor(part, plugin.settings.minimapColors, readVariable);
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    return `#${[red, green, blue].map((level) => level.toString(16).padStart(2, "0")).join("")}`;
  }

  // While a picker is dragged: the strips follow (one paint per frame), data.json is written once it rests
  pickColor(part, hex) {
    const { settings } = this.plugin;
    settings.minimapColors = minimapColorsWith(settings.minimapColors, part.id, hex);
    this.plugin.applyColors();
    this.saveSliderSoon();
  }

  setColor(part, choice) {
    this.setColors(minimapColorsWith(this.plugin.settings.minimapColors, part.id, choice));
    this.colorDropdowns.get(part.id)?.focus(); // the rows are new, so the keyboard would start from the top
  }

  // Set the saved colors, show them and draw the rows again
  setColors(colors) {
    const { settings } = this.plugin;
    if (colors) {
      settings.minimapColors = colors;
    } else {
      delete settings.minimapColors;
    }
    this.plugin.applyColors();
    this.saveSliderSoon();
    this.drawBody();
  }
}

// Settings saved by Interface Tweaks before 2.10.0 named the Reading view slider minimapReadingLightness
function migrateOldSettings(data) {
  if ("minimapReadingLightness" in data && !("minimapTrackingLightness" in data)) {
    data.minimapTrackingLightness = data.minimapReadingLightness;
  }
  delete data.minimapReadingLightness;
}

module.exports = class MarkdownMinimap extends Plugin {
  // Start: load the settings, then set up every tweak
  async onload() {
    const data = (await this.loadData()) || {};
    migrateOldSettings(data);
    this.settings = Object.assign({}, DEFAULTS, data);
    this.styleEls = new Map(); // key -> <style>, only while the minimap is on

    this.applyCss();
    this.addSettingTab(new MinimapSettingTab(this.app, this));
    this.addPaletteCommands();
    this.styledTooltips = new StyledTooltips(this); // the settings' info tooltips use it
    // Minimap for notes: one strip per note tab while on
    this.noteMinimaps = new NoteMinimaps(this);
    /* Last, after every setup above: enabled while Obsidian runs, the layout
       is already ready and onLayoutReady calls back at once, so apply()
       must find the minimap in place (Interface Tweaks 2.10.2) */
    this.app.workspace.onLayoutReady(() => this.apply());
  }

  // ---- shared: plugin-settings (keep identical in obsidian-interface-tweaks, obsidian-md-minimap, obsidian-vault-tweaks, obsidian-3d-graph; .verificare/plugin_shared_check.py) ----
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

  async save() {
    await this.saveData(this.settings);
    this.apply();
  }
  // ---- end shared: plugin-settings ----

  // Bring the minimap in line with the current settings
  apply() {
    // save() applies once data.json is written, which can be after the plugin was turned off
    if (this.isUnloaded) return;
    this.applyCss();
    if (this.noteMinimaps) this.noteMinimaps.setEnabled(this.settings.noteMinimap);
  }

  // Show changed colors at once; the settings are saved apart (MinimapSettingTab)
  applyColors() {
    if (!this.noteMinimaps?.enabled) return;
    this.applyCss(); // the frame and the text cursor
    this.noteMinimaps.refreshColors();
  }

  /* Command palette entry for the header button (2026-12-02), so it
     can get a hotkey ("Markdown Minimap: Toggle minimap"; 1.15.1 app.js,
     addCommand). Listed only while the minimap is on and a note is active
     (checkCallback); does what the button does. */
  addPaletteCommands() {
    this.addCommand({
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
   and in Reading view, like the minimap of Sublime Text or VS Code but on
   the left by default, where a PDF tab has its thumbnails. It is drawn on a <canvas>
   from the note's text: each source line is a bar as long as the line,
   wrapped onto more rows past MINIMAP_WRAP_CHARS the way the editor wraps a
   long paragraph. Headings, code blocks, quotes and callouts, and the
   frontmatter get their own colour, from the theme's CSS variables or the
   Colors tab of the settings (MINIMAP_COLOR_PARTS). The theme's colours
   follow light and dark mode. A line that embeds an SVG figure
   is a faint block MINIMAP_BLOCK_ROWS rows tall (the "Figures in the
   minimap" toggle), then any other
   text it has as bars. A frame with the look of Interface
   Tweaks' PDF marker (viewportMarkerLook)
   covers the lines on screen, from the top line to the bottom one
   (minimapFrameHeight), and glides to a new place or size; a note just
   opened in the tab shows its frame only once in place (openingStep). Lines the note
   does not show (a collapsed callout's body, a folded heading or list, the
   frontmatter under a collapsed Properties block, which keeps one row,
   %% comments in Reading view) take no rows on the strip, so the strip
   matches the screen (NoteMinimaps.applyLayout). When the note is taller
   than the strip, the strip scrolls with the note (as in VS Code), so the
   frame always stays on it. A click off the frame brings the line drawn
   under the pointer to the middle of the tab; dragging the frame moves the
   note with it; the wheel over the strip scrolls the note. A label beside
   the strip names the heading above the line drawn under the pointer, the
   place a click goes to (lineUnderPointer), and in editing mode a bar
   marks the text cursor's line.

   Place: the strip sits in the view's container (.workspace-leaf-content,
   position: relative in Obsidian 1.15.1 app.css), at the top and height of
   the view's content (.view-content). The content gets the strip's width
   as inline padding on the strip's side (paddingInlineStart or End), so no text is hidden under the strip: app.css
   gives a markdown view's .view-content padding: 0, which an inline style
   overrides, and box-sizing is border-box everywhere. The strip is not
   inside the content on purpose: Interface Tweaks' zoom button sets CSS
   zoom on every child of the content (ZoomButton.applyCssZoom), which would scale the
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
   too; every other note shows it. */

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
// Wheel over the strip moves the note this many times farther than over the note itself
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
const MINIMAP_ROW_PX = 3; // height of one row of the strip (CSS px)
const MINIMAP_BAR_PX = 2; // height of a text bar in its row; the rest is the gap to the next row
const MINIMAP_WRAP_CHARS = 90; // characters per row; a longer line wraps onto more rows
const MINIMAP_MAX_INDENT = 45; // indent cap in characters, so a deeply indented line keeps room for its text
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

/* How each kind of line is drawn: its opacity and its bar height; its
   colour is the one of the part with its name (MINIMAP_COLOR_PARTS).
   Plain text is fainter, so headings, code and callouts stand out; a
   heading's bar fills its whole row, like bold text.
   These opacities are the look at 100% of the text opacity slider, which
   scales them all (2026-12-01: default 30%, a subtler strip). */
const MINIMAP_LINE_LOOK = {
  text: { alpha: 0.45, bar: MINIMAP_BAR_PX },
  heading: { alpha: 1, bar: MINIMAP_ROW_PX },
  code: { alpha: 0.45, bar: MINIMAP_BAR_PX },
  quote: { alpha: 0.7, bar: MINIMAP_BAR_PX },
  frontmatter: { alpha: 0.6, bar: MINIMAP_BAR_PX },
};
// The blocks of figures (their colours and opacity: MINIMAP_BLOCK_COLOR)
const MINIMAP_BLOCK_ROWS = 7; // 21 px (2026-12-26: about 6 to 8 rows)
const MINIMAP_BLOCK_GAP_PX = 1; // free space under a block, as under a text bar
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
   not show. embedLines: minimapEmbedLines, empty without withFigures. */
function parseMinimap(text, withFigures = false) {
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
    const indent = Math.min(leading.replace(/\t/g, " ".repeat(MINIMAP_TAB_CHARS)).length, MINIMAP_MAX_INDENT);
    const length = source.trim().length;
    const rows = Math.max(1, Math.ceil(length / (MINIMAP_WRAP_CHARS - indent)));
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
   file found stays as it is, and lines is not changed. */
function minimapLinesWithFigures(lines, embedLines, foundPaths) {
  const placed = [...lines];
  for (const { line, text, embeds, isFollowed } of embedLines) {
    const found = embeds.filter(({ linkpath }) => foundPaths.has(linkpath));
    if (found.length === 0) continue;
    const otherText = found.reduce((rest, { source }) => rest.replace(source, ""), text);
    const length = otherText.trim().length;
    const textRows = Math.ceil(length / (MINIMAP_WRAP_CHARS - lines[line].indent));
    // The blank row a paragraph has after it, when the note has none there (a caption, more text)
    const figureRows = MINIMAP_BLOCK_ROWS + (isFollowed || textRows > 0 ? 1 : 0);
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

const minimapTotalPx = (rowStart) => rowStart[rowStart.length - 1] * MINIMAP_ROW_PX;

/* The frame's height (CSS px): the strip rows of the lines on screen, from
   line viewTop to line viewBottom, at least MINIMAP_FRAME_MIN_PX and at
   most the strip. 2026-12-02: it follows what the screen shows (a
   figure is MINIMAP_BLOCK_ROWS rows, or one with figures off, a page of
   text many), as the owner preferred; a hidden line takes 0 rows (applyLayout), so a collapsed callout or a fold does
   not stretch it; and it glides to a new height (draw), so a size change
   never pops. (A constant height, the share of the note the tab shows,
   was tried the same day and dropped: collapsed callouts and content that
   changed height made it cover lines not on screen.) */
function minimapFrameHeight(rowStart, viewTop, viewBottom, stripHeight) {
  const height = (rowAtLine(rowStart, viewBottom) - rowAtLine(rowStart, viewTop)) * MINIMAP_ROW_PX;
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
function minimapGeometry(rowStart, viewTop, frameHeight, stripHeight) {
  return minimapGeometryAt(rowStart, rowAtLine(rowStart, viewTop) * MINIMAP_ROW_PX, frameHeight, stripHeight);
}

// The same, from the frame's top in the strip's content (CSS px from its first row), as the glide gives it
function minimapGeometryAt(rowStart, contentTop, frameHeight, stripHeight) {
  const totalPx = minimapTotalPx(rowStart);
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
function lineForFrameTop(rowStart, frameTop, frameHeight, stripHeight) {
  const totalPx = minimapTotalPx(rowStart);
  const travel = totalPx - frameHeight;
  const stripTravel = Math.min(stripHeight, totalPx) - frameHeight;
  if (travel <= 0 || stripTravel <= 0) return 0;
  const fraction = clamp(frameTop / stripTravel, 0, 1);
  return lineAtRow(rowStart, (fraction * travel) / MINIMAP_ROW_PX);
}

/* Dragging: the strip's offset and the frame's place while the pointer
   holds the frame's top at frameTop. It is the placement minimapGeometry
   gives once the note has scrolled there (top = fraction * stripTravel,
   offset = fraction * overflow), computed from the pointer instead of the
   note's scroll, so the frame follows the pointer exactly. Measured from the
   note, it would lag a frame behind and wobble where CodeMirror estimates
   the height of lines it has not rendered yet. Null when nothing can move. */
function dragGeometry(rowStart, frameTop, frameHeight, stripHeight) {
  const totalPx = minimapTotalPx(rowStart);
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
function lineUnderPointer(rowStart, y, offset) {
  return lineAtRow(rowStart, (y + offset) / MINIMAP_ROW_PX);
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
   the edge alike. colors: NoteMinimaps.partColors. */
function paintMinimapLine(context, line, top, width, charPx, colors, opacity) {
  const height = line.rows * MINIMAP_ROW_PX;
  context.globalAlpha = opacity;
  if (line.kind === "code") {
    context.fillStyle = colors.codeBand;
    context.fillRect(0, top, width, height);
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
    const charsPerRow = MINIMAP_WRAP_CHARS - line.indent;
    const figureRows = line.figureRows ?? 0;
    for (let row = 0; row < line.rows - figureRows; row++) {
      const chars = Math.min(line.length - row * charsPerRow, charsPerRow);
      context.fillRect(left, top + (figureRows + row) * MINIMAP_ROW_PX, chars * charPx, look.bar);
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
    // Notes whose strip the header button hid, saved; a renamed one stays hidden
    this.hiddenNotes = new NoteFlags(plugin, "minimapHidden", () => this.refreshVisibility());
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
    // The figures toggle changed: the tabs followed already are laid out again with or without them
    if (this.watchFiles(this.plugin.settings.minimapFigures)) {
      for (const state of this.followed.values()) this.parseText(state);
    }
    this.refresh();
    for (const state of this.followed.values()) this.applyVisibility(state);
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
    this.hiddenNotes.toggle(path);
    this.refreshVisibility();
  }

  refreshVisibility() {
    for (const state of this.followed.values()) this.applyVisibility(state);
  }

  // True when the tab's note is one whose strip was hidden
  isHidden(view) {
    return !!view.file && this.hiddenNotes.has(view.file.path);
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
    state.parsed = parseMinimap(state.text, this.plugin.settings.minimapFigures);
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
    state.parsed.lines = minimapLinesWithFigures(state.textLines, state.parsed.embedLines, foundPaths);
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
    const hasView = viewport !== null;
    // While dragging, the frame sits where the pointer holds it (see dragGeometry)
    const dragged = state.drag && hasView ? dragGeometry(rowStart, state.drag.frameTop, state.drag.height, height) : null;
    const targetTop = rowAtLine(rowStart, viewport?.top ?? 0) * MINIMAP_ROW_PX;
    const targetHeight = minimapFrameHeight(rowStart, viewport?.top ?? 0, viewport?.bottom ?? 0, height);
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
    this.glide(state, targetTop, targetHeight, {
      /* The top also jumps during a drag; both while a new note opens, so
         it shows with its own size, not the last note's growing into it */
      jumpTop: snap || !!dragged || opening,
      jumpHeight: snap || opening,
      holdHeight: !!dragged, // under the pointer the frame keeps the size it was grabbed with
    });
    state.glideMode = mode;
    // The glide goes on from where the pointer left the frame, so a release does not move it
    if (dragged) state.shownTop = dragged.top + dragged.offset;
    const measured = minimapGeometryAt(rowStart, state.shownTop, state.frameHeight, height);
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
    const { rowStart } = state.parsed;
    const line = mode === "source" ? cm.state.doc.lineAt(cm.state.selection.main.head).number - 1 : -1;
    if (line < 0 || line >= rowStart.length - 1) {
      setStyle(cursorEl, "display", "none");
      return;
    }
    // Runs every frame of a scroll: each style written only when it changed (setStyle)
    setStyle(cursorEl, "display", "");
    setStyle(cursorEl, "top", `${rowStart[line] * MINIMAP_ROW_PX - offset}px`);
    setStyle(cursorEl, "height", `${(rowStart[line + 1] - rowStart[line]) * MINIMAP_ROW_PX}px`);
  }

  // The canvas is sized in device pixels, so it is sharp on a HiDPI screen (MDN: Window.devicePixelRatio)
  pixelRatio(state) {
    return state.win.devicePixelRatio || 1;
  }

  canvasSizeChanged(state, width, height) {
    const ratio = this.pixelRatio(state);
    return state.canvasEl.width !== Math.round(width * ratio) || state.canvasEl.height !== Math.round(height * ratio);
  }

  // Paint the strip's content from offset px down, height px tall (offset may be below 0: blank above the first row)
  paint(state, width, height, offset) {
    const { canvasEl } = state;
    const ratio = this.pixelRatio(state);
    // Setting a size clears the canvas and its transform, so only when it changed
    if (canvasEl.width !== Math.round(width * ratio)) canvasEl.width = Math.round(width * ratio);
    if (canvasEl.height !== Math.round(height * ratio)) canvasEl.height = Math.round(height * ratio);
    const context = canvasEl.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0); // draw in CSS px
    context.clearRect(0, 0, width, height);

    const colors = this.partColors(state);
    const opacity = this.plugin.settings.minimapTextOpacity / 100;
    const charPx = (width - 2 * MINIMAP_PAD_PX) / MINIMAP_WRAP_CHARS;
    const { lines, rowStart } = state.parsed;
    const bottomRow = (offset + height) / MINIMAP_ROW_PX;
    // Only the lines on the strip: from the one at its top edge to the last one starting above its bottom
    const firstLine = Math.floor(lineAtRow(rowStart, offset / MINIMAP_ROW_PX));
    for (let index = firstLine; index < lines.length && rowStart[index] < bottomRow; index++) {
      if (rowStart[index + 1] === rowStart[index]) continue; // a hidden line (applyLayout) has no rows to draw
      const top = rowStart[index] * MINIMAP_ROW_PX - offset;
      paintMinimapLine(context, lines[index], top, width, charPx, colors, opacity);
      if (lines[index].figureCount) this.paintBlocks(context, lines[index], { top, width, charPx, ratio, colors });
    }
  }

  /* Draw a line's figures: for each a flat block and, over its left side, an
     edge, on whole device px. place: the line's top, the strip's width and
     the width of a character, in CSS px, the pixel ratio and the colours
     (partColors). */
  paintBlocks(context, line, { top, width, charPx, ratio, colors }) {
    const left = MINIMAP_PAD_PX + line.indent * charPx;
    const height = MINIMAP_BLOCK_ROWS * MINIMAP_ROW_PX - MINIMAP_BLOCK_GAP_PX;
    const toDevicePx = (px) => Math.round(px * ratio) / ratio;
    const edgeOpacity = this.plugin.settings.minimapFigureOpacity / 100;
    for (const block of minimapBlockPlaces(line.figureCount, left, width - MINIMAP_PAD_PX - left)) {
      const box = [toDevicePx(block.left), toDevicePx(top), toDevicePx(block.width), toDevicePx(height)];
      context.fillStyle = colors.figureBlock;
      context.globalAlpha = edgeOpacity * MINIMAP_BLOCK_FILL_SHARE;
      context.fillRect(...box);
      // A browser that cannot read the edge's color-mix ignores this and keeps the block's colour (MDN: fillStyle)
      context.fillStyle = colors.figureEdge;
      context.globalAlpha = edgeOpacity;
      context.fillRect(box[0], box[1], toDevicePx(MINIMAP_EDGE_PX), box[3]);
    }
    context.globalAlpha = 1;
  }

  /* The colours of the canvas's parts in the tab's window, part id ->
     colour, read once per theme or settings change (MDN:
     getComputedStyle(el).getPropertyValue("--name")). A popout gets its
     styles copied in as it opens (app.js), so a read with a colour still
     missing is not kept: the next paint reads again. */
  partColors(state) {
    const cached = this.colors.get(state.win);
    if (cached) return cached;
    const style = state.win.getComputedStyle(state.stripEl);
    const readVariable = (name) => style.getPropertyValue(name).trim();
    const saved = this.plugin.settings.minimapColors;
    const parts = MINIMAP_COLOR_PARTS.filter((part) => !part.isElement);
    const colors = Object.fromEntries(parts.map((part) => [part.id, minimapCanvasColor(part, saved, readVariable)]));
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
      this.scrollToLine(state, lineUnderPointer(state.parsed.rowStart, topY, offset));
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
    const line = lineForFrameTop(state.parsed.rowStart, drag.frameTop, drag.height, state.size?.height ?? 0);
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

  /* The wheel over the strip scrolls the note, as over the note itself.
     deltaMode says the unit of deltaY: px, lines or pages (MDN:
     WheelEvent.deltaMode). Ctrl + wheel is left alone: it is the zoom
     (Interface Tweaks' zoom button, and Obsidian's own). */
  onWheel(state, event) {
    const mode = this.modeOf(state);
    if (!mode || event.ctrlKey) return;
    event.preventDefault();
    const scrollEl = this.scrollerOf(state, mode);
    const unitPx = [1, MINIMAP_WHEEL_LINE_PX, scrollEl.clientHeight][event.deltaMode] ?? 1;
    scrollEl.scrollTop += event.deltaY * unitPx * MINIMAP_WHEEL_SPEED;
  }

  /* The label beside the strip: the last heading at or above the line
     drawn under the pointer (lineUnderPointer), the line a click there
     scrolls to, so a click's target is known before the click. Hidden above the first heading. Its top is
     the pointer's height; the CSS puts it beside the strip and centres it
     on that height. */
  showLabel(state, y) {
    const { labelEl, geometry, parsed } = state;
    const line = lineUnderPointer(parsed.rowStart, y, geometry.offset);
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

