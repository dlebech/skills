// Proof screenshots in Harbormaster: thumbnails in a task's Proof row, the viewer overlay a
// click on one opens, and the copies they need (media.js says why a file is copied first).
// Copies are made lazily, once per file, never during a render: a render only registers the
// files it wants, and main.js's render starts the copies, which redraw the view when done.

import { div, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { exec, writeTextFile, appHome, openOverlay, closeOverlay } from "herdr";
import { makeCopier, isImage, isVideo, mediaPath } from "./media.js";
import { openUrl } from "./live.js";
import { setNote } from "./note.js";
import { startOnce, LIMITS } from "./inflight.js";

const copier = () => makeCopier({ exec, writeTextFile, home: appHome() });
const RECHECK = 60000; // a shown file is looked at again after this long, in case it changed
const RECHECK_BAD = 300000; // one that failed or was too large, less often: each look can be an ssh stat

const keyOf = (run, rel) => `${run.machine ?? ""}|${run.dir}|${rel}`;

// An overlay copy's keyboard and scroll position (the viewer's and the gallery's), made once in main.js init.
// Overlay copies share this module, so the newest viewer's focus handle is kept here for the gallery.
let viewerKeys = null;
export function initOverlayKeys(view, cx, role) {
  view.keys = cx.focus_handle();
  view.keys.focus();
  view.scroll = ScrollHandle.new();
  if (role === "viewer") viewerKeys = view.keys;
  // Herdr closes the top overlay on Esc itself and gives the keyboard to nobody, and the gallery's
  // last redraw comes while the closing viewer still has it: so the gallery looks again, a few times a second.
  // The timer is owned by this view (TaskOptions.owner defaults to the view being set up in init), so it
  // stops when the gallery closes (seen in the sandbox: its ticks end with the overlay).
  if (role === "gallery") cx.timer.every(250, () => refocusAfterViewer(view));
}

// A gallery whose viewer closed would stop hearing ← →: it takes the keyboard back when neither it
// nor a viewer has it.
export function refocusAfterViewer(view) {
  if (!view.keys || view.keys.is_focused() || viewerHasKeys()) return;
  view.keys.focus();
}

// A closed viewer's handle throws when asked: that viewer is gone.
function viewerHasKeys() {
  try { return Boolean(viewerKeys?.is_focused()); } catch { viewerKeys = null; return false; }
}

// Notes that a shown file is wanted; nothing is copied until startCopies.
export function want(view, run, rel) {
  view.media ??= new Map();
  view.wanted ??= [];
  const k = keyOf(run, rel);
  const have = view.media.get(k);
  const bad = have?.state === "error" || have?.state === "large";
  // A copy still loading is not asked for again until the copy limit (a copy that never answers: one retry per limit).
  if (have && (have.state === "loading" ? Date.now() - have.at < LIMITS.copy : Date.now() - have.at < (bad ? RECHECK_BAD : RECHECK))) return have;
  // A copy that was ready, failed or was too large keeps showing while it is looked at again.
  const next = have && have.state !== "loading" ? { ...have, at: Date.now() } : { state: "loading", at: Date.now() };
  view.media.set(k, next);
  view.wanted.push({ run: { dir: run.dir, machine: run.machine ?? null }, rel, k });
  return next;
}

// Starts the copies the last render asked for. Called with the render's own cx.
export function startCopies(view, cx) {
  const list = view.wanted ?? [];
  view.wanted = [];
  for (const w of list) {
    startOnce(view, "copy", (b) => cx.spawn(b), async (cx) => {
      let res;
      try { res = { ...(await copier()(w.run, w.rel)), at: Date.now() }; }
      catch (e) { res = { state: "error", error: e?.message ?? String(e), at: Date.now() }; }
      const was = view.media.get(w.k);
      view.media.set(w.k, res);
      if (was?.state !== res.state || was?.path !== res.path) cx.notify();
    }, { key: w.k });
  }
}

// Deletes a run's copies; the run is going.
export const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
export const NOTE = { loading: "Copying…", error: "Could not copy" };

// One small thumbnail: an image (once copied) or a video mark. Click opens the viewer or the player.
function thumb(view, t, run, id, rel, open) {
  const box = div().id(id).flex_none().w(34).h(22).rounded(4).overflow_hidden().bg(t.raised).cursor_pointer()
    .flex().items_center().justify_center().text_size(10).text_color(t.dim)
    .hover((s) => s.opacity(0.85)).on_click((_e, cx) => { cx.stop_propagation(); open(cx); });
  if (isVideo(rel)) return box.tooltip(`Play ${rel}`).child("▶");
  const m = want(view, run, rel);
  if (m.state === "ready") return box.tooltip(rel).child(image(m.path).size_full());
  if (m.state === "large") return box.tooltip(`${rel}: too large to preview (${mb(m.size)})`).child("big");
  return box.tooltip(m.state === "error" ? `${NOTE.error}: ${m.error}` : NOTE.loading).child(m.state === "error" ? "!" : "…");
}

// A task's thumbnails: the first three of its images and videos, then "+n". `run` is the run
// ({dir, machine, key, branch}); `files` the names from proof.md. `all`, when given, is the run's
// whole media list (gallery.js mediaItems): an image opens the viewer on it, so ‹ › walk every
// claim's shots; without it, only this task's images.
export function thumbs(view, t, run, taskId, files, all = null) {
  const media = files.filter((f) => isImage(f) || isVideo(f));
  const images = media.filter(isImage);
  const row = h_flex().id(`pf-thumbs-${run.key}-${taskId}`).flex_none().gap(4).items_center();
  media.slice(0, 3).forEach((rel, i) => {
    const open = !isImage(rel) ? (cx) => playVideo(view, run, rel, cx)
      : all ? () => openViewer(run, all, itemIndex(all, taskId, rel)) : () => openViewer(run, images, images.indexOf(rel));
    row.child(thumb(view, t, run, `pf-th-${run.key}-${taskId}-${i}`, rel, open));
  });
  if (media.length > 3) row.child(div().text_size(10).text_color(t.dim).child(`+${media.length - 3}`));
  return row;
}

// Where a claim's file sits in a media list: its own entry, else the file under any claim, else the start.
export function itemIndex(items, claimId, rel) {
  const own = items.findIndex((x) => x.rel === rel && x.claimId === claimId);
  return Math.max(own >= 0 ? own : items.findIndex((x) => x.rel === rel), 0);
}

// The viewer's list: `items` ({rel, claimId, claimName, status, caption}), or an old run's plain file names.
export const viewerItems = (p) => (p.items ?? p.files ?? []).map((x) => (typeof x === "string" ? { rel: x } : x));

// The viewer is its own overlay copy of the mod (role "viewer"); it copies and shows the files itself.
// It takes most of the window (a share, not pixels), since proof screenshots are often full screens.
// `files`: plain names, or media items (one claim's shot each, with its caption).
export function openViewer(run, files, index) {
  const list = files.length && typeof files[0] === "object" ? { items: files } : { files };
  openOverlay({
    mod: "harbormaster", kind: "dialog", width: 0.94, height: 0.94,
    props: { role: "viewer", dir: run.dir, machine: run.machine ?? null, ...list, index, title: run.branch ?? "" },
  });
}

// A video opens in the system player. On this machine, the file itself; on another it is
// copied first (up to the same size cap as images) and the copy opens.
export function playVideo(view, run, rel, cx) {
  if (!run.machine) {
    try { openUrl(mediaPath(run.dir, rel)); } catch (e) { view.actionError = e.message; cx.notify(); }
    return;
  }
  setNote(view, `Copying ${rel.split("/").pop()}…`);
  view.actionError = null;
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      const m = await copier()({ dir: run.dir, machine: run.machine }, rel);
      if (m.state === "large") view.actionError = `${rel.split("/").pop()} is too large to copy from ${run.machine} (${mb(m.size)}); open it there`;
      else openUrl(m.abs);
    } catch (e) { view.actionError = `${rel.split("/").pop()}: ${e?.message ?? e}`; }
    view.actionNote = null;
    cx.notify();
  });
}

