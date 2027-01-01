import {settings} from "./performance.js";
import {exportCut} from "./export.js";
import {begin, compile, jobFor, resultClip, validateGraph} from "./sequence.js";
import {configureReview, inspectTake, acceptTake, nextSeed} from "./quality.js";
import {prepareDelivery, checkSources, exportOptions, upscaleJob, finalClip, unfinished} from "./delivery.js";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const uuid = () => crypto.randomUUID();

export function prepareRun(graph, plan, resume) {
    validateGraph(graph);
    if (resume && !resume.draft) {
        if (plan.version >= 10 && resume.folder !== graph.output["761:1217"].inputs.value)
            throw Error("Restore the run's project folder before continuing.");
        return resume;
    }
    let run;
    if (resume) {
        run = structuredClone(resume);
        const pos = run.done.length;
        const steps = compile(plan, undefined, run.steps.slice(0,pos));
        if (!steps[pos] || steps[pos].index !== run.steps[pos].index ||
            run.done.some((_,i) => steps[i].index !== run.steps[i].index))
            throw Error("Der Variantenstart und die früheren Segmente müssen erhalten bleiben.");
        run.steps = steps;
        run.draft = false;
    } else {
        run = begin(graph, plan, uuid().slice(0, 8));
        run.folder = graph.output["761:1217"].inputs.value;
    }
    if (plan.version >= 7) configureReview(run,plan);
    if (plan.version === 11) {
        run.performance = settings(plan.performance);
        if (plan.upscalePerformance) run.upscalePerformance = settings(plan.upscalePerformance);
    }
    prepareDelivery(plan,run);
    return run;
}

export class Runner {
    constructor(api, view) {
        this.api = api;
        this.view = view;
    }

