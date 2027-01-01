import {app} from "../../scripts/app.js";
import {api} from "../../scripts/api.js";
import {defaults, parseScript, windows} from "./sequence.js";
import {adoptTimeline, clipSettings, syncProposal, timelineLines} from "./manual.js";
import {syncCanvas} from "./performance_canvas.js";
import {manualJob,profiles,settings as performanceSettings} from "./performance.js";
import {Runner,prepareRun} from "./runner.js";
import {forkRun} from "./quality.js";
import {modes,outputURL,unfinished,checkSources} from "./delivery.js";
import {ServerRunner} from "./server.js";
import {livePreview} from "./live.js";

// Only translate Director messages. Saved checkpoints and API values keep their original format.
const messages = new Map([["Abgeschlossen", "Completed"],
    ["Stop angefordert", "Stop requested"],
    ["Der Variantenstart und die früheren Segmente müssen erhalten bleiben.", "Keep the variant starting point and all earlier segments."],
    ["Motion Context fehlt oder ist ungültig: ", "Motion context is missing or invalid: "],
    ["Auftrag fehlt in Queue und Historie. Vor Resume die Ausgaben prüfen.", "Job missing from queue and history. Check the output before resuming."],
    ["Gesamtexport · Originalauflösung …", "Exporting the full video at original resolution …"],
    ["OBVPM hat keinen Exportpfad geliefert.", "OBVPM returned no export path."],
    ["Upscale · Prüfe alle Clips …", "Upscale · Checking all clips …"],
    ["Upscale · Gesamte Timeline mit Ton …", "Upscaling the full timeline with audio …"],
    ["Upscale-Auftrags-ID nicht bestätigt.", "Upscale job ID was not confirmed."],
    ["Prüfe Workflow …", "Checking workflow …"],
    ["Projektordner hat sich geändert. Ursprünglichen Ordner wiederherstellen.", "Project folder changed. Restore the original folder."],
    ["Für den Upscale muss Conditioning an Save angeschlossen sein.", "Connect conditioning to Save for upscaling."],
    ["Letzter Clip wurde ausgetauscht.", "The last clip has been replaced."],
    ["Zuerst einen Take prüfen und freigeben.", "Review and approve a take first."],
    ["Take oder Vorgänger hat sich geändert.", "The take or its source clip has changed."],
    ["ComfyUI hat die Auftrags-ID nicht bestätigt.", "ComfyUI did not confirm the job ID."],
    ["Motion Context gehört zu einem anderen Vorgänger.", "Motion context belongs to a different source clip."],
    ["Pausiert · Take prüfen und freigeben oder erneut rendern.", "Paused · Review the take and approve it or render again."],
    ["Gestoppt", "Stopped"],
    ["Pausiert", "Paused"],
    ["P9-Server oder Lauf nicht gefunden. ComfyUI-Neustart und Serverläufe prüfen.", "P9 server or run not found. Check that ComfyUI has restarted and review Server runs."],
    ["Verbindung unterbrochen · Serverstatus wird erneut abgefragt.", "Connection lost · Retrying server status check."],
    ["Serverlauf wird vorbereitet …", "Preparing server run …"],
    ["Format: [SEGMENT 01 | 7s] mit Prompt in der nächsten Zeile.", "Format: [SEGMENT 01 | 7s] with the prompt on the next line."],
    ["Keine Segmente gefunden.", "No segments found."],
    ["Start- oder Seed-Modus ungültig.", "Invalid start or seed mode."],
    ["Frühere Segmente dürfen sich nicht ändern.", "Earlier segments must stay unchanged."],
    [" prüfen: Prompt, Seed, Fenster und Dauer (0,2–150 s).", " · Check prompt, seed, window and duration (0.2–150 s)."],
    ["Kein aktives Segment.", "No active segments."],
    ["P6 benötigt ", "The workflow requires "],
    ["P6 im Generation-Modus mit unveränderten Prompt- und Save-Anschlüssen öffnen.", "Open the workflow in generation mode with the original prompt and save connections."],
    ["P6 benötigt genau eine Timeline.", "The workflow requires exactly one timeline."],
    ["In der Timeline einen Extend auswählen oder mit New starten.", "Select an Extend pin on the timeline or start with New."],
    ["Als Start einen ungeschnittenen, eindeutigen MP4-Clip wählen.", "Select a unique, untrimmed MP4 clip to start."],
    ["Render abgebrochen oder fehlgeschlagen. ComfyUI-Historie prüfen.", "Render cancelled or failed. Check ComfyUI history."],
    ["Kein eindeutiges Ergebnis mit passendem Vorgänger.", "No unique result matches the source clip."],
    ["0–5 Wiederholungen und gültiges Prüfintervall wählen.", "Select 0–5 retries and a valid review interval."],
    ["Für die Schnittprüfung Geiru Custom oder Geiru Default und Standard-Fenster wählen.", "Cut detection requires Geiru Custom or Geiru Default and the Standard window."],
    ["Kein gültiger Variantenstart.", "Invalid starting point for the variant."],
    ["Ungültige P8-Ausgabe.", "Invalid output mode."],
    ["P8-Upscale benötigt vollständige MP4-Einträge.", "Upscaling requires complete MP4 entries."],
    ["Conditioning fehlt: ", "Missing conditioning: "],
    ["Upscale-Zweig prüfen: Joint Render, Vorschau und Temporal Chunking müssen aktiv sein.", "Check the upscale branch. Enable Joint Render, preview and Temporal Chunking."],
    ["Upscale-Projektordner stimmt nicht mit dem Lauf überein.", "The upscale project folder does not match the run."],
    ["Kein bestätigter Gesamtexport. Upscale in der Historie prüfen und mit Resume fortsetzen.", "Full export not confirmed. Check upscale history and select Resume."],
    ["ComfyUI-Port fehlt.", "Missing ComfyUI port."],
    ["Pause nach dem laufenden Auftrag", "Pause after the current job"],
    ["Serverlauf nicht gefunden.", "Server run not found."],
    ["P9 ist nur lokal verfügbar.", "P9 is available locally only."],
    ["Ungültige Lauf-ID.", "Invalid run ID."],
    ["Server neu gestartet · Resume zum Prüfen und Fortsetzen.", "Server restarted · Select Resume to check and continue."],
    ["Unerwartete Lauf-ID.", "Unexpected run ID."],
    ["Dieser Lauf ist bereits aktiv.", "This run is already active."],
    ["Ein anderer P9-Lauf ist aktiv. Über Serverläufe verbinden.", "Another P9 run is active. Connect via Server runs."],
    ["Zuerst Take auswählen oder erneut rendern.", "Select a take or render again first."],
    ["Node.js 24 fehlt im PATH von ComfyUI.", "Node.js 24 is missing from ComfyUI's PATH."],
    ["Serverlauf gestartet", "Server run started"],
    ["Kein neuer P9-Lauf.", "Expected a new P9 run."],
    ["Lauf existiert bereits. Über Serverläufe verbinden.", "Run already exists. Connect via Server runs."],
    ["Vorbereitet · Start mit Resume", "Prepared · Select Resume to start"],
    ["Stand geändert. Serverlauf erneut verbinden.", "State changed. Reconnect to the server run."],
    ["Unbekannte Aktion.", "Unknown action."]]);
