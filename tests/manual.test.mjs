import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {adoptTimeline, clipSettings, syncProposal} from "../web/manual.js";
import {prepareRun,Runner} from "../web/runner.js";
import {ServerRunner} from "../web/server.js";
import {parseScript} from "../web/sequence.js";
import {exportOptions} from "../web/delivery.js";

const workflow=JSON.parse(readFileSync(new URL("../workflows/H3_obvpm_P10_TimelineDirector.json",import.meta.url)));
test("P10 template starts with a blank project and standard generation and refinement models",()=>{
    const nodes=[...workflow.nodes,...workflow.definitions.subgraphs.flatMap(g=>g.nodes)];
    const node=id=>nodes.find(n=>n.id===id);
    const plan=JSON.parse(node(1221).properties.director_plan);
    assert.equal(plan.plan.version,10);
    assert.equal(plan.run,undefined);
    assert.equal(plan.plan.segments?.length ?? 0,0);
    for (const id of [761,763,1082,1083,1094,1221]) assert.equal(node(id).widgets_values[0],"");
    for (let i=1;i<=8;i++) assert.equal(node(1638).widgets_values_named["mod_"+i],"(none)");
    for (const id of [1290,1335]) {
        const n=node(id);
        const model=JSON.parse(n.widgets_values_named.values).model;
        assert.ok(model.endsWith("minimax_h3_ref2va_pruned_int8_convrot.safetensors"));
        assert.equal(JSON.parse(n.widgets_values[2]).model,model);
        assert.equal(JSON.parse(n.widgets_values[3]).vanilla.model,model);
    }
});
const entry=(class_type,inputs={})=>({class_type,inputs});
const graph={workflow,output:{
    "761:763":entry("PrimitiveStringMultiline",{value:"test"}),
    "761:1217":entry("PrimitiveString",{value:"H3OBVGEIRU/P10"}),
    765:entry("SeedNode",{seed:0}),
    1216:entry("H3TrimAndSaveVideoWithMCtx",{filename_prefix:"base",conditioning:["1",0]}),
    1218:entry("H3ResultPreview",{path:["1216",0]}),
    1221:entry("H3Timeline",{sequence:"",pin_state:"{}",geiru_settings:'{"preset":"Custom"}'})
}};
const plan={...parseScript("[GLOBAL]\nSky\n[SEGMENT 01]\nLake\n[SEGMENT 02]\nTrain\n[SEGMENT 03]\nSun"),
    version:10,start:"New",delivery:"Nur Export",seed:2000};
plan.segments[1].enabled=false;
const initial=prepareRun(graph,plan);
const opts={id:"1234abcd",importSettings:true,
    readSettings:async()=>({prompt:"Manual",seconds:4,seed:0}),
    verify:async clip=>clip==="b.mp4" ? {self_id:"B",relation:"extends",parent_id:"A"} : {self_id:clip==="a.mp4"?"A":"C"}};
const adopt=(run,clips,options=opts)=>adoptTimeline(plan,run,syncProposal(run,clips),options);

test("P10 imports actual prompt settings, preserves disabled segments and records manual approval",async()=>{
    const source={765:{inputs:{seed:0}},"761:763":{inputs:{value:"Manual"}},1221:{inputs:{duration_seconds:4}}};
    assert.deepEqual(clipSettings({},source),await opts.readSettings());
    assert.deepEqual(clipSettings({fps:"25",delivered_frames:"125",user_meta:'{"seed":7}'}),{seconds:5,seed:7});
    const {run,plan:next,report}=await adopt(initial,["a.mp4","b.mp4"]);
    assert.equal(next.segments[0].full,true);
    assert.equal(next.segments[0].text,"Manual");
    assert.equal(run.steps[0].seed,0);
    assert.equal(run.steps[1].index,2);
    assert.equal(run.takes[1][0].accepted,"manual");
    assert.equal(report[1].verdict,"missing");
    assert.equal(run.hash,"B");
    assert.equal(exportOptions(run,{}).export_filename_prefix,"P10_1234abcd_Base");
    assert.deepEqual(initial.done,[]);
    assert.equal(plan.segments[0].text,"Lake");
});

test("Replacing a take branches before the change, discards dependent takes and invalidates exports",async()=>{
    const {run}=await adopt(initial,["a.mp4","b.mp4"]);
    run.delivery.basePath="previous.mp4";
    const proposal=syncProposal(run,["a.mp4","b.mp4","c.mp4"],0);
    assert.deepEqual(syncProposal(run,["c.mp4","b.mp4"]),proposal);
    const branch=await adoptTimeline(plan,run,proposal,{...opts,id:"2345abcd",importSettings:false});
    assert.deepEqual(branch.run.done,["c.mp4"]);
    assert.equal(branch.run.parent,run.id);
    assert.equal(branch.run.delivery.basePath,undefined);
    assert.deepEqual(run.done,["a.mp4","b.mp4"]);
    assert.equal(run.delivery.basePath,"previous.mp4");
});

test("Reject wrong lineage, missing conditioning, invalid source changes and pending jobs",async()=>{
    await assert.rejects(adopt(initial,["a.mp4","c.mp4"]),/expected source/);
    await assert.rejects(adopt(initial,["b.mp4"]),/expected source/);
    await assert.rejects(adoptTimeline({...plan,delivery:"Upscale + Export"},initial,
        syncProposal(initial,["a.mp4"]),{...opts,checkSources:async()=>{throw Error("conditioning");}}),/conditioning/);
    assert.throws(()=>syncProposal({...initial,lines:["source.mp4"]},["a.mp4"]),/source timeline/);
    assert.throws(()=>syncProposal({...initial,pending:"busy"},["a.mp4"]),/current job/);
    assert.throws(()=>syncProposal(initial,["a.mp4","a.mp4"]),/unique/);
});

test("Server registers a new branch once and resumes it by its own ID",async()=>{
    const {run}=await adopt(initial,["a.mp4"]);
    const jobs=[];
    const api={async fetchApi(path,opts){
        const body=JSON.parse(opts.body);
        jobs.push([path,body]);
        return {ok:true,json:async()=>({run:jobs[0][1].run,updated:1,busy:false})};
    }};
    const view={snapshot:()=>graph,variants:()=>[],save(){},timeline(){},status(){}};
    const client=new ServerRunner(api,view);
    await client.start(plan,run,undefined,true);
    assert.equal(jobs[0][0],"/obvpm/director/jobs");
    assert.equal(jobs[0][1].run.unsubmitted,undefined);
    assert.equal(jobs[0][1].run.done.length,1);
    await client.start(plan,jobs[0][1].run);
    assert.equal(jobs[1][0],"/obvpm/director/jobs/1234abcd");
    assert.equal(jobs[1][1].action,"resume");
});

test("Browser queues only the next active segment with the adopted clip pinned",async()=>{
    const {run}=await adopt(initial,["a.mp4"]);
    let job;
    const client=new Runner({async queuePrompt(_,graph){
        job=graph;throw Error("intercept");
    }},{snapshot:()=>graph,save(){},status(){},refresh(){}});
    client.verify=opts.verify;
    await client.start(plan,run);
    assert.equal(JSON.parse(job.output[1221].inputs.pin_state).source,"a.mp4");
    assert.equal(job.output["761:763"].inputs.value,"Sky\n\nSun");
    assert.match(job.output[1216].inputs.filename_prefix,/S003$/);
});
