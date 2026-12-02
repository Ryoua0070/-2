const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const bp = path.resolve(__dirname, "..");
const rp = path.resolve(bp, "../../development_resource_packs/익룡팩_시즌2_R");
const assetDir = path.join(rp, "textures/assets/quest_book");
fs.mkdirSync(assetDir, { recursive: true });
const parts = {
    frame: ["mainpanel", 4], parchment: ["rightpanel", 8],
    paper: ["levelinfo", 7], olive: ["title", 7], inset: ["rightpanel(2)", 7], close: ["x", 0],
};
const manifest = {};
for (const [name, [source, slice]] of Object.entries(parts)) {
    const original = path.join(rp, "textures/assets/job_info/" + source + ".png");
    const target = path.join(assetDir, name + ".png");
    fs.copyFileSync(original, target);
    manifest[name] = { texture: "textures/assets/quest_book/" + name, nineslice: slice, source: "textures/assets/job_info/" + source, sha256: crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex") };
}
const grayTarget = path.join(assetDir, "olive_gray.png");
require("node:child_process").execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "build_quest_gray.ps1"), "-Source", path.join(assetDir, "olive.png"), "-Destination", grayTarget], { stdio: "inherit" });
manifest.olive_gray = { texture: "textures/assets/quest_book/olive_gray", nineslice: 7, source: manifest.olive.source, saturation: 0, sha256: crypto.createHash("sha256").update(fs.readFileSync(grayTarget)).digest("hex") };
fs.writeFileSync(path.join(assetDir, "parts.json"), JSON.stringify(manifest, null, 2) + "\n");
const ns = "pa_quest_ui", ui = { namespace: ns };
const cream = [1, 0.93, 0.77], brown = [0.22, 0.16, 0.09];
const view = (source, expression) => ({ binding_type: "view", source_control_name: source, source_property_name: expression, target_property_name: "#visible" });
const textBinding = { binding_name: "#form_button_text", binding_type: "collection", binding_collection_name: "form_buttons" };
const coreEntryCount = 7;
const weeklyEntryCount = 5;
const fields = ["title", "description", "progress", "ratio", "reward", "claim"];
const weeklyResetIndex = 3 + coreEntryCount * (fields.length + 1);
const weeklyAllIndex = weeklyResetIndex + 1;
const weeklyEntryOffset = weeklyAllIndex + 1;
const mainRowOffset = weeklyEntryOffset + weeklyEntryCount * (fields.length + 1);
const field = (entry, name) => {
    const index = fields.indexOf(name);
    if (entry >= coreEntryCount) return weeklyEntryOffset + (entry - coreEntryCount) * (fields.length + 1) + (name === "percentage" ? fields.length : index);
    return name === "percentage" ? 3 + coreEntryCount * fields.length + entry : 3 + entry * fields.length + index;
};
const skin = (part, offset, size, layer = 3) => ({ type: "image", texture: manifest[part].texture, nineslice_size: manifest[part].nineslice, bilinear: false, anchor_from: "top_left", anchor_to: "top_left", offset, size, layer });
const label = (text, offset, size, scale = 0.85, color = brown, alignment = "left") => {
    const numeric = typeof size[1] === "number", centered = numeric || size[1] === "100%";
    return { type: "label", text, offset: [offset[0], numeric ? offset[1] + size[1] / 2 : offset[1]], size: [size[0], "default"],
        // anchor_from is the parent point; anchor_to is the label point.
        anchor_from: size[1] === "100%" ? "left_middle" : "top_left", anchor_to: centered ? "left_middle" : "top_left",
        font_type: "MinecraftRegular", font_scale_factor: Number((scale * 1.4).toFixed(3)), color, text_alignment: alignment, shadow: false, layer: 20 };
};
const slot = (index, offset, size, scale = 0.85, color = cream, alignment = "left") => ({ ...label("#form_button_text", offset, size, scale, color, alignment), collection_index: index, bindings: [textBinding] });
const textureBindings = [
    { binding_name: "#form_button_texture", binding_name_override: "#texture", binding_type: "collection", binding_collection_name: "form_buttons" },
    { binding_name: "#form_button_texture_file_system", binding_name_override: "#texture_file_system", binding_type: "collection", binding_collection_name: "form_buttons" },
    { binding_type: "view", source_property_name: "(not ((#texture = '') or (#texture = 'loading')))", target_property_name: "#visible" },
];
const hit = (extra = {}) => ({
    "$default_button_texture": "textures/assets/transparent_button", "$hover_button_texture": "textures/assets/transparent_button", "$pressed_button_texture": "textures/assets/transparent_button",
    "$default_state_border_visible": false, "$hover_state_border_visible": false, "$pressed_state_border_visible": false,
    "$pressed_button_name": "button.form_button_click", "$button_text": "#null", "$button_text_binding_type": "collection", "$button_text_grid_collection_name": "form_buttons",
    "$show_hover_text": false, anchor_from: "top_left", anchor_to: "top_left", size: ["100%", "100%"], layer: 30,
    bindings: [{ binding_type: "collection_details", binding_collection_name: "form_buttons" }], ...extra,
});
ui.action = {
    "$action_skin|default": manifest.olive.texture, "$action_slice|default": 7, "$action_color|default": cream,
    type: "panel", size: ["100%", "100%"], anchor_from: "top_left", anchor_to: "top_left",
    controls: [
        { plate: { type: "image", texture: "$action_skin", nineslice_size: "$action_slice", bilinear: false, size: ["100%", "100%"], layer: 1,
            bindings: [textBinding, { binding_type: "view", source_property_name: "((#form_button_text = '보상 받기') or (#form_button_text = '완료') or (#form_button_text = '모두 받기') or (#form_button_text = '닫기'))", target_property_name: "#visible" }] } },
        { disabled_plate: { type: "image", texture: manifest.olive_gray.texture, nineslice_size: 7, bilinear: false, size: ["100%", "100%"], layer: 1,
            bindings: [textBinding, { binding_type: "view", source_property_name: "(not ((#form_button_text = '보상 받기') or (#form_button_text = '완료') or (#form_button_text = '모두 받기') or (#form_button_text = '닫기')))", target_property_name: "#visible" }] } },
        { caption: { ...slot(0, [5, 0], ["100% - 10px", "100%"], 0.85, "$action_color", "center"), collection_index: undefined } },
        { "hit@common_buttons.light_content_button": hit({ bindings: [
            { binding_type: "collection_details", binding_collection_name: "form_buttons" }, textBinding,
            { binding_type: "view", source_property_name: "((#form_button_text = '보상 받기') or (#form_button_text = '완료') or (#form_button_text = '모두 받기') or (#form_button_text = '닫기'))", target_property_name: "#visible" },
        ] }) },
    ],
    bindings: [textBinding, { binding_type: "view", source_property_name: "(not (#form_button_text = ''))", target_property_name: "#visible" }],
};
for (const selected of [false, true]) {
    const state = selected ? "checked" : "unchecked";
    ui["tab_" + state] = { ...skin(selected ? "olive" : "paper", [0, 0], ["100%", "100%"], 1), controls: [{ caption: { ...label("$button_text", [0, 0], ["100%", "100%"], 0.8, selected ? cream : brown, "center") } }] };
    const icon = { type: "image", size: [24.96, 24.96], offset: [-7, -2.88], anchor_from: "right_middle", anchor_to: "right_middle", layer: 4 };
    const starTexture = "((#texture - 'textures/formicon/quest_stars_') = #texture)";
    const iconBindings = (showStars) => textureBindings.map(binding => binding.target_property_name === "#visible"
        ? { ...binding, source_property_name: `(${binding.source_property_name} and ${showStars ? "(not " + starTexture + ")" : starTexture})` }
        : binding);
    ui["row_" + state] = { ...skin(selected ? "olive" : "paper", [0, 0], ["100%", "100%"], 1), controls: [
        { icon: { ...icon, bindings: iconBindings(false) } },
        { stars: { ...icon, size: [37.83, 14.78], offset: [-7, -0.9], keep_ratio: true, bindings: iconBindings(true) } },
        { caption: { ...slot(0, [8, 0], ["100% - 60px", "100%"], 0.8, selected ? cream : brown), collection_index: undefined } },
    ] };
}
const toggle = (group, state, index, selectedIndex, offset, size, text, row = false) => ({
    anchor_from: "top_left", anchor_to: "top_left", offset, size, layer: 40,
    "$button_text": text, "$toggle_name": group, "$toggle_view_binding_name": state,
    "$radio_toggle_group": true, "$toggle_group_forced_index": index, "$toggle_group_default_selected": selectedIndex,
    "$toggle_default_state": index === selectedIndex, "$toggle_binding_type": "none", "$toggle_property_bag": { "#toggle_state": index === selectedIndex },
    "$unchecked_control": ns + "." + (row ? "row_" : "tab_") + "unchecked", "$checked_control": ns + "." + (row ? "row_" : "tab_") + "checked",
    "$unchecked_hover_control": ns + "." + (row ? "row_" : "tab_") + "checked", "$checked_hover_control": ns + "." + (row ? "row_" : "tab_") + "checked",
});
const claimButtonSize = [74, 24];
const claimButtonOffset = [438, 218];
const claimButtonGap = 4;
const allRewardsOffset = [claimButtonOffset[0] - claimButtonSize[0] - claimButtonGap, claimButtonOffset[1]];

