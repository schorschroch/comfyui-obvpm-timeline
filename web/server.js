import {prepareRun} from "./runner.js";
import {upscaleJob} from "./delivery.js";

const route = "/obvpm/director/jobs";

export class ServerRunner {
    constructor(api, view) {
        this.api = api;
        this.view = view;
        this.busy = false;
        this.jobs = [];
    }

    async request(path, data) {
        const response = await this.api.fetchApi(route + path, data === undefined ? {cache:"no-store"} : {
            method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)
        });
        if (!response.ok) throw Error(response.status === 404 ?
            "P9-Server oder Lauf nicht gefunden. ComfyUI-Neustart und Serverläufe prüfen." :
            (await response.text()).slice(0,350));
        return response.json();
    }

    async list() {
        this.jobs = await this.request("");
    }

    async connect(id) {
        const state = await this.request("/" + id + "?plan=1");
        if (this.disposed) return;
        this.view.restore(state);
        this.update(state,true);
    }

    update(state, force=false) {
        if (this.disposed) return;
        clearTimeout(this.timer);
        const run = state.run;
        const changed = this.busy !== state.busy;
        this.id = run.id;
        this.busy = state.busy;
        this.submitting = false;
        if (force || changed || this.updated !== state.updated) {
            this.updated = state.updated;
            this.view.save(run);
            const sequence = JSON.stringify(run.lines);
            if (force || this.sequence !== sequence) {
                this.view.timeline(run);
                this.sequence = sequence;
            }
            this.view.status(state.message,state.error);
        }
        if (this.busy) this.timer = setTimeout(()=>this.poll(),2500);
    }

    async poll() {
        if (this.disposed) return;
        try {
            this.update(await this.request("/" + this.id));
        } catch {
            if (this.disposed) return;
            this.view.status("Verbindung unterbrochen · Serverstatus wird erneut abgefragt.",true);
            this.updated = null;
            this.timer = setTimeout(()=>this.poll(),5000);
        }
    }

    async start(plan, current, decision, prepare=false) {
        if (this.busy) return;
        this.busy = true;
        this.submitting = true;
        this.view.status("Serverlauf wird vorbereitet …");
        try {
            if (current && !current.draft && !current.unsubmitted) {
                if (this.id !== current.id || !this.updated) {
                    await this.connect(current.id);
                    return;
                }
                const state = await this.request("/" + current.id,
                    {action:"resume",updated:this.updated,decision});
                this.update(state,true);
                return;
            }
            const graph = JSON.parse(JSON.stringify(await this.view.snapshot()));
            const run = prepareRun(graph,plan,current?.unsubmitted ? structuredClone(current) : current);
            delete run.unsubmitted;
            const upscale = run.delivery.upscale ? await this.view.upscaleSnapshot() : null;
            if (upscale) upscaleJob(upscale,run,crypto.randomUUID());
            if (this.disposed) return;
            const state = await this.request("",{run,plan,variants:this.view.variants(),graph,upscale,prepare});
            this.update(state,true);
        } catch (e) {
            this.busy = false;
            this.submitting = false;
            if (!this.disposed) this.view.status(e.message,true);
        }
    }

    async control(action) {
        if (!this.id || !this.busy) return;
        await this.request("/" + this.id,{action});
    }
}
