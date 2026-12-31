import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {parseScript} from "../web/sequence.js";
import {forkRun} from "../web/quality.js";
import {Runner} from "../web/runner.js";

const workflow = JSON.parse(readFileSync(new URL("./fixtures/director-p7.json", import.meta.url)));
const values = id => workflow.nodes.find(n=>n.id===id).widgets_values;
const tl = values(1221);
const entry = (class_type,inputs) => ({class_type,inputs});
const graph = {workflow,output:{
    "761:763":entry("PrimitiveStringMultiline",{value:values(761)[0]}),
    "761:1217":entry("PrimitiveString",{value:values(761)[3]}),
    765:entry("SeedNode",{seed:values(765)[0]}),
    1216:entry("H3TrimAndSaveVideoWithMCtx",{filename_prefix:values(1216)[1]}),
    1218:entry("H3ResultPreview",{path:["1216",0]}),
    1221:entry("H3Timeline",{sequence:"base.mp4",pin_state:"{}",geiru_settings:tl[19]})
}};
function setup(reports,options={}) {
    const plan = {...parseScript("[SEGMENT 1]\nA\n[SEGMENT 2]\nB"),version:7,...options};
    const jobs=[],history={},meta={"base.mp4":{self_id:"base"}};
    const api = {
        async queuePrompt(_,job,{promptId}) {
            const output=job.output, t=output[1221].inputs;
            assert.equal(JSON.parse(t.geiru_settings).cut_check,plan.check===false?"Off":"On");
            const parent=JSON.parse(t.pin_state).source;
            jobs.push([parent,output[765].inputs.seed,output["761:763"].inputs.value]);
            const clip="take"+jobs.length+".mp4", verdict=reports.shift();
            if (!verdict) throw Error("Unexpected job");
            meta[clip]={self_id:clip,parent_id:meta[parent]?.self_id,
                obvpm_continuity:verdict==="missing"?undefined:JSON.stringify({stage:"cuts",frames:55,
                    cuts:verdict==="cut"?[{seconds:0.5}]:[]})};
            history[promptId]={status:{completed:true,status_str:"success"},outputs:{
                1218:{h3_result:[{clip,parent,relation:parent?"extends":""}]}}};
            return {prompt_id:promptId};
        },
        async fetchApi(path,opts) {
            return {ok:true,json:async()=>path.includes("clip_meta")?meta[JSON.parse(opts.body).clip]:history};
        }
    };
    const state={jobs,plan,meta};
    const view={snapshot:async()=>graph,save:r=>state.run=structuredClone(r),timeline:r=>state.lines=[...r.lines],
        status:(s,err)=>{state.status=s;state.failed=err;},refresh(){}};
    state.start=decision=>new Runner(api,view).start(plan,state.run,decision);
    return state;
}
test("P7: two retries, one parent, only accepted takes become sources",async()=>{
    assert.equal(values(761)[3],"H3OBVGEIRU/P7");
    const s=setup(["cut","cut","clean","clean"]);
    await s.start();
    assert.equal(s.status,"Abgeschlossen");
    assert.deepEqual(s.jobs,[["base.mp4",1733,"A"],["base.mp4",1734,"A"],["base.mp4",1735,"A"],["take3.mp4",1734,"B"]]);
    assert.deepEqual(s.run.done,["take3.mp4","take4.mp4"]);
});
test("retry limit survives reload, explicit approval of earlier take",async()=>{
    const s=setup(["cut","cut","cut","clean"]);
    await s.start();
    assert.equal(s.run.review,true);
    assert.deepEqual(s.run.lines,["base.mp4"]);
    await s.start();
    assert.equal(s.jobs.length,3);
    await s.start(1);
    assert.deepEqual(s.run.done,["take2.mp4","take4.mp4"]);
    assert.equal(s.run.steps[0].seed,1734);
});
test("missing report pauses; manual retry and review interval",async()=>{
    const s=setup(["missing","clean","clean"],{reviewEvery:"1"});
    await s.start();
    assert.equal(s.run.takes[0][0].verdict,"missing");
    await s.start("retry");
    assert.equal(s.jobs[1][1],1734);
    await s.start(1);
    assert.deepEqual(s.run.done,["take2.mp4"]);
    await s.start(0);
    assert.equal(s.status,"Abgeschlossen");
});
test("branch reuses prefix, preserves original and applies edited prompt",async()=>{
    const s=setup(["clean","clean","clean"]);
    await s.start();
    const old=s.run;
    s.run=forkRun(old,1,"bcdef123");
    s.plan.segments[1].text="B2";
    await s.start();
    assert.deepEqual(old.done,["take1.mp4","take2.mp4"]);
    assert.deepEqual(s.run.done,["take1.mp4","take3.mp4"]);
    assert.deepEqual(s.jobs[2],["take1.mp4",1734,"B2"]);
    assert.equal(forkRun(old,0,"12345678").hash,"base");
});
test("changed take blocked at approval, no accidental propagation",async()=>{
    const s=setup(["missing"]);
    await s.start();
    s.meta["take1.mp4"].self_id="changed";
    await s.start(0);
    assert.equal(s.failed,true);
    assert.equal(s.jobs.length,1);
    assert.deepEqual(s.run.done,[]);
});
test("new root has no report; disabled checks and interval of five",async()=>{
    const s=setup(["missing","clean"],{start:"New"});
    await s.start();
    assert.equal(s.status,"Abgeschlossen");
    const f=setup(Array(5).fill("missing"),{check:false,reviewEvery:"5"});
    f.plan.segments=Array.from({length:5},()=>({text:"A"}));
    await f.start();
    assert.equal(f.run.done.length,4);
    assert.equal(f.run.review,true);
});
