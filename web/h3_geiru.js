// The timeline owns one serialized setting. Keep clip paths as values so
// reordering or splitting the timeline never changes an explicit reference.
import { continuityUI } from "./h3_continuity.js";
export function geiruPanel(node, widget, noteEdit, api, queue, snapshot) {
    const panel = document.createElement("details");
    panel.style.cssText = "flex:none;background:#202632;border:1px solid #46546b;border-radius:6px;color:#dee8f4";
    const summary = document.createElement("summary");
    summary.style.cssText = "padding:5px 9px;cursor:pointer;font-weight:600";
    const row = document.createElement("div");
    row.style.cssText = "display:flex;flex-wrap:wrap;gap:8px 14px;padding:4px 9px 9px;align-items:center";
    panel.append(summary, row);
    panel.hidden = true;
    panel.style.maxHeight = "265px";
    panel.style.overflowY = "auto";
    const fields = {};
    let advanced = false, pinned = false, upscale = false;
    function write(values) {
        widget.value = JSON.stringify(values);
        noteEdit();
        node.setDirtyCanvas?.(true, true);
        paint();
    }
    function add(key, title, values, hint) {
        const label = document.createElement("label");
        label.textContent = title + " ";
        label.title = hint;
        const el = document.createElement(Array.isArray(values) ? "select" : "input");
        if (Array.isArray(values)) {
            for (const value of values) el.add(new Option(value, value));
        } else {
            Object.assign(el, {type: "number", ...values});
            el.style.width = el.type === "text" ? "150px" : "65px";
        }
        el.style.cssText += ";max-width:235px;color:#eff6ff;background:#121923;border:1px solid #526079;border-radius:4px;padding:3px";
        el.onchange = () => {
            if (!el.checkValidity() || (el.value === "" && el.type === "number")) {
                paint();
                return;
            }
            const values = {};
            for (const [k, field] of Object.entries(fields)) {
                if (!advanced && extra.has(k)) continue;
                values[k] = field.type === "number" ? field.valueAsNumber : field.value;
            }
            write(values);
        };
        fields[key] = el;
        label.append(el);
        row.append(label);
    }
    add("preset", "Preset", ["Original", "Geiru Default", "Custom"],
        "Original disables Geiru protection.");
    add("reference", "Keystone", [], "Auto uses the destination for Prepend and the first compatible clip up to the departure otherwise.");
    add("attention", "Attention", {min: 1, max: 100000, step: 0.01}, "1 disables Keystone Attention.");
    add("noise", "Context Noise", {min: 0, max: 1, step: 0.05}, "0 disables context noise.");
    add("fade", "Fade", ["linear", "ease", "ethanfel"], "How noise decreases towards the join.");
    add("chunks", "Head chunks", {min: 0, max: 64, step: 1}, "0 = automatic. Try 8 if VRAM is low.");
    add("blocks", "Blocks", {type: "text", placeholder: "Lighting blocks"},
        "Leave blank for Geiru lighting blocks or enter ranges within 0–49, e.g. 31-33, 36-44, 47.");
    add("scope", "Scope", ["Extend only", "All masked joins"],
        "All masked joins includes Prepend, Bridge and Loop. Guide-only joins bypass Geiru.");
    add("capstone", "Capstone", ["Off", "On"],
        "Append the reference’s last single-frame latent during sampling. On Prepend it replaces the rear Keystone.");
    add("front", "Front Late Lock", {min: 0, max: 50, step: 1},
        "Steps before showing the front Keystone. Prepend has no front anchor.");
    add("back", "Back Late Lock", {min: 0, max: 50, step: 1},
        "Steps before showing Capstone or the rear Prepend reference. 0 starts immediately.");
    const extra = new Set();
    function option(key, ...args) {
        add(key, ...args);
        extra.add(key);
    }
    option("upscale", "Upscale", ["OBVPM Joint", "Joint + Geiru", "Geiru Clip Upscale"],
        "Spatial upscaling stays on the Timeline. Set optional LoRA and tiling on H3 Timeline Geiru Upscale.");
    option("protection", "Protection", ["From clips", "Override", "Off"],
        "From clips uses saved settings, falling back to this panel. Override uses this panel throughout.");
    option("windows", "Generate", ["Standard", "Hybrid Windows", "Window Director"],
        "Clear pins and set duration longer than one window. Use a fixed seed.");
    option("window", "Window", {min: 39, max: 3600, step: 17}, "Window length in frames.");
    option("overlap", "Overlap", {min: 5, max: 3599, step: 17}, "Frames shared with the previous window.");
    option("switch", "Switch step", {min: 1, max: 200, step: 1}, "Finish with blended steps after this step.");
    option("run", "Run", {type: "text", maxLength: 64}, "Unique name for saved windows. Reuse it to resume.");
    option("target", "Selected", {min: 1, max: 9999, step: 1}, "Window to rewind to or replace.");
    option("cut_check", "Cut check", ["Off", "On"], "Check Bridge endpoints and detect abrupt changes in Bridge and Extend.");
    option("retries", "Max retries", {min:0,max:5,step:1}, "Additional takes only with Run with retries. Standard Run checks once.");
    const continuity = continuityUI(node, api, snapshot, panel, fields);
    let clips = [], operation = "", records = new Map(), busy = false;
    const saved = document.createElement("select");
    saved.style.maxWidth = "200px";
    saved.title = "Geiru settings saved with timeline clips";
    const director = document.createElement("div");
    const strip = document.createElement("div");
    const status = document.createElement("span");
    director.style.cssText = "padding:0 10px 8px";
    strip.style.cssText = "display:flex;gap:4px;overflow-x:auto;margin:6px 0";
    panel.append(director);
    function button(parent, title, action) {
        const el = document.createElement("button");
        el.type = "button";
        el.textContent = title;
        el.style.cssText = "background:#32435a;color:white;border:0;border-radius:4px;margin:2px;padding:5px 8px;cursor:pointer";
        el.onclick = action;
        parent.append(el);
        return el;
    }
    row.append(saved);
    const restore = button(row, "Load Geiru", () => {
        const rec = records.get(saved.value);
        if (!rec) return;
        const cfg = {};
        for (const key of Object.keys(fields)) {
            if (Object.hasOwn(rec.settings, key)) cfg[key] = rec.settings[key];
        }
        if (rec.reference && clips.includes(rec.reference)) cfg.reference = rec.reference;
        write(cfg);
    });
    function show(info) {
        if (info?.run !== fields.run.value || director.hidden) return;
        status.textContent = info.msg || (info.total
            ? "Approved " + info.approved + "/" + info.total + (info.pending ? " · Preview " + info.pending : "")
            : "Ready for first window");
        strip.replaceChildren();
        for (let i = 1; i <= info.total; ++i) {
            const b = button(strip, String(i), () => {
                fields.target.value = i;
                fields.target.onchange();
            });
            b.style.flex = "none";
            b.style.background = i <= info.approved ? "#19644e" : i === info.pending ? "#88602f" : "#32435a";
            b.style.outline = i === Number(fields.target.value) ? "2px solid #80d5ff" : "";
            if (info.thumbs?.[i]) {
                const img = document.createElement("img");
                img.width = 90;
                img.style.display = "block";
                img.alt = "Window " + i;
                img.src = api.apiURL("/geiru_window_director/thumb?" + new URLSearchParams({
                    run: info.run, t: i, kind: "webp", v: info.thumbs[i]
                }));
                b.append(img);
            }
        }
    }
    async function refreshDirector() {
        if (director.hidden || !api) return;
        const name = fields.run.value;
        strip.replaceChildren();
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(name)) {
            status.textContent = "Enter a run name (letters, digits, _ or -)";
            return;
        }
        try {
            const response = await api.fetchApi("/geiru_window_director/status?run=" + encodeURIComponent(name));
            if (!response.ok) throw Error();
            show(await response.json());
        } catch { status.textContent = "Director unavailable · check Geiru installation"; }
    }
    const onStatus = ev => show(ev.detail);
    api?.addEventListener?.("geiru_window_director.status", onStatus);
    for (const [action, label] of Object.entries({reroll: "Start / Re-roll", approve: "Approve & next",
            replace: "Replace", rewind: "Rewind", blend: "Blend all"})) {
        button(director, label, async () => {
            if (busy) return;
            if (pinned || upscale) {
                status.textContent = "Switch to Generate and clear pins";
                return;
            }
            if (action === "rewind" && !confirm("Rewind to window " + fields.target.value +
                    "? Later saved windows of this run will be removed.")) return;
            if (action === "replace" && !confirm("Replace saved window " + fields.target.value + "?")) return;
            const prev = widget.value;
            const job = JSON.stringify({...JSON.parse(prev), action, nonce: crypto.randomUUID()});
            busy = true;
            status.textContent = "Queueing " + label;
            widget.value = job;
            try {
                if (await queue() === false) throw Error();
                status.textContent = "Queued · " + label;
            } catch { status.textContent = "Could not queue window"; }
            finally {
                if (widget.value === job) widget.value = prev;
                busy = false;
            }
        });
    }
    button(director, "Refresh", refreshDirector);
    director.append(status, strip);
    function paint() {
        const cfg = {preset: "Original", reference: "", attention: 10, noise: 1, fade: "linear", chunks: 0, blocks: "",
                     scope: "Extend only", capstone: "Off", front: 0, back: 0,
                     cut_check: "Off", retries: 0, windows: "Standard", window: 124, overlap: 39, switch: 6, run: "", target: 1,
                     upscale: "OBVPM Joint", protection: "From clips"};
        try { Object.assign(cfg, JSON.parse(widget.value || "{}")); }
        catch { summary.textContent = "Geiru · Invalid settings"; return; }
        // A workflow embedded in a queued preview may contain the one-shot command.
        if (!busy && ("action" in cfg || "nonce" in cfg)) {
            const savedSettings = JSON.parse(widget.value);
            delete savedSettings.action;
            delete savedSettings.nonce;
            widget.value = JSON.stringify(savedSettings);
        }
        const ref = fields.reference;
        ref.replaceChildren(new Option("Auto", ""));
        for (const clip of clips) ref.add(new Option(clip, clip));
        const missing = cfg.reference && !clips.includes(cfg.reference);
        if (missing) ref.add(new Option("Missing · " + cfg.reference, cfg.reference));
        const enabled = cfg.preset !== "Original";
        for (const [key, el] of Object.entries(fields)) {
            el.value = cfg[key];
            el.parentElement.hidden = ["reference", "scope"].includes(key) ? !enabled
                : key !== "preset" && cfg.preset !== "Custom";
        }
        const long = advanced && cfg.windows !== "Standard";
        director.hidden = !long || cfg.windows !== "Window Director" || upscale;
        for (const key of extra) {
            fields[key].parentElement.hidden = !advanced || (
                ["run", "target"].includes(key) ? director.hidden :
                ["window", "overlap", "switch"].includes(key) ? !long || upscale :
                key === "protection" ? cfg.upscale === "OBVPM Joint" :
                key === "windows" && upscale);
        }
        const check = advanced && !long && !upscale && cfg.cut_check === "On";
        fields.retries.parentElement.hidden = !check;
        fields.cut_check.parentElement.hidden = !advanced || long || upscale;
        continuity.update(check && ["Extend", "Bridge", "Loop"].includes(operation));
        restore.hidden = saved.hidden = records.size === 0;
        if (!director.hidden) void refreshDirector();
        const active = operation && (operation === "Extend" || cfg.scope === "All masked joins");
        fields.front.disabled = operation === "Prepend";
        fields.back.disabled = cfg.capstone !== "On" && operation !== "Prepend";
        summary.textContent = "Geiru · " + cfg.preset + (enabled
            ? "  /  " + (missing ? "Choose another reference" : active
                ? operation + " · " + (cfg.reference || "Auto")
                : cfg.scope === "Extend only" ? "Waiting for masked Extend" : "Waiting for masked join")
            : "  /  Protection off");
        if (advanced && upscale) summary.textContent = "Geiru · Upscale / " + cfg.upscale;
        else if (long) summary.textContent = "Geiru · " + cfg.windows + (pinned
            ? " · Clear pins to generate" : " · " + cfg.window + " frames / overlap " + cfg.overlap);
        summary.style.color = enabled && missing ? "#ffb68f" : enabled && active ? "#79e5bf" : "#c8d4e5";
    }
    return {panel, dispose() {
        continuity.dispose();
        api?.removeEventListener?.("geiru_window_director.status", onStatus);
    }, update(entries, pin, loop = false, upscaling = false) {
        const graph = node.graph?._nodes || [];
        panel.hidden = !widget || !graph.some(n => n.type === "H3TimelineGeiruProtection")
            || !graph.some(n => n.type === "H3TimelineGeiruRestore");
        if (panel.hidden) return;
        clips = [...new Set(entries.filter(e => e.clip && e.meta).map(e => e.clip))];
        advanced = !!node.outputs?.find(o => o.name === "geiru" && o.links?.length);
        pinned = !!pin;
        upscale = upscaling;
        records.clear();
        const previous = saved.value;
        saved.replaceChildren();
        for (const {clip, meta} of entries) {
            if (!clip || !meta?.obvpm_geiru || records.has(clip)) continue;
            try {
                const rec = JSON.parse(meta.obvpm_geiru);
                if (rec.schema !== 1 || !rec.settings) continue;
                records.set(clip, rec);
                const item = new Option(clip + " · " + rec.mode, clip);
                item.title = JSON.stringify(rec, null, 2);
                saved.add(item);
            } catch { /* Older or invalid clip metadata cannot be restored. */ }
        }
        if (records.has(previous)) saved.value = previous;
        operation = "";
        if (pin && clips.includes(pin.source)) {
            if (pin.role === "extend") operation = "Extend";
            if (pin.role === "prepend" && pin.mode !== "guide") operation = "Prepend";
            if (pin.role === "bridge" && pin.mode2 !== "guide" && clips.includes(pin.source2)) {
                operation = loop ? "Loop" : "Bridge";
            }
        }
        paint();
    }};
}