function directorMessage(value) {
    if (messages.has(value)) return messages.get(value);
    if (typeof value !== "string") return value;
    for (const [source, label] of messages) {
        if (value.startsWith(source) || value.endsWith(source)) {
            return value.replace(source, label).replace(". Mit New starten oder Nur Export wählen.", ". Start with New or choose Export only.");
        }
    }
    return value.replace(/^P9-Worker beendet /, "P9 worker exited ");
}

function mount(node, panel = null) {
    // Keep the plan out of H3Timeline's render inputs and widget ordering.
    const planWidget = panel ? {
        get value() { return node.properties.director_plan; },
        set value(text) { node.properties.director_plan = text; }
    } : node.widgets.find(w => w.name === "plan");
    const host = document.createElement("div");
    if (panel) {
        panel.append(host);
    } else {
        planWidget.hidden = true;
        (planWidget.options ??= {}).hidden = true;
        const input = planWidget.element ?? planWidget.inputEl;
        if (input) input.style.display = "none";
        const dom = node.addDOMWidget("director","div",host,{hideOnZoom:false, serialize:false});
        dom.serialize = false;
    }
    host.style.cssText = "height:100%;width:100%;overflow:auto;background:#111b23;color:#deebef";
    for (const name of ["pointerdown","keydown","wheel"]) host.addEventListener(name, e => e.stopPropagation());
    const root = host.attachShadow({mode:"open"});
    // Outside the shadow root ComfyUI sees the host, not the focused text field.
    // Keep native text editing while preventing graph clipboard actions.
    for (const name of ["copy","cut","paste"]) root.addEventListener(name, e => e.stopPropagation());
    root.innerHTML = '<style>' +
        '*{box-sizing:border-box;font:14px/1.45 system-ui;color:inherit}main{padding:14px}'+
        'h2{font-weight:700;letter-spacing:2px;color:#75dcc8;margin:0 0 10px}'+
        'section,details{padding:10px;background:#1a2934;border-radius:8px;margin:8px 0}'+
        'div{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:5px 0}'+
        'button,select,input,textarea{background:#101a23;border:1px solid #405669;border-radius:5px;padding:6px}'+
        'button,summary,select{cursor:pointer}button:hover{border-color:#72e0ce}button:disabled{opacity:.42;cursor:default}'+
        'button.primary{background:#69dbc4;color:#102525;font-weight:bold}'+
        'input[type=number]{width:82px}input[type=checkbox],progress{accent-color:#69dbc4}'+
        'textarea{width:100%;min-height:110px;resize:vertical;margin-top:6px}'+
        'summary{font-weight:600;overflow-wrap:anywhere}small{color:#97b7c8;font-size:12px;overflow-wrap:anywhere}'+
        'progress{width:100%;height:10px}footer{position:sticky;bottom:0;background:#111b23;padding:8px 0}'+
        'output{display:block;overflow-wrap:anywhere;color:#75dcc8}fieldset{border:0;padding:0;margin:0;min-width:0}'+
        '</style><main></main>';
    const main = root.querySelector("main");
    const live = livePreview(root,api);
    const integrated = node.properties?.performance_revision === 5;
    const label = () => integrated ? "11.5" : version();
    const version = () => [7,8,9,10,11].includes(node.properties?.sequence_version) ? node.properties.sequence_version : 6;
    const key = () => "obvpm.p" + version() + ".latest." + node.id +
        (panel ? "." + node.graph?.id : "");
    let variants = [], preview = null;
    let plan = defaults(), run = null, message = "Ready", error = false;
    let expanded = new Set([0]), script = "";
    const view = {
        variants:()=>variants,
        restore:state=>load(JSON.stringify({plan:{...state.plan,execution:"Server"},run:state.run,variants:state.variants}),true),
        snapshot: async () => {
            if (node.graph !== app.graph) throw Error("Open the Director in the active main workflow.");
            return app.graphToPrompt();
        },
        async upscaleSnapshot() {
            if (node.graph !== app.graph) throw Error("Open the Director in the active workflow.");
            const toggle = node.graph.getNodeById(1221).widgets.find(w=>w.name==="upscaling");
            const before = toggle.value;
            try {
                toggle.value = true;
                toggle.callback?.(true);
                // OBVPM resolves Mute Group If and the engine preset while serializing.
                return JSON.parse(JSON.stringify(await app.graphToPrompt()));
            } finally {
                toggle.value = before;
                toggle.callback?.(before);
                await app.graphToPrompt();
            }
        },
        save(value) { run = value; if (run.review) preview = null; persist(); },
        status(text, failed=false) { message = text; error = failed; draw(); },
        refresh() { persist(); draw(); },
        timeline(state) {
            if (version() >= 10 && signature() !== expected && signature() !== state.lines.join("\n")) {
                if (activeRunner().busy && !manualRequested) {
                    manualRequested = true;
                    if (activeRunner() === localRunner) localRunner.pause = true;
                    else serverRunner.control("pause").catch(e=>view.status(e.message,true));
                }
                return;
            }
            timeline(state);
        }
    };
    const localRunner = new Runner(api,view);
    const serverRunner = new ServerRunner(api,view);
    const activeRunner = () => version() >= 9 && plan.execution !== "Browser" ? serverRunner : localRunner;

    let syncing = false, importSettings = true, replacement, manualRequested = false;
    const sequenceWidget = () => node.widgets.find(w=>w.name==="sequence");
    const lines = () => timelineLines(sequenceWidget()?.value);
    const signature = () => lines().join("\n");
    const changed = () => version() >= 10 && run && signature() !== run.lines.join("\n");
    let observed = signature(), expected = observed;

    function startRun(decision, prepare=false) {
        if (version() >= 10) {
            if (syncing || changed()) throw Error("Timeline changed. Sync or restore it before continuing.");
            if (!run && lines().length && plan.start === "New" &&
                !confirm("Start a new sequence and clear this timeline? To adopt its clips, cancel and use Sync from Timeline.")) return;
            expected = signature();
            plan.manual = false;
            persist();
        }
        return activeRunner().start(plan,run,decision,prepare);
    }

    async function enterManual() {
        const runner = activeRunner();
        if (runner.busy) {
            manualRequested = true;
            if (runner === serverRunner) {
                try { await runner.control("pause"); }
                catch (e) { manualRequested = false; throw e; }
            }
            else runner.pause = true;
            message = "Pausing after the current job. Wait for Manual Mode before rendering.";
        } else {
            plan.manual = !plan.manual;
            message = plan.manual ? "Manual Mode · Render normally and add the chosen take to the timeline." : "Ready";
        }
        persist(); draw();
    }

    async function syncTimeline() {
        if (syncing || activeRunner().busy || run?.pending || run?.draft) return;
        const before = signature(), previous = run;
        const target = replacement;
        syncing = true;
        error = false;
        message = "Checking clips and source continuity …";
        draw();
        try {
            const graph = JSON.parse(JSON.stringify(await view.snapshot()));
            const base = prepareRun(graph,plan,run);
            if (previous && activeRunner() === serverRunner && !previous.unsubmitted) {
                const state = await serverRunner.request("/"+previous.id);
                if (state.busy || state.run.pending || state.run.lines.join("\n") !== previous.lines.join("\n"))
                    throw Error("Server progress changed. Save your timeline and reconnect before syncing.");
            }
            const proposal = syncProposal(base,timelineLines(before),target);
            const result = await adoptTimeline(plan,base,proposal,{
                id:crypto.randomUUID().slice(0,8), importSettings,
                checkSources:clips=>checkSources(api,clips),
                verify:clip=>localRunner.verify(clip),
                async readSettings(clip,meta) {
                    const data = await node.readClipSettings(clip);
                    return clipSettings(meta,data?.prompt,data?.workflow);
                }
            });
            if (localRunner.disposed || node.graph !== app.graph || run !== previous || before !== signature())
                throw Error("Timeline changed during validation. Sync again.");
            const replacing = proposal.pos < base.done.length;
            const report = result.report.map(r=>"Segment "+(r.index+1)+" · "+r.clip+" · "+r.verdict+
                (importSettings ? " · Import: "+(Object.keys(r.settings).join(", ") || "no settings available") : "")).join("\n");
            if (!confirm((replacing ? "Replace from segment "+(base.steps[proposal.pos].index+1)+
                "? Later dependent takes will be detached." : "Adopt these timeline takes?")+"\n\n"+report+
                "\n\n"+(previous ? "The previous run is kept as a variant. " : "")+"Rendering will not start automatically.")) {
                message = "Sync cancelled. Timeline unchanged.";
                return;
            }
            if (previous) variants.unshift({plan:{...structuredClone(plan),manual:false},run:previous});
            else delete result.run.parent;
            plan = result.plan;
            plan.manual = false;
            run = result.run;
            preview = null;
            replacement = undefined;
            expanded = new Set([run.steps[run.done.length]?.index ?? run.steps.at(-1).index]);
            persist();
            timeline(run);
            message = run.done.length === run.steps.length ?
                (unfinished(run) ? "All segments adopted · Resume to export." : "Completed") :
                "Synced · Next segment "+(run.steps[run.done.length].index+1);
        } finally {
            syncing = false;
            draw();
        }
    }

    function manualPanel(busy) {
        const box = el(main,"section");
        const row = el(box,"div");
        const blocked = !!(syncing || run?.draft || run?.pending || busy);
        button(row,plan.manual ? "Exit Manual Mode" : "Manual Mode",enterManual,
            syncing || manualRequested || activeRunner().submitting || !!run?.draft || (!busy && !!run?.pending));
        button(row,"Sync from Timeline",syncTimeline,blocked || !lines().length);
        const label = el(row,"label","Import Settings ");
        const check = el(label,"input");
        check.type = "checkbox"; check.checked = importSettings; check.disabled = blocked;
        check.onchange = ()=>{ importSettings = check.checked; };
        if (plan.manual) el(box,"small","Render with ComfyUI, then add your preferred take in Result Preview.");
        if (!run && lines().length) el(box,"small","To adopt clips from the first segment, select New and sync. Timeline uses existing clips as the source.");
        if (changed()) {
            const current = lines();
            const oneMore = current.length === run.lines.length+1 && run.lines.every((c,i)=>c===current[i]);
            if (oneMore && run.done.length) {
                const pick = el(box,"select");
                pick.add(new Option("Next active segment",""));
                for (const [i] of run.done.entries()) pick.add(new Option("Replace Segment "+(run.steps[i].index+1),i));
                pick.value = replacement ?? "";
                pick.disabled = blocked;
                pick.onchange = ()=>{replacement = pick.value === "" ? undefined : Number(pick.value); draw();};
            }
            try {
                const {pos,clips} = syncProposal(run,current,replacement);
                const n = run.steps[pos].index+1;
                const action = pos < run.done.length ? "Replace Segment "+n : "Adopt as Segment "+n;
                el(box,"small","Timeline changed · "+clips.length+" new take(s) · "+clips[0]);
                button(box,action+(clips.length>1 ? " and following" : ""),syncTimeline,blocked);
            } catch (e) { el(box,"small",e.message); }
            button(box,"Restore Director Timeline",()=>{
                if (confirm("Replace the current timeline with the saved Director clips? Files stay on disk.")) {
                    timeline(run); replacement = undefined; draw();
                }
            },busy || syncing);
        } else if (run && !run.pending && !run.draft) {
            el(box,"small","Timeline in sync · "+run.done.length+" of "+run.steps.length+" segments");
        }
    }

    function timeline(state) {
        const tl = node.graph.getNodeById(1221);
        const widget = name => tl.widgets.find(w => w.name === name);
        const sequence = widget("sequence");
        const step = state.steps[state.done.length] ?? state.steps.at(-1);
        widget("pin_state").value = state.lines.length ? JSON.stringify({source:state.lines.at(-1),role:"extend",
            mode:"masked",window:step.window}) : "{}";
        widget("geiru_settings").value = JSON.stringify(state.geiru);
        sequence.value = state.lines.join("\n");
        observed = expected = signature();
        sequence.callback?.(sequence.value);
        node.graph.change();
    }

    function persist() {
        planWidget.value = JSON.stringify({plan,run,variants});
        try { localStorage.setItem(key(), planWidget.value); }
        catch { message = "Browser storage is full. Save the workflow or export the JSON."; error = true; }
        node.setDirtyCanvas(true);
    }

    function load(text, checkpoint) {
        const data = JSON.parse(text || "{}");
        const next = {...defaults(), ...(data.plan ?? data)};
        if (!Array.isArray(next.segments) || !next.segments.every(s => typeof s?.text === "string")
            || typeof next.global !== "string") throw Error("Invalid Director JSON.");
        const state = checkpoint ? data.run ?? null : null;
        if (state && (!/^[0-9a-f]{8}$/.test(state.id) || !Array.isArray(state.steps) ||
            !Array.isArray(state.done) || !Array.isArray(state.lines) ||
            !state.steps.length || state.done.length > state.steps.length ||
            state.lines.some(x => typeof x !== "string") ||
            state.steps.slice(0,state.draft ? state.done.length+1 : undefined).some(s => !Number.isSafeInteger(s?.index) || s.index < 0 ||
                s.index >= next.segments.length || typeof s.prompt !== "string") ||
            (state.pending && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(state.pending))))
            throw Error("Invalid Director progress data.");
        if (state?.delivery && version() < 8) throw Error("This run requires P8 or later.");
        if (integrated) next.upscalePerformance = performanceSettings(next.upscalePerformance);
        if (version() === 11) next.performance = performanceSettings(next.performance);
        if (version() >= 9 && next.execution !== "Browser") next.execution = "Server";
        if (version() >= 7) {
            Object.assign(next,{version:version(),check:next.check ?? true,retries:next.retries ?? 2,
                reviewEvery:next.reviewEvery ?? "0"});
            if (version() >= 8) {
                next.delivery ??= modes[0];
                next.baseExport ??= true;
            }
        } else if (state?.quality) throw Error("This run requires the P7 workflow.");
        else delete next.version;
        variants = version() >= 7 && Array.isArray(data.variants) ? data.variants : [];
        preview = null;
        plan = next;
        run = state;
        replacement = undefined;
        expected = observed = signature();
        expanded = new Set([0]);
        message = !run ? "Ready" : run.review ? "Review the take for approval" :
            run.done.length === run.steps.length && unfinished(run) ? "Export pending · Select Resume" :
            run.draft ? "Edit variant" : run.done.length === run.steps.length ?
            "Completed" : "Saved run · Select Resume to continue";
        error = false;
        draw();
    }

    function el(parent, tag, text) {
        const x = document.createElement(tag);
        if (text !== undefined) x.textContent = text;
        parent.append(x);
        return x;
    }
    function button(parent, text, action, disabled=false) {
        const b = el(parent, "button", text);
        b.disabled = disabled;
        b.onclick = async () => {
            try { await action(); }
            catch (e) { message = e.message; error = true; draw(); }
        };
        return b;
    }
    function edit(parent, label, obj, name, type, placeholder="") {
        const l = el(parent,"label",label + " ");
        const list = Array.isArray(type);
        const x = el(l, list ? "select" : type === "textarea" ? type : "input");
        if (list) for (const item of type) x.add(new Option(item === "Nur Export" ? "Export only" : item === "Aus" ? "Off" : item || "Auto",item));
        else if (type !== "textarea") x.type = type;
        x.placeholder = placeholder;
        if (type === "checkbox") x.checked = !!obj[name];
        else x.value = obj[name] ?? "";
        x.oninput = () => {
            if (type === "checkbox") obj[name] = x.checked;
            else if (!x.value && type !== "textarea") delete obj[name];
            else obj[name] = type === "number" ? Number(x.value) : x.value;
            persist();
        };
        if (type !== "textarea") x.onchange = draw;
        return x;
    }

    function qualityPanel(busy) {
        if (!run && !variants.length) return;
        const panel = el(main,"section");
        const top = el(panel,"div");
        const unavailable = busy || !!run?.pending;
        if (variants.length) {
            const choices = el(top,"select");
            for (const [i,v] of variants.entries())
                choices.add(new Option((version() >= 9 ? (v.plan.execution ?? "Server") + " · " : "") +
                    v.run.id + " · " + v.run.done.length + " clips",i));
            button(top,"Load variant",()=>{
                const saved = variants[Number(choices.value)];
                const other = variants.filter(v => v !== saved);
                if (run) other.push({plan,run});
                if (!run && !confirm("Replace the current plan with this variant?")) return;
                load(JSON.stringify({...saved,variants:other}),true);
                timeline(run);
                persist(); draw();
            },unavailable);
        }
        if (!run) return;
        if (run.parent) el(panel,"small","Variant of " + run.parent);
        if (!run.draft) {
            const from = el(top,"select");
            for (const [pos,step] of run.steps.entries()) {
                if (pos > run.done.length) break;
                from.add(new Option("From segment " + (step.index+1),pos));
            }
            from.selectedIndex = from.options.length-1;
            button(top,"New variant",()=>{
                const branch = forkRun(run,Number(from.value),crypto.randomUUID().slice(0,8));
                variants.push({plan:structuredClone(plan),run});
                run = branch;
                preview = null;
                message = "Editing a variant · The previous run is saved.";
                error = false;
                expanded = new Set([run.steps[run.done.length].index]);
                timeline(run); persist(); draw();
            },unavailable);
        }
        const takes = (run.takes ?? []).flatMap((list,pos) =>
            list?.map((t,index)=>({t,pos,index})) ?? []);
        if (!takes.length) return;
        const row = el(panel,"div");
        const list = el(row,"select");
        list.style.maxWidth = "100%";
        const names = {clean:"no cut",cut:"possible cut",missing:"check missing",unchecked:"unchecked"};
        for (const {t,pos,index} of takes) {
            list.add(new Option("S" + (run.steps[pos].index+1) + " · T" + (index+1) +
                " · Seed " + t.seed + " · " + names[t.verdict] + (t.accepted ? " ✓" : ""),t.clip));
        }
        list.selectedIndex = takes.length-1;
        if (preview && takes.some(x=>x.t.clip===preview)) list.value = preview;
        list.onchange = () => { preview = list.value; draw(); };
        const {t,pos,index} = takes[list.selectedIndex];
        button(row,preview ? "Close" : "Preview",()=>{
            preview = preview ? null : t.clip; draw();
        });
        if (t.cuts?.length) el(panel,"small","Possible cut at " + t.cuts.join(" / ") + " s");
        if (preview) {
            const player = el(panel,"video");
            player.controls = true;
            player.style.cssText = "width:100%;max-height:230px;background:black";
            const parts = t.clip.split("/");
            const filename = parts.pop();
            player.src = api.apiURL("/view?" + new URLSearchParams({
                filename,subfolder:parts.join("/"),type:"output"
            }));
        }
        if (run.review) {
            const actions = el(panel,"div");
            button(actions,"Approve & continue",()=>{
                if (["cut","missing"].includes(t.verdict) &&
                    !confirm("Accept this take despite a missing check or a possible cut?")) return;
                preview = null;
                return startRun(index);
            },busy || pos !== run.done.length);
            button(actions,"New take (seed +1)",()=>{
                preview = null;
                return startRun("retry");
            },busy);
        }
    }

    function executionMode(disabled) {
        const row = el(main,"div");
        const label = el(row,"label","Execution mode ");
        const select = el(label,"select");
        for (const mode of ["Browser","Server"]) select.add(new Option(mode,mode));
        select.value = plan.execution ?? "Server";
        select.disabled = disabled;
        select.onchange = () => {
            if (activeRunner().busy || run?.pending) return draw();
            if (run && !run.draft) {
                if (!confirm("Save run " + run.id + " as a variant and open the plan in the other mode? Select Render All to start the new run.")) {
                    select.value = plan.execution;
                    return;
                }
                variants.unshift({plan:structuredClone(plan),run});
                run = null;
                preview = null;
            }
            plan.execution = select.value;
            message = run?.draft ? "Edit variant" : "Ready";
            error = false;
            persist();
            node.graph?.change();
            draw();
        };
        if (disabled) el(row,"small","Wait for the current job to finish before switching modes.");
        else if (select.value === "Browser") el(row,"small","Keep this workflow and browser tab open.");
    }

    const quick = panel?.parentElement?.querySelector(".p11-performance");
    const upQuick = panel?.parentElement?.querySelector(".p115-upscale");
    if (integrated) node.syncPerformance = () => {
        if (syncCanvas(node,plan,run)) { persist(); draw(); }
    };
    if (upQuick) upQuick.onchange = () => {
        plan.upscalePerformance = performanceSettings({...plan.upscalePerformance,profile:upQuick.value});
        persist();
        draw();
    };
    if (quick) quick.onchange = () => {
        plan.performance = performanceSettings({...plan.performance,profile:quick.value});
        persist();
        draw();
    };

    function draw() {
        if (integrated && syncCanvas(node,plan,run)) persist();
        const scroll = host.scrollTop;
        const runner = activeRunner();
        const remote = runner === serverRunner;
        live.follow(version() >= 9 && runner.busy ? run : null);
        main.replaceChildren();
        const p7 = version() >= 7;
        el(main,"h2","SEQUENCE DIRECTOR   /   P" + label());
        if (manualRequested && !runner.busy) {
            manualRequested = false;
            plan.manual = true;
            persist();
        }
        const busy = runner.busy || syncing;
        if (quick) {
            quick.disabled = busy || (!!run && !run.draft);
            quick.value = ((!run?.draft && run?.performance) || plan.performance)?.profile ?? "Original";
            if (upQuick) {
                upQuick.disabled = quick.disabled;
                upQuick.value = ((!run?.draft && run?.upscalePerformance) || plan.upscalePerformance)?.profile ?? "Original";
            }
            quick.title = quick.disabled ? "Saved run profile. Start a new plan or variant to change it." :
                "Shared by manual and Director renders. Edit Custom in the Director.";
        }
        const conflict = !!changed();
        if (version() >= 10) manualPanel(busy);
        if (version() >= 9) executionMode(busy || conflict || !!run?.pending);
        const locked = !!run && (run.done.length < run.steps.length || unfinished(run));
        if (remote) {
            const server = el(main,"section");
            const bar = el(server,"div");
            button(bar,"Server runs",async()=>{
                await serverRunner.list();
                if (!serverRunner.jobs.length) message = "No server runs yet.";
                draw();
            },busy);
            if (serverRunner.jobs.length) {
                const list = el(bar,"select");
                list.style.maxWidth = "100%";
                for (const job of serverRunner.jobs) list.add(new Option(
                    (job.busy ? "● " : "") + job.id + " · " + job.done + "/" + job.total +
                    " · " + new Date(job.updated).toLocaleString(),job.id));
                button(bar,"Connect",()=>serverRunner.connect(list.value),busy || conflict);
            }
            el(server,"small",runner.submitting ? "Submitting · Wait for server confirmation." :
                busy && run ? "Server run " + run.id + " · You can close the browser." :
                "Keep ComfyUI running. To reconnect, select Server runs → Connect.");
        } else if (version() >= 9) {
            el(main,"small","Browser mode · Keep this workflow open in this tab until the run finishes.");
        }
        const tools = el(main,"div");
        button(tools,"Load last save",() => {
            const saved = localStorage.getItem(key());
            if (!saved) throw Error("No local save found.");
            if (!confirm("Replace the current plan with the latest local save?")) return;
            load(saved,true);
            if (run && (p7 || run.done.length)) timeline(run);
            draw();
        },busy || conflict);
        button(tools,"Save JSON",() => {
            const a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob([JSON.stringify({plan,run,variants},null,2)],{type:"application/json"}));
            a.download = "P" + version() + "-" + (run?.id ?? "Plan") + ".json";
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href),1000);
        });
        if (run) button(tools,"Detach run",() => {
            if (!confirm("Detach run progress from the plan? Your clips will be kept.")) return;
            if (p7 && !run.pending && !run.draft) variants.push({plan:structuredClone(plan),run});
            run = null; preview = null; message = "Ready"; error = false; persist(); draw();
        },busy);
        if (p7) qualityPanel(busy || conflict);
        const fields = el(main,"fieldset");
        fields.disabled = busy || (!!run && !run.draft);
        const settings = el(fields,"section");
        if (version() === 11) for (const key of integrated ? ["performance","upscalePerformance"] : ["performance"]) {
            const up = key === "upscalePerformance";
            const p = plan[key] ??= performanceSettings();
            const row = el(settings,"div");
            if (integrated) {
                el(row,"strong",(up ? "Upscale" : "Generation") + " · " + p.profile);
            } else {
                const profile = edit(row,"Performance",p,"profile",[...Object.keys(profiles),"Custom"]);
                profile.onchange = () => {
                    plan[key] = performanceSettings(p);
                    persist();
                    draw();
                };
            }
            const custom = p.profile === "Custom";
            if (custom) {
                edit(row,"Attention",p,"attention",["Workflow","comfy_kitchen","sage","pytorch"]);
                edit(row,"Memory optimization",p,"memory","checkbox");
                const more = el(settings,"div");
                edit(more,"Sparse budget",p,"sparse",["Workflow","Off","50%","30%","15%"]);
                edit(more,"Spectrum",p,"spectrum",["Workflow","Off","On"]);
                if (!up) edit(more,"Pre-encode prompts",p,"cache","checkbox");
                const media = el(settings,"div");
                edit(media,"Live previews",p,"preview",["Auto","Full","Balanced","Fast","Final","Off"]);
                edit(media,"H.264",p,"encoder",["CPU","NVENC"]);
            } else {
                el(settings,"small",p.profile === "Original" ? "Use workflow settings." :
                    p.attention + " · Sparse " + p.sparse + " · Spectrum " + p.spectrum +
                    (up ? " · Preview " : " · Pre-encode · Preview ") + p.preview + " · " + p.encoder);
            }
        }
        if (version() >= 8) {
            const output = el(settings,"div");
            edit(output,"After the last segment",plan,"delivery",modes);
            if (plan.delivery === modes[0]) {
                edit(output,"Also export original",plan,"baseExport","checkbox");
                el(settings,"small","Set the target size and refinement in H3 Upscale Options. Each clip needs .cond and .mctx files.");
            }
        }
        const row = el(settings,"div");
        edit(row,"Start",plan,"start",["Timeline","New","Selected"]).disabled = !!run?.draft;
        edit(row,"Sec.",plan,"seconds","number");
        edit(row,"Window",plan,"window",windows);
        const seeds = el(settings,"div");
        edit(seeds,"Seed",plan,"mode",["Increment","Fixed","Random","Manual"]);
        edit(seeds,"Base seed",plan,"seed","number").style.width = "160px";
        if (p7) {
            const controls = el(settings,"div");
            edit(controls,"Check for cuts",plan,"check","checkbox");
            edit(controls,"Retries",plan,"retries","number").disabled = !plan.check;
            edit(controls,"Review every",plan,"reviewEvery",["0","1","5"]);
            el(settings,"small","0 = automatic · 1 = every segment · 5 = every fifth segment");
        }
        el(settings,"small",plan.start === "New" ? "Start a new timeline with REF2VA. Existing clips stay on disk." :
            plan.start === "Selected" ? "Continue from the Extend pin. Later entries will be removed from the timeline." :
            "Use Masked Extend from the last timeline clip.");
        const global = el(fields,"details");
        el(global,"summary","Global Prompt");
        edit(global,"",plan,"global","textarea","Shared instructions for all segments");
        const imp = el(fields,"details");
        imp.hidden = !!run?.draft;
        el(imp,"summary","Import script or JSON");
        const area = el(imp,"textarea");
        area.placeholder = "[GLOBAL]\n…\n[SEGMENT 01 | 7s]\n…\n[SEGMENT 02 | 5s]\n…";
        area.value = script;
        area.oninput = () => { script = area.value; };
        button(imp,"Replace plan",() => {
            if (!script.trim()) throw Error("Paste a script or JSON first.");
            if (script.trimStart().startsWith("{")) {
                load(script,true);
                if (run && p7) timeline(run);
            }
            else {
                const parsed = parseScript(script);
                plan.global = parsed.global;
                plan.segments = parsed.segments;
            }
            script = ""; expanded = new Set([0]); persist(); draw();
        });
        let total = 0, count = 0;
        const stats = el(fields,"small");
        const items = plan.segments;
        const first = run?.draft ? run.steps[run.done.length].index : 0;
        items.forEach((s,i) => {
            const d = el(fields,"details");
            d.open = expanded.has(i);
            d.ontoggle = () => {
                if (d.isConnected) d.open ? expanded.add(i) : expanded.delete(i);
            };
            const seconds = s.seconds ?? plan.seconds;
            const idx = run?.steps.findIndex(step => step.index === i);
            const done = run?.done[idx];
            const active = run && idx === run.done.length && run.pending;
            const status = s.enabled === false ? "Off" : done ? "✓" : active ? "◉" : "○";
            const head = el(d,"summary");
            const title = () => head.textContent = status + "  " + String(i+1).padStart(2,"0") +
                "   ·   " + seconds + " s   ·   " + (s.text.trim().slice(0,55) || "Enter a prompt");
            title();
            if (s.enabled !== false) { total += Number(seconds); count++; }
            if (run?.steps[idx]) el(d,"small","Seed " + run.steps[idx].seed + (done ? " · " + done : ""));
            if (run?.draft && i < first) {
                el(d,"small","Inherited from the previous variant");
                return;
            }
            const r = el(d,"div");
            edit(r,"Enabled",s,"enabled","checkbox").disabled = !!run?.draft && i === first;
            edit(r,"Sec.",s,"seconds","number",String(plan.seconds));
            edit(r,"Window",s,"window",["",...windows]);
            edit(r,"Full prompt",s,"full","checkbox");
            if (plan.mode === "Manual") edit(r,"Seed",s,"seed","number").style.width = "165px";
            edit(d,"",s,"text","textarea","Segment prompt").addEventListener("input",title);
            const bar = el(d,"div");
            const move = (offset,copy=false) => {
                if (!copy) items.splice(i,1);
                items.splice(i+offset,0,{...s});
                expanded = new Set([i+offset]); persist(); draw();
            };
            button(bar,"↑",()=>move(-1),!i || (!!run?.draft && i <= first+1));
            button(bar,"↓",()=>move(1),i===items.length-1 || (!!run?.draft && i === first));
            button(bar,"Duplicate",()=>move(1,true));
            button(bar,"Remove",()=>{
                if (s.text && !confirm("Remove this segment?")) return;
                items.splice(i,1); persist(); draw();
            },!!run?.draft && i === first);
        });
        stats.textContent = count + " active · " + total.toFixed(1) + " s planned";
        button(fields,"+ Segment",()=>{
            expanded = new Set([items.length]); items.push({text:"",enabled:true});
            persist(); draw(); host.scrollTop = host.scrollHeight;
        });
        const footer = el(main,"footer");
        if (run) {
            el(footer,"small",run.id + " · " + run.done.length + " / " + run.steps.length);
            for (const [label,path] of [["Original",run.delivery?.basePath],["Upscale",run.delivery?.finalPath]]) {
                if (!path) continue;
                const link = el(el(footer,"div"),"a",label + " · " + path.split("/").at(-1));
                link.href = api.apiURL(outputURL(path));
                link.target = "_blank";
                link.rel = "noopener";
                link.style.overflowWrap = "anywhere";
            }
            const progress = el(footer,"progress");
            progress.max = run.steps.length; progress.value = run.done.length;
        }
        const msg = el(footer,"output",directorMessage(message));
        if (error) msg.style.color = "#ffb998";
        const buttons = el(footer,"div");
        button(buttons,run?.draft ? "▶ Render variant" : "▶ Render All",
            ()=>startRun(),busy || conflict || !!plan.manual || (!!run && !run.draft)).className = "primary";
        if (remote && (!run || run.draft))
            button(buttons,"Prepare only",()=>startRun(undefined,true),busy || conflict || !!plan.manual);
        if (remote && run && !run.draft && !run.unsubmitted && runner.id !== run.id)
            button(buttons,"Load server state",()=>runner.connect(run.id),busy || conflict);
        else button(buttons,version() >= 10 ? "Resume from Timeline" : "Resume",()=>startRun(),busy || conflict || !locked || run?.review || run?.draft);
        button(buttons,"Pause",async()=>{
            if (remote) await runner.control("pause");
            else runner.pause=true;
            message="Pause after this segment"; draw();
        },!runner.busy || runner.submitting);
        button(buttons,"Stop",async()=>{
            message="Stop requested";draw();
            if (remote) await runner.control("stop");
            else await runner.stop();
        },!runner.busy || runner.submitting);
        host.scrollTop = scroll;
    }
    const configure = node.onConfigure;
    node.onConfigure = function(...args) {
        const result = configure?.apply(this,args);
        if (!activeRunner().busy) {
            try { load(planWidget.value,true); }
            catch (e) { message = e.message; error = true; draw(); }
        }
        return result;
    };
    // Timeline edits also arrive via Result Preview, undo and direct widget edits.
    const watch = version() >= 10 ? setInterval(()=>{
        if (node.graph !== app.graph) return;
        node.syncPerformance?.();
        if (observed === signature()) return;
        observed = signature();
        replacement = undefined;
        if (changed() && activeRunner().busy && !activeRunner().submitting && !manualRequested)
            enterManual().catch(e=>view.status(e.message,true));
        draw();
    },500) : null;
    const remove = node.onRemoved;
    node.onRemoved = function(...args) {
        localRunner.disposed = serverRunner.disposed = true;
        clearInterval(watch);
        live.dispose();
        clearTimeout(serverRunner.timer);
        return remove?.apply(this,args);
    };
    if (panel) {
        try { load(planWidget.value,true); }
        catch (e) { message = e.message; error = true; draw(); }
    } else {
        node.setSize([680,970]);
        draw();
    }
}

