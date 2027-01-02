// Is there a newer version of the app? Asked when it opens and then a few times a day, unless that's turned off.
import { S, setPrefs } from "./store.js";
export const VERSION = __APP_VERSION__;
export const DOWNLOADS = "https://github.com/vipul080/open-model-chat/releases/latest";
const parts = (v) => v.split(".").map(Number);
export const newer = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

let asked = 0;
export async function lookForNews() {
  if (!S.info.app || S.prefs.news === false || Date.now() - asked < 6 * 3600e3) return;
  asked = Date.now();
  try {
    const { version } = await (await fetch("/api/update")).json();
    if (version && version !== S.prefs.newest) setPrefs({ newest: version });
  } catch { asked = 0; }
}
export const news = () => (S.info.app && S.prefs.news !== false && S.prefs.newest && newer(S.prefs.newest, VERSION) && S.prefs.skipped !== S.prefs.newest ? S.prefs.newest : "");
