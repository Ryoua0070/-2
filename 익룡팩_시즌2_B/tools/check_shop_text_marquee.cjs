const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

class ActionFormData {
    title(value) { this.heading = value; return this; }
    button(text, icon) { (this.buttons ??= []).push({ text, icon }); return this; }
}
const source = fs.readFileSync(path.join(__dirname, "../scripts/system/shopTextMarquee.js"), "utf8")
    .replace(/^import .*;\r?\n/u, "").replace(/export function /gu, "function ");
const context = { ActionFormData, Symbol, WeakMap, console };
vm.runInNewContext(source + "\nthis.decorate = decorateShopButtonText; this.width = estimateShopNameWidth;", context);
const short = "§f가나다라마바\n§e1,050 G";
const long = "§f가나다라마바사아자차\n§e1,050 G · 64개";
assert.equal(context.decorate(short), short);
for (const name of ["가나다라마바사", "가나다 라마바", "§f가나다§e라마바사", "가나다라마바사아", "가나다 라마바사"]) {
    const text = name + "\n§e1,050 G";
    assert.equal(context.decorate(text), text);
}
for (const name of ["가나다라마바 사아", "가나다라마바사아자", "iiiiiiiii"]) {
    const text = name + "\n§e1,050 G";
    assert.notEqual(context.decorate(text), text);
}
assert.equal(context.width("§f가나다라마바"), 54);
assert.equal(context.width("iiiiii"), 10.8);
assert.ok(context.decorate(long).startsWith(long));
assert.equal(context.decorate(context.decorate(long)), context.decorate(long));
assert.equal(context.decorate(""), "");
const nonShop = new ActionFormData().title("npc_dialog").button(long, "portrait");
assert.equal(nonShop.buttons[0].text, long);
for (const route of ["shop", "buy_shop"]) {
    const form = new ActionFormData().title(route).button(long, "textures/items/test").button("");
    assert.equal(form.buttons.length, 2);
    assert.equal(form.buttons[0].icon, "textures/items/test");
    assert.ok(form.buttons[0].text.startsWith(long));
    assert.equal(form.buttons[1].text, "");
    assert.ok(!form.buttons[0].text.includes("§0"));
    assert.ok(!form.buttons[0].text.includes("§1"));
}
const locked = long + "§1§k§4§r";
assert.ok(context.decorate(locked).startsWith(locked));
const ui = JSON.parse(fs.readFileSync(path.join(process.argv[2], "ui/shop.json"), "utf8"));
const controls = ui.custom_button.controls.find(entry => entry.panel_name).panel_name.controls;
assert.ok(controls.find(entry => entry.shop_name_viewport).shop_name_viewport.clips_children);
assert.ok(controls.find(entry => entry.shop_details_viewport).shop_details_viewport.clips_children);
assert.ok(!("clip_pixelperfect" in controls.find(entry => entry.shop_name_viewport).shop_name_viewport));
assert.ok(!("clip_pixelperfect" in controls.find(entry => entry.shop_details_viewport).shop_details_viewport));
assert.equal(controls.find(entry => entry.recipe_locked_button_overlay).recipe_locked_button_overlay.alpha, 0.8);
for (let level = 1; level <= 5; level++) assert.ok(controls.find(entry => entry[`recipe_locked_level_${level}`]));
for (const [key, animation] of Object.entries(ui)) {
    if (!key.startsWith("shop_name_scroll_") || !key.endsWith("_out")) continue;
    const distance = Number(key.slice("shop_name_scroll_".length, -"_out".length).replace("_", "."));
    if (distance > 0) assert.ok(Math.abs(distance / animation.duration - 0.1875) < 1e-9);
    assert.deepEqual(animation.to, ["100% - 100%x", 0]);
    const end = ui[key.replace(/_out$/, "_end")];
    assert.equal(end.duration, 2);
    assert.equal(end.anim_type, "wait");
    assert.equal(end.next, `@${ui.namespace}.${key.replace(/_out$/, "_reset")}`);
    for (const phase of ["out", "end", "reset"]) {
        assert.ok(!("activated" in ui[key.replace(/_out$/, `_${phase}`)]));
    }
}
const sample = "가나다라마바사아자\n§e1,050 G";
const decorated = context.decorate(sample);
const viewport = controls.find(entry => entry.shop_name_viewport).shop_name_viewport;
assert.ok(viewport.controls.length <= 42, "Keep per-button text variants bounded to prevent UI lag");
for (const entry of viewport.controls) {
    const label = Object.values(entry)[0];
    assert.equal(label.bindings[0].binding_condition, "once");
    assert.equal(label.bindings[1].binding_condition, "once");
    assert.equal(label.bindings[2].binding_condition, "visible");
}
const matching = viewport.controls.map(entry => Object.values(entry)[0]).find(label => {
    const token = label.bindings[1].source_property_name.match(/'([^']+)'/)[1];
    return label.anims && decorated.includes(token);
});
assert.ok(matching);
const startKey = matching.anims[0].split(".").pop();
const outKey = startKey.replace(/_start$/, "_out");
assert.deepEqual(ui[outKey].to, ["100% - 100%x", 0]);
assert.ok(!("offset" in matching), "Use the original inherited starting position");
const reset = ui[outKey.replace(/_out$/, "_reset")];
assert.equal(reset.duration, 0.001);
assert.equal(reset.next, matching.anims[0]);
assert.deepEqual(reset.to, [0, 0]);
for (const entry of viewport.controls) {
    const label = Object.values(entry)[0];
    if (!label.anims) continue;
    assert.ok(!("offset" in label));
    assert.ok(ui[label.anims[0].split(".").pop()]);
}
for (const name of ["shop_name_viewport", "shop_details_viewport"]) {
    const viewport = controls.find(entry => entry[name])[name];
    assert.equal(viewport.anchor_from, "top_middle");
    assert.equal(viewport.anchor_to, "top_middle");
    assert.equal(typeof viewport.offset[1], "number");
    assert.equal(typeof viewport.size[1], "number");
    assert.ok(viewport.offset[1] + viewport.size[1] <= 75.24);
    const label = Object.values(viewport.controls[0])[0];
    assert.equal(label.anchor_from, "top_middle");
    assert.equal(label.anchor_to, "top_middle");
}
assert.deepEqual(ui.grid_item.size, [76, 80]);
assert.deepEqual(ui["gdaccjv6-skip"].size, [456, "100%c"]);
assert.deepEqual(ui["gdaccjv6-wrapper"].size, [456, "100%c"]);
assert.ok(!ui.shop_name_scroll_8_back);
assert.deepEqual(ui.shop_marquee_label.size, ["default", "default"]);
assert.equal(ui.shop_marquee_label.allow_clipping, true);
console.log("Shop marquee: text routing, Unicode widths, lock markers, button indices, clipping and animation cycles passed.");
