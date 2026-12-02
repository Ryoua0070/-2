const fs = require("node:fs");
const path = require("node:path");

const root = process.argv[2];
if (!root) throw new Error("Pass the resource pack directory.");
const file = path.join(root, "ui", "shop.json");
const ui = JSON.parse(fs.readFileSync(file, "utf8"));
const ns = ui.namespace;
const distances = [...Array.from({ length: 33 }, (_, i) => i * 4.5), 180, 216, 270, 320, 384, 512, 768, 1024];
const prefix = "§r§o§r§l§r";
const digits = "abcdef";
const marker = i => prefix + "§" + digits[Math.floor(i / 216)] + "§" + digits[Math.floor(i / 36) % 6] + "§" + digits[Math.floor(i / 6) % 6] + "§" + digits[i % 6] + "§r";
const bindText = () => ({
    binding_name: "#form_button_text",
    binding_type: "collection",
    binding_collection_name: "form_buttons",
    binding_condition: "visible",
});
// Select the variant once per form. Hidden labels never receive display text.
const bindSelector = () => ({
    binding_name: "#form_button_text",
    binding_name_override: "#shop_selector",
    binding_type: "collection",
    binding_collection_name: "form_buttons",
    binding_condition: "once",
});
const visibility = expression => ({
    binding_type: "view", source_property_name: expression, target_property_name: "#visible", binding_condition: "once",
});

ui.shop_marquee_label = {
    type: "label", text: "#form_button_text", localize: false,
    size: ["default", "default"], max_size: [4096, 256],
    allow_clipping: true, font_type: "$font_type", font_scale_factor: "$font_size",
    text_alignment: "left", shadow: "$shadow", layer: 5,
    anchor_from: "top_left", anchor_to: "top_left", offset: [0, 0],
    bindings: [bindText()],
};

const nameControls = [{
    [`static_name@${ns}.shop_marquee_label`]: {
        anchor_from: "top_middle", anchor_to: "top_middle", text_alignment: "center",
        bindings: [bindSelector(), visibility(`((#shop_selector - '${prefix}') = #shop_selector)`), bindText()],
    },
}];

for (const key of Object.keys(ui)) {
    if (key.startsWith("shop_name_scroll_")) delete ui[key];
}
for (const [index, distance] of distances.entries()) {
    const key = `shop_name_scroll_${String(distance).replace(".", "_")}`;
    const ref = suffix => `@${ns}.${key}_${suffix}`;
    const duration = Math.max(0.001, distance / (10 * 0.3 / 16));
    // Parent viewport width minus this label's rendered width. Estimates only
    // select the duration; they must not determine the final offset.
    const endOffset = ["100% - 100%x", 0];
    ui[`${key}_start`] = { anim_type: "wait", duration: 1.2, next: ref("out") };
    ui[`${key}_out`] = { anim_type: "offset", from: [0, 0], to: endOffset, duration, easing: "linear", next: ref("end") };
    ui[`${key}_end`] = { anim_type: "wait", duration: 2, next: ref("reset") };
    ui[`${key}_reset`] = { anim_type: "offset", from: endOffset, to: [0, 0], duration: 0.001, next: ref("start") };
    delete ui[`${key}_back`];
    nameControls.push({
        [`name_${index}@${ns}.shop_marquee_label`]: {
            anims: [ref("start")],
            bindings: [bindSelector(), visibility(`(not ((#shop_selector - '${marker(index)}') = #shop_selector))`), bindText()],
        },
    });
}

const controls = ui.custom_button.controls.find(entry => entry.panel_name).panel_name.controls;
const nameViewport = {
    type: "panel", size: [54, 9], offset: [0, 46],
    anchor_from: "top_middle", anchor_to: "top_middle", clips_children: true, allow_clipping: true,
    controls: nameControls,
};
const detailsViewport = {
    type: "panel", size: ["88%", 18], offset: [0, 55],
    anchor_from: "top_middle", anchor_to: "top_middle", clips_children: true, allow_clipping: true,
    controls: [{
        [`details@${ns}.shop_marquee_label`]: {
            anchor_from: "top_middle", anchor_to: "top_middle", text_alignment: "center", offset: [0, -9],
        },
    }],
};
const position = controls.findIndex(entry => entry.text || entry.shop_name_viewport);
if (position < 0) throw new Error("Shop button text control not found.");
const removeCount = controls[position].shop_name_viewport ? 2 : 1;
controls.splice(position, removeCount, { shop_name_viewport: nameViewport }, { shop_details_viewport: detailsViewport });
fs.writeFileSync(file, JSON.stringify(ui, null, 2) + "\n", "utf8");
console.log(`Built clipped shop names with ${distances.length} scrolling distances.`);
