import test from "node:test";
import assert from "node:assert/strict";
import {exportCut} from "../web/export.js";

const reply = data => ({ok:true,json:async()=>data});
const immediate = async()=>{};

test("long export polls past five minutes and reconnects without a second export",async()=>{
    let posts=0, polls=0, elapsed=0;
    const api={async fetchApi(path,options){
        if(options.method==="POST"){
            posts++;
            assert.equal(JSON.parse(options.body).export_job,"same");
            return reply({pending:true});
        }
        assert.equal(path,"/obvpm/h3/export/same");
        if (++polls===20) throw Error("fetch timeout");
        return reply(polls>180 ? {path:"finished.mp4"} : {pending:true});
    }};
    const result=await exportCut(api,{},"same",()=>false,async ms=>{elapsed+=ms});
    assert.ok(elapsed>300000);
    assert.equal(posts,1);
    assert.equal(result.path,"finished.mp4");
});

test("a lost acknowledgement reuses the same ID and an export error is terminal",async()=>{
    const ids=[];
    const api={async fetchApi(path,options){
        if (options.body) {
            ids.push(JSON.parse(options.body).export_job);
            if (ids.length===1) throw Error("fetch failed");
            return reply({pending:true});
        }
        return reply({error:"Disk full"});
    }};
    await assert.rejects(exportCut(api,{},"same",()=>false,immediate),/Disk full/);
    assert.deepEqual(ids,["same","same"]);
});
