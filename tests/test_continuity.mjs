import {JSDOM} from "jsdom";
import assert from "node:assert/strict";
import {continuityUI} from "../web/h3_continuity.js";
const {window} = new JSDOM();
globalThis.document = window.document;
const graph = {workflow:{nodes:[{id:765,widgets_values:[100,"fixed"]}]},output:{
    1221:{class_type:"H3Timeline",inputs:{pin_state:JSON.stringify({role:"bridge"}),
        geiru_settings:JSON.stringify({cut_check:"On"})}},
    765:{class_type:"SeedNode",inputs:{seed:100}},
    44:{class_type:"RandomNoise",inputs:{noise_seed:["765",0]}},
    1342:{class_type:"H3ResultPreview",inputs:{}},
    1638:{class_type:"H3ResultPreview",inputs:{path:["1216",0]}},
    1216:{class_type:"H3TrimAndSaveVideoWithMCtx",inputs:{}}
}};
const api = new window.EventTarget();
const seeds = [];
let id;
api.queuePrompt = async (_,job,opts) => {
    assert.deepEqual(opts.partialExecutionTargets,["1638"]);
    seeds.push(job.output[765].inputs.seed);
    assert.equal(job.workflow.nodes[0].widgets_values[0],seeds.at(-1));
    id = opts.promptId;
    return {prompt_id:id};
};
const ui = continuityUI({id:1221},api,async()=>graph,document.body,{retries:{value:"2"}});
const [start,stop] = document.querySelectorAll("button");
function send(type,detail) {api.dispatchEvent(new window.CustomEvent(type,{detail}));}
function complete(cut) {
    send("obvpm.continuity",{prompt_id:id,stage:"cuts",clip:"boat",cuts:cut?[{seconds:2}]:[]});
    send("execution_success",{prompt_id:id});
}
await start.onclick();
send("execution_success",{prompt_id:"foreign"});
complete(true);complete(true);complete(true);
assert.deepEqual(seeds,[100,101,102]);
assert.match(document.body.textContent,/limit reached/);
graph.output[1221].inputs.pin_state = JSON.stringify({role:"extend"});
await start.onclick();complete(true);complete(false);
assert.deepEqual(seeds,[100,101,102,100,101]);
await start.onclick();stop.onclick();complete(true);
await start.onclick();send("execution_interrupted",{prompt_id:id});complete(true);
assert.equal(seeds.length,7);
assert.equal(graph.output[765].inputs.seed,100);
ui.dispose();
console.log("continuity: passed");
