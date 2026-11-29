# Collection Decorator (Zotero 8–10 plugin)

Give collections in Zotero's left pane their own color and icon, so you can tell them apart at a glance.

## Usage

Right-click a collection, then choose:

- **Collection Color** to pick one of 12 colors, or **Custom Color…** to choose any color in your system's color picker.
  The collection's folder icon is drawn in that color, and changes live while you pick.
  On macOS, close the color panel when you're done; the last color you picked is kept.
  On Windows and Linux, **Cancel** brings back the previous color.
  **Default Color** removes it.
- **Collection Icon** to replace the folder with one of Zotero's own icons, such as a book, tag, pin or check mark, or with an emoji.
  Zotero's icons are drawn in the collection's color.
  **Other Emoji or Character…** takes any emoji or single character.
  On macOS, press Control-Command-Space in that box to open the emoji picker.
  **Default Folder** brings back the folder.

More options:

- **Color Names Too**, in the **Collection Color** menu, colors the collections' names as well as their icons.
  It applies to all collections.
  Collections with an emoji icon always have a colored name if they have a color, because the emoji itself can't be recolored.
- **Apply Color to Subcollections** and **Apply Icon to Subcollections** copy the collection's color or icon to every collection inside it, at any depth.
- With several collections selected, the color or icon is applied to all of them.

## Details

- Decorations are stored on this computer, in Zotero's settings (the pref `extensions.collection-decorator.decorations`).
  They don't sync to other computers or to zotero.org, and they don't change the collections themselves.
- Decorations stay when you rename or move a collection, or move it to the trash and restore it.
  When a collection is deleted for good, its decoration is dropped the next time Zotero starts.
- When a decorated collection is selected and the left pane has the focus, its icon and name turn white, like Zotero's own icons, so they stay readable.
- Disabling or removing the plugin brings back Zotero's normal icons right away.
