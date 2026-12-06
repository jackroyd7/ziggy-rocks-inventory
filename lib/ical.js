// Reads an iCal (.ics) calendar link, such as Guesty's calendar export, into simple stays:
// { id, start: "YYYY-MM-DD" (arrival), end: "YYYY-MM-DD" (departure), type, title, notes, source: "guesty" }.
// The link is fetched at most once an hour and the result kept in the database, so the app stays quick,
// works if Guesty is briefly unreachable, and shows the last copy offline.
import { get, set } from "./store.js";

const TTL = 60 * 60 * 1000; // one hour

function unfold(text) { return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, ""); }
const unescape = v => v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();

// "20261212" or "20261212T150000Z" -> "2026-12-12" (UK date)
function toDate(value) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/.exec(value || "");
  if (!m) return null;
  if (m[7]) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function classify(summary, description) {
  const s = `${summary} ${description}`.toLowerCase();
  if (/\bowner/.test(s)) return "owner";
  if (/block|not available|unavailable|closed|maintenance/.test(s)) return "block";
  return "guest";
}

export function parseIcs(text) {
  const events = [];
  let cur = null;
  for (const line of unfold(String(text)).split("\n")) {
    if (line === "BEGIN:VEVENT") { cur = {}; continue; }
    if (line === "END:VEVENT") {
      if (cur && cur.start) {
        const end = cur.end && cur.end > cur.start ? cur.end : nextDay(cur.start);
        if (!/^cancel/i.test(cur.status || "")) events.push({
          id: "ics-" + (cur.uid || `${cur.start}-${end}`).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60),
          start: cur.start, end, type: classify(cur.summary || "", cur.description || ""),
          title: cur.summary || "", notes: cur.description || "", source: "guesty",
        });
      }
      cur = null; continue;
    }
    if (!cur) continue;
    const i = line.indexOf(":"); if (i < 0) continue;
    const name = line.slice(0, i).split(";")[0].toUpperCase(), value = line.slice(i + 1);
    if (name === "DTSTART") cur.start = toDate(value);
    else if (name === "DTEND") cur.end = toDate(value);
    else if (name === "SUMMARY") cur.summary = unescape(value).slice(0, 200);
    else if (name === "DESCRIPTION") cur.notes = cur.description = unescape(value).slice(0, 1000);
    else if (name === "UID") cur.uid = value.trim();
    else if (name === "STATUS") cur.status = value.trim();
  }
  return events.sort((a, b) => a.start.localeCompare(b.start));
}
function nextDay(d) { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); }

export async function guestyCalendar({ force = false } = {}) {
  const url = process.env.GUESTY_ICAL_URL;
  if (!url) return { configured: false, events: [] };
  const cached = await get("config", "ical");
  const fresh = cached && cached.url === url && Date.now() - (cached.fetchedAt || 0) < TTL;
  if (fresh && !force) return { configured: true, events: cached.events, fetchedAt: cached.fetchedAt };
  try {
    const res = await fetch(url, { headers: { accept: "text/calendar, */*" }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Guesty answered ${res.status}`);
    const text = await res.text();
    if (!text.includes("BEGIN:VCALENDAR")) throw new Error("That link didn't return a calendar");
    const events = parseIcs(text);
    await set("config", "ical", { url, events, fetchedAt: Date.now() });
    return { configured: true, events, fetchedAt: Date.now() };
  } catch (e) {
    console.error("Guesty calendar:", e.message);
    // Keep showing the last copy we had.
    return { configured: true, events: cached?.url === url ? cached.events : [], fetchedAt: cached?.url === url ? cached.fetchedAt : null, error: "Couldn't reach the Guesty calendar just now. Showing the last copy." };
  }
}
