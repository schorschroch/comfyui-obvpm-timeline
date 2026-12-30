// Queue only the generation save branch. Freeze the graph for the whole series.
export function retryPlan(graph, timelineId) {
    graph = JSON.parse(JSON.stringify(graph));
    const {output, workflow} = graph;
    const find = type => Object.keys(output).filter(k => output[k].class_type === type);
    const [save] = find("H3TrimAndSaveVideoWithMCtx");
    const timelines = find("H3Timeline");
    const timeline = output[timelineId]?.inputs;
    if (!save || find("H3TrimAndSaveVideoWithMCtx").length !== 1 ||
        timelines.length !== 1 || !timeline || timeline.upscaling ||
        !["extend", "bridge"].includes(JSON.parse(timeline.pin_state || "{}").role))
        throw Error("Select Bridge or Extend in the generation workflow.");
    const settings = JSON.parse(timeline.geiru_settings || "{}");
    if (settings.cut_check !== "On" || settings.windows && settings.windows !== "Standard")
        throw Error("Enable Cut check and choose Standard.");
    const noise = find("RandomNoise").map(k => output[k].inputs.noise_seed)
        .filter(link => Array.isArray(link) && output[link[0]]?.class_type === "SeedNode");
    const ids = new Set(noise.map(link => String(link[0])));
    const [id] = ids;
    const seedNode = workflow.nodes.find(n => String(n.id) === id);
    if (ids.size !== 1 || !seedNode?.widgets_values)
        throw Error("Expected one generation SeedNode connected to RandomNoise.");
    const seed = output[id].inputs.seed;
    if (!Number.isSafeInteger(seed) || seed < 0 || seed > Number.MAX_SAFE_INTEGER - 5)
        throw Error("Use a fixed non-negative seed below 2^53 − 6.");
    // A save alone writes the file but never emits h3_result. Include only
    // previews consuming this save's path, leaving the upscale branch alone.
    const previews = find("H3ResultPreview").filter(k => {
        const path = output[k].inputs.path;
        return Array.isArray(path) && String(path[0]) === save && path[1] === 0;
    });
    const targets = previews.length ? previews : [save];
    return {targets, attempt(i) {
        const job = structuredClone(graph);
        job.output[id].inputs.seed = seed + i;
        job.workflow.nodes.find(n => String(n.id) === id).widgets_values[0] = seed + i;
        return {job, seed: seed + i};
    }};
}

export function continuityUI(node, api, snapshot, parent, fields) {
    const line = document.createElement("div");
    const start = document.createElement("button");
    const stop = document.createElement("button");
    const info = document.createElement("span");
    const warning = document.createElement("span");
    line.style.cssText = "padding:4px 8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap";
    start.textContent = "Run with retries";
    stop.textContent = "Stop retries";
    start.type = stop.type = "button";
    line.append(start, stop, warning, info);
    parent.append(line);
    let series = null, disposed = false;
    function finish(message) {
        series = null;
        start.disabled = false;
        stop.hidden = true;
        if (message) info.textContent = message;
    }
    finish();
    stop.onclick = () => finish("Retries stopped. A queued take may still finish.");
    async function submit(s) {
        try {
            const {job, seed} = s.plan.attempt(s.index);
            // Avoid reusing a cached save when a fixed seed was already queued.
            const cfg = JSON.parse(job.output[node.id].inputs.geiru_settings);
            const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
            bytes[6] = (bytes[6] & 15) | 64;
            bytes[8] = (bytes[8] & 63) | 128;
            s.id = Array.from(bytes, (b,i) => ([4,6,8,10].includes(i) ? "-" : "") +
                b.toString(16).padStart(2,"0")).join("");
            job.output[node.id].inputs.geiru_settings = JSON.stringify({...cfg, nonce:s.id});
            s.result = null;
            info.textContent = "Take " + (s.index + 1) + "/" + (s.limit + 1) + " · Seed " + seed;
            const id = s.id;
            const reply = await api.queuePrompt(0, job, {promptId:id, partialExecutionTargets:s.plan.targets});
            if (series === s && s.id === id && reply?.prompt_id !== id)
                finish("Server did not confirm the job ID. No retries.");
        } catch (e) {
            if (series === s) finish(e.message || "Queue failed.");
        }
    }
    start.onclick = async () => {
        if (series || disposed) return;
        const limit = Number(fields.retries.value);
        if (!Number.isInteger(limit) || limit < 1 || limit > 5)
            return finish("Set Max retries to 1–5.");
        const s = series = {limit, index:0};
        start.disabled = true;
        stop.hidden = false;
        try {
            const graph = await snapshot();
            if (series !== s) return;
            s.plan = retryPlan(graph, node.id);
            await submit(s);
        } catch (e) { if (series === s) finish(e.message); }
    };
    function report({detail:r}) {
        if (disposed || (series && r.prompt_id !== series.id)) return;
        if (r.warning || r.cuts?.length) parent.open = true;
        if (r.stage === "bridge") {
            warning.style.color = r.warning ? "#ffb68f" : "#79e5bf";
            warning.textContent = r.reason || ("Bridge Δ " + r.distance +
                (r.warning ? " · Check endpoints" : " · Similar endpoints"));
            return;
        }
        if (r.stage !== "cuts") return;
        if (!r.bridge) warning.textContent = "";
        else report({detail:{...r.bridge, prompt_id:r.prompt_id}});
        if (series) series.result = r;
        info.style.color = r.cuts.length || r.insufficient ? "#ffb68f" : "#79e5bf";
        info.textContent = r.clip + " · " + (r.insufficient ? "Too short" : r.cuts.length ?
            "Possible cut: " + r.cuts.slice(0,6).map(c => c.seconds + "s").join(", ") : "No cut detected");
        info.title = JSON.stringify(r);
    }
    function done({detail, type}) {
        const s = series;
        if (!s || !s.id || s.id !== detail.prompt_id) return;
        if (type !== "execution_success" || !s.result) return finish("No completed check. Retries stopped.");
        if (!s.result.cuts.length) return finish();
        if (s.index >= s.limit) return finish(info.textContent + " · Retry limit reached");
        s.index++;
        void submit(s);
    }
    const listeners = [["obvpm.continuity",report], ...["execution_success","execution_error",
        "execution_interrupted"].map(name => [name,done])];
    for (const [name,fn] of listeners) api?.addEventListener?.(name,fn);
    return {update(active) {
        line.hidden = !active && !series;
        line.style.display = line.hidden ? "none" : "flex";
        start.hidden = !active || !snapshot;
    }, dispose() {
        disposed = true;
        finish();
        for (const [name,fn] of listeners) api?.removeEventListener?.(name,fn);
    }};
}
