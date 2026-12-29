import { CleanupManager } from "./lifecycle/cleanupManager";
import { stopManagedPix2TextServer } from "./math/pix2textServer";
import { getPref } from "./prefs";
import { createWindowController } from "./pane/windowController";
import { initPreferencesPane } from "./preferences";
import { PLUGIN_ID } from "./types";

const env = globalThis as any;
const z = env.Zotero;
const services = env.Services;
const windows = new Map<any, ReturnType<typeof createWindowController>>();
const cleanup = new CleanupManager();
let root = "";
let stopped = false;
let prefPaneId: string | null = null;

function syncPrefs() {
  if (stopped) return;
  if (getPref("formulaOcrProvider") !== "pix2text" || !getPref("formulaOcrPix2TextAutoStart")) {
    void stopManagedPix2TextServer();
  }
  for (const controller of windows.values()) {
    try { controller.syncPrefs(); } catch (error) { z.logError?.(error); }
  }
}

function unload(win: any) {
  const controller = windows.get(win);
  windows.delete(win);
  controller?.destroy();
}
function load(win: any) {
  if (stopped || !win || win.closed || windows.has(win)) return;
  try {
    const controller = createWindowController(win, root);
    windows.set(win, controller);
  } catch (error) { z.logError(error); }
}

function start(rootURI: string) {
  root = rootURI;
  const contentBase = root.startsWith("chrome://") ? root : root + "chrome/content/";
  if (z.PreferencePanes?.register) {
    void z.PreferencePanes.register({
      pluginID: PLUGIN_ID,
      id: "zotero-side-notes-prefpane",
      label: "Side Notes",
      image: contentBase + "icons/icon.svg",
      src: contentBase + "preferences.xhtml",
      stylesheets: [contentBase + "styles/preferences.css"],
    }).then((id: string) => {
      if (stopped) return z.PreferencePanes?.unregister?.(id);
      prefPaneId = id;
    }).catch((e: any) => z.logError?.(e));
  }
  const pending = new Set<any>();
  function ready(this: any) {
    pending.delete(this);
    if (this.document.documentElement.getAttribute("windowtype") === "zotero:reader"
        || this.document.getElementById("zotero-reader")) load(this);
  }
  const watcher = {
    observe(win: any, topic: string) {
      if (topic === "domwindowopened") {
        pending.add(win);
        win.addEventListener("load", ready, { once: true });
      } else if (topic === "domwindowclosed") {
        pending.delete(win);
        unload(win);
      }
    }
  };
  services.ww.registerNotification(watcher);
  cleanup.add(() => services.ww.unregisterNotification(watcher));
  cleanup.add(() => {
    for (const win of pending) win.removeEventListener("load", ready);
    pending.clear();
  });
  for (const win of z.getMainWindows()) load(win);
  const readers = services.wm.getEnumerator("zotero:reader");
  while (readers.hasMoreElements()) load(readers.getNext());
}

function shutdown() {
  stopped = true;
  if (prefPaneId) {
    try { z.PreferencePanes?.unregister?.(prefPaneId); } catch (e) { z.logError?.(e); }
    prefPaneId = null;
  }
  for (const controller of windows.values()) {
    try { controller.saveSync(); } catch (error) { z.logError(error); }
  }
  for (const win of windows.keys()) unload(win);
  void stopManagedPix2TextServer();
  cleanup.runAll();
  delete z.SideNotes;
  delete env.ZoteroSideNotes;
}

z.SideNotes = env.ZoteroSideNotes = {
  start,
  load,
  unload,
  shutdown,
  syncPrefs,
  initPrefsPane: initPreferencesPane,
};
