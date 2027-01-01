import {optimize} from "./performance.js";

export const modes = ["Upscale + Export","Nur Export","Aus"];

export function outputURL(path) {
    const parts = path.split("/");
    const filename = parts.pop();
    return "/view?" + new URLSearchParams({filename, subfolder:parts.join("/"), type:"output"});
}

export function prepareDelivery(plan, run) {
    if (![8,9,10,11].includes(plan.version)) return;
    if (!modes.includes(plan.delivery)) throw Error("Ungültige P8-Ausgabe.");
    const upscale = plan.delivery === modes[0];
    run.delivery = {
        version:plan.version,
        upscale, base:plan.delivery === modes[1] || (upscale && !!plan.baseExport)
    };
}

export function unfinished(run) {
    const d = run?.delivery;
    return !!d && !!((d.base && !d.basePath) || (d.upscale && !d.finalPath));
}

export async function checkSources(api, lines) {
    for (const clip of lines) {
        if (!/\.mp4$/i.test(clip)) throw Error("P8-Upscale benötigt vollständige MP4-Einträge.");
        const path = clip.replace(/\.mp4$/i,".cond.safetensors");
        const response = await api.fetchApi(outputURL(path), {method:"HEAD",cache:"no-store"});
        if (!response.ok || response.headers.get("content-length") === "0")
            throw Error("Conditioning fehlt: " + path + ". Mit New starten oder Nur Export wählen.");
    }
}

function prefix(run) {
    return "P" + (run.delivery?.version ?? 8) + "_" + run.id;
}

export function exportOptions(run, timeline) {
    const data = {sequence:run.lines.join("\n"), base_folder:run.folder,
        preview_filename:prefix(run) + "_preview",export_filename_prefix:prefix(run) + "_Base"};
    for (const key of ["crf","level_lock","level_lock_frames","level_lock_flicker","level_lock_local",
        "crossfade","crossfade_frames","audio_declick"])
        if (timeline[key] !== undefined) data[key] = timeline[key];
    return data;
}

export function upscaleJob(snapshot, run, id) {
    const job = JSON.parse(JSON.stringify(snapshot));
    const {output,workflow} = job;
    const t = output[1221]?.inputs;
    if (!t?.upscaling || output[1434]?.class_type !== "H3JointRender" ||
        output[1342]?.class_type !== "H3ResultPreview" || String(output[1342].inputs.path?.[0]) !== "1434" ||
        output[1351]?.class_type !== "MinimaxH3LatentUpscaler3D" ||
        !output[1351].inputs.enable_temporal_chunking || output[1349]?.class_type !== "H3JointLatent")
        throw Error("Upscale-Zweig prüfen: Joint Render, Vorschau und Temporal Chunking müssen aktiv sein.");
    if (output["761:1217"]?.inputs.value !== run.folder)
        throw Error("Upscale-Projektordner stimmt nicht mit dem Lauf überein.");
    const write = (nodeId, name, index, value) => {
        output[nodeId].inputs[name] = value;
        const n = workflow.nodes.find(n=>n.id===nodeId);
        n.widgets_values[index] = value;
        if (n.widgets_values_named) n.widgets_values_named[name] = value;
    };
    write(1221,"sequence",0,run.lines.join("\n"));
    write(1221,"pin_state",6,"{}");
    write(1221,"geiru_settings",19,JSON.stringify({...run.geiru,nonce:id}));
    write(1434,"filename_prefix",1,prefix(run) + "_Final");
    return optimize(job,run,true);
}

export function finalClip(history,run) {
    const path = history.outputs?.["1342"]?.h3_result?.[0]?.clip;
    const name = path?.split("/").at(-1);
    if (!history.status?.completed || history.status.status_str !== "success" ||
        !name?.startsWith(prefix(run) + "_Final_") || !/_Final_\d+\.mp4$/i.test(name))
        throw Error("Kein bestätigter Gesamtexport. Upscale in der Historie prüfen und mit Resume fortsetzen.");
    return path;
}
