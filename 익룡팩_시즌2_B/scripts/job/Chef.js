import { world, system, GameMode, EntityComponentTypes } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import { showJobNpcDialog } from "./jobUnlock.js";
import { addQuestProgress } from "../contents/quest.js";

const CHEF_NPC_TAG = "job_chef";
const MONEY_OBJECTIVE = "Money";
const MAX_SCORE = 2147483647;
const activeChefShops = new Set();
const CHEF_RECIPE_UNLOCKS_PROPERTY = "chef:unlockedRecipes";
const CHEF_RECIPE_BUTTON_ICON = "textures/items/chef_recipe_icon";
const LOCKED_RECIPE_BUTTON_MARKER = "§1";
const SHOP_GRID_COLUMNS = 6;
const CHEF_LEVEL_REQUIREMENTS = { 1: 500, 2: 2000, 3: 5000, 4: 20000 };
const CHEF_LEVEL_UP_TICKETS = { 1: 1, 2: 2, 3: 3, 4: 4 };
const CHEF_MAX_LEVEL = 5;
const CHEF_EXP_OBJECTIVE = "ChefExp";
const JOB_LEVEL_TICKET_OBJECTIVE = "joblevelticket";

const CHEF_SHOP_CATALOG = [
  { level: 3, id: "farmersdelight:barbecue_stick", name: "바베큐 구이", price: 1200 },
  { level: 3, id: "farmersdelight:roasted_mutton_chops", name: "구운 양갈비 정식", price: 1350 },
  { level: 3, id: "farmersdelight:grilled_salmon", name: "훈제 연어 회", price: 1350 },
  { level: 2, id: "farmersdelight:pasta_with_mutton_chop", name: "양갈비 파스타", price: 1200 },
  { level: 2, id: "farmersdelight:hot_cocoa", name: "코코아", price: 750 },
  { level: 2, id: "farmersdelight:apple_cider", name: "사과 에이드", price: 750 },
  { level: 2, id: "farmersdelight:stuffed_potato", name: "속을 채운 구운감자", price: 900 },
  { level: 2, id: "farmersdelight:bacon_and_eggs", name: "베이컨과 달걀", price: 1050 },
  { level: 1, id: "farmersdelight:sweet_berry_cookie", name: "달콤한 베리 쿠키", price: 300 },
  { level: 1, id: "farmersdelight:honey_cookie", name: "달콤한 쿠키", price: 300 },
  { level: 1, id: "farmersdelight:melon_popsicle", name: "수박바", price: 600 },
  { level: 1, id: "farmersdelight:melon_juice", name: "수박 주스", price: 450 },
  { level: 1, id: "farmersdelight:fruit_salad", name: "과일 샐러드", price: 600 },
  { level: 1, id: "farmersdelight:mixed_salad", name: "혼합 샐러드", price: 450 },
  { level: 1, id: "farmersdelight:onion_soup", name: "양파 수프", price: 750 },
  { level: 1, id: "farmersdelight:vegetable_soup", name: "채소 수프", price: 600 },
  { level: 1, id: "farmersdelight:mushroom_rice", name: "버섯밥", price: 750 },
  { level: 1, id: "farmersdelight:kelp_roll", name: "켈프 롤", price: 600 },
  { level: 1, id: "farmersdelight:cod_roll", name: "대구 롤", price: 750 },
  { level: 1, id: "farmersdelight:salmon_roll", name: "연어 롤", price: 750 },
  { level: 1, id: "farmersdelight:bacon_sandwich", name: "베이컨 샌드위치", price: 750 },
  { level: 1, id: "farmersdelight:egg_sandwich", name: "달걀 샌드위치", price: 600 },
  { level: 2, id: "farmersdelight:fried_rice", name: "볶음밥", price: 900 },
  { level: 2, id: "farmersdelight:chicken_soup", name: "닭고기 수프", price: 1050 },
  { level: 2, id: "farmersdelight:beef_stew", name: "소고기 스튜", price: 1050 },
  { level: 2, id: "farmersdelight:fish_stew", name: "생선 스튜", price: 1050 },
  { level: 2, id: "farmersdelight:cabbage_rolls", name: "양배추 롤", price: 1050 },
  { level: 2, id: "farmersdelight:dumplings", name: "만두", price: 1050 },
  { level: 2, id: "farmersdelight:hamburger", name: "햄버거", price: 1200 },
  { level: 2, id: "farmersdelight:chicken_sandwich", name: "치킨 샌드위치", price: 1050 },
  { level: 2, id: "farmersdelight:pasta_with_meatballs", name: "미트볼 파스타", price: 1200 },
  { level: 3, id: "farmersdelight:baked_cod_stew", name: "구운 대구 스튜", price: 1200 },
  { level: 3, id: "farmersdelight:pumpkin_soup", name: "호박 수프", price: 1200 },
  { level: 3, id: "farmersdelight:noodle_soup", name: "국수 수프", price: 1200 },
  { level: 3, id: "farmersdelight:vegetable_noodles", name: "채소 국수", price: 1050 },
  { level: 3, id: "farmersdelight:ratatouille", name: "라따뚜이", price: 1050 },
  { level: 3, id: "farmersdelight:stuffed_pumpkin", name: "속 채운 호박", price: 1350 },
  { level: 3, id: "farmersdelight:steak_and_potatoes", name: "스테이크와 감자", price: 1350 },
  { level: 3, id: "farmersdelight:mutton_wrap", name: "양고기 랩", price: 1200 },
  { level: 4, id: "farmersdelight:squid_ink_pasta", name: "오징어 먹물 파스타", price: 1500 },
  { level: 4, id: "farmersdelight:nether_salad", name: "네더 샐러드", price: 1050 },
  { level: 4, id: "farmersdelight:glow_berry_custard", name: "발광 열매 커스터드", price: 1200 },
  { level: 5, id: "farmersdelight:apple_pie_block", name: "사과 파이", price: 1800 },
  { level: 5, id: "farmersdelight:chocolate_pie_block", name: "초콜릿 파이", price: 2100 },
  { level: 5, id: "farmersdelight:sweet_berry_cheesecake_block", name: "달콤한 열매 치즈케이크", price: 2400 },
  { level: 5, id: "farmersdelight:shepherds_pie_block", name: "셰퍼드 파이 잔치 블록", price: 3000 },
  { level: 5, id: "farmersdelight:roast_chicken_block", name: "로스트 치킨 잔치 블록", price: 3300 },
  { level: 5, id: "farmersdelight:honey_glazed_ham_block", name: "꿀 바른 햄 잔치 블록", price: 3600 },
  { level: 5, id: "farmersdelight:gleaming_salad_block", name: "빛나는 샐러드 잔치 블록", price: 3000 },
  { level: 5, id: "farmersdelight:rice_roll_medley_block", name: "쌀 롤 메들리 잔치 블록", price: 2700 },
];

