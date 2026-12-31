import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {prepareRun} from "../web/runner.js";
import {parseScript} from "../web/sequence.js";
import {ServerRunner} from "../web/server.js";
import {exportOptions,finalClip} from "../web/delivery.js";

const workflow=JSON.parse(readFileSync(new URL("../workflows/H3_obvpm_P10_TimelineDirector.json",import.meta.url)));
const entry=(class_type,inputs={})=>({class_type,inputs});
const graph={workflow,output:{
    "761:763":entry("PrimitiveStringMultiline",{value:"test"}),
    "761:1217":entry("PrimitiveString",{value:"H3OBVGEIRU/P9"}),
    765:entry("SeedNode",{seed:0}),
    1216:entry("H3TrimAndSaveVideoWithMCtx",{filename_prefix:"base",conditioning:["1",0]}),
    1218:entry("H3ResultPreview",{path:["1216",0]}),
    1221:entry("H3Timeline",{sequence:"",pin_state:"{}",geiru_settings:'{"preset":"Custom"}'})
}};
const plan={...parseScript("[SEGMENT 01]\nLake\n[SEGMENT 02]\nSunrise"),
    version:9,start:"New",delivery:"Nur Export",seed:2000};

test("server preparation sends both immutable inputs and reconnects to an existing run",async()=>{
    let stored;
    const api={async fetchApi(path,opts){
        if (opts.body) stored={...JSON.parse(opts.body),busy:false,updated:1,message:"prepared"};
        return {ok:true,json:async()=>stored};
    }};
    let restored;
    const view={snapshot:()=>graph,variants:()=>[],restore:s=>restored=s,save(){},timeline(){},status(){}};
    const client=new ServerRunner(api,view);
    await client.start(plan,null,null,true);
    assert.equal(stored.prepare,true);
    assert.equal(stored.run.steps.length,2);
    assert.equal(stored.run.delivery.base,true);
    const prefix = "P9_" + stored.run.id;
    assert.equal(exportOptions(stored.run,{}).export_filename_prefix,prefix + "_Base");
    const clip = prefix + "_Final_00001.mp4";
    assert.equal(finalClip({status:{completed:true,status_str:"success"},
        outputs:{1342:{h3_result:[{clip}]}}},stored.run),clip);
    assert.equal(stored.graph.output[765].inputs.seed,0);
    await new ServerRunner(api,view).connect(stored.run.id);
    assert.equal(restored.run.id,stored.run.id);
});

async function workerCase(t, pause, manual=false) {
    const history={},jobs=[],problems=[];
    const server=createServer(async(req,res)=>{
        let body="";
        for await(const chunk of req) body+=chunk;
        const data=body?JSON.parse(body):{};
        const send=value=>res.end(JSON.stringify(value));
        if(req.url==="/api/prompt"){
            jobs.push(data);
            if (pause && jobs.length === 1) {
                child.stdin.write("pause\n");
                await new Promise(resolve=>setTimeout(resolve,100));
            }
            const parent=JSON.parse(data.prompt[1221].inputs.pin_state).source;
            const clip="clip"+(jobs.length+Number(manual))+".mp4";
            history[data.prompt_id]={status:{completed:true,status_str:"success"},outputs:{
                1218:{h3_result:[{clip,parent,relation:parent?"extends":""}]}}};
            send({prompt_id:data.prompt_id});
        } else if(req.url.startsWith("/api/history/")) send(history);
        else if(req.url.endsWith("/clip_meta")) send({self_id:data.clip,parent_id:"clip1.mp4",
            obvpm_continuity:JSON.stringify({stage:"cuts",frames:55,cuts:[]})});
        else if(req.url.endsWith("/export")) send({path:"final.mp4"});
        else {problems.push(req.url);send({});}
    });
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    t.after(()=>server.close());
    const child=spawn(process.execPath,[fileURLToPath(new URL("../worker.mjs",import.meta.url))],{windowsHide:true});
    t.after(()=>child.kill());
    let out="",error="";
    child.stdout.on("data",b=>out+=b);
    child.stderr.on("data",b=>error+=b);
    const activePlan=manual ? {...plan,version:10} : plan;
    const run=prepareRun(graph,activePlan);
    if (manual) {
        run.done.push("clip1.mp4");
        run.lines.push("clip1.mp4");
        run.hash="clip1.mp4";
    }
    child.stdin.write(JSON.stringify({port:server.address().port,run,graph,plan:activePlan})+"\n");
    const [exit]=await once(child,"close");
    assert.equal(exit,0,error);
    const last=JSON.parse(out.trim().split("\n").at(-1));
    assert.deepEqual(problems,[]);
    assert.equal(last.finished,true);
    assert.equal(last.error,false,last.message);
    if (pause) {
        assert.equal(last.message,"Pausiert");
        assert.deepEqual(last.run.done,["clip1.mp4"]);
        assert.equal(last.run.pending,null);
        assert.equal(jobs.length,1);
        assert.equal(last.run.delivery.basePath,undefined);
        return;
    }
    assert.equal(last.run.delivery.basePath,"final.mp4");
    assert.equal(jobs.length,manual ? 1 : 2);
    assert.deepEqual(last.run.done,["clip1.mp4","clip2.mp4"]);
    assert.equal(JSON.parse(jobs.at(-1).prompt[1221].inputs.pin_state).source,"clip1.mp4");
    assert.deepEqual(jobs.at(-1).partial_execution_targets,["1218"]);
    assert.equal(jobs.at(-1).prompt[765].inputs.seed,2001);
}

test("worker queues each dependent take and exports without a browser", {timeout:15000},t=>workerCase(t,false));
test("worker pauses after the current take without starting another", {timeout:15000},t=>workerCase(t,true));
test("P10 worker resumes after a manual take and exports the full sequence", {timeout:15000},t=>workerCase(t,false,true));
