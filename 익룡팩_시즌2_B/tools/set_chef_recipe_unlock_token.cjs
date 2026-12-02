const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const addon = path.resolve(root, "../pack.name");
const source = fs.readFileSync(path.join(root, "scripts/job/Chef.js"), "utf8");
const catalog = source.split("const CHEF_RECIPE_CATALOG = [")[1].split("\n];")[0];
const ids = new Set([...catalog.matchAll(/\["(farmersdelight:[^"]+)"/g)].map(match => match[1]));
assert.ok(ids.size > 38);
const token = "pa:chef_recipe_unlock_token";
const targets = [];
function scan(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { scan(file); continue; }
    if (!entry.name.endsWith(".json")) continue;
    const json = JSON.parse(fs.readFileSync(file, "utf8"));
    const recipe = json["minecraft:recipe_shaped"] ?? json["minecraft:recipe_shapeless"];
    if (recipe && ids.has(recipe.description.identifier)) targets.push({ file, json, recipe });
  }
}
scan(path.join(addon, "recipes"));
assert.equal(targets.length, ids.size, "Every sold recipe must have exactly one definition");
assert.equal(new Set(targets.map(target => target.recipe.description.identifier)).size, ids.size);
for (const { file, json, recipe } of targets) {
  const before = JSON.stringify({ ...recipe, unlock: undefined });
  json.format_version = "1.20.10";
  recipe.unlock = [{ item: token }];
  if (!process.argv.includes("--check")) fs.writeFileSync(file, JSON.stringify(json, null, 4) + "\n");
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  const savedRecipe = saved["minecraft:recipe_shaped"] ?? saved["minecraft:recipe_shapeless"];
  assert.equal(saved.format_version, "1.20.10");
  assert.deepEqual(savedRecipe.unlock, [{ item: token }]);
  assert.equal(JSON.stringify({ ...savedRecipe, unlock: undefined }), before, "Ingredients and results must be preserved");
}
const item = JSON.parse(fs.readFileSync(path.join(root, "items/pa_chef_recipe_unlock_token.json"), "utf8"))["minecraft:item"];
assert.equal(item.description.identifier, token);
assert.ok(!item.description.menu_category, "Token is not offered in the creative menu");
console.log(`Verified token unlock condition on ${targets.length} recipes; ingredients and results preserved.`);