const CHEF_SHOP_ICON_OVERRIDES = {
  "farmersdelight:apple_pie_block": "apple_pie",
  "farmersdelight:chocolate_pie_block": "chocolate_pie",
  "farmersdelight:sweet_berry_cheesecake_block": "sweet_berry_cheesecake",
  "farmersdelight:shepherds_pie_block": "shepherds_pie_item",
  "farmersdelight:roast_chicken_block": "roast_chicken_item",
  "farmersdelight:honey_glazed_ham_block": "honey_glazed_ham_item",
  "farmersdelight:gleaming_salad_block": "gleaming_salad_block",
  "farmersdelight:rice_roll_medley_block": "rice_roll_medley_item",
};

function getChefDishIcon(dish) {
  const iconName = CHEF_SHOP_ICON_OVERRIDES[dish.id] ?? dish.id.split(":")[1];
  return `textures/items/${iconName}`;
}

function makeChefRecipeGroup(level, dishName, price, recipes) {
  return [{
    level,
    name: dishName,
    price,
    recipeIds: recipes.map(([id]) => id),
  }];
}

const CHEF_RECIPE_CATALOG = [
  ...makeChefRecipeGroup(3, "바베큐 구이", 1200, [
    ["farmersdelight:barbecue_stick_beef_patty", "바베큐 구이"],
    ["farmersdelight:barbecue_stick_cooked_bacon", "바베큐 구이"],
    ["farmersdelight:barbecue_stick_cooked_beef", "바베큐 구이"],
    ["farmersdelight:barbecue_stick_cooked_chicken", "바베큐 구이"],
    ["farmersdelight:barbecue_stick_cooked_chicken_cuts", "바베큐 구이"],
    ["farmersdelight:barbecue_stick_cooked_cod", "바베큐 구이"],
    ["farmersdelight:barbecue_stick_cooked_cod_slice", "바베큐 구이"],
    ["farmersdelight:barbecue_stick_cooked_muton", "바베큐 구이"],
    ["farmersdelight:barbecue_stick_cooked_muton_chops", "바베큐 구이"],
    ["farmersdelight:barbecue_stick_cooked_porkchop", "바베큐 구이"],
    ["farmersdelight:barbecue_stick_cooked_rabbit", "바베큐 구이"],
    ["farmersdelight:barbecue_stick_cooked_salmon", "바베큐 구이"],
    ["farmersdelight:barbecue_stick_cooked_salmon_slice", "바베큐 구이"],
  ]),
  ...makeChefRecipeGroup(3, "구운 양갈비 정식", 1350, [
    ["farmersdelight:roasted_mutton_chops", "구운 양갈비 정식"],
  ]),
  ...makeChefRecipeGroup(3, "훈제 연어 회", 1350, [
    ["farmersdelight:grilled_salmon", "훈제 연어 회"],
  ]),
  ...makeChefRecipeGroup(2, "양갈비 파스타", 1200, [
    ["farmersdelight:mutton_chops", "양갈비 파스타"],
    ["farmersdelight:pasta_with_mutton_chop_mutton", "양갈비 파스타"],
  ]),
  ...makeChefRecipeGroup(2, "코코아", 750, [
    ["farmersdelight:hot_cocoa_milk_bottle", "코코아"],
    ["farmersdelight:hot_cocoa_milk_bucket", "코코아"],
  ]),
  ...makeChefRecipeGroup(2, "사과 에이드", 750, [
    ["farmersdelight:apple_cider", "사과 에이드"],
  ]),
  ...makeChefRecipeGroup(2, "속을 채운 구운감자", 900, [
    ["farmersdelight:stuffed_potato", "속을 채운 구운감자"],
  ]),
  ...makeChefRecipeGroup(2, "베이컨과 달걀", 1050, [
    ["farmersdelight:bacon_and_eggs", "베이컨과 달걀"],
  ]),
  ...makeChefRecipeGroup(1, "달콤한 베리 쿠키", 300, [
    ["farmersdelight:sweet_berry_cookie", "달콤한 베리 쿠키"],
  ]),
  ...makeChefRecipeGroup(1, "달콤한 쿠키", 300, [
    ["farmersdelight:honey_cookie", "달콤한 쿠키"],
  ]),
  ...makeChefRecipeGroup(1, "수박바", 600, [
    ["farmersdelight:melon_popsicle", "수박바"],
  ]),
  ...makeChefRecipeGroup(1, "수박 주스", 450, [
    ["farmersdelight:melon_juice", "수박 주스"],
  ]),
  ...makeChefRecipeGroup(1, "과일 샐러드", 600, [["farmersdelight:fruit_salad", "과일 샐러드"]]),
  ...makeChefRecipeGroup(1, "혼합 샐러드", 450, [["farmersdelight:mixed_salad", "혼합 샐러드"]]),
  ...makeChefRecipeGroup(1, "양파 수프", 750, [["farmersdelight:onion_soup", "양파 수프"]]),
  ...makeChefRecipeGroup(1, "채소 수프", 600, [
    ["farmersdelight:vegetable_soup_cabbage", "채소 수프 (양배추)"],
    ["farmersdelight:vegetable_soup_cabbage_leaf", "채소 수프 (양배추 잎)"],
  ]),
  ...makeChefRecipeGroup(1, "버섯밥", 750, [
    ["farmersdelight:mushroom_rice_carrot", "버섯밥 (당근)"],
    ["farmersdelight:mushroom_rice_potato", "버섯밥 (감자)"],
  ]),
  ...makeChefRecipeGroup(1, "켈프 롤", 600, [["farmersdelight:kelp_roll", "켈프 롤"]]),
  ...makeChefRecipeGroup(1, "대구 롤", 750, [["farmersdelight:cod_roll", "대구 롤"]]),
  ...makeChefRecipeGroup(1, "연어 롤", 750, [["farmersdelight:salmon_roll", "연어 롤"]]),
  ...makeChefRecipeGroup(1, "베이컨 샌드위치", 750, [["farmersdelight:bacon_sandwich", "베이컨 샌드위치"]]),
  ...makeChefRecipeGroup(1, "달걀 샌드위치", 600, [["farmersdelight:egg_sandwich", "달걀 샌드위치"]]),
  ...makeChefRecipeGroup(2, "볶음밥", 900, [["farmersdelight:fried_rice", "볶음밥"]]),
  ...makeChefRecipeGroup(2, "닭고기 수프", 1050, [
    ["farmersdelight:chicken_soup_cabbage", "닭고기 수프 (양배추)"],
    ["farmersdelight:chicken_soup_cabbage_leaf", "닭고기 수프 (양배추 잎)"],
  ]),
  ...makeChefRecipeGroup(2, "소고기 스튜", 1050, [
    ["farmersdelight:beef_stew_beef", "소고기 스튜 (소고기)"],
    ["farmersdelight:beef_stew_minced_beef", "소고기 스튜 (다진 소고기)"],
  ]),
  ...makeChefRecipeGroup(2, "생선 스튜", 1050, [
    ["farmersdelight:fish_stew_cod", "생선 스튜 (대구)"],
    ["farmersdelight:fish_stew_cod_slice", "생선 스튜 (대구 조각)"],
    ["farmersdelight:fish_stew_salmon", "생선 스튜 (연어)"],
    ["farmersdelight:fish_stew_salmon_slice", "생선 스튜 (연어 조각)"],
    ["farmersdelight:fish_stew_tropical_fish", "생선 스튜 (열대어)"],
  ]),
  ...makeChefRecipeGroup(2, "양배추 롤", 1050, [
    ["farmersdelight:cabbage_rolls_cabbage", "양배추 롤 (양배추·소고기)"],
    ["farmersdelight:cabbage_rolls_cabbage_leaf", "양배추 롤 (양배추 잎·소고기)"],
    ["farmersdelight:cabbage_rolls_minced_beef", "양배추 롤 (다진 소고기)"],
    ["farmersdelight:cabbage_rolls_mutton", "양배추 롤 (양고기)"],
    ["farmersdelight:cabbage_rolls_porkchop", "양배추 롤 (돼지고기)"],
  ]),
  ...makeChefRecipeGroup(2, "만두", 1050, [
    ["farmersdelight:dumplings_cabbage", "만두 (양배추)"],
    ["farmersdelight:dumplings_cabbage_leaf", "만두 (양배추 잎)"],
  ]),
  ...makeChefRecipeGroup(2, "햄버거", 1200, [["farmersdelight:hamburger", "햄버거"]]),
  ...makeChefRecipeGroup(2, "치킨 샌드위치", 1050, [["farmersdelight:chicken_sandwich", "치킨 샌드위치"]]),
  ...makeChefRecipeGroup(2, "미트볼 파스타", 1200, [["farmersdelight:pasta_with_meatballs", "미트볼 파스타"]]),
  ...makeChefRecipeGroup(3, "구운 대구 스튜", 1200, [
    ["farmersdelight:baked_cod_stew_cod", "구운 대구 스튜 (대구)"],
    ["farmersdelight:baked_cod_stew_cod_slice", "구운 대구 스튜 (대구 조각)"],
  ]),
  ...makeChefRecipeGroup(3, "호박 수프", 1200, [
    ["farmersdelight:pumpkin_soup_milk_bottle", "호박 수프 (우유병)"],
    ["farmersdelight:pumpkin_soup_milk_bucket", "호박 수프 (우유 양동이)"],
  ]),
  ...makeChefRecipeGroup(3, "국수 수프", 1200, [
    ["farmersdelight:noodle_soup_bacon", "국수 수프 (베이컨)"],
    ["farmersdelight:noodle_soup_porkchop", "국수 수프 (돼지고기)"],
  ]),
  ...makeChefRecipeGroup(3, "채소 국수", 1050, [
    ["farmersdelight:vegetable_noodles_cabbage", "채소 국수 (양배추)"],
    ["farmersdelight:vegetable_noodles_cabbage_leaf", "채소 국수 (양배추 잎)"],
  ]),
  ...makeChefRecipeGroup(3, "라따뚜이", 1050, [["farmersdelight:ratatouille", "라따뚜이"]]),
  ...makeChefRecipeGroup(3, "속 채운 호박", 1350, [["farmersdelight:stuffed_pumpkin_block", "속 채운 호박"]]),
  ...makeChefRecipeGroup(3, "스테이크와 감자", 1350, [["farmersdelight:steak_and_potatoes", "스테이크와 감자"]]),
  ...makeChefRecipeGroup(3, "양고기 랩", 1200, [["farmersdelight:mutton_wrap", "양고기 랩"]]),
  ...makeChefRecipeGroup(4, "오징어 먹물 파스타", 1500, [
    ["farmersdelight:squid_ink_pasta_cod", "오징어 먹물 파스타 (대구)"],
    ["farmersdelight:squid_ink_pasta_cod_slice", "오징어 먹물 파스타 (대구 조각)"],
    ["farmersdelight:squid_ink_pasta_salmon", "오징어 먹물 파스타 (연어)"],
    ["farmersdelight:squid_ink_pasta_salmon_slice", "오징어 먹물 파스타 (연어 조각)"],
    ["farmersdelight:squid_ink_pasta_tropical_fish", "오징어 먹물 파스타 (열대어)"],
  ]),
  ...makeChefRecipeGroup(4, "네더 샐러드", 1050, [["farmersdelight:nether_salad", "네더 샐러드"]]),
  ...makeChefRecipeGroup(4, "발광 열매 커스터드", 1200, [
    ["farmersdelight:glow_berry_custard_milk_bottle", "발광 열매 커스터드 (우유병)"],
    ["farmersdelight:glow_berry_custard_milk_bucket", "발광 열매 커스터드 (우유 양동이)"],
  ]),
  ...makeChefRecipeGroup(5, "사과 파이", 1800, [
    ["farmersdelight:apple_pie_block", "사과 파이"],
    ["farmersdelight:apple_pie_from_slice", "사과 파이 (조각으로 조립)"],
  ]),
  ...makeChefRecipeGroup(5, "초콜릿 파이", 2100, [
    ["farmersdelight:chocolate_pie_block", "초콜릿 파이"],
    ["farmersdelight:chocolate_pie_from_slice", "초콜릿 파이 (조각으로 조립)"],
  ]),
  ...makeChefRecipeGroup(5, "달콤한 열매 치즈케이크", 2400, [
    ["farmersdelight:sweet_berry_cheesecake_block", "달콤한 열매 치즈케이크"],
    ["farmersdelight:sweet_berry_cheesecake_from_slice", "달콤한 열매 치즈케이크 (조각으로 조립)"],
  ]),
  ...makeChefRecipeGroup(5, "셰퍼드 파이 잔치 블록", 3000, [["farmersdelight:shepherds_pie_block", "셰퍼드 파이 잔치 블록"]]),
  ...makeChefRecipeGroup(5, "로스트 치킨 잔치 블록", 3300, [["farmersdelight:roast_chicken_block", "로스트 치킨 잔치 블록"]]),
  ...makeChefRecipeGroup(5, "꿀 바른 햄 잔치 블록", 3600, [["farmersdelight:honey_glazed_ham_block", "꿀 바른 햄 잔치 블록"]]),
  ...makeChefRecipeGroup(5, "빛나는 샐러드 잔치 블록", 3000, [["farmersdelight:gleaming_salad_block", "빛나는 샐러드 잔치 블록"]]),
  ...makeChefRecipeGroup(5, "쌀 롤 메들리 잔치 블록", 2700, [["farmersdelight:rice_roll_medley_block", "쌀 롤 메들리 잔치 블록"]]),
];

