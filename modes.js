/**
 * modes.js
 * Pure ES module port of Menu, selection modes (Dwell, Hybrid/Gaze+Blink, Scan, Mouse),
 * Trial (accuracy/rest test), and browser profile persistence from FINAL.py.
 */
import { KBD_N, KBD_RECTS, FINE_RECTS, SLOT_RECTS, REST } from "./vision-math.js";

export const ALERTS = {
  HELP: "I need help now",
  BREATHING: "I am having trouble breathing",
};

export const CONFIRM_FACTOR = 1.4;
export const GRACE = 0.35;
export const INVALID_GRACE = 0.65;
export const CHOOSE_T = 0.14;
export const CHOOSE_T_KBD = 0.18;
export const HOVER_MIN = 0.08;
export const REST_REARM = 0.25;
export const LATCH_BACK_SCAN = 0.20;
export const LATCH_BACK_GAZE = 0.28;

export function judgeRelease(inp, minDeliberate = 0.35, maxDeliberate = 2.80) {
  if (inp.locked) return { verdict: "ignored", feedback: "" };
  if (inp.dur < minDeliberate) {
    return {
      verdict: "reject_short",
      feedback: inp.dur > 0.16 ? `Quick blink (${inp.dur.toFixed(2)}s): hold ~${minDeliberate.toFixed(2)}s` : "",
    };
  }
  if (!inp.clean) {
    return { verdict: "reject_unsteady", feedback: "Lid fluttered: try a steady blink" };
  }
  if (inp.dur > maxDeliberate) {
    return { verdict: "reject_long", feedback: `Held too long (${inp.dur.toFixed(1)}s)` };
  }
  return { verdict: "select", feedback: "" };
}

function S(label, text = null) {
  return { label, say: text || (label.charAt(0).toUpperCase() + label.slice(1)) };
}

function buildSpeller() {
  const spell = { label: "Spell", cap: 4, items: [] };
  const items = [];
  for (const [label, chars] of [["A-I", "ABCDEFGHI"], ["J-R", "JKLMNOPQR"], ["S-Z", "STUVWXYZ"]]) {
    const group = { label, items: [] };
    for (let i = 0; i < chars.length; i += 3) {
      const ch = chars.slice(i, i + 3).split("");
      const chunk = {
        label: ch.join(" "),
        items: ch.map((c) => ({ label: c, append: c, after: spell })),
      };
      group.items.push({ label: ch.join(" "), goto: chunk });
    }
    items.push({ label, goto: group });
  }
  const edit = {
    label: "Edit",
    cap: 4,
    items: [
      { label: "Space", space: true, after: spell },
      { label: "Delete", delete: true, after: spell },
      { label: "Speak", speakBuffer: true, after: spell },
      { label: "Exit", home: true },
    ],
  };
  items.push({ label: "Edit", goto: edit });
  spell.items = items;
  return spell;
}

function buildPain() {
  const sites = [
    ["Head, neck, shoulders", "my head, neck or shoulders"],
    ["Chest, back, abdomen", "my chest, back or abdomen"],
    ["Arms or legs", "my arms or legs"],
  ];
  const pain = { label: "Pain", cap: 3, items: [] };
  for (const [sev, rng] of [["Mild", "1-3"], ["Moderate", "4-6"], ["Severe", "7-10"]]) {
    const where = {
      label: `${sev} pain`,
      cap: 3,
      items: sites.map(([site, phrase]) => ({
        label: site,
        say: `I have ${sev.toLowerCase()} pain in ${phrase}`,
        log: { name: "Pain", severity: sev, range: rng, site },
      })),
    };
    pain.items.push({ label: `${sev} (${rng})`, goto: where });
  }
  return pain;
}