// Opens a shown image in the system's image app, at full size: on this machine the file itself,
// on another the copy the viewer already made.
function openFull(run, rel, m) {
  try { openUrl(run.machine ? m.abs : mediaPath(run.dir, rel)); } catch (e) { console.log(`harbormaster: ${e.message}`); }
}

// The viewer overlay's view: the image scaled to fit, its name, open in the image app, and previous/next.
// A click on the image opens it in the image app too. With claims, a caption block above it: the
// claim (ID, words, status) and the shot's caption. ← → move too, once the overlay has the keyboard.
export function viewer(view, t, p) {
  const items = viewerItems(p);
  const n = items.length;
  const i = Math.min(Math.max(view.viewIndex ?? p.index ?? 0, 0), Math.max(n - 1, 0));
  const run = { dir: p.dir, machine: p.machine ?? null };
  const item = items[i];
  const rel = item?.rel;
  const name = rel ? rel.split("/").pop() : "";
  const m = rel ? want(view, run, rel) : null;
  for (const j of [i - 1, i + 1]) if (items[j]) want(view, run, items[j].rel);
  const goTo = (to, cx) => { view.viewIndex = to; cx.notify(); };
  const go = (to) => (_e, cx) => goTo(to, cx);
  const btn = (id, label, onClick, tip) => div().id(id).flex_none().w(26).h(24).rounded(5).flex().items_center().justify_center()
    .bg(t.raised).text_color(onClick ? t.muted : t.dim).opacity(onClick ? 1 : 0.45).text_size(14)
    .when(Boolean(onClick), (el) => el.cursor_pointer().tooltip(tip).hover((s) => s.text_color(t.foreground)).on_click(onClick)).child(label);
  const body = !m ? "No image" : m.state === "ready" ? null
    : m.state === "large" ? `Too large to preview (${mb(m.size)}). Open it from ${p.machine ? `${p.machine}` : "the run folder"}.`
    : m.state === "error" ? `${NOTE.error}: ${m.error}` : NOTE.loading;
  const counter = p.title ? `${p.title} · ${i + 1}/${n}` : `${i + 1}/${n}`;
  const head = item?.claimId
    ? v_flex().flex_1().min_w(0).gap(2)
      .child(div().truncate().font_semibold().text_color(t.foreground).child([item.claimId, item.claimName, item.status].filter(Boolean).join(" · ")))
      .child(div().truncate().text_color(t.muted).child(item.caption || name))
    : div().flex_1().min_w(0).truncate().font_semibold().text_color(t.foreground).child(name);
  const keys = (e, cx) => {
    if (e.key === "left" && i > 0) goTo(i - 1, cx);
    else if (e.key === "right" && i < n - 1) goTo(i + 1, cx);
    else if (e.key === "escape") closeOverlay(p.overlay);
    else return;
    cx.stop_propagation();
  };
  return v_flex().id("viewer").size_full().bg(t.surface).text_size(12)
    .when(Boolean(view.keys), (el) => el.track_focus(view.keys).on_key_down(keys))
    .child(h_flex().gap(8).px(12).py(6).min_h(40).flex_none().items_center()
      .child(head)
      .child(div().id("v-count").flex_none().text_color(t.dim).tooltip(rel ?? "").child(counter))
      .child(btn("v-open", "↗", m?.state === "ready" ? () => openFull(run, rel, m) : null, "Open full size in the image app"))
      .child(btn("v-prev", "‹", i > 0 ? go(i - 1) : null, "Previous (←)"))
      .child(btn("v-next", "›", i < n - 1 ? go(i + 1) : null, "Next (→)"))
      .child(btn("v-close", "✕", () => closeOverlay(p.overlay), "Close (Esc)")))
    .child(div().flex_1().min_h(0).p(12).flex().items_center().justify_center().text_color(t.dim)
      .child(body ?? div().id("v-image").size_full().cursor_pointer().tooltip("Open full size in the image app")
        .on_click(() => openFull(run, rel, m)).child(image(m.path).size_full())));
}