const CHEF_CRAFT_EXP = new Map(CHEF_SHOP_CATALOG.map(dish => [dish.id, Math.ceil(dish.price / 100)]));
world.afterEvents.playerCraftRecipe?.subscribe(({ player, itemStack }) => {
  const level = getChefLevel(player);
  if (!itemStack || level < 1 || level >= CHEF_MAX_LEVEL) return;
  const expPerItem = CHEF_CRAFT_EXP.get(itemStack.typeId);
  if (!expPerItem) return;
  const objective = world.scoreboard.getObjective(CHEF_EXP_OBJECTIVE)
    ?? world.scoreboard.addObjective(CHEF_EXP_OBJECTIVE, "Chef EXP");
  const identity = player.scoreboardIdentity;
  if (!identity) return;
  const current = Math.max(0, objective.getScore(identity) ?? 0);
  const requiredExp = CHEF_LEVEL_REQUIREMENTS[level];
  if (!Number.isFinite(requiredExp)) return;
  const cap = Math.min(MAX_SCORE, requiredExp * 2);
  const gained = expPerItem * itemStack.amount;
  const nextExp = Math.min(cap, current + gained);
  const awarded = Math.max(0, nextExp - current);
  if (awarded <= 0) return;
  objective.setScore(identity, nextExp);
  player.onScreenDisplay.setActionBar(`§a요리사 경험치 +${awarded}`);
});

