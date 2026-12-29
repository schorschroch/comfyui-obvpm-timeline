// The timeline owns one serialized setting. Keep clip paths as values so
// reordering or splitting the timeline never changes an explicit reference.
export function geiruPanel(node, widget, noteEdit) {
    const panel = document.createElement("details");
    panel.style.cssText = "flex:none;background:#202632;border:1px solid #46546b;border-radius:6px;color:#dee8f4";
    const summary = document.createElement("summary");
    summary.style.cssText = "padding:5px 9px;cursor:pointer;font-weight:600";
    const row = document.createElement("div");
    row.style.cssText = "display:flex;flex-wrap:wrap;gap:8px 14px;padding:4px 9px 9px;align-items:center";
    panel.append(summary, row);
    panel.hidden = true;
    const fields = {};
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
                values[k] = field.type === "number" ? field.valueAsNumber : field.value;
            }
            widget.value = JSON.stringify(values);
            noteEdit();
            node.setDirtyCanvas?.(true, true);
            paint();
        };
        fields[key] = el;
        label.append(el);
        row.append(label);
    }
    add("preset", "Preset", ["Original", "Geiru Default", "Custom"],
        "Original disables protection. Geiru uses Keystone on masked Extend only.");
    add("reference", "Keystone", [], "Auto uses the first compatible clip up to the extended clip.");
    add("attention", "Attention", {min: 1, max: 100000, step: 0.01}, "1 disables Keystone Attention.");
    add("noise", "Context Noise", {min: 0, max: 1, step: 0.05}, "0 disables context noise.");
    add("fade", "Fade", ["linear", "ease", "ethanfel"], "How noise decreases towards the join.");
    add("chunks", "Head chunks", {min: 0, max: 64, step: 1}, "0 = automatic. Try 8 if VRAM is low.");
    add("blocks", "Blocks", {type: "text", placeholder: "Lighting blocks"},
        "Leave blank for Geiru lighting blocks or enter ranges within 0–49, e.g. 31-33, 36-44, 47.");
    let clips = [], active = false;
    function paint() {
        const cfg = {preset: "Original", reference: "", attention: 10, noise: 1, fade: "linear", chunks: 0, blocks: ""};
        try { Object.assign(cfg, JSON.parse(widget.value || "{}")); }
        catch { summary.textContent = "Geiru · Invalid settings"; return; }
        const ref = fields.reference;
        ref.replaceChildren(new Option("Auto", ""));
        for (const clip of clips) ref.add(new Option(clip, clip));
        const missing = cfg.reference && !clips.includes(cfg.reference);
        if (missing) ref.add(new Option("Missing · " + cfg.reference, cfg.reference));
        const enabled = cfg.preset !== "Original";
        for (const [key, el] of Object.entries(fields)) {
            el.value = cfg[key];
            el.parentElement.hidden = key === "reference" ? !enabled
                : key !== "preset" && cfg.preset !== "Custom";
        }
        summary.textContent = "Geiru · " + cfg.preset + (enabled
            ? "  /  " + (missing ? "Choose another reference" : active
                ? "Extend · " + (cfg.reference || "Auto") : "Waiting for masked Extend")
            : "  /  Protection off");
        summary.style.color = enabled && missing ? "#ffb68f" : enabled && active ? "#79e5bf" : "#c8d4e5";
    }
    return {panel, update(entries, pin) {
        const graph = node.graph?._nodes || [];
        panel.hidden = !widget || !graph.some(n => n.type === "H3TimelineGeiruProtection")
            || !graph.some(n => n.type === "H3TimelineGeiruRestore");
        if (panel.hidden) return;
        clips = [...new Set(entries.filter(e => e.clip && e.meta).map(e => e.clip))];
        active = pin?.role === "extend" && clips.includes(pin.source);
        paint();
    }};
}
