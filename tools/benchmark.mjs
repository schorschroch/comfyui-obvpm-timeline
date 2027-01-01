import {readFileSync} from "node:fs";
import {prepareRun} from "../web/runner.js";
import {defaults} from "../web/sequence.js";
import {setTimeout as sleep} from "node:timers/promises";

const [file,...profiles] = process.argv.slice(2);
if (!file || !profiles.length) throw Error("Usage: node tools/benchmark.mjs graph.json Original Balanced");
const graph = JSON.parse(readFileSync(file,"utf8"));
const route = "http://127.0.0.1:8188/api/obvpm/director/jobs";
const plan = {...defaults(),version:11,execution:"Server",check:false,retries:0,
    reviewEvery:"0",start:"New",delivery:"Aus",seconds:3,window:"39",
    global:"One continuous cinematic medium shot of two adult hikers, one in a red jacket and one in blue, on an alpine ridge at sunrise. Natural wind and footsteps, no music.",
    segments:[{text:"The two hikers walk slowly to the right as the camera tracks them."},
        {text:"The same hikers stop and look toward the rising sun, camera still moving right."}]};
for (const profile of profiles) {
    plan.performance={profile};
    const run=prepareRun(graph,plan);
    const start=Date.now();
    const response=await fetch(route,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({graph,run,plan,variants:[],upscale:null})});
    if(!response.ok) throw Error((await response.text()).slice(0,400));
    const ids=new Set();
    let state=await response.json(), last="";
    do {
        if(state.run.pending) ids.add(state.run.pending);
        if(last!==state.message) console.log(profile,run.id,(Date.now()-start)/1000,last=state.message);
        if(!state.busy) break;
        await sleep(1000);
        const poll=await fetch(route+"/"+run.id);
        if(!poll.ok) throw Error("Status unavailable for "+run.id);
        state=await poll.json();
    } while(true);
    if(state.error || state.run.done.length!==run.steps.length) throw Error("Incomplete: "+state.message);
    const seconds=(Date.now()-start)/1000;
    const timings=[];
    for (const id of ids) {
        const response=await fetch("http://127.0.0.1:8188/api/history/"+id);
        if (!response.ok) continue;
        const messages=(await response.json())[id]?.status?.messages;
        if (!messages?.length) continue;
        const cached=messages.find(([type])=>type==="execution_cached")?.[1].nodes ?? [];
        timings.push({seconds:(messages.at(-1)[1].timestamp-messages[0][1].timestamp)/1000,
            cachedPrompts:cached.filter(node=>String(node).startsWith("p11_encode_")).length});
    }
    console.log(JSON.stringify({profile,id:run.id,seconds,timings,clips:state.run.lines}));
}