function getChefInventory(player) {
  return player.getComponent(EntityComponentTypes.Inventory)?.container;
}

function getChefLevel(player) {
  const identity = player.scoreboardIdentity;
  if (!identity) return 0;
  try {
    return world.scoreboard.getObjective("ChefLv")?.getScore(identity) ?? 0;
  } catch {
    return 0;
  }
}

function getUnlockedChefRecipes(player) {
  try {
    const value = player.getDynamicProperty(CHEF_RECIPE_UNLOCKS_PROPERTY);
    if (typeof value !== "string") return new Set();
    const recipeIds = JSON.parse(value);
    return Array.isArray(recipeIds) ? new Set(recipeIds.filter((id) => typeof id === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function saveUnlockedChefRecipes(player, unlockedRecipes) {
  player.setDynamicProperty(CHEF_RECIPE_UNLOCKS_PROPERTY, JSON.stringify([...unlockedRecipes]));
}

function syncChefRecipeBook(player, unlockedRecipes) {
  const hasChefJob = getChefLevel(player) > 0;
  for (const recipeId of CHEF_RECIPE_CATALOG.flatMap((recipe) => recipe.recipeIds)) {
    const action = hasChefJob && unlockedRecipes.has(recipeId) ? "give" : "take";
    try {
      player.runCommand(`recipe ${action} @s ${recipeId}`);
    } catch (error) {
      console.warn(`[ChefRecipeShop] 레시피 동기화 오류 (${recipeId}): ${error}`);
    }
  }
}

// Reconcile old recipe-book unlocks once on login after the token-gate migration.
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.run(() => {
    syncChefRecipeBook(player, getUnlockedChefRecipes(player));
  });
});

function buyChefRecipe(player, recipe, unlockedRecipes) {
  if (recipe.recipeIds.every((recipeId) => unlockedRecipes.has(recipeId))) return false;
  const chefLevel = getChefLevel(player);
  if (chefLevel < recipe.level) {
    player.sendMessage(`§c[요리사 상점] 이 레시피는 요리사 레벨 ${recipe.level}부터 구매할 수 있습니다.`);
    return false;
  }

  const identity = player.scoreboardIdentity;
  if (!identity) {
    player.sendMessage("§c[요리사 상점] 플레이어 점수 정보를 찾을 수 없습니다.");
    return false;
  }
  const moneyObjective = world.scoreboard.getObjective(MONEY_OBJECTIVE)
    ?? world.scoreboard.addObjective(MONEY_OBJECTIVE, "Gold");
  const currentMoney = moneyObjective.getScore(identity) ?? 0;
  if (currentMoney < recipe.price) {
    player.sendMessage(`§c[요리사 상점] 골드가 부족합니다. §7필요 골드: §e${recipe.price.toLocaleString()} G`);
    return false;
  }

  const updatedUnlocks = new Set(unlockedRecipes);
  for (const recipeId of recipe.recipeIds) updatedUnlocks.add(recipeId);
  const recipesGiven = [];
  try {
    moneyObjective.setScore(identity, currentMoney - recipe.price);
    for (const recipeId of recipe.recipeIds) {
      if (unlockedRecipes.has(recipeId)) continue;
      const commandResult = player.runCommand(`recipe give @s ${recipeId}`);
      if (!commandResult || commandResult.successCount < 1) {
        throw new Error(`recipe give 명령이 처리되지 않았습니다: ${recipeId}`);
      }
      recipesGiven.push(recipeId);
    }
    saveUnlockedChefRecipes(player, updatedUnlocks);
    for (const recipeId of recipe.recipeIds) unlockedRecipes.add(recipeId);
  } catch (error) {
    try { moneyObjective.setScore(identity, currentMoney); } catch { }
    for (const recipeId of recipesGiven.reverse()) {
      try { player.runCommand(`recipe take @s ${recipeId}`); } catch { }
    }
    console.warn(`[ChefRecipeShop] 레시피 구매 오류 (${recipe.name}): ${error}`);
    player.sendMessage("§c[요리사 상점] 레시피 구매에 실패했습니다. 골드는 차감되지 않았습니다.");
    return false;
  }

  player.sendMessage(`§a${recipe.name} 레시피가 해금되었습니다!\n§7제작대와 냄비를 열어 확인해보세요.`);
  return true;
}

async function openChefRecipeShop(player) {
  const unlockedRecipes = getUnlockedChefRecipes(player);
  syncChefRecipeBook(player, unlockedRecipes);

  while (player.isValid) {
    const availableRecipes = CHEF_RECIPE_CATALOG.filter(
      (recipe) => !recipe.recipeIds.every((recipeId) => unlockedRecipes.has(recipeId))
    ).sort((a, b) => a.level - b.level);
    if (availableRecipes.length === 0) {
      player.sendMessage("§a모든 요리 레시피를 해금했습니다.");
      return;
    }

    const chefLevel = getChefLevel(player);
    const form = new ActionFormData().title("buy_shop");
    const buttonRecipes = [];
    for (const recipe of availableRecipes) {
      const isLocked = chefLevel < recipe.level;
      const lockText = isLocked
        ? `${LOCKED_RECIPE_BUTTON_MARKER}§k§${recipe.level}§r`
        : "";
      const label = `§f${recipe.name}\n§e${recipe.price.toLocaleString()} §6G${lockText}`;
      form.button(label, CHEF_RECIPE_BUTTON_ICON);
      buttonRecipes.push(recipe);
    }
    const padding = (SHOP_GRID_COLUMNS - (buttonRecipes.length % SHOP_GRID_COLUMNS)) % SHOP_GRID_COLUMNS;
    for (let index = 0; index < padding; index++) {
      form.button("");
      buttonRecipes.push(undefined);
    }

    const result = await form.show(player);
    if (result.canceled || result.selection === undefined) return;
    const recipe = buttonRecipes[result.selection];
    if (!recipe) continue;
    buyChefRecipe(player, recipe, unlockedRecipes);
  }
}

function isMichelinDish(item) {
  return item.getLore().some(line => line.includes("등급 : 미슐랭") || line.includes("등급 : 특수"));
}

function getChefSellBonusRate(player) {
  const level = getChefLevel(player);
  return level >= 4 ? 0.2 : level >= 2 ? 0.1 : 0;
}

function countChefDish(inventory, typeId, special) {
  if (!inventory) return 0;
  let amount = 0;
  for (let slot = 0; slot < inventory.size; slot++) {
    const item = inventory.getItem(slot);
    if (item?.typeId === typeId && (special === undefined || isMichelinDish(item) === special)) amount += item.amount;
  }
  return amount;
}

function sellChefDish(player, dish, normalAmount, specialAmount) {
  const inventory = getChefInventory(player);
  if (!inventory || !Number.isSafeInteger(normalAmount) || !Number.isSafeInteger(specialAmount)
      || normalAmount < 0 || specialAmount < 0 || normalAmount + specialAmount <= 0
      || countChefDish(inventory, dish.id, false) < normalAmount
      || countChefDish(inventory, dish.id, true) < specialAmount) {
    player.sendMessage("§c[요리사 상점] 보유 수량이 부족하거나 변경되었습니다.");
    return;
  }

  const baseGold = normalAmount * dish.price + specialAmount * dish.price * 10;
  const gold = Math.floor(baseGold * (1 + getChefSellBonusRate(player)));
  const identity = player.scoreboardIdentity;
  if (!identity) {
    player.sendMessage("§c[요리사 상점] 플레이어 점수 정보를 찾을 수 없습니다.");
    return;
  }
  const objective = world.scoreboard.getObjective(MONEY_OBJECTIVE)
    ?? world.scoreboard.addObjective(MONEY_OBJECTIVE, "Gold");
  const currentMoney = objective.getScore(identity) ?? 0;
  if (!Number.isSafeInteger(gold) || currentMoney + gold > MAX_SCORE) {
    player.sendMessage("§c[요리사 상점] 보유 골드 한도를 초과하여 판매할 수 없습니다.");
    return;
  }

  const changedSlots = [];
  try {
    for (const [special, amount] of [[false, normalAmount], [true, specialAmount]]) {
      let remaining = amount;
      for (let slot = 0; slot < inventory.size && remaining > 0; slot++) {
        const item = inventory.getItem(slot);
        if (!item || item.typeId !== dish.id || isMichelinDish(item) !== special) continue;
        const removed = Math.min(item.amount, remaining);
        changedSlots.push({ slot, item: item.clone() });
        if (removed === item.amount) inventory.setItem(slot, undefined);
        else {
          item.amount -= removed;
          inventory.setItem(slot, item);
        }
        remaining -= removed;
      }
      if (remaining !== 0) throw new Error("판매 수량이 변경되었습니다.");
    }
    objective.setScore(identity, currentMoney + gold);
  } catch (error) {
    for (const saved of changedSlots.reverse()) inventory.setItem(saved.slot, saved.item);
    console.warn(`[ChefShop] 판매 처리 오류: ${error}`);
    player.sendMessage("§c[요리사 상점] 판매 처리에 실패했습니다. 음식은 반환했습니다.");
    return;
  }

  try { addQuestProgress(player, "money", gold); } catch {}
  player.sendMessage(`§6[요리사 상점] ${dish.name} ${normalAmount + specialAmount}개 판매 §6+${gold.toLocaleString()} G`);
}

async function openChefShop(player) {
  while (player.isValid) {
    const form = new ActionFormData().title("shop");
    const buttonDishes = [];
    const chefLevel = getChefLevel(player);
    const bonusRate = getChefSellBonusRate(player);
    const availableDishes = CHEF_SHOP_CATALOG.filter((dish) => dish.level <= chefLevel)
      .sort((a, b) => a.level - b.level);
    for (const dish of availableDishes) {
      const bonusGold = Math.floor(dish.price * (1 + bonusRate)) - dish.price;
      form.button(
        `§f${dish.name}\n§e${dish.price.toLocaleString()}${bonusGold ? `§7(+${bonusGold.toLocaleString()})` : ""} §6G`,
        getChefDishIcon(dish)
      );
      buttonDishes.push(dish);
    }
    const padding = (6 - (buttonDishes.length % 6)) % 6;
    for (let index = 0; index < padding; index++) {
      form.button("");
      buttonDishes.push(null);
    }

    const result = await form.show(player);
    if (result.canceled || result.selection === undefined) return;
    const dish = buttonDishes[result.selection];
    if (!dish) continue;

    const inventory = getChefInventory(player);
    const normalStock = countChefDish(inventory, dish.id, false);
    const specialStock = countChefDish(inventory, dish.id, true);
    if (normalStock + specialStock <= 0) {
      player.sendMessage(`§c[요리사 상점] ${dish.name}이(가) 없습니다.`);
      continue;
    }

    const saleForm = new ModalFormData().title(`§6${dish.name} 판매`);
    const saleBonusRate = getChefSellBonusRate(player);
    const variants = [];
    if (normalStock > 0) {
      const bonusGold = Math.floor(dish.price * (1 + saleBonusRate)) - dish.price;
      saleForm.slider(`§f기본 아이템 · 보유 ${normalStock}개\n§e개당 ${dish.price.toLocaleString()} G${bonusGold ? ` · 판매 보너스 +${bonusGold.toLocaleString()} G` : ""}`, 0, normalStock, { defaultValue: 0, valueStep: 1 });
      variants.push(false);
    }
    if (specialStock > 0) {
      const specialPrice = dish.price * 10;
      const bonusGold = Math.floor(specialPrice * (1 + saleBonusRate)) - specialPrice;
      saleForm.slider(`§5미슐랭 효과 · 보유 ${specialStock}개\n§e개당 ${specialPrice.toLocaleString()} G${bonusGold ? ` · 판매 보너스 +${bonusGold.toLocaleString()} G` : ""}`, 0, specialStock, { defaultValue: 0, valueStep: 1 });
      variants.push(true);
    }
    const resultAmount = await saleForm.submitButton("선택 수량 판매").show(player);
    if (resultAmount.canceled || !resultAmount.formValues) continue;
    const amounts = variants.map((_, index) => Number(resultAmount.formValues[index]));
    sellChefDish(player, dish,
      amounts[variants.indexOf(false)] ?? 0,
      amounts[variants.indexOf(true)] ?? 0);
  }
}

function getChefScore(player, name) {
  const identity = player.scoreboardIdentity;
  return identity ? (world.scoreboard.getObjective(name)?.getScore(identity) ?? 0) : 0;
}

function promoteChef(player) {
  const identity = player.scoreboardIdentity;
  if (!identity) return;
  const level = getChefLevel(player);
  if (level < 1 || level >= CHEF_MAX_LEVEL) return;
  const requiredExp = CHEF_LEVEL_REQUIREMENTS[level];
  const requiredTickets = CHEF_LEVEL_UP_TICKETS[level];
  const exp = Math.max(0, getChefScore(player, CHEF_EXP_OBJECTIVE));
  const tickets = Math.max(0, getChefScore(player, JOB_LEVEL_TICKET_OBJECTIVE));
  if (exp < requiredExp) {
    player.sendMessage(`§c승급 실패: 경험치가 부족합니다. §f(${exp}/${requiredExp})`);
    return;
  }
  if (tickets < requiredTickets) {
    player.sendMessage(`§c승급 실패: 직업 레벨 업 티켓이 부족합니다. §f(${tickets}/${requiredTickets})`);
    return;
  }
  const levelObjective = world.scoreboard.getObjective("ChefLv");
  const expObjective = world.scoreboard.getObjective(CHEF_EXP_OBJECTIVE)
    ?? world.scoreboard.addObjective(CHEF_EXP_OBJECTIVE, "Chef EXP");
  const ticketObjective = world.scoreboard.getObjective(JOB_LEVEL_TICKET_OBJECTIVE);
  if (!levelObjective || !ticketObjective) {
    player.sendMessage("§c승급 실패: 직업 정보를 불러오지 못했습니다.");
    return;
  }
  ticketObjective.setScore(identity, tickets - requiredTickets);
  try {
    levelObjective.setScore(identity, level + 1);
    expObjective.setScore(identity, exp - requiredExp);
  } catch (error) {
    ticketObjective.setScore(identity, tickets);
    levelObjective.setScore(identity, level);
    console.warn(`[ChefShop] 승급 처리 오류: ${error}`);
    player.sendMessage("§c승급 처리에 실패했습니다. 다시 시도해주세요.");
    return;
  }
  player.sendMessage(`§a승급 성공! 요리사 레벨이 ${level + 1}(으)로 올랐습니다.`);
}

async function showChefPromotion(player) {
  const level = getChefLevel(player);
  if (level < 1) return;
  if (level >= CHEF_MAX_LEVEL) {
    await showJobNpcDialog(player, "chef", {
      text: "이제 제가 더 가르쳐 드릴 요리는 없네요! 정말 훌륭한 요리사가 되셨어요.",
      name: "에밀리", choices: ["§f떠나기"],
    });
    return;
  }
  const requiredTickets = CHEF_LEVEL_UP_TICKETS[level];
  const result = await showJobNpcDialog(player, "chef", {
    text: `실력이 쌓였다면 §e${requiredTickets}§f개의 직업 레벨 업 티켓을 제출해 주세요.\n§7보유 티켓: ${Math.max(0, getChefScore(player, JOB_LEVEL_TICKET_OBJECTIVE))}개 · 경험치: ${Math.max(0, getChefScore(player, CHEF_EXP_OBJECTIVE))}/${CHEF_LEVEL_REQUIREMENTS[level]}`,
    name: "에밀리", preserveFormatting: true,
    choices: ["§f제출하기", "§f직업 레벨 업 티켓은 어디서 얻나요?", "§f다음에 올게요."],
  });
  if (result.canceled) return;
  if (result.selection === 3) promoteChef(player);
  else if (result.selection === 4) {
    await showJobNpcDialog(player, "chef", {
      text: "협회의 일일 퀘스트를 달성하면 직업 레벨 업 티켓을 받을 수 있어요.",
      name: "에밀리", choices: ["§f다음에 올게요."],
    });
  }
}

async function showChefNpcDialog(player) {
  if (activeChefShops.has(player.id)) return;
  activeChefShops.add(player.id);
  try {
    const result = await showJobNpcDialog(player, "chef", {
      text: "어서 오세요! 잠깐만요, 지금 소스가 끓고 있어서요! 아, 불 줄여야 하는데!",
      name: "에밀리",
      choices: ["§e새로운 직업 기술§f을 배우고 싶어요.", "§f물건을 §e구매§r 하고 싶어요.", "§f물건을 §e판매§r 하고 싶어요.", "§f안녕히 계세요."],
    });
    if (!result.canceled && result.selection === 3) await showChefPromotion(player);
    else if (!result.canceled && result.selection === 4) await openChefRecipeShop(player);
    else if (!result.canceled && result.selection === 5) await openChefShop(player);
  } catch (error) {
    console.warn(`[ChefShop] NPC 대화 처리 오류: ${error}`);
    try { player.sendMessage("§c[요리사 상점] 대화를 여는 중 오류가 발생했습니다."); }
    catch { /* The player may have left. */ }
  } finally {
    activeChefShops.delete(player.id);
  }
}

world.beforeEvents.playerInteractWithEntity.subscribe((event) => {
  const { player, target } = event;
  if (player.getGameMode() !== GameMode.Survival || !target.hasTag(CHEF_NPC_TAG)) return;
  event.cancel = true;
  system.run(() => showChefNpcDialog(player));
});

world.afterEvents.playerInteractWithEntity.subscribe(({ player, target }) => {
  if (player.getGameMode() === GameMode.Survival || !target.hasTag(CHEF_NPC_TAG)) return;
  system.run(() => showChefNpcDialog(player));
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => activeChefShops.delete(playerId));

// 미슐랭 검증 대상 요리 아이템 화이트리스트 (판매 카탈로그 전체 자동 포함)
const CHEF_DISH_TYPE_IDS = new Set([
  ...CHEF_SHOP_CATALOG.map((dish) => dish.id),
  // 🥤 음료
  "farmersdelight:apple_cider",        // 사과 에이드
  "farmersdelight:hot_cocoa",          // 뜨거운 코코아
  "farmersdelight:melon_juice",        // 수박 주스

  // 🍝 파스타·면
  "farmersdelight:pasta_with_meatballs",   // 미트볼 파스타
  "farmersdelight:pasta_with_mutton_chop", // 양갈비 파스타
  "farmersdelight:squid_ink_pasta",        // 오징어 먹물 파스타
  "farmersdelight:vegetable_noodles",      // 야채 국수

  // 🍲 스튜·수프
  "farmersdelight:baked_cod_stew",   // 대구 스튜
  "farmersdelight:beef_stew",        // 소고기 스튜
  "farmersdelight:bone_broth",       // 사골 육수
  "farmersdelight:chicken_soup",     // 닭 수프
  "farmersdelight:fish_stew",        // 생선 스튜
  "farmersdelight:onion_soup",       // 양파 스프
  "farmersdelight:pumpkin_soup",     // 호박 스프
  "farmersdelight:noodle_soup",      // 국수
  "farmersdelight:vegetable_soup",   // 야채 스프

  // 🍣 초밥·롤
  "farmersdelight:cod_roll",              // 대구 초밥
  "farmersdelight:salmon_roll",           // 연어 초밥
  "farmersdelight:rice_roll_medley_item", // 모둠 초밥

  // 🥪 샌드위치·버거
  "farmersdelight:bacon_sandwich",   // 베이컨 샌드위치
  "farmersdelight:chicken_sandwich", // 치킨 샌드위치
  "farmersdelight:egg_sandwich",     // 에그 샌드위치
  "farmersdelight:hamburger",        // 햄버거
  "farmersdelight:mutton_wrap",      // 양고기 브리또

  // 🥗 샐러드
  "farmersdelight:fruit_salad",  // 과일 셀러드
  "farmersdelight:mixed_salad",  // 셀러드
  "farmersdelight:nether_salad", // 네더 셀러드

  // 🍚 밥류
  "farmersdelight:cooked_rice",   // 밥
  "farmersdelight:fried_rice",    // 볶음밥
  "farmersdelight:mushroom_rice", // 버섯 볶음밥

  // 🍰 디저트·간식
  "farmersdelight:apple_pie",          // 애플 파이
  "farmersdelight:chocolate_pie",      // 초코 파이
  "farmersdelight:cake_slice",         // 케이크
  "farmersdelight:glow_berry_custard", // 발광 열매 커스터드
  "farmersdelight:honey_cookie",       // 달콤한 쿠키
  "farmersdelight:melon_popsicle",     // 수박바
  "farmersdelight:sweet_berry_cookie", // 달콤한 베리 쿠키

  // 🍖 정식·메인요리
  "farmersdelight:bacon_and_eggs",       // 베이컨과 달걀
  "farmersdelight:barbecue_stick",       // 바베큐 구이
  "farmersdelight:cabbage_rolls",        // 양배추 쌈
  "farmersdelight:dumplings",            // 딤섬
  "farmersdelight:ratatouille",          // 라따뚜이
  "farmersdelight:roasted_mutton_chops", // 구운 양갈비 정식
  "farmersdelight:steak_and_potatoes",   // 스테이크와 감자 정식
  "farmersdelight:stuffed_potato",       // 속을 채운 구운감자

  // 확인 완료 — block/item 쌍 중 조각(item/slice) 버전
  "farmersdelight:honey_glazed_ham_item",     // 허니 글레이즈드 햄
  "farmersdelight:roast_chicken_item",        // 로스트 치킨
  "farmersdelight:stuffed_pumpkin_item",      // 속채운 호박
  "farmersdelight:sweet_berry_cheesecake_slice", // 달콤한 베리 치즈케이크
  "farmersdelight:kelp_roll_slice",           // 다시마 롤
  "farmersdelight:salmon_slice",              // 훈제 연어 회
]);

const MICHELIN_CHEF_LV_REQUIRED = 5;
const MICHELIN_CHANCE = 0.1;
const pendingMichelinCrafts = new Map();

// The craft event identifies the output; inventory changes only apply that
// already-decided result to the actual item stack received by the player.
world.afterEvents.playerCraftRecipe?.subscribe(({ player, itemStack }) => {
  if (!itemStack || !CHEF_DISH_TYPE_IDS.has(itemStack.typeId)) return;
  const count = Math.max(0, Math.floor(itemStack.amount));
  if (!count) return;
  const pending = pendingMichelinCrafts.get(player.id) ?? [];
  const special = getChefLevel(player) >= MICHELIN_CHEF_LV_REQUIRED
    ? Array.from({ length: count }, () => Math.random() < MICHELIN_CHANCE).filter(Boolean).length
    : 0;
  pending.push({ typeId: itemStack.typeId, remaining: count, special, expires: system.currentTick + 200 });
  pendingMichelinCrafts.set(player.id, pending);
});

world.afterEvents.playerInventoryItemChange.subscribe((event) => {
  const { player, itemStack, beforeItemStack, slot } = event;
  if (!itemStack) return;
  if (!CHEF_DISH_TYPE_IDS.has(itemStack.typeId)) return;
  const lore = itemStack.getLore();
  if (lore.some((line) => line.includes("등급 :"))) return;
  const pending = pendingMichelinCrafts.get(player.id);
  if (pending?.length) {
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].expires < system.currentTick) pending.splice(i, 1);
    }
  }
  const previouslyHeld = beforeItemStack?.typeId === itemStack.typeId ? beforeItemStack.amount : 0;
  const acquired = Math.max(0, itemStack.amount - previouslyHeld);
  if (!acquired) return;
  const queued = pending?.find(entry => entry.typeId === itemStack.typeId);
  // playerCraftRecipe가 지원되는 환경에서는 실제 제작 큐에 등록된 요리만 미슐랭 판정(상자/상점 줍기 악용 방지)
  if (!queued && world.afterEvents.playerCraftRecipe) return;
  const craft = queued ?? {
    remaining: acquired,
    special: getChefLevel(player) >= MICHELIN_CHEF_LV_REQUIRED
      ? Array.from({ length: acquired }, () => Math.random() < MICHELIN_CHANCE).filter(Boolean).length
      : 0,
  };
  const received = Math.min(craft.remaining, acquired);
  if (!received) return;

  const inv = player.getComponent(EntityComponentTypes.Inventory);
  const container = inv?.container;
  if (!container) return;
  const specialCount = Math.min(craft.special, received);
  const noneCount = itemStack.amount - specialCount;
  // Reserve a place for special results before changing the original slot.
  // When inventory is full, put the special stack in the world instead.
  const specialStack = specialCount > 0 ? itemStack.clone() : undefined;
  if (specialStack) {
    specialStack.amount = specialCount;
    specialStack.setLore([...lore, "§5등급 : 미슐랭"]);
  }
  const dropSpecial = specialStack && noneCount > 0 && container.firstEmptySlot() === undefined;
  if (dropSpecial) {
    try {
      player.dimension.spawnItem(specialStack, player.location);
    } catch (error) {
      console.warn(`[Chef] 특수 요리 생성 실패: ${error}`);
      return;
    }
  }
  craft.special -= specialCount;
  craft.remaining -= received;
  if (queued && !craft.remaining) pending.splice(pending.indexOf(craft), 1);
  if (pending && !pending.length) pendingMichelinCrafts.delete(player.id);

  if (noneCount > 0) {
    const noneStack = itemStack.clone();
    noneStack.amount = noneCount;
    noneStack.setLore([...lore, "§7등급 : 일반"]);
    container.setItem(slot, noneStack);
  } else {
    container.setItem(slot, undefined);
  }

  if (specialStack && !dropSpecial) {
    const leftover = container.addItem(specialStack);
    if (leftover) player.dimension.spawnItem(leftover, player.location);
  }
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => pendingMichelinCrafts.delete(playerId));
