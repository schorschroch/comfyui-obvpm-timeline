import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {manualJob,settings,optimize} from "../web/performance.js";
import {prepareRun} from "../web/runner.js";
import {defaults,jobFor} from "../web/sequence.js";

const workflow=JSON.parse(readFileSync(new URL("../workflows/H3_obvpm_P11_TimelineDirector.json",import.meta.url)));
const entry=(class_type,inputs={})=>({class_type,inputs});
const graph={workflow,output:{
    "761:763":entry("PrimitiveStringMultiline",{value:""}),
    "761:1217":entry("PrimitiveString",{value:"H3/P11"}),
    765:entry("SeedNode"),1216:entry("H3TrimAndSaveVideoWithMCtx",{filename_prefix:"base"}),
    1218:entry("H3ResultPreview",{path:["1216",0]}),
    1221:entry("H3Timeline",{sequence:"",pin_state:"{}",geiru_settings:"{}"}),
    1232:entry("H3LivePreview"),1517:entry("H3VramHeadroom",{model:["model",0]}),
    1290:entry("ValuePresets (obvpm)",{values:'{"steps":20}'}),
    797:entry("MiniMaxH3ReferenceToVideo",{prompt:["761:763",0],length:["1221",1],clip:["encoder",0],ref_images:["image",0]})
}};
const plan={...defaults(),start:"New",delivery:"Aus",check:false,version:11,performance:{profile:"Balanced"},
    segments:[{text:"First"},{text:"Second",seconds:5}]};

test("P11 neutral template and Original leave workflow settings alone",()=>{
    const props=workflow.nodes.find(n=>n.id===1221).properties;
    assert.equal(props.sequence_version,11);
    assert.equal(JSON.parse(props.director_plan).plan.performance.profile,"Original");
    const snapshot=structuredClone(graph);
    optimize(snapshot,{performance:settings()});
    assert.deepEqual(snapshot,graph);
});
test("P11 pre-encodes stable H3 inputs and selects the current take",()=>{
    const run=prepareRun(graph,plan);
    const first=jobFor(graph,run,"a");
    run.done.push("A");run.lines.push("A");
    const next=jobFor(graph,run,"b");
    for (const id of ["p11_encode_0","p11_encode_1","p11_length_0","p11_length_1"])
        assert.deepEqual(first.output[id],next.output[id]);
    assert.equal(first.output.p11_length_0.inputs.masked,false);
    assert.deepEqual(next.output.p11_length_1.inputs,{seconds:5,masked:true});
    assert.equal(first.output[797].inputs.active,false);
    assert.equal(next.output[797].inputs.active,true);
    assert.deepEqual(next.output.p11_encode_1.inputs.ref_images,["image",0]);
    assert.equal(next.output.p11_sparse.inputs.video_budget,0.5);
    assert.equal(next.output[1232].inputs.cadence,"Auto");
    assert.equal(next.workflow.extra.obvpm_encoder,"NVENC");
    run.steps[1].prompt="Replacement";
    const variant=jobFor(graph,run,"c");
    assert.deepEqual(variant.output.p11_encode_0,next.output.p11_encode_0);
    assert.equal(variant.output.p11_encode_1.inputs.prompt,"Replacement");
    assert.equal(graph.output[797].class_type,"MiniMaxH3ReferenceToVideo");
});
test("P11 custom upscale leaves the generation graph alone",()=>{
    const snapshot=structuredClone(graph);
    snapshot.output["1334:1329"]=entry("SpectrumApplyMiniMaxH3",{offline_smoothing_replay:true});
    snapshot.output[1335]=entry("ValuePresets (obvpm)",{values:'{"steps":5}'});
    optimize(snapshot,{performance:settings({profile:"Custom",sparse:"15%",preview:"Off",attention:"sage",spectrum:"On",cache:true})},true);
    assert.equal(snapshot.output.p11_sparse.inputs.video_budget,0.15);
    assert.equal(snapshot.output[1335].inputs.spectrum,true);
    assert.equal(snapshot.output["1334:1329"].inputs.offline_smoothing_replay,false);
    assert.equal(JSON.parse(snapshot.output[1335].inputs.values).attention,"sage");
    assert.deepEqual(snapshot.output[1290],graph.output[1290]);
    assert.equal(snapshot.output.p11_encode_0,undefined);
});

test("manual queue uses the current shot, keeps the canvas and skips prepared Director jobs",()=>{
    const job=structuredClone(graph);
    const props=job.workflow.nodes.find(n=>n.id===1221).properties;
    props.director_plan=JSON.stringify({plan});
    job.output["761:763"].inputs.value="Manual shot";
    Object.assign(job.output[1221].inputs,{duration_seconds:7,pin_state:'{"role":"extend","mode":"masked"}'});
    const manual=manualJob(job);
    assert.equal(manual.output.p11_sparse.inputs.video_budget,0.5);
    assert.equal(manual.output.p11_encode_0.inputs.prompt,"Manual shot");
    assert.equal(manual.output.p11_length_0.inputs.masked,true);
    assert.equal(manual.output.p11_encode_1,undefined);
    assert.equal(job.output.p11_memory,undefined);
    const director=jobFor(job,prepareRun(job,plan),"id");
    assert.equal(manualJob(director),director);
    job.output[1221].inputs.pin_state='{"role":"bridge"}';
    assert.deepEqual(manualJob(job).output[797],job.output[797]);
    props.sequence_version=10;
    assert.equal(manualJob(job),job);
});
