import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {begin, compile, jobFor, parseScript, resultClip} from "../web/sequence.js";
import {Runner} from "../web/runner.js";

const workflow = JSON.parse(readFileSync(new URL("./fixtures/director-p6.json", import.meta.url)));
const values = id => workflow.nodes.find(n=>n.id===id).widgets_values;
const tl = values(1221);
const entry = (class_type,inputs) => ({class_type,inputs});
const graph = {workflow,output:{
    "761:763":entry("PrimitiveStringMultiline",{value:values(761)[0]}),
    "761:1217":entry("PrimitiveString",{value:values(761)[3]}),
    765:entry("SeedNode",{seed:values(765)[0]}),
    1216:entry("H3TrimAndSaveVideoWithMCtx",{filename_prefix:values(1216)[1]}),
    1218:entry("H3ResultPreview",{path:["1216",0]}),
    1221:entry("H3Timeline",{sequence:tl[0],pin_state:tl[6],geiru_settings:tl[19]})
}};
const plan = parseScript("[GLOBAL]\nA\n[SEGMENT 01 | 7s]\nB\n[SEGMENT 02 | 5,5s]\nC");
test("P6 workflow and masked continuation",()=>{
    assert.equal(values(761)[3],"H3OBVGEIRU/P6");
    assert.equal(workflow.nodes.find(n=>n.id===761).widgets_values_named.value_3,values(761)[3]);
    assert.equal(values(1641)[0],"{}");
    const run = begin(graph,plan,"test");
    const job = jobFor(graph,run,"a");
    assert.equal(job.output["761:763"].inputs.value,"A\n\nB");
    assert.equal(job.workflow.nodes.find(n=>n.id===761).widgets_values_named.value,"A\n\nB");
    assert.deepEqual(JSON.parse(job.output[1221].inputs.pin_state),JSON.parse(tl[6]));
    assert.equal(job.output[765].inputs.seed,1733);
    assert.equal(graph.output[1216].inputs.filename_prefix,values(1216)[1]);
    assert.throws(()=>resultClip({status:{completed:true,status_str:"success"},outputs:{
        1218:{h3_result:[{clip:"wrong",parent:"other",relation:"extends"}]}}},run));
});
test("selected start shortens only the copied timeline",()=>{
    const snapshot = structuredClone(graph);
    const t = snapshot.output[1221].inputs;
    const first = t.sequence.split("\n")[0];
    t.pin_state = JSON.stringify({source:first,role:"extend"});
    const run = begin(snapshot,{...plan,start:"Selected"},"test");
    assert.deepEqual(run.lines,[first]);
    assert.equal(run.geiru.reference,"");
    assert.equal(t.sequence,tl[0]);
});
test("missing motion context blocks further jobs, stop only targets the current id",async()=>{
    const calls = [];
    let status;
    const runner = new Runner({
        async fetchApi(path,opts) {
            calls.push([path,JSON.parse(opts.body)]);
            return {ok:true,json:async()=>({no_sidecar:"1"})};
        }
    }, {snapshot:async()=>graph,status:s=>status=s,refresh(){}});
    await runner.start(plan);
    assert.match(status,/Motion Context/);
    runner.submitted = "own-id";
    await runner.stop();
    assert.deepEqual(calls.slice(1),[["/queue",{delete:["own-id"]}],["/interrupt",{prompt_id:"own-id"}]]);
});
test("seed modes, full prompt, inactive segments and errors",()=>{
    const p = structuredClone(plan);
    p.segments[0].enabled = false;
    p.segments[1].full = true;
    p.mode = "Manual";
    assert.throws(()=>compile(p));
    p.segments[1].seed = 0;
    assert.equal(compile(p)[0].prompt,"C");
    assert.equal(compile(p)[0].seed,0);
    p.mode = "Random";
    assert.equal(compile(p,()=>42)[0].seed,42);
    p.mode = "Fixed";
    assert.equal(compile(p)[0].seed,1733);
    p.segments[1].seconds = 0;
    assert.throws(()=>compile(p));
    assert.throws(()=>parseScript("no segments"));
});
test("new sequence, pause, persisted resume and exact parent",async()=>{
    const jobs = [], history = {};
    let saved, status;
    const api = {
        async queuePrompt(_,job,{promptId,partialExecutionTargets}) {
            assert.deepEqual(partialExecutionTargets,["1218"]);
            jobs.push(job.output);
            const parent = JSON.parse(job.output[1221].inputs.pin_state).source;
            history[promptId] = {status:{completed:true,status_str:"success"},outputs:{
                1218:{h3_result:[{clip:jobs.length+".mp4",parent,relation:parent?"extends":""}]}}};
            if (jobs.length===1) runner.pause = true;
            return {prompt_id:promptId};
        },
        async fetchApi(path) {
            return {ok:true,json:async()=>path.includes("clip_meta")?{self_id:"x"}:history};
        }
    };
    const view = {snapshot:async()=>graph,save:r=>saved=structuredClone(r),timeline(){},
        status:s=>status=s,refresh(){}};
    const runner = new Runner(api,view);
    await runner.start({...plan,start:"New"});
    assert.equal(status,"Pausiert");
    assert.equal(jobs.length,1);
    assert.equal(jobs[0][1221].inputs.pin_state,"{}");
    await new Runner(api,view).start(plan,saved);
    assert.equal(status,"Abgeschlossen");
    assert.equal(jobs.length,2);
    assert.equal(JSON.parse(jobs[1][1221].inputs.pin_state).source,"1.mp4");
    assert.equal(jobs[1][1221].inputs.duration_seconds,5.5);
    assert.equal(jobs[1][765].inputs.seed,1734);
    assert.deepEqual(saved.lines,["1.mp4","2.mp4"]);
});
