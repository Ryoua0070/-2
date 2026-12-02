const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const file = path.join(root, "scripts/job/Chef.js");
const dishes = [
  [1, "melon_juice", "수박 주스", 450],
  [1, "melon_popsicle", "수박바", 600],
  [1, "honey_cookie", "달콤한 쿠키", 300],
  [1, "sweet_berry_cookie", "달콤한 베리 쿠키", 300],
  [2, "bacon_and_eggs", "베이컨과 달걀", 1050],
  [2, "stuffed_potato", "속을 채운 구운감자", 900],
  [2, "apple_cider", "사과 에이드", 750],
  [2, "hot_cocoa", "코코아", 750],
  [2, "pasta_with_mutton_chop", "양갈비 파스타", 1200],
  [3, "grilled_salmon", "훈제 연어 회", 1350],
  [3, "roasted_mutton_chops", "구운 양갈비 정식", 1350],
  [3, "barbecue_stick", "바베큐 구이", 1200],
];
const recipes = [];
function scan(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { scan(full); continue; }
    if (!entry.name.endsWith(".json")) continue;
    const json = JSON.parse(fs.readFileSync(full, "utf8"));
    const recipe = json["minecraft:recipe_shaped"] ?? json["minecraft:recipe_shapeless"];
    if (recipe) recipes.push(recipe);
  }
}
scan(path.resolve(root, "../pack.name/recipes"));
let source = fs.readFileSync(file, "utf8");
const quote = JSON.stringify;
for (const [level, slug, name, price] of dishes) {
  const id = `farmersdelight:${slug}`;
  const matches = recipes.filter(recipe => {
    const results = Array.isArray(recipe.result) ? recipe.result : [recipe.result];
    return results.some(result => result?.item === id);
  });
  assert.ok(matches.length, `No crafting recipes for ${id}`);
  const sale = `  { level: ${level}, id: ${quote(id)}, name: ${quote(name)}, price: ${price} },`;
  const group = `  ...makeChefRecipeGroup(${level}, ${quote(name)}, ${price}, [\n${matches.map(recipe => `    [${quote(recipe.description.identifier)}, ${quote(name)}],`).join("\n")}\n  ]),`;
  const saleSection = source.split("const CHEF_SHOP_CATALOG = [")[1].split("\n];")[0];
  if (!saleSection.includes(quote(id))) source = source.replace("const CHEF_SHOP_CATALOG = [", `const CHEF_SHOP_CATALOG = [\n${sale}`);
  const recipeSection = source.split("const CHEF_RECIPE_CATALOG = [")[1].split("\n];")[0];
  if (!recipeSection.includes(quote(matches[0].description.identifier))) source = source.replace("const CHEF_RECIPE_CATALOG = [", `const CHEF_RECIPE_CATALOG = [\n${group}`);
}
const context = {};
const sales = source.split("const CHEF_SHOP_CATALOG = [")[1].split("\n];")[0];
const groups = source.split("const CHEF_RECIPE_CATALOG = [")[1].split("\n];")[0];
const helper = source.slice(source.indexOf("function makeChefRecipeGroup("), source.indexOf("const CHEF_RECIPE_CATALOG"));
vm.runInNewContext(`${helper}\nthis.sales = [${sales}]; this.groups = [${groups}];`, context);
assert.equal(new Set(context.sales.map(dish => dish.id)).size, context.sales.length);
const allRecipeIds = context.groups.flatMap(group => group.recipeIds);
assert.equal(new Set(allRecipeIds).size, allRecipeIds.length);
for (const [level, slug, name, price] of dishes) {
  const sale = context.sales.find(dish => dish.id === `farmersdelight:${slug}`);
  const group = context.groups.find(group => group.name === name);
  assert.equal(sale.level, level);
  assert.equal(group.level, level);
  assert.equal(sale.price, price);
  assert.equal(group.price, price);
  for (const recipe of recipes) {
    const results = Array.isArray(recipe.result) ? recipe.result : [recipe.result];
    if (results.some(result => result?.item === sale.id)) assert.ok(group.recipeIds.includes(recipe.description.identifier));
  }
  console.log(`${name}: Lv.${level}, ${price} G, ${group.recipeIds.length} recipe(s)`);
}
if (!process.argv.includes("--check")) fs.writeFileSync(file, source, "utf8");
else assert.equal(source, fs.readFileSync(file, "utf8"), "Catalog additions must already be saved");
console.log(`Verified ${context.sales.length} dishes, ${context.groups.length} purchase buttons, ${allRecipeIds.length} recipe variants.`);
