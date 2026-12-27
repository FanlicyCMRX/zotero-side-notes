import { clearAllPrefs } from "./prefs";

const env = globalThis as any;
let generation = 0;
let runtime: any;
let chromeHandle: { destruct(): void } | undefined;

function services() {
  return env.Services ??= env.ChromeUtils.importESModule("resource://gre/modules/Services.sys.mjs").Services;
}

export function install() {}
export function uninstall(_data?: unknown, reason?: number) {
  const ADDON_UNINSTALL = 6;
  if (reason !== ADDON_UNINSTALL) return;
  services();
  clearAllPrefs();
}

export async function startup({ rootURI }: { rootURI: string }) {
  const token = ++generation;
  const z = env.Zotero;
  await z.initializationPromise;
  if (generation !== token) return;
  const svc = services();
  // Flush Gecko's JAR archive cache on live XPI upgrades so updated CSS/JS load immediately without restart
  try {
    if (rootURI.startsWith("jar:") && env.Components?.interfaces?.nsIJARURI) {
      const xpiFile = svc.io
        .newURI(rootURI)
        .QueryInterface(env.Components.interfaces.nsIJARURI)
        .JARFile.QueryInterface(env.Components.interfaces.nsIFileURL).file;
      svc.obs.notifyObservers(xpiFile, "flush-cache-entry");
    }
  } catch { /* Ignore if not loaded from jar: URI */ }
  // Register chrome://zotero-side-notes/content/ so Zotero's XMLHttpRequest-based
  // PreferencePanes loader & <image> never choke on '@' inside jar:...zotero-side-notes@fanlicycmrx.github.io.xpi!
  try {
    chromeHandle?.destruct();
    chromeHandle = undefined;
    const aomStartup = env.Components?.classes?.["@mozilla.org/addons/addon-manager-startup;1"]
      ?.getService(env.Components.interfaces.amIAddonManagerStartup);
    if (aomStartup && svc?.io?.newURI) {
      const manifestURI = svc.io.newURI(rootURI + "manifest.json");
      chromeHandle = aomStartup.registerChrome(manifestURI, [
        ["content", "zotero-side-notes", "chrome/content/"],
      ]);
    }
  } catch (error) { z.logError?.(error); }
  const timers = env.ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
  env.Services = svc;
  env.setTimeout ??= timers.setTimeout;
  env.clearTimeout ??= timers.clearTimeout;
  const scope: any = { Zotero: z, Services: svc, setTimeout: env.setTimeout,
    clearTimeout: env.clearTimeout, console: env.console };
  svc.scriptloader.loadSubScript(rootURI + "chrome/content/scripts/sideNotes.js", scope);
  runtime = scope.ZoteroSideNotes ?? z.SideNotes;
  const contentBase = chromeHandle ? "chrome://zotero-side-notes/content/" : rootURI;
  try { runtime.start(contentBase); } catch (error) { shutdown(); throw error; }
}

export function shutdown() {
  generation++;
  runtime?.shutdown();
  runtime = undefined;
  try { chromeHandle?.destruct(); } catch {}
  chromeHandle = undefined;
}

export function onMainWindowLoad({ window }: { window: Window }) { runtime?.load(window); }
export function onMainWindowUnload({ window }: { window: Window }) { runtime?.unload(window); }
