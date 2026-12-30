// Exercise the real synchronous part of render before it awaits clip metadata.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../web/h3_mctx_ui.js", import.meta.url), "utf8");
const part = (from, to) => {
    const i = src.indexOf(from), j = src.indexOf(to, i);
    assert.ok(i >= 0 && j > i);
    return src.slice(i,j);
};
const run = new Function("liveOn", "inTimeline", "alreadyDecided", "d", `
    const el = () => ({style:{},remove(){},replaceChildren(){}});
    const addTlBtn=el(), delBtn=el(), btnRow=el(), status=el(), strip=el(), video=el();
    const liveClip={el:el(), clear(){}}, liveBox=el(), setBarMembers=()=>{};
    const TL_REGISTRY=new Map([[1,{has:()=>inTimeline}]]);
    const decided=()=>alreadyDecided, tlMatchesFor=()=>[1];
    let current, liveStep, PAL, reqSeq=0, blockEls;
    const themePalette=()=>({}), opts={play:true}, rpCloseSeamDialog=()=>{};
    ${part("function liveClear() {", "function liveShow(data)")}
    ${part("function updateActionBtns() {", "// timelines register/unregister")}
    ${part("async function render(d, opts) {", "// blocks + seam pill")}
        return [btnRow.style.display,addTlBtn.style.display];
    }
    return render(d, opts);
`);
for (const live of [true,false]) {
    const take = {clip:"boat.mp4"};
    assert.deepEqual(await run(live,false,false,take),["flex",""]);
    assert.deepEqual(await run(live,true,false,take),["flex","none"]);
    assert.deepEqual(await run(live,false,true,take),["flex","none"]);
    assert.deepEqual(await run(live,false,false,{...take,render:"joint"}),["flex","none"]);
}
console.log("result preview buttons: passed");
