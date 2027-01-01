// P11.5 uses actual canvas nodes. Retain the previous value while a profile
// owns a field, so returning to Workflow restores the user's setting.
import {settings} from "./performance.js";

const widget = (node,key) => node?.widgets?.find(w=>w.name===key);

export function syncCanvas(timeline,plan,run) {
    const graph = timeline.graph;
    if (!graph || timeline.properties.performance_revision !== 5) return false;
    const get = id=>graph.getNodeById(id);
    const sub = get(1334)?.subgraph;
    if (!sub?.getNodeById(1642) || !sub.getNodeById(1643)) return false;
    const base = timeline.properties.performance_original ??= {};
    const locked = run && !run.draft;
    let edited = false;
    function assign(node,key,value,field) {
        const w = widget(node,key);
        if (!w) return;
        if (value === undefined && !(field in base)) return;
        if (!(field in base)) base[field] = w.value;
        const next = value ?? base[field];
        if (value === undefined) delete base[field];
        if (w.value !== next) {
            w.value = next;
            w.callback?.(next);
        }
    }
    const up = !!widget(timeline,"upscaling")?.value;
    for (const [id,key] of [[1290,"performance"],[1335,"upscalePerformance"]]) {
        const engine = get(id);
        const p = settings((locked && run[key]) || plan[key]);
        const values = widget(engine,"values");
        if (!values) continue;
        const current = JSON.parse(values.value || "{}");
        const fields = {attention:p.attention==="Workflow" ? undefined : p.attention,
            sparse_attention:p.sparse==="Workflow" ? undefined : "none",
            spectrum:p.spectrum==="Workflow" ? undefined : p.spectrum==="On"};
        const seen = engine.properties.p115Applied ??= {};
        for (const [name,value] of Object.entries(fields)) {
            const field = id+"."+name;
            if (!locked && name in seen && current[name] !== seen[name] && current[name] !== value) {
                // A direct engine edit or a preset change takes precedence.
                p.profile = "Custom";
                p[name==="sparse_attention" ? "sparse" : name] = "Workflow";
                plan[key] = p;
                delete base[field];
                delete seen[name];
                edited = true;
                continue;
            }
            if (!widget(engine,name)) continue;
            assign(engine,name,value,field);
            if (value === undefined) delete seen[name];
            else seen[name] = value;
        }
        const sparse = p.sparse.endsWith("%");
        const vsa = widget(engine,"sparse_attention");
        if (vsa) {
            const label = sparse ? "VSA (H3 Sparse " + p.sparse + ")" : "VSA";
            if (vsa.label !== label) vsa.label = label;
        }
        if (up !== (id===1335)) continue;
        for (const [nodeId,enabled] of [[1642,p.memory],[1643,sparse]]) {
            const node = sub.getNodeById(nodeId);
            const mode = enabled ? 0 : 4;
            if (node.mode !== mode) node.mode = mode;
        }
        assign(sub.getNodeById(1643),"video_budget",sparse ? parseInt(p.sparse,10)/100 : undefined,"budget");
        assign(sub.getNodeById(1329),"offline_smoothing_replay",sparse ? false : undefined,"replay");
        assign(get(1232),"cadence",p.profile==="Original" ? undefined : p.preview,"preview");
    }
    return edited;
}