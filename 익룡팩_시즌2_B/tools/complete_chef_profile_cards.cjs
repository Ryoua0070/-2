const fs = require("node:fs");
const path = require("node:path");
const root = process.argv[2];
if (!root) throw new Error("Resource pack path required");
const file = path.join(root, "ui", "profile_ui.json");
const ui = JSON.parse(fs.readFileSync(file, "utf8"));
const farmer = ui.job_scroll_content_0.controls;
ui.job_scroll_content_2.size = structuredClone(ui.job_scroll_content_0.size);
const chef = structuredClone(farmer);
for (let level = 0; level < 5; level++) {
  const abilityName = `ability_${level}@profile_ui.profile_button`;
  const ability = chef.find(control => control[abilityName]);
  if (!ability) throw new Error(`Farmer level ${level + 1} card missing`);
  ability[abilityName].collection_index = 24 + level;
}
ui.job_scroll_content_2.controls = chef;
const alchemist = structuredClone(farmer);
for (let level = 0; level < 5; level++) {
  const abilityName = `ability_${level}@profile_ui.profile_button`;
  alchemist.find(control => control[abilityName])[abilityName].collection_index = 31 + level;
}
ui.job_scroll_content_3.size = structuredClone(ui.job_scroll_content_0.size);
ui.job_scroll_content_3.controls = alchemist;
for (let level = 0; level < 5; level++) {
  const card = chef.find(control => control[`card_${level}`]);
  const button = chef.find(control => control[`ability_${level}@profile_ui.profile_button`]);
  if (!card || !button || button[`ability_${level}@profile_ui.profile_button`].collection_index !== 24 + level) {
    throw new Error(`Chef level ${level + 1} card or collection index invalid`);
  }
}
if (ui.job_scroll_content_2.size[1] < 268.8) throw new Error("Chef scroll content clips levels 3–5");
if (ui.job_scroll_content_3.size[1] < 268.8) throw new Error("Alchemist scroll content clips level 5");
fs.writeFileSync(file, JSON.stringify(ui, null, 2) + "\n");
console.log("Chef profile now displays levels 1 through 5.");