const progressTrackX = 370;

function detail(entry) {
    const controls = [
        { title_skin: skin("olive", [250, 34], [274, 30]) },
        { title: slot(field(entry, "title"), [262, 34], [250, 30], 0.95, cream, "center") },
        { body_skin: skin("inset", [250, 72], [274, 94]) },
        { "description_scroll@common.scrolling_panel": {
    anchor_from: "top_left", anchor_to: "top_left", offset: [262, 82], size: [250, 74], layer: 20,
    "$show_background": false, "$scrolling_content": ns + ".entry_body_" + entry,
    "$scrolling_pane_size": [244, 74], "$scrolling_pane_offset": [0, 0], "$scroll_size": [3, 74], "$scroll_bar_right_padding_size": [1, 0],
} },
        { progress_skin: skin("paper", [250, 174], [274, 28]) },
        { progress: slot(field(entry, "progress"), [261, 174], [105, 28], 0.8, brown) },
        { progress_track: { type: "image", texture: "textures/ui/White", color: [0.23, 0.17, 0.08], offset: [progressTrackX, 184], size: [114, 8], layer: 8, anchor_from: "top_left", anchor_to: "top_left" } },
        { percentage: slot(field(entry, "percentage"), [489, 174], [23, 28], 0.64, brown, "center") },
        { reward_skin: skin("inset", [250, 210], [274, 40]) },
        { reward: slot(field(entry, "reward"), [262, 217], [entry < 5 || entry >= coreEntryCount ? 94 : 164, 26], 0.62) },
        { ["claim@" + ns + ".action"]: { collection_index: field(entry, "claim"), offset: claimButtonOffset, size: claimButtonSize, layer: 20 } },
    ];
    for (let step = 1; step <= 10; step++) controls.push({ ["progress_fill_" + step]: {
        type: "image", texture: "textures/ui/White", color: [0.35, 0.41, 0.14], collection_index: field(entry, "ratio"),
        anchor_from: "top_left", anchor_to: "top_left", offset: [progressTrackX + (step - 1) * 11.5, 184], size: [10.5, 8], layer: 10,
        bindings: [textBinding, { binding_type: "view", source_property_name: "(not (" + Array.from({ length: step }, (_, i) => "(#form_button_text = '" + i + "')").join(" or ") + "))", target_property_name: "#visible" }],
    } });
    return { type: "collection_panel", collection_name: "form_buttons", size: [540, 266], controls };
}
for (let entry = 0; entry < coreEntryCount + weeklyEntryCount; entry++) {
    ui["entry_body_" + entry] = { type: "collection_panel", collection_name: "form_buttons", anchor_from: "top_left", anchor_to: "top_left", size: [244, "100%c"], controls: [
        { description: slot(field(entry, "description"), [0, 0], [244, "default"], 0.8) },
    ] };
    ui["entry_detail_" + entry] = detail(entry);
}
const variants = ["d0", "d1", "d2", "d3", "d4", "m0", "m1"];
for (const variant of variants) {
    const prefix = "pa_quest_" + variant;
    const initialCategory = variant[0] === "m" ? 1 : 0;
    const initialDaily = variant[0] === "d" ? Number(variant[1]) : 0;
    const initialMain = variant[0] === "m" ? Number(variant[1]) : 0;
    const controls = [
        { dim: { type: "image", texture: "textures/ui/Black", size: [4000, 4000], anchor_from: "center", anchor_to: "center", alpha: 0.58, layer: 0 } },
        { frame: skin("frame", [0, 0], [540, 266], 1) },
        { parchment: skin("parchment", [6, 6], [528, 254], 2) },
    ];
    for (const [category, title] of ["일일 퀘스트", "메인 퀘스트", "주간 퀘스트"].entries()) {
        controls.push({ ["category_" + category + "@common_toggles.light_text_toggle"]: toggle(prefix + "_categories", prefix + "_category_" + category, category, initialCategory, [16 + category * 76, 34], [70, 22], title, false) });
    }
    for (const [category, range, selected] of [[0, [0, 1, 2, 3, 4], initialDaily], [1, [5, 6], initialMain], [2, [7, 8, 9, 10, 11], 0]]) {
        const page = { type: "panel", size: [540, 266], bindings: [view(prefix + "_category_" + category, "#toggle_state")], controls: [
            { heading: label("퀘스트", [16, 8], [110, 21], 1.1) },
        ] };
        if (category !== 1) {
            page.controls.push({ reset_text: { type: "collection_panel", collection_name: "form_buttons", size: [540, 266], controls: [{ value: slot(category === 0 ? 0 : weeklyResetIndex, [238, 9], [266, "default"], 0.7, brown, "right") }] } });
            page.controls.push({ all_rewards: { type: "collection_panel", collection_name: "form_buttons", size: [540, 266], controls: [{ ["all@" + ns + ".action"]: { collection_index: category === 0 ? 1 : weeklyAllIndex, offset: allRewardsOffset, size: claimButtonSize, layer: 20 } }] } });
        } else page.controls.push({ note: label("야생 · 직업 퀘스트는 각각 진행됩니다.", [156, 10], [348, 18], 0.75, brown, "right") });
        const rows = { type: "collection_panel", collection_name: "form_buttons", size: [540, 266], controls: [] };
        range.forEach((entry, index) => {
            rows.controls.push({ ["row_" + index + "@common_toggles.light_text_toggle"]: { ...toggle(prefix + "_items_" + category, prefix + "_item_" + entry, index, selected, [16, 66 + index * 38], [222, 32], "#form_button_text", true), collection_index: category === 1 ? mainRowOffset + index : field(entry, "title") } });
            page.controls.push({ ["detail_" + entry + "@" + ns + ".entry_detail_" + entry]: { bindings: [view(prefix + "_item_" + entry, "#toggle_state")] } });
        });
        page.controls.push({ rows });
        controls.push({ ["category_page_" + category]: page });
    }
    controls.push({ close_button: {
    type: "button", size: [30.24, 30.24], offset: [7, -6], anchor_from: "top_right", anchor_to: "top_right", layer: 100,
    default_control: "default", hover_control: "hover", pressed_control: "pressed",
    button_mappings: [{ from_button_id: "button.menu_select", to_button_id: "button.menu_exit", mapping_type: "pressed" }],
    controls: [
        { default: { type: "image", texture: "textures/assets/job_info/x", size: ["100%", "100%"] } },
        { hover: { type: "image", texture: "textures/assets/job_info/x", size: ["100%", "100%"], color: [1, 1, 0.85] } },
        { pressed: { type: "image", texture: "textures/assets/job_info/x", size: ["100%", "100%"], color: [0.8, 0.8, 0.8] } },
    ],
} });
    ui["book_" + variant] = { type: "panel", size: [540, 266], offset: [0, 0], anchor_from: "center", anchor_to: "center", layer: 0, controls };
}
fs.writeFileSync(path.join(rp, "ui/quest_book.json"), JSON.stringify(ui, null, 2) + "\n");
console.log("Built quest_book.json, seven focus-preserving variants, local category/item radio tabs and seven reusable PNG parts.");
// Keep the unified Clover screen synchronized with regenerated quest assets.
require("./build_clover_shell_ui.cjs");
