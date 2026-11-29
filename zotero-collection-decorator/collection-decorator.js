/* global Zotero, Services, ChromeUtils, Components */

/**
 * Collection Decorator
 *
 * Right-click a collection and choose a color from "Collection Color" or an
 * icon from "Collection Icon". The collection's folder icon in the left pane
 * then shows in that color, or is replaced by that icon (one of Zotero's own
 * icons, drawn in the collection's color, or an emoji).
 *
 *  - With "Color Names Too" ticked, the collection's name is colored as well.
 *    Collections with an emoji icon always have their name colored, since the
 *    emoji itself can't be.
 *  - "Custom Color…" opens the system color picker, and the collection
 *    changes color live while you pick.
 *  - "Apply to Subcollections" copies the color (or the icon) to every
 *    collection inside the selected one, at any depth.
 *  - Several selected collections are decorated together.
 *
 * Decorations are stored in a Zotero pref on this computer, keyed by library
 * ID and collection key. They don't sync, and they don't change the
 * collection itself. Entries for collections that no longer exist are dropped
 * at startup.
 *
 * The left pane is drawn by Zotero's CollectionTree, which builds each row in
 * its renderItem(). The plugin wraps that function on each window's tree, so
 * the change goes away when the plugin is disabled.
 */
CollectionDecorator = {
  id: null,
  version: null,
  rootURI: null,
  menuIDs: [],
  decorations: null,
  windowTimers: new Map(),

  PREF_DECORATIONS: "extensions.collection-decorator.decorations",
  PREF_COLOR_NAMES: "extensions.collection-decorator.colorNames",
  STYLE_ID: "collection-decorator-style",
  DEFAULT_COLOR: "#4072e5",

  COLORS: [
    { id: "red", value: "#e5484d" },
    { id: "orange", value: "#f76b15" },
    { id: "yellow", value: "#e5a800" },
    { id: "green", value: "#30a46c" },
    { id: "teal", value: "#12a594" },
    { id: "cyan", value: "#0b9ec7" },
    { id: "blue", value: "#2563eb" },
    { id: "indigo", value: "#5b5bd6" },
    { id: "purple", value: "#8e4ec6" },
    { id: "pink", value: "#d6409f" },
    { id: "brown", value: "#a0522d" },
    { id: "gray", value: "#808080" },
  ],

  // Zotero's own icons in chrome://zotero/skin/16/universal/. Each one is
  // drawn with context-fill, so it takes the collection's color.
  ICONS: [
    "book", "note", "page", "abstract", "cite", "tag", "link", "attachment",
    "globe", "location", "library", "group", "publications", "report",
    "magnifier", "pin", "tick", "info", "retracted", "edit", "feed",
    "folder-open",
  ],

  EMOJIS: [
    { id: "star", value: "⭐" },
    { id: "heart", value: "❤️" },
    { id: "fire", value: "🔥" },
    { id: "idea", value: "💡" },
    { id: "pushpin", value: "📌" },
    { id: "done", value: "✅" },
    { id: "hourglass", value: "⏳" },
    { id: "warning", value: "⚠️" },
    { id: "books", value: "📚" },
    { id: "graduation", value: "🎓" },
    { id: "experiment", value: "🧪" },
    { id: "chart", value: "📊" },
  ],

  init({ id, version, rootURI }) {
    this.id = id;
    this.version = version;
    this.rootURI = rootURI;
    this.loadDecorations();
    this.registerMenus();
    this.log(`started (v${version})`);
    this.purgeDeleted().catch(e => Zotero.logError(e));
  },

  log(msg) {
    Zotero.debug("Collection Decorator: " + msg);
  },

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  addToAllWindows() {
    for (let win of Zotero.getMainWindows()) {
      if (win.ZoteroPane) this.addToWindow(win);
    }
  },

  addToWindow(window) {
    let doc = window.document;
    window.MozXULElement.insertFTLIfNeeded("collection-decorator.ftl");
    if (!doc.getElementById(this.STYLE_ID)) {
      let link = doc.createElement("link");
      link.id = this.STYLE_ID;
      link.rel = "stylesheet";
      link.href = this.rootURI + "style.css";
      doc.documentElement.appendChild(link);
    }
    this.patchWhenReady(window);
  },

  removeFromWindow(window) {
    let timer = this.windowTimers.get(window);
    if (timer) {
      window.clearTimeout(timer);
      this.windowTimers.delete(window);
    }
    this.unpatch(window);
    window.document.getElementById(this.STYLE_ID)?.remove();
    window.document.querySelector('[href="collection-decorator.ftl"]')?.remove();
  },

  shutdown() {
    for (let win of Zotero.getMainWindows()) {
      this.removeFromWindow(win);
    }
    for (let menuID of this.menuIDs) {
      Zotero.MenuManager.unregisterMenu(menuID);
    }
    this.menuIDs = [];
  },

  // ---------------------------------------------------------------------------
  // Drawing the collection tree
  // ---------------------------------------------------------------------------

  /** The collection tree is created after the window loads, so wait for it. */
  patchWhenReady(window, attempt = 0) {
    this.windowTimers.delete(window);
    if (window.closed) return;
    let view = window.ZoteroPane?.collectionsView;
    if (view && view.tree) {
      this.patch(view);
      return;
    }
    if (attempt > 600) {
      this.log("gave up waiting for the collection tree");
      return;
    }
    this.windowTimers.set(window,
      window.setTimeout(() => this.patchWhenReady(window, attempt + 1), 200));
  },

  patch(view) {
    if (view._collectionDecoratorOriginal) return;
    let original = view.renderItem;
    view._collectionDecoratorOriginal = original;
    view.renderItem = (index, selection, oldDiv, columns) => {
      let div = original(index, selection, oldDiv, columns);
      try {
        this.decorateRow(view, index, div);
      }
      catch (e) {
        Zotero.logError(e);
      }
      return div;
    };
    // CollectionTree passes renderItem to its VirtualizedTree when it renders,
    // so render again to hand over the wrapped function, then redraw the rows.
    view.forceUpdate(() => view.tree?.invalidate());
    this.log("decorating the collection tree");
  },

  unpatch(window) {
    let view = window.ZoteroPane?.collectionsView;
    if (!view?._collectionDecoratorOriginal) return;
    view.renderItem = view._collectionDecoratorOriginal;
    delete view._collectionDecoratorOriginal;
    view.forceUpdate(() => view.tree?.invalidate());
  },

  /** Redraw the collection tree in every main window. */
  refresh() {
    for (let win of Zotero.getMainWindows()) {
      win.ZoteroPane?.collectionsView?.tree?.invalidate();
    }
  },

  /**
   * Restyle one row that CollectionTree just built. The row's div is reused
   * between renders, but CollectionTree resets its class and rebuilds its
   * contents each time, so the plugin only touches the new child elements.
   */
  decorateRow(view, index, div) {
    let treeRow = view.getRow(index);
    if (!treeRow?.isCollection()) return;
    let deco = this.getDecoration(treeRow.ref);
    if (!deco) return;

    let doc = div.ownerDocument;
    let cell = div.querySelector(".cell.primary");
    let icon = cell?.querySelector(":scope > .cell-icon");
    if (!icon) return;

    if (deco.icon || deco.emoji || deco.color) {
      let span = doc.createElement("span");
      span.className = "cell-icon collection-decorator-icon";
      if (deco.color) span.style.setProperty("--collection-decorator-color", deco.color);
      if (deco.emoji) {
        span.classList.add("collection-decorator-emoji");
        span.textContent = deco.emoji;
      }
      else {
        span.style.backgroundImage = `url("${this.iconURL(deco.icon || "folder")}")`;
      }
      icon.replaceWith(span);
    }

    let label = cell.querySelector(":scope > span.cell-text");
    if (label && deco.color && (deco.emoji || this.colorNames())) {
      label.classList.add("collection-decorator-name");
      label.style.setProperty("--collection-decorator-color", deco.color);
    }
  },

  iconURL(name) {
    return `chrome://zotero/skin/16/universal/${name}.svg`;
  },

  /** A colored circle, for the color menu. */
  swatchURL(color, outline = false) {
    let svg = outline
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="5.5" fill="none" stroke="${color}" stroke-width="1.5"/></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="6" fill="${color}"/></svg>`;
    return "data:image/svg+xml," + encodeURIComponent(svg);
  },

  /**
   * Show an image on a menu item. MenuManager's `icon` option sets a CSS
   * variable that native macOS menus ignore, so set the `image` attribute,
   * as Zotero's own colored menu items do.
   */
  setImage(context, url) {
    let elem = context.menuElem;
    if (!elem) return;
    elem.classList.add(elem.localName == "menu" ? "menu-iconic" : "menuitem-iconic");
    elem.setAttribute("image", url);
  },

  // ---------------------------------------------------------------------------
  // Stored decorations
  // ---------------------------------------------------------------------------

  loadDecorations() {
    this.decorations = {};
    let json = Zotero.Prefs.get(this.PREF_DECORATIONS, true);
    if (!json) return;
    try {
      let parsed = JSON.parse(json);
      if (parsed && typeof parsed == "object") this.decorations = parsed;
    }
    catch (e) {
      this.log("ignoring unreadable decorations pref: " + e);
    }
  },

  saveDecorations() {
    Zotero.Prefs.set(this.PREF_DECORATIONS, JSON.stringify(this.decorations), true);
  },

  keyOf(collection) {
    return `${collection.libraryID}/${collection.key}`;
  },

  /** { color?, icon?, emoji? } for the collection, or null. */
  getDecoration(collection) {
    return this.decorations[this.keyOf(collection)] || null;
  },

  /**
   * Merge changes into the collection's decoration. A value of null removes
   * that part; setting an icon removes the emoji and the other way round.
   */
  updateDecoration(collection, changes) {
    let key = this.keyOf(collection);
    let deco = { ...this.decorations[key] };
    if ("icon" in changes || "emoji" in changes) {
      delete deco.icon;
      delete deco.emoji;
    }
    for (let [name, value] of Object.entries(changes)) {
      if (value) deco[name] = value;
      else delete deco[name];
    }
    if (Object.keys(deco).length) this.decorations[key] = deco;
    else delete this.decorations[key];
  },

  colorNames() {
    return !!Zotero.Prefs.get(this.PREF_COLOR_NAMES, true);
  },

  /** Drop entries for collections that have been deleted (not just trashed). */
  async purgeDeleted() {
    await Zotero.Schema.schemaUpdatePromise;
    let removed = 0;
    for (let key of Object.keys(this.decorations)) {
      let [libraryID, collectionKey] = key.split("/");
      libraryID = parseInt(libraryID);
      if (!Zotero.Libraries.exists(libraryID)
          || !Zotero.Collections.getByLibraryAndKey(libraryID, collectionKey)) {
        delete this.decorations[key];
        removed++;
      }
    }
    if (removed) {
      this.saveDecorations();
      this.log(`removed ${removed} decoration(s) of deleted collections`);
    }
  },

  // ---------------------------------------------------------------------------
  // Menus
  // ---------------------------------------------------------------------------

  registerMenus() {
    let collectionsShowing = (event, context) => {
      context.setVisible(this.getCollections(context).length > 0);
    };

    let colorMenus = [
      {
        menuType: "menuitem",
        l10nID: "collection-decorator-color-default",
        onShowing: (event, context) => {
          this.setImage(context, this.swatchURL(this.DEFAULT_COLOR, true));
          context.setEnabled(this.getCollections(context).some(c => this.getDecoration(c)?.color));
        },
        onCommand: this.command(collections => this.apply(collections, { color: null })),
      },
      { menuType: "separator" },
      ...this.COLORS.map(color => ({
        menuType: "menuitem",
        l10nID: `collection-decorator-color-${color.id}`,
        onShowing: (event, context) => this.setImage(context, this.swatchURL(color.value)),
        onCommand: this.command(collections => this.apply(collections, { color: color.value })),
      })),
      {
        menuType: "menuitem",
        l10nID: "collection-decorator-color-custom",
        onShowing: (event, context) => {
          // Show the current color here when it isn't one of the presets
          let [first] = this.getCollections(context);
          let color = first && this.getDecoration(first)?.color;
          let custom = color && !this.COLORS.some(c => c.value == color.toLowerCase());
          this.setImage(context, this.swatchURL(custom ? color : "#888888", !custom));
        },
        onCommand: this.command((collections, window) => this.pickCustomColor(collections, window)),
      },
      { menuType: "separator" },
      {
        menuType: "menuitem",
        l10nID: "collection-decorator-color-names",
        onShowing: (event, context) => {
          let elem = context.menuElem;
          elem?.setAttribute("type", "checkbox");
          elem?.setAttribute("checked", this.colorNames() ? "true" : "false");
        },
        onCommand: () => {
          Zotero.Prefs.set(this.PREF_COLOR_NAMES, !this.colorNames(), true);
          this.refresh();
        },
      },
      {
        menuType: "menuitem",
        l10nID: "collection-decorator-color-apply-subcollections",
        onShowing: (event, context) => {
          context.setVisible(this.getCollections(context).some(c => c.hasChildCollections()));
        },
        onCommand: this.command(collections => this.applyToSubcollections(collections, ["color"])),
      },
    ];

    let iconMenus = [
      {
        menuType: "menuitem",
        l10nID: "collection-decorator-icon-default",
        onShowing: (event, context) => {
          this.setImage(context, this.iconURL("folder"));
          context.setEnabled(this.getCollections(context).some((c) => {
            let deco = this.getDecoration(c);
            return deco?.icon || deco?.emoji;
          }));
        },
        onCommand: this.command(collections => this.apply(collections, { icon: null, emoji: null })),
      },
      { menuType: "separator" },
      ...this.ICONS.map(name => ({
        menuType: "menuitem",
        l10nID: `collection-decorator-icon-${name}`,
        onShowing: (event, context) => this.setImage(context, this.iconURL(name)),
        onCommand: this.command(collections => this.apply(collections, { icon: name })),
      })),
      { menuType: "separator" },
      ...this.EMOJIS.map(emoji => ({
        menuType: "menuitem",
        l10nID: `collection-decorator-emoji-${emoji.id}`,
        onCommand: this.command(collections => this.apply(collections, { emoji: emoji.value })),
      })),
      {
        menuType: "menuitem",
        l10nID: "collection-decorator-emoji-other",
        onCommand: this.command((collections, window) => this.pickEmoji(collections, window)),
      },
      { menuType: "separator" },
      {
        menuType: "menuitem",
        l10nID: "collection-decorator-icon-apply-subcollections",
        onShowing: (event, context) => {
          context.setVisible(this.getCollections(context).some(c => c.hasChildCollections()));
        },
        onCommand: this.command(collections => this.applyToSubcollections(collections, ["icon", "emoji"])),
      },
    ];

    let menuID = Zotero.MenuManager.registerMenu({
      menuID: "collection-decorator-collection-menu",
      pluginID: this.id,
      target: "main/library/collection",
      menus: [
        {
          menuType: "submenu",
          l10nID: "collection-decorator-color-menu",
          onShowing: (event, context) => {
            this.setImage(context, this.swatchURL(this.DEFAULT_COLOR));
            collectionsShowing(event, context);
          },
          menus: colorMenus,
        },
        {
          menuType: "submenu",
          l10nID: "collection-decorator-icon-menu",
          onShowing: (event, context) => {
            this.setImage(context, this.iconURL("folder"));
            collectionsShowing(event, context);
          },
          menus: iconMenus,
        },
      ],
    });
    if (menuID) this.menuIDs.push(menuID);
  },

  /** Wrap a menu action: get the selected collections and report errors. */
  command(fn) {
    return (event, context) => {
      let window = event.target.ownerGlobal;
      let collections = this.getCollections(context);
      if (!collections.length) return;
      Promise.resolve()
        .then(() => fn(collections, window))
        .catch((e) => {
          Zotero.logError(e);
          Services.prompt.alert(window, "Collection Decorator", "Error: " + (e?.message || e));
        });
    };
  },

  /** The selected collections (not libraries, searches or other rows). */
  getCollections(context) {
    return (context.collectionTreeRows || [])
      .filter(row => row.isCollection())
      .map(row => row.ref);
  },

  apply(collections, changes, { quiet = false } = {}) {
    for (let collection of collections) this.updateDecoration(collection, changes);
    this.saveDecorations();
    this.refresh();
    if (!quiet) this.log(`set ${JSON.stringify(changes)} on ${collections.length} collection(s)`);
  },

  /**
   * Give every descendant of each collection the same values of `fields` as
   * the collection. Fields the collection doesn't have are removed from them.
   */
  applyToSubcollections(collections, fields) {
    let count = 0;
    for (let collection of collections) {
      let deco = this.getDecoration(collection) || {};
      let changes = {};
      for (let field of fields) changes[field] = deco[field] || null;
      for (let { id } of collection.getDescendents(false, "collection")) {
        let child = Zotero.Collections.get(id);
        if (!child || child.deleted) continue;
        this.updateDecoration(child, changes);
        count++;
      }
    }
    this.saveDecorations();
    this.refresh();
    this.log(`applied ${fields.join("/")} to ${count} subcollection(s)`);
  },

  /**
   * Open the system color picker. The collections change color live while
   * you pick. On macOS the picker is a floating panel: it reports the
   * starting color when it opens and every color you pick, then closes with
   * an empty color, so the last color picked is kept. Where the picker has a
   * Cancel button (Windows, Linux), cancelling closes it with the starting
   * color, which restores the previous colors. Falls back to typing a color
   * if the picker can't be opened.
   */
  pickCustomColor(collections, window) {
    let previous = collections.map(c => [c, this.getDecoration(c)?.color || null]);
    let initial = this.toHex(previous[0][1], window) || this.DEFAULT_COLOR;
    let picker;
    try {
      picker = Components.classes["@mozilla.org/colorpicker;1"]
        .createInstance(Components.interfaces.nsIColorPicker);
      picker.init(window.browsingContext, "Custom Color", initial, this.COLORS.map(c => c.value));
    }
    catch (e) {
      this.log("color picker unavailable, asking for a color instead: " + e);
      this.promptCustomColor(collections, window);
      return;
    }

    let lastColor = "";
    this.log(`color picker opened at ${initial}`);
    picker.open({
      QueryInterface: ChromeUtils.generateQI(["nsIColorPickerShownCallback"]),
      update: (color) => {
        if (!color) return;
        lastColor = color;
        this.apply(collections, { color }, { quiet: true });
      },
      done: (color) => {
        // macOS closes with an empty color: keep the last one picked
        color = color || lastColor;
        this.log(`color picker closed with ${color || "no color"}`);
        // No color, or the starting color, means the picker was cancelled
        // (or nothing was picked), so put back the previous colors
        if (!color || color.toLowerCase() == initial.toLowerCase()) {
          for (let [collection, oldColor] of previous) {
            this.updateDecoration(collection, { color: oldColor });
          }
          this.saveDecorations();
          this.refresh();
          return;
        }
        this.apply(collections, { color });
      },
    });
  },

  /** A CSS color as #rrggbb, which the color picker needs, or "" if invalid. */
  toHex(color, window) {
    if (!color || !window.CSS.supports("color", color)) return "";
    let ctx = window.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas").getContext("2d");
    ctx.fillStyle = color;
    let value = ctx.fillStyle;
    return /^#[0-9a-f]{6}$/i.test(value) ? value : "";
  },

  promptCustomColor(collections, window) {
    let current = this.getDecoration(collections[0])?.color || "";
    let input = { value: current };
    let text = "Enter a color as a hex code, such as #3a7bd5, or a CSS color name, such as teal.";
    while (Services.prompt.prompt(window, "Custom Color", text, input, null, {})) {
      let value = input.value.trim();
      if (!value) return;
      if (window.CSS.supports("color", value)) {
        this.apply(collections, { color: value });
        return;
      }
      text = `“${value}” isn't a color. Enter a hex code, such as #3a7bd5, or a CSS color name, such as teal.`;
    }
  },

  pickEmoji(collections, window) {
    let current = this.getDecoration(collections[0])?.emoji || "";
    let input = { value: current };
    let text = "Enter an emoji or a single character to use as the icon.\n"
      + (Zotero.isMac
        ? "Press Control-Command-Space to open the emoji picker."
        : Zotero.isWin ? "Press Windows key + period to open the emoji picker." : "");
    if (!Services.prompt.prompt(window, "Emoji or Character", text.trim(), input, null, {})) return;
    let emoji = this.firstGrapheme(input.value.trim());
    if (emoji) this.apply(collections, { emoji });
  },

  /** The first user-visible character, keeping multi-code-point emoji whole. */
  firstGrapheme(s) {
    if (!s) return "";
    let segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    return segmenter.segment(s)[Symbol.iterator]().next().value?.segment || "";
  },
};
