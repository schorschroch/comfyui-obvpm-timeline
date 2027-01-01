import {optimize} from "./performance.js";

export const windows = ["39", "22", "5", "56", "90", "1"];
export const defaults = () => ({
    start: "Timeline", seconds: 7, window: "39", mode: "Increment", seed: 1733,
    global: "", segments: [{text: "", enabled: true}]
});

export function parseScript(text) {
    const plan = defaults();
    plan.segments = [];
    let field;
    for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
        const line = raw.trim();
        if (/^\[global\]$/i.test(line)) {
            field = plan;
            continue;
        }
        const match = line.match(/^\[segment(?:\s+\d+)?(?:\s*\|\s*(\d+(?:[.,]\d+)?)\s*s)?\]$/i);
        if (match) {
            field = {text: "", enabled: true};
            if (match[1]) field.seconds = Number(match[1].replace(",", "."));
            plan.segments.push(field);
            continue;
        }
        if (/^\[(segment|global)\b/i.test(line) || (!field && line))
            throw Error("Format: [SEGMENT 01 | 7s] mit Prompt in der nächsten Zeile.");
        if (field) field[field === plan ? "global" : "text"] += raw + "\n";
    }
    if (!plan.segments.length) throw Error("Keine Segmente gefunden.");
    plan.global = plan.global.trim();
    for (const s of plan.segments) s.text = s.text.trim();
    return plan;
}

export function compile(plan, random = () => crypto.getRandomValues(new Uint32Array(1))[0], prefix = []) {
    const result = [];
    if (!["Timeline","New","Selected"].includes(plan.start) ||
        !["Increment","Fixed","Manual","Random"].includes(plan.mode))
        throw Error("Start- oder Seed-Modus ungültig.");
    for (const [index, s] of plan.segments.entries()) {
        if (s.enabled === false) continue;
        if (result.length < prefix.length) {
            const step = prefix[result.length];
            if (step.index !== index) throw Error("Frühere Segmente dürfen sich nicht ändern.");
            result.push(step);
            continue;
        }
        const seconds = s.seconds ?? plan.seconds;
        const window = String(s.window ?? plan.window);
        const seed = plan.mode === "Manual" ? s.seed : plan.mode === "Random" ? random()
            : plan.seed + (plan.mode === "Increment" ? result.length : 0);
        const prompt = [s.full ? "" : plan.global.trim(), s.text.trim()].filter(Boolean).join("\n\n");
        if (!s.text.trim() || !Number.isSafeInteger(seed) || seed < 0 ||
            !Number.isFinite(seconds) || seconds < 0.2 || seconds > 150 || !windows.includes(window))
            throw Error("Segment " + (index + 1) + " prüfen: Prompt, Seed, Fenster und Dauer (0,2–150 s).");
        result.push({index, seconds, seed, prompt, window});
    }
    if (!result.length) throw Error("Kein aktives Segment.");
    return result;
}

export function validateGraph({output, workflow}) {
    for (const [id, type] of Object.entries({
        "761:763":"PrimitiveStringMultiline", "761:1217":"PrimitiveString",
        765:"SeedNode", 1221:"H3Timeline", 1216:"H3TrimAndSaveVideoWithMCtx", 1218:"H3ResultPreview"
    })) {
        if (output[id]?.class_type !== type) throw Error("P6 benötigt " + type + " #" + id);
    }
    if (output[1221].inputs.upscaling || String(output[1218].inputs.path?.[0]) !== "1216" ||
        typeof output["761:763"].inputs.value !== "string" ||
        typeof output[1216].inputs.filename_prefix !== "string" ||
        ![761,765,1216,1221].every(id => workflow.nodes.some(n => n.id === id && n.widgets_values)))
        throw Error("P6 im Generation-Modus mit unveränderten Prompt- und Save-Anschlüssen öffnen.");
    if (Object.values(output).filter(n => n.class_type === "H3Timeline").length !== 1)
        throw Error("P6 benötigt genau eine Timeline.");
}

export function begin(graph, plan, id) {
    validateGraph(graph);
    const t = graph.output[1221].inputs;
    const steps = compile(plan);
    let lines = [], pin = {};
    if (plan.start !== "New") {
        lines = t.sequence.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
        pin = plan.start === "Selected" ? JSON.parse(t.pin_state || "{}") : {source:lines.at(-1)};
        if (!pin.source || (plan.start === "Selected" && pin.role !== "extend"))
            throw Error("In der Timeline einen Extend auswählen oder mit New starten.");
        const pos = lines.indexOf(pin.source);
        if (pos < 0 || !/\.mp4$/i.test(pin.source) || lines.lastIndexOf(pin.source) !== pos ||
            pin.cut != null || pin.part != null)
            throw Error("Als Start einen ungeschnittenen, eindeutigen MP4-Clip wählen.");
        lines = lines.slice(0, pos + 1);
    }
    const geiru = JSON.parse(t.geiru_settings || "{}");
    if (!lines.includes(geiru.reference)) geiru.reference = "";
    return {id, lines, steps, geiru, done:[], pending:null};
}

export function jobFor(graph, run, taskId) {
    const job = structuredClone(graph);
    const node = id => job.output[id].inputs;
    const values = id => job.workflow.nodes.find(n => n.id === id).widgets_values;
    const step = run.steps[run.done.length];
    const source = run.lines.at(-1);
    const t = node(1221);
    t.sequence = run.lines.join("\n");
    t.pin_state = JSON.stringify(source ? {source, role:"extend", mode:"masked", window:step.window} : {});
    t.duration_seconds = step.seconds;
    t.geiru_settings = JSON.stringify({...run.geiru, nonce:taskId});
    node("761:763").value = values(761)[0] = step.prompt;
    node(765).seed = values(765)[0] = step.seed;
    const prefix = "Sequence_" + run.id + "_S" + String(step.index + 1).padStart(3,"0");
    node(1216).filename_prefix = values(1216)[1] = prefix;
    if (run.delivery?.upscale) {
        node(1216).save_conditioning = values(1216)[3] = true;
        const named = job.workflow.nodes.find(n=>n.id===1216).widgets_values_named;
        if (named) named.save_conditioning = true;
    }
    const widgets = values(1221);
    widgets[0] = t.sequence;
    widgets[6] = t.pin_state;
    widgets[17] = step.seconds;
    widgets[19] = t.geiru_settings;
    for (const [id, names] of [[761, {value:step.prompt}], [765, {seed:step.seed}],
        [1216, {filename_prefix:prefix}], [1221, {sequence:t.sequence, pin_state:t.pin_state,
            duration_seconds:t.duration_seconds, geiru_settings:t.geiru_settings}]]) {
        const named = job.workflow.nodes.find(n => n.id === id).widgets_values_named;
        if (named) Object.assign(named, names);
    }
    return optimize(job,run);
}

export function resultClip(history, run) {
    const result = history.outputs?.["1218"]?.h3_result?.[0];
    const source = run.lines.at(-1);
    if (!history.status?.completed || history.status.status_str !== "success")
        throw Error("Render abgebrochen oder fehlgeschlagen. ComfyUI-Historie prüfen.");
    if (!result?.clip || run.lines.includes(result.clip) ||
        (source && (result.parent !== source || result.relation !== "extends")) ||
        (!source && result.parent))
        throw Error("Kein eindeutiges Ergebnis mit passendem Vorgänger.");
    return result.clip;
}
