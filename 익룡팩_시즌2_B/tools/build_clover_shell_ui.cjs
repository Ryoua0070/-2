const fs = require("node:fs"), path = require("node:path");
const rp = path.resolve(__dirname, "../../../development_resource_packs/익룡팩_시즌2_R");
const uiDir = path.join(rp, "ui");
const read = name => JSON.parse(fs.readFileSync(path.join(uiDir, name + ".json"), "utf8"));
const clone = value => JSON.parse(JSON.stringify(value));
const ns = "pa_clover_shell", ui = { namespace: ns };
const homeSource = read("clover_menu"), profileSource = read("profile_ui"), questSource = read("quest_book");
function remap(value, source, prefix, offset = 0) {
    if (typeof value === "string") return value.replaceAll(source + ".", ns + "." + prefix);
    if (Array.isArray(value)) return value.map(child => remap(child, source, prefix, offset));
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key.replaceAll(source + ".", ns + "." + prefix), key === "collection_index" && Number.isInteger(child) ? child + offset : remap(child, source, prefix, offset)]));
}
for (const key of ["player_doll_close_anim_cancel", "player_doll_close_anim_select"]) {
    ui["menu_" + key] = clone(homeSource[key]);
}
ui.menu_custom_button = remap(homeSource.custom_button, "hhxccgnamespace", "menu_");
for (const [key, value] of Object.entries(profileSource)) if (key !== "namespace" && key !== "profile_panel") ui["profile_" + key] = remap(value, "profile_ui", "profile_", 8);
for (const [key, value] of Object.entries(questSource)) if (key !== "namespace" && !key.startsWith("book_")) ui["quest_" + key] = remap(value, "pa_quest_ui", "quest_", 52);
function walk(node, callback) {
    if (!node || typeof node !== "object") return;
    callback(node);
    for (const child of Object.values(node)) if (child && typeof child === "object") walk(child, callback);
}
const binding = (state, expression = "#toggle_state") => ({ binding_type: "view", source_control_name: state, source_property_name: expression, target_property_name: "#visible" });
function toggle(group, state, index, selected, offset, size, visuals) {
    return {
        anchor_from: "top_left", anchor_to: "top_left", offset, size, layer: 250,
        "$toggle_name": group, "$toggle_view_binding_name": state,
        "$radio_toggle_group": true, "$toggle_group_forced_index": index, "$toggle_group_default_selected": selected,
        "$toggle_default_state": index === selected, "$toggle_binding_type": "none", "$toggle_property_bag": { "#toggle_state": index === selected },
        "$unchecked_control": visuals[0], "$checked_control": visuals[1], "$unchecked_hover_control": visuals[2], "$checked_hover_control": visuals[2],
    };
}
ui.return_image = { type: "image", texture: "textures/assets/job_info/x", size: ["100%", "100%"], bilinear: false };
ui.return_hover = { ...ui.return_image, color: [1, 1, 0.85] };
const variants = ["home", "profile", "q_d0", "q_d1", "q_d2", "q_d3", "q_d4", "q_m0", "q_m1"];
for (const variant of ["home"]) {
    const prefix = "pa_shell_" + variant, group = prefix + "_pages";
    const selected = variant === "home" ? 0 : variant === "profile" ? 1 : 2;
    const states = [0, 1, 2].map(index => prefix + "_page_" + index);
    const home = remap(homeSource.hhxccgnamespace, "hhxccgnamespace", "menu_");
    home.bindings = [binding(states[0])];
    walk(home, node => {
        if (!node.controls) return;
        node.controls = node.controls.map(child => {
            const [key, button] = Object.entries(child)[0];
            if (!key.endsWith("@" + ns + ".menu_custom_button") || ![0, 2].includes(button.collection_index)) return child;
            const page = button.collection_index === 0 ? 1 : 2;
            const visualNames = [];
            for (const [state, texture] of [["normal", button.$default_button_background_texture], ["selected", button.$default_button_background_texture], ["hover", button.$hover_button_background_texture]]) {
                const name = "nav_" + page + "_" + state;
                if (!ui[name]) {
                    const visual = { type: "panel", size: ["100%", "100%"], controls: [
                        { background: { type: "image", texture, size: ["100%", "100%"], layer: 1 } },
                    ] };
                    if (page === 2) visual.controls.push(
                        { icon: { type: "image", texture: "textures/formicon/CB02", size: button.$icon_size, offset: button.$icon_offset, anchor_from: "top_left", anchor_to: "top_left", layer: 2 } },
                        { caption: { type: "label", text: "§6퀘스트", font_type: "MinecraftRegular", font_scale_factor: button.$font_size, offset: button.$text_offset, anchor_from: "top_left", anchor_to: "top_left", shadow: false, layer: 3 } },
                    );
                    ui[name] = visual;
                }
                visualNames.push(ns + "." + name);
            }
            return { ["open_page_" + page + "@common_toggles.light_text_toggle"]: toggle(group, states[page], page, selected, button.$button_offset, button.$button_size, visualNames) };
        });
    });
    const profile = remap(profileSource.profile_panel, "profile_ui", "profile_", 8);
    profile.bindings = [binding(states[1])];
    // Scope local profile toggles to this entry variant, just like the quest tabs.
    const profileScoped = JSON.parse(JSON.stringify(profile).replaceAll("pa_profile_", prefix + "_profile_"));
    walk(profileScoped, node => { if (node.controls) node.controls = node.controls.filter(child => !child.close_button); });
    const focus = variant.startsWith("q_") ? variant.slice(2) : "d0";
    let quest = remap(questSource["book_" + focus], "pa_quest_ui", "quest_", 52);
    quest = JSON.parse(JSON.stringify(quest).replaceAll("pa_quest_" + focus + "_", prefix + "_quest_"));
    quest.bindings = [binding(states[2])];
    quest.controls = quest.controls.filter(child => !child.close_button);
    // The single home toggle is the X shown on both subpages. It submits no form action.
    const back = toggle(group, states[0], 0, selected, [0, 0], [30.24, 30.24], [ns + ".return_image", ns + ".return_image", ns + ".return_hover"]);
    back.anchor_from = "top_right"; back.anchor_to = "top_right"; back.offset = [7, -6];
    back.bindings = [binding(states[0], "(not #toggle_state)")];
    const backFrame = { type: "panel", size: [540, 266], anchor_from: "center", anchor_to: "center", layer: 500, controls: [{ "return_home@common_toggles.light_text_toggle": back }] };
    ui["shell_" + variant] = { type: "panel", size: ["100%", "100%"], controls: [{ home }, { profile: profileScoped }, { quest }, { back_frame: backFrame }] };
}
// Keep native radio defaults. Binding an outer control's #toggle_state does not
// initialize the inherited toggle's internal state and can hide every page.
// A fresh form starts at home; navigation within it remains entirely local.
const { scaleLayout } = require("./height_layout.cjs");
const scaledShell = scaleLayout(ui, [["shell_home"]]);
// Keep the home canvas centered directly on the routed screen.
const homeCanvas = scaledShell.shell_home.controls[0].home;
homeCanvas.anchor_to = "center";
homeCanvas.offset = [0, 0];
// The vanilla scrolling panel measures content separately from the page layout.
// Keep the detail viewports and their collection cells in the same fixed units.
for (const [key, control] of Object.entries(ui)) {
    if (/^(profile_job_scroll_content|quest_entry_body)_\d+$/.test(key)) {
        scaledShell[key] = clone(control);
    }
}
function restoreDetailScrollGeometry(original, scaled) {
    const content = original.$scrolling_content;
    if (typeof content === "string" && /^pa_clover_shell\.(profile_job_scroll_content|quest_entry_body)_\d+$/.test(content)) {
        for (const [key, value] of Object.entries(original)) {
            if (key === "size" || (key.startsWith("$scroll") && Array.isArray(value))) scaled[key] = clone(value);
        }
    }
    for (const [key, value] of Object.entries(original)) {
        if (value && typeof value === "object") restoreDetailScrollGeometry(value, scaled[key]);
    }
}
restoreDetailScrollGeometry(ui, scaledShell);
fs.writeFileSync(path.join(uiDir, "clover_shell.json"), JSON.stringify(scaledShell, null, 2) + "\n");
const defs = read("_ui_defs");
defs.ui_defs = defs.ui_defs.filter(file => !["ui/clover_menu.json", "ui/profile_ui.json", "ui/quest_book.json"].includes(file));
if (!defs.ui_defs.includes("ui/clover_shell.json")) defs.ui_defs.push("ui/clover_shell.json");
fs.writeFileSync(path.join(uiDir, "_ui_defs.json"), JSON.stringify(defs, null, 2) + "\n");
console.log("Built Clover shell: home/profile/quest local radio pages, local X returns home, 143 fixed data slots.");