export function buildMenuTree() {
  const needs = {
    label: "I need",
    items: [
      S("Suction", "Please suction my mouth, I have secretions"),
      S("Mask / ventilator", "Please check my mask or ventilator"),
      S("Reposition", "Please change my position"),
      S("Medication", "I would like my medication"),
      S("Water", "I would like some water"),
      S("Toilet", "I need the toilet"),
      S("Mouth care", "Please clean my mouth"),
      S("Too hot", "I am too hot"),
      S("Too cold", "I am too cold"),
      S("Itch", "I have an itch, please scratch"),
      S("Hungry", "I am hungry"),
      S("Nurse / doctor", "Please ask the nurse or doctor to see me"),
    ],
  };
  const pain = buildPain();
  const feel = {
    label: "I feel",
    items: [
      { label: "Breathing problem", alert: "BREATHING" },
      { label: "In pain", goto: pain },
      S("Tired", "I am tired"),
      S("Anxious", "I feel anxious"),
      S("Dizzy", "I feel dizzy"),
      S("Nauseous", "I feel sick"),
      S("Low mood", "I am feeling very low"),
      S("I am OK", "I am okay"),
      S("Thank you", "Thank you"),
    ],
  };
  const spell = buildSpeller();
  const menu = {
    label: "Menu",
    items: [
      { label: "I need", goto: needs },
      { label: "I feel", goto: feel },
      { label: "Spell", goto: spell },
    ],
  };
  const home = {
    label: "Home",
    items: [
      S("Yes", "Yes"),
      S("No", "No"),
      { label: "Call help", alert: "HELP" },
      { label: "Menu", goto: menu },
    ],
  };
  return { home, menu, needs, feel, pain, spell };
}

const BACK = { label: "Back", kind: "back" };

export class Menu {
  constructor(root) {
    this.root = root;
    this.reset();
  }

  reset() {
    this.stack = [this.root];
    this.page = 0;
    this.pending = null;
  }

  get node() {
    return this.stack[this.stack.length - 1];
  }

  title() {
    return this.pending ? `Confirm: ${ALERTS[this.pending]}` : this.stack.map((n) => n.label).join(" / ");
  }

  slots() {
    if (this.pending) {
      return [
        null,
        { label: "Confirm", kind: "confirm", dwell: CONFIRM_FACTOR, sub: ALERTS[this.pending] },
        { label: "Cancel", kind: "cancel" },
        null,
      ];
    }
    const node = this.node;
    const mk = (it) => ({ label: it.label, kind: "item", item: it });
    const items = node.items;
    const isRoot = this.stack.length === 1;
    let cap = node.cap || (isRoot ? 4 : 3);
    const hasBack = !isRoot && cap < 4;
    if (!hasBack) cap = 4;

    const out = [null, null, null, null];
    if (items.length <= cap) {
      items.forEach((it, i) => { out[i] = mk(it); });
    } else {
      const per = cap - 1;
      const pages = Math.ceil(items.length / per);
      this.page = ((this.page % pages) + pages) % pages;
      items.slice(this.page * per, (this.page + 1) * per).forEach((it, i) => { out[i] = mk(it); });
      out[cap - 1] = { label: `More ${this.page + 1} of ${pages}`, kind: "more" };
    }
    if (hasBack) out[3] = BACK;
    return out;
  }

  select(i) {
    const s = this.slots()[i];
    if (!s) return { kind: "none", payload: null };
    if (s.kind === "confirm") {
      const name = this.pending;
      this.reset();
      return { kind: "alert_confirmed", payload: name };
    }
    if (s.kind === "cancel") {
      this.pending = null;
      return { kind: "cancel", payload: null };
    }
    if (s.kind === "more") {
      this.page += 1;
      return { kind: "nav", payload: null };
    }
    if (s.kind === "back") {
      this.stack.pop();
      this.page = 0;
      return { kind: "nav", payload: null };
    }
    const it = s.item;
    if (it.home) {
      this.reset();
      return { kind: "nav", payload: null };
    }
    if (it.alert) {
      this.pending = it.alert;
      return { kind: "alert_request", payload: it.alert };
    }
    if (it.goto) {
      this.stack.push(it.goto);
      this.page = 0;
      return { kind: "nav", payload: null };
    }
    let res = { kind: "speak_buffer", payload: null };
    if (it.say) res = { kind: "say", payload: it.say, log: it.log || null };
    else if (it.append) res = { kind: "append", payload: it.append };
    else if (it.space) res = { kind: "space", payload: null };
    else if (it.delete) res = { kind: "delete", payload: null };

    if (it.after) {
      const idx = this.stack.indexOf(it.after);
      if (idx >= 0) this.stack = this.stack.slice(0, idx + 1);
    } else {
      this.reset();
    }
    this.page = 0;
    return res;
  }
}

