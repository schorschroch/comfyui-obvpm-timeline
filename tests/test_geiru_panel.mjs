import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { geiruPanel } from "../web/h3_geiru.js";

const { window } = new JSDOM();
globalThis.document = window.document;
globalThis.Option = window.Option;
const node = {graph: {_nodes: []}};
const widget = {value: ""};
let edits = 0;
const ui = geiruPanel(node, widget, () => edits++);
const clips = [{clip: "a.mp4", meta: {}}, {gap: 5}, {clip: "b.mp4", meta: {}},
               {clip: "a.mp4", meta: {}}, {clip: "external.mp4"}];
const pin = {role: "extend", source: "b.mp4"};
ui.update(clips, pin);
assert.ok(ui.panel.hidden);
node.graph._nodes.push({type: "H3TimelineGeiruProtection"}, {type: "H3TimelineGeiruRestore"});
ui.update(clips, pin);
assert.ok(!ui.panel.hidden);
const [preset, ref, attention, noise, fade] = ui.panel.querySelectorAll("select,input");
const set = (field, value) => {
    field.value = value;
    field.dispatchEvent(new window.Event("change"));
};
assert.equal(preset.value, "Original");
assert.deepEqual([...ref.options].map(o => o.value), ["", "a.mp4", "b.mp4"]);
set(preset, "Custom");
set(ref, "b.mp4");
set(fade, "ethanfel");
set(noise, "0.65");
assert.equal(JSON.parse(widget.value).noise, 0.65);
set(attention, "0");
assert.equal(attention.value, "10");
assert.equal(edits, 4);
ui.update(clips.toReversed(), pin);
assert.equal(ref.value, "b.mp4");
ui.update([clips[0]], pin);
assert.match(ui.panel.querySelector("summary").textContent, /Choose another/);
set(ref, "");
set(preset, "Geiru Default");
assert.ok(noise.parentElement.hidden);
ui.update(clips, null);
assert.match(ui.panel.querySelector("summary").textContent, /Waiting/);
const restored = geiruPanel(node, widget, () => {});
restored.update(clips, pin);
assert.equal(restored.panel.querySelector("select").value, "Geiru Default");
set(preset, "Original");
assert.ok(ref.parentElement.hidden);
set(preset, "Custom");
const scope = [...ui.panel.querySelectorAll("select")].find(el => el.value === "Extend only");
const cap = [...ui.panel.querySelectorAll("select")].find(el => el.value === "Off");
const [front, back] = [...ui.panel.querySelectorAll("input")].filter(el => el.max === "50");
set(scope, "All masked joins");
ui.update(clips, {...pin, role: "prepend"});
assert.match(ui.panel.querySelector("summary").textContent, /Prepend/);
assert.ok(front.disabled && !back.disabled);
ui.update(clips, {...pin, role: "bridge", source2: "a.mp4"}, true);
assert.match(ui.panel.querySelector("summary").textContent, /Loop/);
assert.ok(!front.disabled && back.disabled);
set(cap, "On");
set(front, "2");
set(back, "3");
assert.equal(JSON.parse(widget.value).back, 3);
assert.equal(JSON.parse(widget.value).front, 2);
ui.update(clips, {...pin, role: "bridge", source2: "a.mp4", mode2: "guide"});
assert.match(ui.panel.querySelector("summary").textContent, /Waiting/);
const advanced = {graph: node.graph, outputs: [{name:"geiru", links:[1]}]};
const data = {value: JSON.stringify({preset:"Geiru Default", run:"test1"})};
let queued;
const api = {
    async fetchApi() {
        return {ok:true, json:async () => ({total:3, approved:1, pending:2, run:"test1"})};
    }
};
const pro = geiruPanel(advanced, data, () => {}, api, async () => { queued = JSON.parse(data.value); });
const entries = [{clip:"saved.mp4",meta:{obvpm_geiru:JSON.stringify({
    schema:1,mode:"Protected join",reference:"saved.mp4",
    settings:{preset:"Custom",noise:0.35,windows:"Window Director",run:"test1",action:"rewind"}
})}}];
data.value = JSON.stringify({...JSON.parse(data.value), action:"replace", nonce:"old"});
pro.update(entries, null);
assert.deepEqual(JSON.parse(data.value), {preset:"Geiru Default", run:"test1"});
const click = title => [...pro.panel.querySelectorAll("button")].find(b => b.textContent === title).onclick();
click("Load Geiru");
await new Promise(r => setTimeout(r, 0));
assert.equal(JSON.parse(data.value).reference, "saved.mp4");
assert.equal(JSON.parse(data.value).noise, 0.35);
assert.ok(!JSON.parse(data.value).action);
assert.match(pro.panel.textContent, /Approved 1/);
await click("Approve & next");
assert.equal(queued.action, "approve");
assert.ok(!JSON.parse(data.value).action);
pro.update(entries, null, false, true);
const engine = [...pro.panel.querySelectorAll("select")].find(s => s.value === "OBVPM Joint");
set(engine, "Geiru Clip Upscale");
assert.match(pro.panel.querySelector("summary").textContent, /Geiru Clip Upscale/);
pro.dispose();
console.log("test_geiru_panel: all passed");