app.registerExtension({
    name:"obvpm.p6.director",
    setup() {
        const serialize = app.graphToPrompt;
        app.graphToPrompt = function(...args) {
            app.graph?.getNodeById(1221)?.syncPerformance?.();
            return serialize.apply(this,args);
        };
        const queue = api.queuePrompt;
        api.queuePrompt = function(number,job,...options) {
            return queue.call(this,number,manualJob(job),...options);
        };
    },
    loadedGraphNode(node) {
        if (node.type !== "H3Timeline" || Number(node.id) !== 1221 ||
            ![9,10,11].includes(node.properties?.sequence_version) || !node.properties.director_plan) return;
        const container = node.widgets?.find(w => w.name === "mctx_timeline")?.element;
        if (!container || container.querySelector(".p9-director")) return;
        const panel = document.createElement("aside");
        panel.className = "p9-director";
        panel.style.cssText = "position:absolute;right:0;top:0;bottom:0;width:46%;user-select:text;z-index:2";
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.style.cssText = "flex:none;background:#17323a;color:#75dcc8;border:1px solid #405669;border-radius:5px;padding:5px;cursor:pointer";
        const show = open => {
            panel.hidden = !open;
            container.style.boxSizing = "border-box";
            container.style.paddingRight = open ? "47%" : "";
            toggle.textContent = (open ? "Hide P" : "Show P") + (node.properties.performance_revision===5 ? "11.5" : node.properties.sequence_version) + " Director";
            toggle.setAttribute("aria-expanded",String(open));
        };
        toggle.onclick = () => show(panel.hidden);
        if (node.properties.sequence_version === 11) {
            const bar = document.createElement("div");
            bar.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex:none";
            const select = document.createElement("select");
            select.className = "p11-performance";
            select.setAttribute("aria-label","Timeline performance");
            for (const name of [...Object.keys(profiles),"Custom"]) select.add(new Option(name,name));
            if (node.properties.performance_revision===5) {
                const up = select.cloneNode(true);
                up.className = "p115-upscale";
                up.setAttribute("aria-label","Upscale performance");
                bar.append(toggle,"Generation",select,"Upscale",up);
            } else bar.append(toggle,"Performance",select);
            container.prepend(bar);
        } else container.prepend(toggle);
        container.append(panel);
        show(true);
        mount(node,panel);
    },
    beforeRegisterNodeDef(type, data) {
        if (data.name !== "H3SequenceDirector") return;
        const created = type.prototype.onNodeCreated;
        type.prototype.onNodeCreated = function(...args) {
            const ret = created?.apply(this,args);
            mount(this);
            return ret;
        };
    }
});