function posAt(hist, t) {
  let p = hist[0][1];
  for (const [ts, ps] of hist) {
    if (ts <= t) p = ps;
    else break;
  }
  return p;
}

function heldSince(hist, t) {
  const val = posAt(hist, t);
  let start = hist[0][0];
  let prev = Symbol();
  for (const [ts, ps] of hist) {
    if (ts > t) break;
    if (ps !== prev) {
      start = ts;
      prev = ps;
    }
  }
  return [val, t - start];
}

function targetBox(inp, slots) {
  if (slots.length === KBD_N) return inp.key !== null && slots[inp.key] ? inp.key : null;
  if (slots.length === 8) return inp.fine !== null && inp.fine < 8 && slots[inp.fine] ? inp.fine : null;
  return inp.zone >= 0 && inp.zone <= 3 && slots[inp.zone] ? inp.zone : null;
}

export class DwellMode {
  constructor(dwellTime = 1.4) {
    this.name = "DWELL";
    this.usesBlink = false;
    this.needsGaze = true;
    this.dwellTime = dwellTime;
    this.reset(0);
  }

  reset() {
    this.target = null;
    this.t = 0;
    this.off = 0;
    this.invalid = 0;
    this.needsRest = false;
    this.restT = 0;
    this.lastSlot = null;
  }

  onSelected(slot) {
    this.reset();
    this.needsRest = true;
    this.lastSlot = slot;
  }

  update(inp, slots) {
    const out = { highlight: null, bar: null, barKind: "dwell", select: null, feedback: "", event: "" };
    if (!inp.gazeValid) {
      this.invalid += inp.dt;
      if (this.invalid > INVALID_GRACE) {
        this.target = null;
        this.t = 0;
      }
      out.highlight = this.target;
      return out;
    }
    this.invalid = 0;
    if (this.needsRest) {
      const away = slots.length === KBD_N ? targetBox(inp, slots) !== this.lastSlot : inp.zone === REST;
      this.restT = away ? this.restT + inp.dt : 0;
      if (this.restT >= REST_REARM) this.needsRest = false;
      return out;
    }
    const box = targetBox(inp, slots);
    if (box !== null && !inp.locked) {
      if (box === this.target) {
        this.t += inp.dt;
        this.off = 0;
      } else {
        this.target = box;
        this.t = 0;
        this.off = 0;
      }
      const need = this.dwellTime * (slots[box].dwell || 1.0);
      out.bar = Math.min(1, this.t / need);
      if (this.t >= need) {
        out.select = box;
        out.event = "select";
      }
    } else {
      this.off += inp.dt;
      if (this.off > GRACE) {
        this.target = null;
        this.t = 0;
      }
    }
    out.highlight = box;
    return out;
  }
}

export class HybridMode {
  constructor(minDeliberate = 0.35, maxDeliberate = 2.80) {
    this.name = "GAZE+BLINK";
    this.usesBlink = true;
    this.needsGaze = true;
    this.minDeliberate = minDeliberate;
    this.maxDeliberate = maxDeliberate;
    this.reset(0);
  }

  reset(now = 0) {
    this.hover = null;
    this.latched = null;
    this.held = 0;
    this.cand = null;
    this.candT = now;
    this.hist = [[now, null]];
  }

  onSelected(_slot, now) {
    this.reset(now);
  }

  update(inp, slots) {
    const out = { highlight: null, bar: null, barKind: "", select: null, feedback: "", event: "" };
    if (inp.ev === "close") {
      [this.latched, this.held] = heldSince(this.hist, inp.now - LATCH_BACK_GAZE);
    }
    if (inp.gazeValid && !inp.closed) {
      const raw = targetBox(inp, slots);
      if (raw !== this.cand) {
        this.cand = raw;
        this.candT = inp.now;
      }
      const holdNeed = raw !== null ? (slots.length === KBD_N ? CHOOSE_T_KBD : CHOOSE_T) : 0.30;
      if (inp.now - this.candT >= holdNeed) this.hover = raw;
      this.hist.push([inp.now, this.hover]);
      if (this.hist.length > 90) this.hist.shift();
    }
    if (inp.ev === "open") {
      const { verdict, feedback } = judgeRelease(inp, this.minDeliberate, this.maxDeliberate);
      out.event = verdict;
      out.feedback = feedback;
      if (verdict === "select") {
        if (this.latched !== null && slots[this.latched]) {
          if (this.held >= HOVER_MIN) out.select = this.latched;
          else {
            out.event = "reject_unsteady_gaze";
            out.feedback = "Let target glow first, then blink";
          }
        } else {
          out.event = "reject_nohover";
          out.feedback = "Look at a target until it glows, then blink";
        }
      }
    }
    out.highlight = inp.closed ? this.latched : this.hover;
    return out;
  }
}

