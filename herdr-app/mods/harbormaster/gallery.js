// The claims gallery: every claim of a run in one overlay (role "gallery"), each as a block with
// its header, its shots and clips at a readable size with their captions, its docs and its tests.
// It is opened by "View all" on the run pane's Claims line and gets a snapshot of the claims as
// props, as the viewer does; a shot opens the viewer, whose ‹ › walk every claim's shots in this order.

import { div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { openOverlay, closeOverlay } from "herdr";
import { claimPill, worthALook } from "./claims.js";
import { isImage, isVideo } from "./media.js";
import { want, mb, NOTE, openViewer, playVideo, itemIndex } from "./viewer.js";
import { pill, PILL_COLOR } from "./cardparts.js";
import { TYPE, plural } from "./ui.js";

// Why a claim is not proven, in one line: an outdated claim's reason, a section Harbormaster
// can't read, the result's own words, else what would prove it.
export function whyNot(k) {
  if (k.outdated) return k.outdated.why || null;
  if (k.state === "proven" || k.state === "accepted") return null;
  return k.problem || k.why || (k.needs ? `needs ${k.needs}` : null);
}

// A claim row (claims.js claimRows) as the plain data the gallery's props carry.
export const galleryRow = (k, finished = false) => ({
  id: k.id, name: k.name, kind: k.kind ?? null, state: k.state, pill: claimPill(k, finished), why: whyNot(k),
  files: k.files ?? [], captions: k.captions ?? {}, docs: k.docs ?? [], tests: k.tests ?? [],
  outdated: Boolean(k.outdated), worth: worthALook(k),
});

// The gallery's order: claims worth a look first, then the rest (proven, accepted, pending), each
// in plan order; outdated ones apart, for the end.
export function galleryOrder(rows) {
  const live = rows.filter((r) => !r.outdated);
  return { shown: [...live.filter((r) => r.worth), ...live.filter((r) => !r.worth)], outdated: rows.filter((r) => r.outdated) };
}

// Every shot of the run in gallery order, outdated claims last: what the viewer's ‹ › walk.
// `rows` are gallery rows; a caption is the shot's own, else empty (the viewer shows the file name).
export function mediaOf(rows) {
  const { shown, outdated } = galleryOrder(rows);
  return [...shown, ...outdated].flatMap((r) => r.files.filter(isImage).map((rel) => ({
    rel, claimId: r.id, claimName: r.name, status: r.pill?.text ?? r.state, caption: r.captions?.[rel] ?? "",
  })));
}

// The same list straight from claim rows (the run pane's thumbnails).
export const mediaItems = (rows, finished = false) => mediaOf(rows.map((k) => galleryRow(k, finished)));

// Opens the gallery for a run: `rows` its claim rows, `parts` its verdict line ({text, color, bold}).
export function openGallery(r, rows, parts, finished, title) {
  openOverlay({
    mod: "harbormaster", kind: "dialog", width: 0.9, height: 0.9,
    props: {
      role: "gallery", dir: r.dir, machine: r.machine ?? null, key: r.key, branch: r.branch ?? "", title,
      verdict: parts.map((x) => ({ text: x.text, color: x.color ?? null, bold: Boolean(x.bold) })),
      rows: rows.map((k) => galleryRow(k, finished)),
    },
  });
}

const W = 220, H = 138; // a shot's thumbnail: big enough to read a pane, four or five to a row

// One shot or clip with its caption under it. A shot opens the viewer, a clip the system player.
function shot(view, t, run, id, rel, caption, open) {
  const box = div().id(id).flex_none().w(W).h(H).rounded(6).overflow_hidden().bg(t.raised).cursor_pointer()
    .flex().items_center().justify_center().text_color(t.dim)
    .hover((s) => s.opacity(0.85)).on_click((_e, cx) => { cx.stop_propagation(); open(cx); });
  let inner;
  if (isVideo(rel)) inner = box.tooltip(`Play ${rel}`).text_size(28).child("▶");
  else {
    const m = want(view, run, rel);
    inner = m.state === "ready" ? box.tooltip(rel).child(image(m.path).size_full())
      : m.state === "large" ? box.tooltip(rel).text_size(TYPE.meta).child(`Too large to preview (${mb(m.size)})`)
      : box.tooltip(m.state === "error" ? `${NOTE.error}: ${m.error}` : NOTE.loading).text_size(TYPE.meta).child(m.state === "error" ? NOTE.error : NOTE.loading);
  }
  return v_flex().flex_none().w(W).gap(4).child(inner)
    .child(div().w(W).text_size(TYPE.meta).text_color(caption ? t.muted : t.dim).child(caption || rel.split("/").pop()));
}

// One claim's block: header, why not, its shots and clips, docs, tests.
function block(view, t, run, items, r, at, on) {
  const media = r.files.filter((f) => isImage(f) || isVideo(f));
  const head = h_flex().gap(8).items_center()
    .child(div().flex_none().w(26).text_size(TYPE.meta).font_semibold().text_color(t.dim).child(r.id))
    .child(div().flex_1().min_w(0).text_size(TYPE.strong).text_color(t.foreground).child(r.name))
    .when(Boolean(r.kind), (e) => e.child(div().flex_none().px(5).rounded(4).border_1().border_color(t.border ?? t.raised)
      .text_size(10).text_color(t.muted).child(r.kind)))
    .child(pill(t, r.pill.text, PILL_COLOR[r.pill.tone]?.(t) ?? t.dim));
  return v_flex().id(`g-${r.id}`).gap(8).p(12).rounded(8).bg(t.raised + "88").border_1().border_color(on ? t.accent ?? t.foreground : t.raised + "00")
    .when(r.outdated, (e) => e.opacity(0.55))
    .on_click((_e, cx) => { view.galleryAt = at; view.keys?.focus(); cx.notify(); })
    .child(head)
    .when(Boolean(r.why), (e) => e.child(div().pl(34).text_size(TYPE.meta).text_color(t.dim).child(r.why)))
    .when(media.length > 0, (e) => e.child(h_flex().pl(34).flex_wrap().gap(12).items_start().children(media.map((rel, i) => {
      const open = isImage(rel) ? () => openViewer(run, items, itemIndex(items, r.id, rel)) : (cx) => playVideo(view, run, rel, cx);
      return shot(view, t, run, `g-${r.id}-${i}`, rel, r.captions[rel] ?? "", open);
    }))))
    .when(r.docs.length > 0, (e) => e.child(v_flex().pl(34).gap(2).text_size(TYPE.meta).children(r.docs.map((d) =>
      h_flex().gap(6).child(div().flex_none().text_color(t.dim).child("Doc")).child(div().flex_none().text_color(t.foreground).child(d.ref))
        .when(Boolean(d.caption), (x) => x.child(div().min_w(0).truncate().text_color(t.muted).child(`— ${d.caption}`)))))))
    .when(r.tests.length > 0, (e) => e.child(h_flex().pl(34).flex_wrap().gap_x(12).gap_y(2).text_size(TYPE.meta).children(r.tests.map((x) =>
      div().text_color(x.ok ? t.muted : t.blocked).child(`${x.ok ? "✓" : "✗"} ${x.name}`)))));
}


// The overlay's view. ← → move the highlighted claim, Enter opens its first shot, Esc closes.
export function gallery(view, t, p) {
  const rows = p.rows ?? [];
  const run = { dir: p.dir, machine: p.machine ?? null, key: p.key, branch: p.branch };
  const { shown, outdated } = galleryOrder(rows);
  const open = Boolean(view.galleryOutdated);
  const nav = open ? [...shown, ...outdated] : shown;
  const items = mediaOf(rows);
  const at = Math.min(Math.max(view.galleryAt ?? 0, 0), Math.max(nav.length - 1, 0));
  // The scroll area's children: the shown blocks, the outdated header, then the outdated blocks.
  const childOf = (i) => (i < shown.length ? i : i + 1);
  const move = (to, cx) => { view.galleryAt = to; view.scroll?.scroll_to_item(childOf(to)); cx.notify(); };
  const keys = (e, cx) => {
    if (e.key === "left" && at > 0) move(at - 1, cx);
    else if (e.key === "right" && at < nav.length - 1) move(at + 1, cx);
    else if (e.key === "enter") {
      const first = nav[at]?.files.find(isImage);
      if (first) openViewer(run, items, itemIndex(items, nav[at].id, first));
    } else if (e.key === "escape") closeOverlay(p.overlay);
    else return;
    cx.stop_propagation();
  };
  const verdict = h_flex().flex_wrap().gap_x(6).text_size(TYPE.meta).children((p.verdict ?? []).flatMap((x, i) => [
    i > 0 ? div().text_color(t.dim).child("·") : null,
    div().text_color(x.color ?? t.dim).when(x.bold, (e) => e.font_semibold()).child(x.text),
  ].filter(Boolean)));
  const list = v_flex().id("g-list").flex_1().min_h(0).gap(10).px(16).pb(16).overflow_y_scrollbar()
    .when(Boolean(view.scroll), (e) => e.track_scroll(view.scroll))
    .children(shown.map((r, i) => block(view, t, run, items, r, i, i === at)));
  if (outdated.length) {
    list.child(h_flex().id("g-outdated").gap(6).items_center().py(4).cursor_pointer().text_size(TYPE.meta).text_color(t.dim)
      .hover((s) => s.text_color(t.muted)).tooltip(open ? "Hide the outdated claims" : "Show the outdated claims")
      .on_click((_e, cx) => { view.galleryOutdated = !open; cx.notify(); })
      .child(`${open ? "▾" : "▸"} ${plural(outdated.length, "outdated claim")}`));
    if (open) outdated.forEach((r, j) => list.child(block(view, t, run, items, r, shown.length + j, shown.length + j === at)));
  }
  return v_flex().id("gallery").size_full().bg(t.surface).text_size(12)
    .when(Boolean(view.keys), (el) => el.track_focus(view.keys).on_key_down(keys))
    .child(h_flex().gap(8).px(16).pt(12).pb(4).flex_none().items_center()
      .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(TYPE.title).text_color(t.foreground).tooltip(p.branch ?? "").child(p.title || p.branch || "Claims"))
      .child(div().flex_none().text_size(TYPE.meta).text_color(t.dim).child("← → claims · Enter: its first shot · Esc"))
      .child(div().id("g-close").flex_none().w(26).h(24).rounded(5).flex().items_center().justify_center().bg(t.raised).text_color(t.muted)
        .cursor_pointer().tooltip("Close (Esc)").hover((s) => s.text_color(t.foreground)).on_click(() => closeOverlay(p.overlay)).child("✕")))
    .child(div().px(16).pb(10).flex_none().child(verdict))
    .when(Boolean(view.actionError), (e) => e.child(div().px(16).pb(8).text_size(TYPE.meta).text_color(t.blocked).child(view.actionError)))
    .child(list);
}
