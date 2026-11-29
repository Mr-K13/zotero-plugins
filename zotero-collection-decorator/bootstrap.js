/* global Services, Zotero */
var CollectionDecorator;

function install() {}

async function startup({ id, version, rootURI }) {
  Services.scriptloader.loadSubScript(rootURI + "collection-decorator.js");
  CollectionDecorator.init({ id, version, rootURI });
  CollectionDecorator.addToAllWindows();
}

function onMainWindowLoad({ window }) {
  CollectionDecorator.addToWindow(window);
}

function onMainWindowUnload({ window }) {
  CollectionDecorator?.removeFromWindow(window);
}

function shutdown() {
  CollectionDecorator?.shutdown();
  CollectionDecorator = undefined;
}

function uninstall() {}