    async request(path, data) {
        const response = await this.api.fetchApi(path, data === undefined ? {cache:"no-store"} : {
            method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)
        });
        if (!response.ok) throw Error(path + " · HTTP " + response.status);
        if (path !== "/interrupt" && !(path === "/queue" && data)) return response.json();
    }

    async verify(clip) {
        const meta = await this.request("/obvpm/h3/clip_meta", {clip, identity:false});
        if (!meta?.self_id || meta.no_sidecar)
            throw Error("Motion Context fehlt oder ist ungültig: " + clip);
        return meta;
    }

    async waitFor(run, readResult = resultClip) {
        const id = run.pending;
        let absent = 0;
        while (!this.disposed) {
            const h = (await this.request("/history/" + id))[id];
            if (h) {
                if (!h.status?.completed || h.status.status_str !== "success") run.pending = null;
                return readResult(h, run);
            }
            const queue = await this.request("/queue");
            const found = [...queue.queue_running, ...queue.queue_pending].some(item => item[1] === id);
            absent = found ? 0 : absent + 1;
            if (absent >= 3) {
                run.pending = null;
                throw Error("Auftrag fehlt in Queue und Historie. Vor Resume die Ausgaben prüfen.");
            }
            await sleep(2500);
        }
    }

    async deliver(run, graph) {
        const d = run.delivery;
        const view = this.view;
        if (d.base && !d.basePath) {
            view.status("Gesamtexport · Originalauflösung …");
            d.exportJob ??= uuid();
            view.save(run);
            let result;
            try {
                result = await exportCut(this.api,exportOptions(run,graph.output[1221].inputs),
                    d.exportJob,()=>this.disposed || this.cancel);
            } catch (error) {
                if (error.exportFailed) {
                    delete d.exportJob;
                    view.save(run);
                }
                throw error;
            }
            if (!result) return;
            delete d.exportJob;
            d.basePath = result.path;
            if (this.disposed) return;
            view.save(run);
        }
        if (!d.upscale || d.finalPath || this.pause || this.disposed) return;
        if (!run.pending) {
            view.status("Upscale · Prüfe alle Clips …");
            await checkSources(this.api,run.lines);
            if (this.pause || this.disposed) return;
            const id = uuid();
            const job = upscaleJob(await view.upscaleSnapshot(),run,id);
            if (this.pause || this.disposed) return;
            run.pending = id;
            view.save(run);
            view.status("Upscale · Gesamte Timeline mit Ton …");
            const reply = await this.api.queuePrompt(0,job,{promptId:id,partialExecutionTargets:["1342"]});
            if (reply?.prompt_id !== id) throw Error("Upscale-Auftrags-ID nicht bestätigt.");
        }
        this.submitted = run.pending;
        if (this.cancel) await this.stop();
        const path = await this.waitFor(run,finalClip);
        if (this.disposed) return;
        d.finalPath = path;
        run.pending = null;
        view.save(run);
    }

    async stop() {
        this.pause = true;
        this.cancel = true;
        const id = this.submitted;
        if (!id) return;
        await this.request("/queue", {delete:[id]});
        await this.request("/interrupt", {prompt_id:id});
    }

    async start(plan, resume, decision) {
        if (this.busy) return;
        this.busy = true;
        this.pause = this.cancel = false;
        const view = this.view;
        let run = resume;
        try {
            view.status("Prüfe Workflow …");
            // ComfyUI's live subgraph widgets can contain Vue proxies.
            const graph = JSON.parse(JSON.stringify(await view.snapshot()));
            run = prepareRun(graph,plan,run);
            if (run.folder !== graph.output["761:1217"].inputs.value)
                throw Error("Projektordner hat sich geändert. Ursprünglichen Ordner wiederherstellen.");
            if (run.delivery?.upscale && run.done.length < run.steps.length && !run.pending) {
                if (!graph.output[1216].inputs.conditioning)
                    throw Error("Für den Upscale muss Conditioning an Save angeschlossen sein.");
                await checkSources(this.api,run.lines);
            }
            if (run.lines.length) {
                const {self_id:hash} = await this.verify(run.lines.at(-1));
                if (run.hash && run.hash !== hash) throw Error("Letzter Clip wurde ausgetauscht.");
                run.hash = hash;
                if (!run.done.length) run.initialHash = hash;
            }
            if (this.disposed) return;
            if (run.review) {
                if (decision === "retry") nextSeed(run);
                else {
                    const take = run.takes[run.done.length]?.[decision];
                    if (!take) throw Error("Zuerst einen Take prüfen und freigeben.");
                    const meta = await this.verify(take.clip);
                    if (this.disposed || this.cancel) return;
                    if (meta.self_id !== take.hash || (run.hash && meta.parent_id !== run.hash))
                        throw Error("Take oder Vorgänger hat sich geändert.");
                    acceptTake(run, take, true);
                    view.save(run);
                    view.timeline(run);
                }
            }
            view.save(run);
            while (run.done.length < run.steps.length && !this.disposed) {
                if (!run.pending) {
                    if (this.pause) break;
                    const id = uuid();
                    const job = jobFor(graph, run, id);
                    run.pending = id;
                    view.save(run);
                    const attempt = (run.takes?.[run.done.length]?.length ?? 0) + 1;
                    view.status("Render " + (run.done.length + 1) + " / " + run.steps.length +
                        (run.quality ? " · Take " + attempt + " · Seed " + run.steps[run.done.length].seed : ""));
                    const reply = await this.api.queuePrompt(0, job, {
                        promptId:id, partialExecutionTargets:["1218"]
                    });
                    if (reply?.prompt_id !== id) throw Error("ComfyUI hat die Auftrags-ID nicht bestätigt.");
                }
                this.submitted = run.pending;
                if (this.cancel) await this.stop();
                const clip = await this.waitFor(run);
                this.submitted = null;
                if (this.disposed) return;
                const meta = await this.verify(clip);
                if (this.disposed) return;
                if (run.quality && run.hash && meta.parent_id !== run.hash)
                    throw Error("Motion Context gehört zu einem anderen Vorgänger.");
                if (run.quality) {
                    const action = inspectTake(run, clip, meta);
                    if (action === "review") {
                        view.save(run);
                        view.status("Pausiert · Take prüfen und freigeben oder erneut rendern.");
                        return;
                    }
                    if (action === "retry") {
                        view.save(run);
                        continue;
                    }
                }
                acceptTake(run, run.takes?.[run.done.length]?.at(-1) ?? {clip,hash:meta.self_id});
                view.save(run);
                view.timeline(run);
                if (this.pause) break;
            }
            const complete = run.done.length === run.steps.length;
            if (complete && unfinished(run) && !this.disposed && !this.pause)
                await this.deliver(run, graph);
            if (!this.disposed) view.status(complete && !unfinished(run) ? "Abgeschlossen" :
                this.cancel ? "Gestoppt" : "Pausiert");
        } catch (e) {
            if (!this.disposed) view.status(e.message || String(e), true);
        } finally {
            this.submitted = null;
            this.busy = false;
            if (!this.disposed) view.refresh();
        }
    }
}
