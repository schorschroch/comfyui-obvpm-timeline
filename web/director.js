import {app} from "../../scripts/app.js";
import {api} from "../../scripts/api.js";
import {defaults, parseScript, windows} from "./sequence.js";
import {Runner} from "./runner.js";
import {forkRun} from "./quality.js";
import {modes,outputURL,unfinished} from "./delivery.js";
import {ServerRunner} from "./server.js";
import {livePreview} from "./live.js";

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
    const version = () => [7,8,9].includes(node.properties?.sequence_version) ? node.properties.sequence_version : 6;
    const key = () => "obvpm.p" + version() + ".latest." + node.id +
        (panel ? "." + node.graph?.id : "");
    let variants = [], preview = null;
    let plan = defaults(), run = null, message = "Bereit", error = false;
    let expanded = new Set([0]), script = "";
    const view = {
        variants:()=>variants,
        restore:state=>load(JSON.stringify({plan:{...state.plan,execution:"Server"},run:state.run,variants:state.variants}),true),
        snapshot: async () => {
            if (node.graph !== app.graph) throw Error("Director im aktiven Hauptworkflow öffnen.");
            return app.graphToPrompt();
        },
        async upscaleSnapshot() {
            if (node.graph !== app.graph) throw Error("Director im aktiven Workflow öffnen.");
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
        timeline
    };
    const localRunner = new Runner(api,view);
    const serverRunner = new ServerRunner(api,view);
    const activeRunner = () => version() === 9 && plan.execution !== "Browser" ? serverRunner : localRunner;

    function timeline(state) {
        const tl = node.graph.getNodeById(1221);
        const widget = name => tl.widgets.find(w => w.name === name);
        const sequence = widget("sequence");
        const step = state.steps[state.done.length] ?? state.steps.at(-1);
        widget("pin_state").value = state.lines.length ? JSON.stringify({source:state.lines.at(-1),role:"extend",
            mode:"masked",window:step.window}) : "{}";
        widget("geiru_settings").value = JSON.stringify(state.geiru);
        sequence.value = state.lines.join("\n");
        sequence.callback?.(sequence.value);
        node.graph.change();
    }

    function persist() {
        planWidget.value = JSON.stringify({plan,run,variants});
        try { localStorage.setItem(key(), planWidget.value); }
        catch { message = "Browserspeicher voll. Workflow oder JSON sichern."; error = true; }
        node.setDirtyCanvas(true);
    }

    function load(text, checkpoint) {
        const data = JSON.parse(text || "{}");
        const next = {...defaults(), ...(data.plan ?? data)};
        if (!Array.isArray(next.segments) || !next.segments.every(s => typeof s?.text === "string")
            || typeof next.global !== "string") throw Error("Ungültiges Director-JSON.");
        const state = checkpoint ? data.run ?? null : null;
        if (state && (!/^[0-9a-f]{8}$/.test(state.id) || !Array.isArray(state.steps) ||
            !Array.isArray(state.done) || !Array.isArray(state.lines) ||
            !state.steps.length || state.done.length > state.steps.length ||
            state.lines.some(x => typeof x !== "string") ||
            state.steps.slice(0,state.draft ? state.done.length+1 : undefined).some(s => !Number.isSafeInteger(s?.index) || s.index < 0 ||
                s.index >= next.segments.length || typeof s.prompt !== "string") ||
            (state.pending && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(state.pending))))
            throw Error("Ungültiger Director-Fortschritt.");
        if (state?.delivery && version() < 8) throw Error("Dieser Lauf benötigt P8 oder höher.");
        if (version() === 9 && next.execution !== "Browser") next.execution = "Server";
        if (version() >= 7) {
            Object.assign(next,{version:version(),check:next.check ?? true,retries:next.retries ?? 2,
                reviewEvery:next.reviewEvery ?? "0"});
            if (version() >= 8) {
                next.delivery ??= modes[0];
                next.baseExport ??= true;
            }
        } else if (state?.quality) throw Error("Dieser Lauf benötigt den P7-Workflow.");
        else delete next.version;
        variants = version() >= 7 && Array.isArray(data.variants) ? data.variants : [];
        preview = null;
        plan = next;
        run = state;
        expanded = new Set([0]);
        message = !run ? "Bereit" : run.review ? "Take zur Freigabe prüfen" :
            run.done.length === run.steps.length && unfinished(run) ? "Ausgabe offen · Resume" :
            run.draft ? "Variante bearbeiten" : run.done.length === run.steps.length ?
            "Abgeschlossen" : "Gespeicherter Lauf · Resume zum Fortsetzen";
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
        if (list) for (const item of type) x.add(new Option(item || "Auto",item));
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
                choices.add(new Option((version() === 9 ? (v.plan.execution ?? "Server") + " · " : "") +
                    v.run.id + " · " + v.run.done.length + " Clips",i));
            button(top,"Variante laden",()=>{
                const saved = variants[Number(choices.value)];
                const other = variants.filter(v => v !== saved);
                if (run) other.push({plan,run});
                if (!run && !confirm("Plan durch diese Variante ersetzen?")) return;
                load(JSON.stringify({...saved,variants:other}),true);
                timeline(run);
                persist();
            },unavailable);
        }
        if (!run) return;
        if (run.parent) el(panel,"small","Variante von " + run.parent);
        if (!run.draft) {
            const from = el(top,"select");
            for (const [pos,step] of run.steps.entries()) {
                if (pos > run.done.length) break;
                from.add(new Option("Ab Segment " + (step.index+1),pos));
            }
            from.selectedIndex = from.options.length-1;
            button(top,"Neue Variante",()=>{
                const branch = forkRun(run,Number(from.value),crypto.randomUUID().slice(0,8));
                variants.push({plan:structuredClone(plan),run});
                run = branch;
                preview = null;
                message = "Variante bearbeiten · Der bisherige Lauf bleibt gespeichert.";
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
        const names = {clean:"kein Schnitt",cut:"Schnittverdacht",missing:"Prüfung fehlt",unchecked:"ungeprüft"};
        for (const {t,pos,index} of takes) {
            list.add(new Option("S" + (run.steps[pos].index+1) + " · T" + (index+1) +
                " · Seed " + t.seed + " · " + names[t.verdict] + (t.accepted ? " ✓" : ""),t.clip));
        }
        list.selectedIndex = takes.length-1;
        if (preview && takes.some(x=>x.t.clip===preview)) list.value = preview;
        list.onchange = () => { preview = list.value; draw(); };
        const {t,pos,index} = takes[list.selectedIndex];
        button(row,preview ? "Schließen" : "Ansehen",()=>{
            preview = preview ? null : t.clip; draw();
        });
        if (t.cuts?.length) el(panel,"small","Möglicher Schnitt bei " + t.cuts.join(" / ") + " s");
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
            button(actions,"Freigeben & weiter",()=>{
                if (["cut","missing"].includes(t.verdict) &&
                    !confirm("Trotz fehlender oder auffälliger Prüfung übernehmen?")) return;
                preview = null;
                return activeRunner().start(plan,run,index);
            },busy || pos !== run.done.length);
            button(actions,"Neuer Take (+1 Seed)",()=>{
                preview = null;
                return activeRunner().start(plan,run,"retry");
            },busy);
        }
    }

    function executionMode(disabled) {
        const row = el(main,"div");
        const label = el(row,"label","Ausführungsmodus ");
        const select = el(label,"select");
        for (const mode of ["Browser","Server"]) select.add(new Option(mode,mode));
        select.value = plan.execution ?? "Server";
        select.disabled = disabled;
        select.onchange = () => {
            if (activeRunner().busy || run?.pending) return draw();
            if (run && !run.draft) {
                if (!confirm("Lauf " + run.id + " als Variante behalten und den Plan im anderen Modus öffnen? Der neue Lauf startet erst mit Render All.")) {
                    select.value = plan.execution;
                    return;
                }
                variants.unshift({plan:structuredClone(plan),run});
                run = null;
                preview = null;
            }
            plan.execution = select.value;
            message = run?.draft ? "Variante bearbeiten" : "Bereit";
            error = false;
            persist();
            node.graph?.change();
            draw();
        };
        if (disabled) el(row,"small","Moduswechsel erst nach Abschluss des laufenden Auftrags.");
        else if (select.value === "Browser") el(row,"small","Workflow und Browser-Tab geöffnet lassen.");
    }

    function draw() {
        const scroll = host.scrollTop;
        const runner = activeRunner();
        const remote = runner === serverRunner;
        live.follow(version() === 9 && runner.busy ? run : null);
        main.replaceChildren();
        const p7 = version() >= 7;
        el(main,"h2","SEQUENCE DIRECTOR   /   P" + version());
        const busy = runner.busy;
        if (version() === 9) executionMode(busy || !!run?.pending);
        const locked = !!run && (run.done.length < run.steps.length || unfinished(run));
        if (remote) {
            const server = el(main,"section");
            const bar = el(server,"div");
            button(bar,"Serverläufe",async()=>{
                await serverRunner.list();
                if (!serverRunner.jobs.length) message = "Noch keine Serverläufe vorhanden.";
                draw();
            },busy);
            if (serverRunner.jobs.length) {
                const list = el(bar,"select");
                list.style.maxWidth = "100%";
                for (const job of serverRunner.jobs) list.add(new Option(
                    (job.busy ? "● " : "") + job.id + " · " + job.done + "/" + job.total +
                    " · " + new Date(job.updated).toLocaleString(),job.id));
                button(bar,"Verbinden",()=>serverRunner.connect(list.value),busy);
            }
            el(server,"small",runner.submitting ? "Übergabe läuft · Bitte auf die Serverbestätigung warten." :
                busy && run ? "Serverlauf " + run.id + " · Browser kann geschlossen werden." :
                "ComfyUI muss laufen. Nach dem Öffnen über Serverläufe → Verbinden zurückkehren.");
        } else if (version() === 9) {
            el(main,"small","Browser-Modus · Diesen Tab mit dem Workflow bis zum Ende des Laufs geöffnet lassen.");
        }
        const tools = el(main,"div");
        button(tools,"Letzten Stand laden",() => {
            const saved = localStorage.getItem(key());
            if (!saved) throw Error("Kein lokaler Stand gefunden.");
            if (!confirm("Aktuellen Plan durch den letzten lokalen Stand ersetzen?")) return;
            load(saved,true);
            if (run && (p7 || run.done.length)) timeline(run);
        },busy);
        button(tools,"JSON sichern",() => {
            const a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob([JSON.stringify({plan,run,variants},null,2)],{type:"application/json"}));
            a.download = "P" + version() + "-" + (run?.id ?? "Plan") + ".json";
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href),1000);
        });
        if (run) button(tools,"Lauf lösen",() => {
            if (!confirm("Fortschritt vom Plan lösen? Die Clips bleiben erhalten.")) return;
            if (p7 && !run.pending && !run.draft) variants.push({plan:structuredClone(plan),run});
            run = null; preview = null; message = "Bereit"; error = false; persist(); draw();
        },busy);
        if (p7) qualityPanel(busy);
        const fields = el(main,"fieldset");
        fields.disabled = busy || (!!run && !run.draft);
        const settings = el(fields,"section");
        if (version() >= 8) {
            const output = el(settings,"div");
            edit(output,"Nach dem letzten Segment",plan,"delivery",modes);
            if (plan.delivery === modes[0]) {
                edit(output,"Original zusätzlich",plan,"baseExport","checkbox");
                el(settings,"small","Zielgröße und Refine in H3 Upscale Options einstellen. Alle Clips benötigen .cond und .mctx.");
            }
        }
        const row = el(settings,"div");
        edit(row,"Start",plan,"start",["Timeline","New","Selected"]).disabled = !!run?.draft;
        edit(row,"Sek.",plan,"seconds","number");
        edit(row,"Fenster",plan,"window",windows);
        const seeds = el(settings,"div");
        edit(seeds,"Seed",plan,"mode",["Increment","Fixed","Random","Manual"]);
        edit(seeds,"Basis",plan,"seed","number").style.width = "160px";
        if (p7) {
            const controls = el(settings,"div");
            edit(controls,"Schnittprüfung",plan,"check","checkbox");
            edit(controls,"Retries",plan,"retries","number").disabled = !plan.check;
            edit(controls,"Freigabe alle",plan,"reviewEvery",["0","1","5"]);
            el(settings,"small","0 = automatisch · 1 / 5 = nach jedem / jedem fünften Segment");
        }
        el(settings,"small",plan.start === "New" ? "Neue Timeline ab REF2VA. Bisherige Clips bleiben auf der Festplatte." :
            plan.start === "Selected" ? "Fortsetzung ab Extend-Pin. Spätere Einträge werden aus der Timeline gelöst." :
            "Masked Extend ab dem letzten Timeline-Clip.");
        const global = el(fields,"details");
        el(global,"summary","Global Prompt");
        edit(global,"",plan,"global","textarea","Gemeinsame Angaben für alle Segmente");
        const imp = el(fields,"details");
        imp.hidden = !!run?.draft;
        el(imp,"summary","Drehbuch oder JSON importieren");
        const area = el(imp,"textarea");
        area.placeholder = "[GLOBAL]\n…\n[SEGMENT 01 | 7s]\n…\n[SEGMENT 02 | 5s]\n…";
        area.value = script;
        area.oninput = () => { script = area.value; };
        button(imp,"Plan ersetzen",() => {
            if (!script.trim()) throw Error("Zuerst Drehbuch oder JSON einfügen.");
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
            const status = s.enabled === false ? "Aus" : done ? "✓" : active ? "◉" : "○";
            const head = el(d,"summary");
            const title = () => head.textContent = status + "  " + String(i+1).padStart(2,"0") +
                "   ·   " + seconds + " s   ·   " + (s.text.trim().slice(0,55) || "Prompt eingeben");
            title();
            if (s.enabled !== false) { total += Number(seconds); count++; }
            if (run?.steps[idx]) el(d,"small","Seed " + run.steps[idx].seed + (done ? " · " + done : ""));
            if (run?.draft && i < first) {
                el(d,"small","Aus vorheriger Variante übernommen");
                return;
            }
            const r = el(d,"div");
            edit(r,"Aktiv",s,"enabled","checkbox").disabled = !!run?.draft && i === first;
            edit(r,"Sek.",s,"seconds","number",String(plan.seconds));
            edit(r,"Fenster",s,"window",["",...windows]);
            edit(r,"Vollprompt",s,"full","checkbox");
            if (plan.mode === "Manual") edit(r,"Seed",s,"seed","number").style.width = "165px";
            edit(d,"",s,"text","textarea","Segment-Prompt").addEventListener("input",title);
            const bar = el(d,"div");
            const move = (offset,copy=false) => {
                if (!copy) items.splice(i,1);
                items.splice(i+offset,0,{...s});
                expanded = new Set([i+offset]); persist(); draw();
            };
            button(bar,"↑",()=>move(-1),!i || (!!run?.draft && i <= first+1));
            button(bar,"↓",()=>move(1),i===items.length-1 || (!!run?.draft && i === first));
            button(bar,"Duplizieren",()=>move(1,true));
            button(bar,"Entfernen",()=>{
                if (s.text && !confirm("Segment entfernen?")) return;
                items.splice(i,1); persist(); draw();
            },!!run?.draft && i === first);
        });
        stats.textContent = count + " aktiv · " + total.toFixed(1) + " s geplant";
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
        const msg = el(footer,"output",message);
        if (error) msg.style.color = "#ffb998";
        const buttons = el(footer,"div");
        button(buttons,run?.draft ? "▶ Variante rendern" : "▶ Render All",
            ()=>runner.start(plan,run),busy || (!!run && !run.draft)).className = "primary";
        if (remote && (!run || run.draft))
            button(buttons,"Nur vorbereiten",()=>runner.start(plan,run,undefined,true),busy);
        if (remote && run && !run.draft && runner.id !== run.id)
            button(buttons,"Serverstand laden",()=>runner.connect(run.id),busy);
        else button(buttons,"Resume",()=>runner.start(plan,run),busy || !locked || run?.review || run?.draft);
        button(buttons,"Pause",async()=>{
            if (remote) await runner.control("pause");
            else runner.pause=true;
            message="Pause nach diesem Segment"; draw();
        },!busy || runner.submitting);
        button(buttons,"Stop",async()=>{
            message="Stop angefordert";draw();
            if (remote) await runner.control("stop");
            else await runner.stop();
        },!busy || runner.submitting);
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
    const remove = node.onRemoved;
    node.onRemoved = function(...args) {
        localRunner.disposed = serverRunner.disposed = true;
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
    loadedGraphNode(node) {
        if (node.type !== "H3Timeline" || Number(node.id) !== 1221 ||
            node.properties?.sequence_version !== 9 || !node.properties.director_plan) return;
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
            toggle.textContent = open ? "P9 Director ausblenden" : "P9 Director einblenden";
            toggle.setAttribute("aria-expanded",String(open));
        };
        toggle.onclick = () => show(panel.hidden);
        container.prepend(toggle);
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
