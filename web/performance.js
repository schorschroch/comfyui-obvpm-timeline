// Browser Director jobs already have their run-specific settings applied.
const prepared = new WeakSet();
export const profiles = {
    Original: {attention:"Workflow", memory:false, sparse:"Workflow", spectrum:"Workflow", preview:"Full", encoder:"CPU", cache:false},
    Quality: {attention:"comfy_kitchen", memory:true, sparse:"Off", spectrum:"Off", preview:"Auto", encoder:"CPU", cache:true},
    Balanced: {attention:"comfy_kitchen", memory:true, sparse:"50%", spectrum:"Off", preview:"Auto", encoder:"NVENC", cache:true},
    Fast: {attention:"comfy_kitchen", memory:true, sparse:"30%", spectrum:"On", preview:"Fast", encoder:"NVENC", cache:true}
};

export function settings(options = {}) {
    const {profile = "Original"} = options;
    if (profile === "Custom") return {...profiles.Original,...options};
    if (!Object.hasOwn(profiles,profile)) throw Error("Unknown performance profile");
    return {profile,...profiles[profile]};
}

function preencode(output,run) {
    const ref = output[797];
    if (ref?.class_type !== "MiniMaxH3ReferenceToVideo" ||
        String(ref.inputs.prompt?.[0]) !== "761:763" || String(ref.inputs.length?.[0]) !== "1221")
        throw Error("Pre-encoding requires the standard H3 prompt and Timeline connections.");
    const pos = run.done.length;
    const extendsClip = run.lines.length > pos;
    let last;
    // Keep independent, stable producer IDs across jobs. A changed pin, seed or
    // sibling prompt must not invalidate an unchanged reference encoding.
    run.steps.forEach(({seconds,prompt},i)=>{
        const id = "p11_encode_" + i, length = "p11_length_" + i;
        output[length] = {class_type:"H3DirectorLength",inputs:{seconds,masked:extendsClip || i > 0}};
        output[id] = {...ref,inputs:{...ref.inputs,prompt,length:[length,0]}};
        const inputs = {conditioning:[id,0],latent:[id,1],active:i === pos};
        if (last) Object.assign(inputs,{previous:[last,0],prior:[last,1]});
        last = i === run.steps.length - 1 ? "797" : "p11_select_" + i;
        if (last === "797") Object.assign(inputs,{planned:["p11_length_" + pos,0],actual:ref.inputs.length});
        output[last] = {class_type:"H3DirectorSelect",inputs};
    });
}

export function optimize(job,run,upscale=false) {
    prepared.add(job.output);
    const p = (upscale && run.upscalePerformance) || run.performance;
    if (!p) return job;
    if (p.profile === "Original") {
        // Imported MP4s may still carry a previous job's encoder request.
        if (job.workflow.extra) delete job.workflow.extra.obvpm_encoder;
        return job;
    }
    const {output,workflow} = job;
    (workflow.extra ??= {}).obvpm_encoder = p.encoder;
    if (output[1232]?.class_type === "H3LivePreview") output[1232].inputs.cadence = p.preview;
    if (!upscale && p.cache) preencode(output,run);
    const engine = output[upscale ? 1335 : 1290]?.inputs;
    if (engine) {
        const values = JSON.parse(engine.values);
        const overrides = {};
        if (p.attention !== "Workflow") overrides.attention = p.attention;
        if (p.sparse !== "Workflow") overrides.sparse_attention = "none";
        if (p.spectrum !== "Workflow") overrides.spectrum = p.spectrum === "On";
        Object.assign(engine,overrides);
        engine.values = JSON.stringify({...values,...overrides});
    }
    // Sparse cube ordering is only available during the live model call.
    // Spectrum's offline output-head replay cannot reconstruct that topology.
    const spectrum = output["1334:1329"];
    if (p.sparse.endsWith("%") && spectrum?.class_type === "SpectrumApplyMiniMaxH3")
        spectrum.inputs.offline_smoothing_replay = false;
    if (workflow.nodes?.some(n=>n.id===1221 && n.properties?.performance_revision===5)) {
        const memory = output["1334:1642"], sparse = output["1334:1643"];
        if (!!memory !== p.memory || !!sparse !== p.sparse.endsWith("%") ||
            (sparse && Number(sparse.inputs.video_budget)!==parseInt(p.sparse,10)/100))
            throw Error("P11.5 optimization nodes do not match the selected profile. Reload the workflow.");
        return job;
    }
    const target = output[1517]?.inputs;
    if (!target?.model && (p.memory || p.sparse.endsWith("%"))) throw Error("Missing H3 VRAM Headroom model link.");
    function patch(id,class_type,args) {
        output[id] = {class_type,inputs:{model:target.model,...args}};
        target.model = [id,0];
    }
    if (p.memory) patch("p11_memory","H3MemoryOptimization",{
        fused_qkv:"auto",mlp_memory:"auto",chunk_rows:4096,preserve_precision:true,
        precision_mode:"Auto",qkv_streaming_mode:"Auto",embedding_memory_mode:"Auto",kitchen_v_memory_mode:"Standard"
    });
    if (["50%","30%","15%"].includes(p.sparse)) patch("p11_sparse","H3SparseAttention",{
        video_budget:parseInt(p.sparse,10)/100,denser_early_late_steps:true
    });
    return job;
}

// Use the serialized workflow, never the active tab or another run's script.
export function manualJob(job) {
    const timeline = job?.output?.[1221];
    if (timeline?.class_type !== "H3Timeline" || prepared.has(job.output)) return job;
    const props = job.workflow?.nodes?.find(n=>Number(n.id) === 1221)?.properties;
    if (props?.sequence_version !== 11 || !props.director_plan) return job;
    const {plan,run} = JSON.parse(props.director_plan);
    const key = timeline.inputs.upscaling && props.performance_revision===5 ? "upscalePerformance" : "performance";
    const performance = settings((!run?.draft && run?.[key]) || plan?.[key]);
    if (performance.profile === "Original" && !job.workflow.extra?.obvpm_encoder) return job;
    const copy = JSON.parse(JSON.stringify(job));
    const t = timeline.inputs;
    const prompt = job.output["761:763"]?.inputs.value;
    const pin = JSON.parse(t.pin_state || "{}") || {};
    const root = !pin.role || pin.role === "none";
    // Leave complex pins and nonstandard connections on native Timeline timing.
    const ref = job.output[797];
    if (typeof prompt !== "string" || !Number.isFinite(t.duration_seconds) ||
        !(root || (pin.role === "extend" && pin.mode === "masked")) ||
        ref?.class_type !== "MiniMaxH3ReferenceToVideo" ||
        String(ref.inputs.prompt?.[0]) !== "761:763" || String(ref.inputs.length?.[0]) !== "1221")
        performance.cache = false;
    return optimize(copy,{performance,done:[],lines:root ? [] : [pin.source],
        steps:[{prompt,seconds:t.duration_seconds}]},!!t.upscaling);
}
