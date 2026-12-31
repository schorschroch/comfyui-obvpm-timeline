import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Runner} from "../web/runner.js";
import {parseScript} from "../web/sequence.js";
import {unfinished, finalClip, checkSources, upscaleJob} from "../web/delivery.js";
import {forkRun} from "../web/quality.js";

const workflow=JSON.parse(readFileSync(new URL("./fixtures/director-p8.json",import.meta.url)));
const values=id=>workflow.nodes.find(n=>n.id===id).widgets_values;
const entry=(class_type,inputs={})=>({class_type,inputs});
const base={workflow,output:{
    "761:763":entry("PrimitiveStringMultiline",{value:"test"}),
    "761:1217":entry("PrimitiveString",{value:values(761)[3]}),
    765:entry("SeedNode",{seed:0}),
    1216:entry("H3TrimAndSaveVideoWithMCtx",{filename_prefix:"base",conditioning:["1",0],save_conditioning:false}),
    1218:entry("H3ResultPreview",{path:["1216",0]}),
    1221:entry("H3Timeline",{sequence:"",pin_state:"{}",geiru_settings:values(1221)[19],crf:19})
}};
const up={workflow,output:{
    "761:1217":base.output["761:1217"],
    1221:entry("H3Timeline",{upscaling:true}),1349:entry("H3JointLatent"),
    1342:entry("H3ResultPreview",{path:["1434",0]}),
    1351:entry("MinimaxH3LatentUpscaler3D",{enable_temporal_chunking:true}),
    1434:entry("H3JointRender")
}};
function setup(delivery="Upscale + Export") {
    const plan={...parseScript("[SEGMENT 01]\nLake\n[SEGMENT 02]\nSunrise"),
        version:8,start:"New",delivery,baseExport:true};
    const s={plan,jobs:[],exports:[],history:{},meta:{},heads:[],last:null};
    const api={
        async queuePrompt(_,job,{promptId,partialExecutionTargets}) {
            s.jobs.push(job);
            const target=partialExecutionTargets[0],g=job.output;
            const parent=JSON.parse(g[1221].inputs.pin_state).source;
            const clip="project/"+(target==="1342"?g[1434].inputs.filename_prefix:"base"+s.jobs.length)+"_00001.mp4";
            s.meta[clip]={self_id:clip,parent_id:parent,obvpm_continuity:JSON.stringify({stage:"cuts",frames:55,cuts:[]})};
            s.history[promptId]={status:{completed:true,status_str:"success"},outputs:{
                [target]:{h3_result:[{clip,parent,relation:parent?"extends":""}]}}};
            if (s.interrupt && target==="1342") throw Error("offline");
            return {prompt_id:promptId};
        },
        async fetchApi(path,opts) {
            let value=s.history;
            if (path.endsWith("clip_meta")) value=s.meta[JSON.parse(opts.body).clip];
            if (opts.method==="HEAD") {
                s.heads.push(path);
                return {ok:!s.missing,headers:new Map()};
            }
            if (path.endsWith("/export")) {
                s.exports.push(JSON.parse(opts.body));
                value={path:"project/original.mp4"};
            }
            return {ok:true,json:async()=>value};
        }
    };
    const view={snapshot:async()=>base,upscaleSnapshot:async()=>up,save:r=>s.last=r,
        timeline(){},status:t=>s.status=t,refresh(){}};
    s.start=()=>new Runner(api,view).start(plan,s.last);
    return s;
}

test("P8 workflow enables joint render and stores conditioning",()=>{
    assert.equal(values(761)[3],"H3OBVGEIRU/P8");
    assert.equal(values(1216)[3],true);
    assert.equal(workflow.nodes.find(n=>n.id===1434).mode,0);
    assert.ok(JSON.parse(values(1497)[2]).upscale_to_megapixels>values(761)[2]);
});
test("the two approved clips feed both exports, no stale pin",async()=>{
    const s=setup();
    await s.start();
    assert.equal(s.status,"Abgeschlossen");
    assert.equal(s.jobs.length,3);
    assert.ok(s.jobs[0].output[1216].inputs.save_conditioning);
    assert.equal(s.exports[0].sequence,s.last.done.join("\n"));
    assert.equal(s.jobs[2].output[1221].inputs.sequence,s.exports[0].sequence);
    assert.equal(s.jobs[2].output[1221].inputs.pin_state,"{}");
    assert.equal(s.heads.length,2);
    assert.match(s.last.delivery.finalPath,/_Final_00001.mp4$/);
    assert.equal(unfinished(s.last),false);
    assert.equal(forkRun(s.last,1,"fd023421").delivery,undefined);
});
test("resume reattaches to the queued upscale without rerendering",async()=>{
    const s=setup();
    s.interrupt=true;
    await s.start();
    assert.equal(s.status,"offline");
    assert.ok(s.last.pending);
    s.last=structuredClone(s.last);
    await s.start();
    assert.equal(s.status,"Abgeschlossen");
    assert.equal(s.jobs.length,3);
    assert.equal(s.exports.length,1);
});
test("conditioning missing: keep base, repair and resume",async()=>{
    const s=setup();
    s.missing=true;
    await s.start();
    assert.match(s.status,/Conditioning fehlt/);
    assert.equal(s.jobs.length,2);
    assert.ok(unfinished(s.last));
    s.missing=false;
    await s.start();
    assert.equal(s.jobs.length,3);
    assert.equal(s.exports.length,1);
});
test("manual and original-only modes do not touch the upscaler",async()=>{
    for (const mode of ["Aus","Nur Export"]) {
        const s=setup(mode);
        await s.start();
        assert.equal(s.jobs.length,2);
        assert.equal(s.exports.length,mode==="Aus"?0:1);
        assert.equal(s.heads.length,0);
    }
});
test("refuse a muted branch, partial output or invalid source",async()=>{
    assert.throws(()=>upscaleJob(base,{},"id"));
    assert.throws(()=>finalClip({status:{completed:true,status_str:"success"},outputs:{
        1342:{h3_result:[{clip:"P8_abcd_Final_00001_s01.mp4"}]}}},{id:"abcd"}));
    await assert.rejects(checkSources({},["gap 9"]));
});
