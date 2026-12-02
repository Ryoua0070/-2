const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const rp = path.resolve(root, "../../development_resource_packs/익룡팩_시즌2_R");
const ui = JSON.parse(fs.readFileSync(path.join(rp, "ui/server_form.json"), "utf8"));
const hosts = ui.main_screen_content.controls;
const router = hosts.find(c => c.title_router).title_router;
assert.equal(router.factory.control_name, undefined);
assert.equal(router.bindings[1].source_property_name, "('#pa_route_' + #title_text)");
assert.equal(router.bindings[1].target_property_name, "#collection_length");
const defaultPanel = ui["long_form_buttons@common_dialogs.main_panel_no_buttons"];
assert.equal(defaultPanel.visible, undefined);
const filters = defaultPanel.bindings.filter(b => Object.hasOwn(defaultPanel.property_bag, b.target_property_name));
const fallback = defaultPanel.bindings.find(b => b.target_property_name === "#visible");
assert(fallback.source_property_name.startsWith("(not "));
assert.deepEqual(ui.long_form.controls, [{ "default_form@server_form.long_form_buttons": {} }]);
assert.equal(ui.dynamic_button.size[1], 32);
assert.equal(ui.height_fitted_screen, undefined);
const routes = {
    "clover_shell": "@pa_clover_shell.shell_home",
    "default_title": "@b6m1frnamespace.b6m1frnamespace",
    "collection": "@gsjjaonamespace.gsjjaonamespace",
    "job_select": "@pqndgrnamespace.pqndgrnamespace",
    "daily_quest": "@om5wwznamespace.om5wwznamespace",
    "job_info": "@548zh3namespace.548zh3namespace",
    "npc_dialog": "@76n2uznamespace.76n2uznamespace",
    "gacha_reveal": "@server_form.routed_gacha_multi",
    "gacha_single": "@server_form.routed_gacha_single",
    "enchant_main": "@0ohmwjnamespace.0ohmwjnamespace",
    "login_intro": "@k4d7lqnamespace.login_intro_root",
    "login_main": "@k4d7lqnamespace.login_main_root",
    "shop": "@g60ekmnamespace.g60ekmnamespace",
    "buy_shop": "@g60ekmnamespace.g60ekmnamespace"
};
for (const [title, screen] of Object.entries(routes)) {
    const ids = router.property_bag["#pa_route_" + title];
    assert.deepEqual(ids.map(id => {
        const target = router.factory.control_ids[id];
        const frame = ui[target.slice("@server_form.".length) + "@server_form.height_fitted_screen"];
        return frame ? "@" + frame.$screen_layout : target;
    }), [screen], title);
    const filter = filters.find(b => b.source_property_name.includes("(#title_text = '" + title + "')"));
    assert(filter && fallback.source_property_name.includes(filter.target_property_name), title);
}
assert.equal(router.factory.control_ids.enchant, routes.enchant_main);
assert.equal(router.property_bag["#pa_route_가챠 상세정보"], undefined);
for (const [id, prefix] of [["chest", "§c§h§e§s§t"], ["furnace", "§f§u§r§n§a§c§e"]]) {
    const gate = hosts.find(c => c[id + "_router"])[id + "_router"];
    assert.deepEqual(gate.property_bag["#pa_container_" + prefix], [id]);
    assert(gate.bindings[1].source_property_name.includes("'%." + Buffer.byteLength(prefix) + "s'"));
    assert(filters.some(b => b.source_property_name.includes(prefix) && fallback.source_property_name.includes(b.target_property_name)));
}
assert.equal(hosts.find(c => c.furnace_router).furnace_router.ignored, "$disable_furnace_ui");
for (const [name, target] of [["multi","gacha_reveal@gacha_reveal.gacha_reveal_root"], ["single","gacha_reveal_single@gacha_reveal_single.gacha_reveal_single_root"]]) {
    const [back, front] = ui["routed_gacha_" + name].controls;
    assert.equal(back["gacha_reveal_dim_background@server_form.gacha_reveal_dim_background"].layer, 1);
    assert.equal(front[target].layer, 2);
}
const defaultList = ui.long_form_dynamic_buttons_panel;
assert.equal(defaultList.visible, false);
assert.deepEqual(defaultList.bindings, [
    { binding_name: "#title_text", binding_condition: "always" },
    {
        binding_type: "view",
        binding_condition: "always",
        source_property_name: "(not (#title_text = 'clover_shell'))",
        target_property_name: "#visible"
    },
    {
        binding_name: "#form_button_contents",
        binding_name_override: "#collection_length",
        binding_condition: "visible"
    }
]);
assert.equal(ui.main_screen_content.controls[0].server_form_factory.control_ids.custom_form, "@server_form.custom_form");

const main = fs.readFileSync(path.join(root, "scripts/contents/mainQuest.js"), "utf8");
assert(main.includes('.title("メイン クエスト詳細")') || main.includes('.title("메인 퀘스트 상세")'));
assert(!main.includes('.title(quest.id'));
assert(main.includes('"§e" + quest.id + ". " + quest.title'));
console.log("PASS: title routing, exclusive factory lengths, gacha layers and default form.");
