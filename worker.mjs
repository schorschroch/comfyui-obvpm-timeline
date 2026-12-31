import {createInterface} from "node:readline";
import {Runner} from "./web/runner.js";

const input = createInterface({input:process.stdin, crlfDelay:Infinity});
const lines = input[Symbol.asyncIterator]();
const job = JSON.parse((await lines.next()).value);
if (!Number.isInteger(job.port)) throw Error("ComfyUI-Port fehlt.");
const base = "http://127.0.0.1:" + job.port + "/api";
const api = {
    fetchApi(path, options) {
        return fetch(base + path, {...options, redirect:"error"});
    },
    async queuePrompt(_, graph, {promptId, partialExecutionTargets}) {
        const response = await this.fetchApi("/prompt", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify({
                prompt_id:promptId, prompt:graph.output,
                partial_execution_targets:partialExecutionTargets,
                extra_data:{extra_pnginfo:{workflow:graph.workflow}}
            })
        });
        if (!response.ok) {
            const error = await response.text();
            throw Error("ComfyUI " + response.status + " · " + error.slice(0,600));
        }
        return response.json();
    }
};

let run = job.run, message = "Start", error = false;
function publish(finished=false) {
    process.stdout.write(JSON.stringify({run,message,error,finished}) + "\n");
}
const runner = new Runner(api,{
    snapshot:()=>job.graph,
    upscaleSnapshot:()=>job.upscale,
    save(state) { run=state; publish(); },
    status(text,failed=false) { message=text; error=failed; publish(); },
    timeline() {},
    refresh() { publish(true); }
});
process.stdin.on("end",()=>process.exit(1));
async function controls() {
    for await (const command of lines) {
        if (command==="pause") {
            runner.pause=true;
            message="Pause nach dem laufenden Auftrag";
            publish();
        } else if (command==="stop") {
            message="Stop angefordert";
            publish();
            await runner.stop();
        }
    }
}
void controls();
await runner.start(job.plan,run,job.decision);
input.close();
process.stdin.unref();
