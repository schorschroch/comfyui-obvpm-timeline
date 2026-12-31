import {acceptTake, forkRun, inspectTake} from "./quality.js";
import {prepareDelivery} from "./delivery.js";

export function timelineLines(text) {
    return String(text ?? "").split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
}

export function clipSettings(meta, prompt, workflow) {
    let extra = {};
    try { extra = JSON.parse(meta.user_meta || "{}") ?? {}; } catch {}
    const widget = (id, index) => workflow?.nodes?.find(n=>Number(n.id) === id)?.widgets_values?.[index];
    const text = prompt?.["761:763"]?.inputs?.value ?? extra.prompt ?? widget(761,0);
    const seed = Number(prompt?.[765]?.inputs?.seed ?? extra.seed ?? widget(765,0));
    const duration = Number(prompt?.[1221]?.inputs?.duration_seconds ?? extra.duration_seconds ??
        widget(1221,17) ?? (Number(meta.delivered_frames) / Number(meta.fps)));
    const settings = {};
    if (typeof text === "string" && text.trim()) settings.prompt = text;
    if (Number.isSafeInteger(seed) && seed >= 0) settings.seed = seed;
    if (duration >= 0.2 && duration <= 150) settings.seconds = Number(duration.toFixed(3));
    return settings;
}

// The prefix before the first scripted segment belongs to the source timeline.
export function syncProposal(run, lines, replaceAt) {
    if (run.pending || run.draft) throw Error("Finish the current job or variant first.");
    const base = run.lines.length - run.done.length;
    if (base < 0 || run.lines.slice(base).some((c,i)=>c!==run.done[i]))
        throw Error("The saved run has an inconsistent clip list.");
    let first = 0;
    while (first < lines.length && lines[first] === run.lines[first]) first++;
    if (first < base) throw Error("The source timeline changed. Restore the original source clips first.");
    let pos = first - base;
    let clips = lines.slice(first);
    if (!clips.length) throw Error("Add a new take to the timeline before syncing.");
    if (replaceAt !== undefined) {
        if (!Number.isInteger(replaceAt) || replaceAt < 0 || replaceAt >= run.done.length ||
            first !== run.lines.length || clips.length !== 1)
            throw Error("Append one alternate take to select a replacement.");
        pos = replaceAt;
    }
    // A replacement invalidates the dependent suffix even if it is still visible.
    const old = clips.findIndex(c=>run.done.includes(c));
    if (old >= 0) {
        if (!old || clips.slice(old).some(c=>!run.done.includes(c)))
            throw Error("Reordered clips cannot be adopted. Keep the new takes in story order.");
        clips = clips.slice(0,old);
    }
    if (pos + clips.length > run.steps.length)
        throw Error("More clips than active segments. Select a replacement or remove the extra clips.");
    const prefix = run.lines.slice(0,base+pos);
    const all = [...prefix,...clips];
    if (all.some(c=>!c.toLowerCase().endsWith(".mp4") || c.includes("|") || c.split(/[\\/]/).includes("..")) ||
        new Set(all).size !== all.length)
        throw Error("Use unique, untrimmed MP4 clips. Cuts, loops and split entries cannot be synced.");
    return {pos, clips, prefix};
}

export async function adoptTimeline(plan, original, proposal, options) {
    const {pos,clips,prefix} = proposal;
    const run = forkRun(original,pos,options.id);
    const updated = structuredClone(plan);
    run.draft = false;
    run.unsubmitted = true;
    run.takes ??= [];
    prepareDelivery(updated,run);
    if (run.delivery.upscale) await options.checkSources([...prefix,...clips]);
    if (prefix.length) {
        const parent = await options.verify(prefix.at(-1));
        if (run.hash && run.hash !== parent.self_id) throw Error("The source clip has changed on disk.");
        run.hash = parent.self_id;
        if (!pos) run.initialHash = run.hash;
    }
    const report = [];
    for (const clip of clips) {
        const meta = await options.verify(clip);
        if (!meta.self_id || meta.no_sidecar) throw Error("Missing motion context for " + clip);
        if (run.hash ? meta.relation !== "extends" || meta.parent_id !== run.hash :
            meta.parent_id || meta.relation || Number(meta.pinned_head_frames)>0 || Number(meta.pinned_tail_frames)>0)
            throw Error("Clip does not continue the expected source: " + clip);
        const step = run.steps[run.done.length];
        const segment = updated.segments[step.index];
        const settings = options.importSettings ? await options.readSettings(clip,meta) : {};
        if (settings.prompt) {
            segment.text = step.prompt = settings.prompt;
            segment.full = true;
        }
        if (settings.seconds) segment.seconds = step.seconds = settings.seconds;
        if (settings.seed !== undefined) segment.seed = step.seed = settings.seed;
        const seed = step.seed;
        inspectTake(run,clip,meta);
        const take = run.takes[run.done.length].at(-1);
        take.origin = "timeline";
        step.seed = seed;
        acceptTake(run,take,true);
        report.push({index:step.index,clip,verdict:take.verdict,settings});
    }
    return {plan:updated,run,report};
}
