// Two pages of one origin share one store (Studio issue 611): each change is written on top of the stored value, and
// only the shared fields reach the other page.
import { expect, it } from "vitest";
import { loadPrefs, Preferences, type Prefs } from "../src/prefs";
import { markUnread } from "../src/sidebar-unread";

const DESIGNS = [{ name: "console", themes: [{ name: "console" }, { name: "light" }] }];
const END = { node_id: "end-1", ended_at: "2026-12-24T00:00:00Z" };

function origin(initial: Partial<Prefs> | null = null) {
  const state = { saved: initial && JSON.stringify(initial), readable: true, writable: true };
  const pages: Preferences[] = [];
  const store = {
    read: () => { if (!state.readable) throw new Error("storage is blocked"); return state.saved; },
    write(value: string) { if (!state.writable) throw new Error("quota"); state.saved = value; },
  };
  const open = () => {
    const page = new Preferences({
      read: store.read,
      // The browser delivers a storage event to every other page of the origin.
      write(value) { store.write(value); for (const other of pages) if (other !== page) other.received(); },
    }, DESIGNS);
    pages.push(page);
    return page;
  };
  return { state, open, stored: () => loadPrefs(store, DESIGNS) };
}

const closeBand = (band: string) => (prefs: Prefs) => ({ sidebarClosedBands: [...(prefs.sidebarClosedBands ?? []), band] });

it("stores one page's unread mark and another page's width; the mark reaches the other page, the width does not", () => {
  const o = origin();
  const a = o.open(), b = o.open();
  a.unreadMarks(() => true).update(marks => markUnread(marks, "lead", END, true));
  b.update(() => ({ sidebarWidth: 300 }));
  expect(o.stored().sidebarUnread).toEqual([{ thread: "lead", node: "end-1", manual: true }]);
  expect(o.stored().sidebarWidth).toBe(300);
  expect(b.value.value.sidebarUnread).toEqual([{ thread: "lead", node: "end-1", manual: true }]);
  expect(a.value.value.sidebarWidth).toBeUndefined();
});

it("stores the bands two pages closed; each page shows only the band its person closed", () => {
  const o = origin();
  const a = o.open(), b = o.open();
  a.update(closeBand("all"));
  b.update(closeBand("pins"));
  expect(o.stored().sidebarClosedBands).toEqual(["archive", "all", "pins"]);
  expect(a.value.value.sidebarClosedBands).toEqual(["archive", "all"]);
  expect(b.value.value.sidebarClosedBands).toEqual(["archive", "pins"]);
});

it("keeps the band one page closed when the other page changes a width, and does not close it there", () => {
  const o = origin();
  const a = o.open(), b = o.open();
  a.update(closeBand("all"));
  const shown = b.value.value;
  b.update(() => ({ rightPanelWidth: 400 }));
  expect(o.stored()).toMatchObject({ sidebarClosedBands: ["archive", "all"], rightPanelWidth: 400 });
  expect(b.value.value).toEqual({ ...shown, rightPanelWidth: 400 });
});

it("keeps the stored value when a write fails; the choice lasts for the page and the next change is written alone", () => {
  const o = origin({ theme: "light" });
  const a = o.open();
  o.state.writable = false;
  a.update(() => ({ lang: "ja" }));
  expect(a.value.value.lang).toBe("ja");
  expect(o.stored()).toMatchObject({ theme: "light", lang: "en" });
  o.state.writable = true;
  a.update(() => ({ sidebarWidth: 300 }));
  expect(o.stored()).toMatchObject({ theme: "light", lang: "en", sidebarWidth: 300 });
  expect(a.value.value).toMatchObject({ theme: "light", lang: "ja", sidebarWidth: 300 });
});

it("never replaces a store it cannot read with a default", () => {
  const o = origin({ theme: "light", sidebarClosedBands: ["all"] });
  o.state.readable = false;
  const a = o.open();
  expect(a.value.value.theme).toBe("console");
  a.update(() => ({ sidebarWidth: 300 }));
  a.update(closeBand("pins"));
  expect(a.value.value).toMatchObject({ sidebarWidth: 300, sidebarClosedBands: ["archive", "pins"] });
  expect(o.state.saved).toBe(JSON.stringify({ theme: "light", sidebarClosedBands: ["all"] }));
});
