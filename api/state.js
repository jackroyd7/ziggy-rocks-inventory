import { protect, json, publicUser } from "../lib/auth.js";
import { list, get, ensureSeeded } from "../lib/store.js";
import { guestyCalendar } from "../lib/ical.js";

export const GET = protect(async (request, me) => {
  await ensureSeeded();
  const owner = me.role === "owner";
  const [inventory, cleans, issues, template, people, mylist, stays, calendar] = await Promise.all([
    list("inventory"), list("cleans"), list("issues"), get("config", "template"), list("users"), owner ? list("mylist") : [],
    list("stays"), guestyCalendar().catch(() => ({ configured: !!process.env.GUESTY_ICAL_URL, events: [], error: "Couldn't load the Guesty calendar." })),
  ]);
  return json({
    me: publicUser(me),
    // Everyone ever added, so older records keep their names after someone is removed.
    people: people.map(u => ({ id: u.id, name: u.name, role: u.role, removed: !!u.removed })),
    inventory, cleans,
    issues: issues.filter(i => !i.private || i.createdBy === me.id),
    checklists: template?.checklists || [],
    mylist,
    stays,       // added by hand in the app
    calendar,    // from the Guesty calendar link, if one is set
  });
});