export class ScanMode {
  constructor(interval = 2.0, minDeliberate = 0.35, maxDeliberate = 2.80) {
    this.name = "SCAN";
    this.usesBlink = true;
    this.needsGaze = false;
    this.interval = interval;
    this.minDeliberate = minDeliberate;
    this.maxDeliberate = maxDeliberate;
    this.reset();
  }

  reset() {
    this.pos = null;
    this.elapsed = 0;
    this.sig = null;
    this.hist = [];
  }

  onSelected() {
    this.reset();
  }

  update(inp, slots) {
    const out = { highlight: null, bar: null, barKind: "countdown", select: null, feedback: "", event: "" };
    const sig = slots.map((s) => (s ? s.label : "")).join("|");
    if (sig !== this.sig) {
      this.reset();
      this.sig = sig;
    }
    const active = slots.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
    if (!active.length) return out;
    if (this.pos === null) {
      this.pos = active[0];
      this.hist.push([inp.now, this.pos]);
    }
    if (inp.ev === "close" && this.hist.length) {
      this.pos = posAt(this.hist, inp.now - LATCH_BACK_SCAN);
    }
    if (inp.ev === "open") {
      const { verdict, feedback } = judgeRelease(inp, this.minDeliberate, this.maxDeliberate);
      out.event = verdict;
      out.feedback = feedback;
      if (verdict === "select") out.select = this.pos;
    }
    if (inp.faceOk && !inp.closed && !inp.locked) {
      this.elapsed += inp.dt;
      if (this.elapsed >= this.interval) {
        this.elapsed = 0;
        this.pos = active[(active.indexOf(this.pos) + 1) % active.length];
        this.hist.push([inp.now, this.pos]);
        if (this.hist.length > 16) this.hist.shift();
      }
      out.bar = Math.min(1, this.elapsed / this.interval);
    }
    out.highlight = this.pos;
    return out;
  }
}

export class MouseMode {
  constructor() {
    this.name = "MOUSE";
    this.usesBlink = false;
    this.needsGaze = false;
  }

  reset() {}
  onSelected() {}

  update(inp, slots) {
    const out = { highlight: null, bar: null, barKind: "", select: null, feedback: "", event: "" };
    const rects = slots.length === KBD_N ? KBD_RECTS : slots.length === 8 ? FINE_RECTS : SLOT_RECTS;
    if (inp.mouse) {
      const [x, y] = inp.mouse;
      for (let i = 0; i < rects.length && i < slots.length; i++) {
        const r = rects[i];
        if (slots[i] && x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]) {
          out.highlight = i;
          break;
        }
      }
    }
    if (out.highlight !== null && inp.click && !inp.locked) {
      out.select = out.highlight;
      out.event = "select";
    }
    return out;
  }
}

// ------------------------------------------------------------ persistence
const PROFILE_KEY = "eyevoice_profile_v1";

export function saveProfile(baseline, clf, reg, accuracy = null) {
  try {
    const data = {
      earOpen: baseline.earOpen,
      earClosed: baseline.earClosed,
      earCalibrated: baseline.calibrated,
      clf: clf && clf.ready ? clf.toJSON() : null,
      reg: reg && reg.ready ? reg.toJSON() : null,
      accuracy,
      saved: new Date().toISOString(),
    };
    localStorage.setItem(PROFILE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function loadProfile(baseline, clf, reg) {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (d.earCalibrated) baseline.set(d.earOpen, d.earClosed);
    if (d.clf && clf) clf.load(d.clf);
    if (d.reg && reg) reg.load(d.reg);
    return d;
  } catch {
    return null;
  }
}

export function exportSessionJSON(reportObj) {
  const blob = new Blob([JSON.stringify(reportObj, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `eyevoice_session_${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
