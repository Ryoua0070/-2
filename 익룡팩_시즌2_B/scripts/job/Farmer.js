import {
    world,
    system,
    ItemStack,
    EquipmentSlot,
    EntityComponentTypes,
    ItemComponentTypes,
    GameMode
} from "@minecraft/server";

import {
    ActionFormData,
    ModalFormData,
    MessageFormData
} from "@minecraft/server-ui";

import { addQuestProgress } from "../contents/quest.js";
import { showJobNpcDialog } from "./jobUnlock.js";
import { showFarmerExperienceIndicator } from "../system/floatingIndicator.js";

/*
|--------------------------------------------------------------------------
| recipe system
|--------------------------------------------------------------------------
*/

world.afterEvents.playerSpawn.subscribe(event => {
    const { player, initialSpawn } = event;

    if (!initialSpawn) {
        return;
    }

    const hasRun = player.getDynamicProperty("hasReceivedRecipe");

    if (hasRun) {
        return;
    }

    system.runTimeout(() => {
        try {
            player.runCommand("recipe give @s *");
            player.setDynamicProperty("hasReceivedRecipe", true);
        } catch (error) {
            console.warn(`[Farmer] recipe 지급 오류: ${error}`);
        }
    }, 100);
});

/*
|--------------------------------------------------------------------------
| 공통 유틸
|--------------------------------------------------------------------------
*/

function getScore(player, objectiveName) {
    try {
        const objective =
            world.scoreboard.getObjective(objectiveName);

        if (!objective) {
            return 0;
        }

        return (
            objective.getScore(player.scoreboardIdentity) ?? 0
        );
    } catch {
        return 0;
    }
}

function getOrCreateObjective(
    objectiveName,
    displayName
) {
    let objective =
        world.scoreboard.getObjective(objectiveName);

    if (!objective) {
        try {
            objective =
                world.scoreboard.addObjective(
                    objectiveName,
                    displayName
                );
        } catch {
            objective =
                world.scoreboard.getObjective(
                    objectiveName
                );
        }
    }

    return objective;
}

const farmerWarnCooldown = new Map();

const WARN_COOLDOWN_TICKS = 60;
const FARMER_COOLDOWN_MAX = 30;

/*
|--------------------------------------------------------------------------
| 농부 작물 데이터
|--------------------------------------------------------------------------
*/

const CROPS = {
    "minecraft:wheat": 7,
    "minecraft:carrots": 7,
    "minecraft:potatoes": 7,
    "minecraft:beetroot": 7,
    "minecraft:nether_wart": 3,
    "minecraft:cocoa": 2
};

const CROP_GROWTH_STATE = {
    "minecraft:wheat": "growth",
    "minecraft:carrots": "growth",
    "minecraft:potatoes": "growth",
    "minecraft:beetroot": "growth",
    "minecraft:nether_wart": "age",
    "minecraft:cocoa": "age"
};

const CROP_DROPS = {
    "minecraft:wheat": "minecraft:wheat",
    "minecraft:carrots": "minecraft:carrot",
    "minecraft:potatoes": "minecraft:potato",
    "minecraft:beetroot": "minecraft:beetroot",
    "minecraft:nether_wart": "minecraft:nether_wart",
    "minecraft:cocoa": "minecraft:cocoa_beans"
};

const SEED_DROPS = {
    "minecraft:wheat": "minecraft:wheat_seeds",
    "minecraft:beetroot": "minecraft:beetroot_seeds"
};

const SPECIAL_DROPS = {
    "minecraft:potatoes": [
        {
            chance: 0.003,
            item: "pa:rainbow_potato",
            message:
                "§d🌈 희귀한 레인보우 감자를 발견했습니다!"
        },
        {
            chance: 0.03,
            item: "pa:golden_potato",
            message:
                "§6✨ 희귀한 골든 감자를 발견했습니다!"
        }
    ],

    "minecraft:wheat": [
        {
            chance: 0.003,
            item: "pa:rainbow_wheat",
            message:
                "§d🌈 희귀한 레인보우 밀을 발견했습니다!"
        },
        {
            chance: 0.03,
            item: "pa:golden_wheat",
            message:
                "§6✨ 희귀한 골든 밀을 발견했습니다!"
        }
    ],

    "minecraft:carrots": [
        {
            chance: 0.003,
            item: "pa:rainbow_carrot",
            message:
                "§d🌈 희귀한 레인보우 당근을 발견했습니다!"
        },
        {
            chance: 0.03,
            item: "pa:golden_carrot",
            message:
                "§6✨ 희귀한 골든 당근을 발견했습니다!"
        }
    ],

    "minecraft:beetroot": [
        {
            chance: 0.003,
            item: "pa:rainbow_beetroot",
            message:
                "§d🌈 희귀한 레인보우 비트를 발견했습니다!"
        },
        {
            chance: 0.03,
            item: "pa:golden_beetroot",
            message:
                "§6✨ 희귀한 골든 비트를 발견했습니다!"
        }
    ]
};

const REPLANT_DATA = {
    "minecraft:wheat": {
        seed: "minecraft:wheat_seeds",
        plant: "minecraft:wheat"
    },

    "minecraft:carrots": {
        seed: "minecraft:carrot",
        plant: "minecraft:carrots"
    },

    "minecraft:potatoes": {
        seed: "minecraft:potato",
        plant: "minecraft:potatoes"
    },

    "minecraft:beetroot": {
        seed: "minecraft:beetroot_seeds",
        plant: "minecraft:beetroot"
    },

    "minecraft:nether_wart": {
        seed: "minecraft:nether_wart",
        plant: "minecraft:nether_wart"
    }
};

/*
|--------------------------------------------------------------------------
| 농부 직업 상점 설정
|--------------------------------------------------------------------------
*/

const FARMER_NPC_TAG = "job_farmer";

const FARMER_LEVEL_OBJECTIVE = "FarmerLv";
const FARMER_EXP_OBJECTIVE = "FarmerExp";
const MONEY_OBJECTIVE = "Money";

const MAX_FARMER_LEVEL = 5;

const FARMER_LEVEL_UP_BONUS = 0.2;
const FARMER_BONUS_CROP_LEVEL = 3;
const FARMER_BONUS_CROP_CHANCE = 0.3;

const FARMER_LEVEL_REQUIREMENTS = {
    1: 500,
    2: 2000,
    3: 5000,
    4: 20000,
    5: Infinity
};
const JOB_LEVEL_TICKET_OBJECTIVE = "joblevelticket";
const FARMER_LEVEL_UP_TICKETS = { 1: 1, 2: 2, 3: 3, 4: 4 };

/*
|--------------------------------------------------------------------------
| 판매 품목
|--------------------------------------------------------------------------
*/

const FARMER_ITEMS = [
    {
        id: "minecraft:wheat",
        name: "밀",
        icon: "textures/items/wheat",
        category: "판매.수확물",
        price: 10,
        exp: 2
    },

    {
        id: "minecraft:carrot",
        name: "당근",
        icon: "textures/items/carrot",
        category: "판매.수확물",
        price: 15,
        exp: 2
    },

    {
        id: "minecraft:potato",
        name: "감자",
        icon: "textures/items/potato",
        category: "판매.수확물",
        price: 15,
        exp: 2
    },

    {
        id: "minecraft:beetroot",
        name: "비트",
        icon: "textures/items/beetroot",
        category: "판매.수확물",
        price: 17,
        exp: 3
    },

    {
        id: "minecraft:pumpkin",
        name: "호박",
        icon: "textures/blocks/pumpkin_side",
        category: "판매.수확물",
        price: 25,
        exp: 0
    },

    {
        id: "minecraft:melon_block",
        name: "수박",
        icon: "textures/blocks/melon_side",
        category: "판매.수확물",
        price: 22,
        exp: 0
    },

    {
        id: "minecraft:cocoa_beans",
        name: "코코아 콩",
        icon: "textures/items/dye_powder_brown",
        category: "판매.수확물",
        price: 20,
        exp: 3
    },

    {
        id: "minecraft:sugar_cane",
        name: "사탕수수",
        icon: "textures/items/reeds",
        category: "판매.수확물",
        price: 12,
        exp: 2
    },

    {
        id: "farmersdelight:rice",
        name: "쌀",
        icon: "textures/items/rice",
        category: "판매.수확물",
        price: 12,
        exp: 2
    },

    {
        id: "farmersdelight:onion",
        name: "양파",
        icon: "textures/items/onion",
        category: "판매.수확물",
        price: 20,
        exp: 2
    },

    {
        id: "farmersdelight:tomato",
        name: "토마토",
        icon: "textures/items/tomato",
        category: "판매.수확물",
        price: 20,
        exp: 2
    },

    {
        id: "farmersdelight:cabbage",
        name: "양배추",
        icon: "textures/items/cabbage",
        category: "판매.수확물",
        price: 20,
        exp: 2
    },

    {
        id: "farmersdelight:cabbage_crate",
        name: "양배추 상자",
        icon:
            "textures/blocks/cabbages/cabbage_crate_top",
        category: "판매.수확물상자",
        price: 200,
        exp: 2
    },

    {
        id: "farmersdelight:potato_crate",
        name: "감자 상자",
        icon:
            "textures/blocks/potatoes/potato_crate_top",
        category: "판매.수확물상자",
        price: 150,
        exp: 2
    },

    {
        id: "farmersdelight:tomato_crate",
        name: "토마토 상자",
        icon:
            "textures/blocks/tomatoes/tomato_crate_top",
        category: "판매.수확물상자",
        price: 200,
        exp: 2
    },

    {
        id: "farmersdelight:carrot_crate",
        name: "당근 상자",
        icon:
            "textures/blocks/carrots/carrot_crate_top",
        category: "판매.수확물상자",
        price: 150,
        exp: 2
    },

    {
        id: "farmersdelight:onion_crate",
        name: "양파 상자",
        icon:
            "textures/blocks/onions/onion_crate_top",
        category: "판매.수확물상자",
        price: 200,
        exp: 2
    },

    {
        id: "farmersdelight:beetroot_crate",
        name: "비트 상자",
        icon:
            "textures/blocks/beetroots/beetroot_crate_top",
        category: "판매.수확물상자",
        price: 170,
        exp: 2
    },

    {
        id: "farmersdelight:rice_bag",
        name: "쌀 포대",
        icon:
            "textures/blocks/rice/rice_bag_top",
        category: "판매.수확물상자",
        price: 120,
        exp: 2
    }
];

// 특수 작물은 기본 작물 판매가를 기준으로 골든 50배, 레인보우 100배로 판매한다.
FARMER_ITEMS.push(
    ...Object.entries(SPECIAL_DROPS).flatMap(([cropType, drops]) => {
        const baseItemId = CROP_DROPS[cropType];
        const baseItem = FARMER_ITEMS.find(
            item => item.id === baseItemId && item.category === "판매.수확물"
        );
        if (!baseItem) return [];

        return drops.map(drop => {
            const itemId = drop.item.split(":")[1];
            const isRainbow = itemId.startsWith("rainbow_");
            const qualityName = isRainbow ? "레인보우" : "골든";
            const multiplier = isRainbow ? 100 : 50;
            return {
                id: drop.item,
                name: `${qualityName} ${baseItem.name}`,
                icon: `textures/items/pamobile/pa_${itemId}`,
                category: "판매.특수작물",
                price: baseItem.price * multiplier,
                exp: 0
            };
        });
    })
);

/*
|--------------------------------------------------------------------------
| 작물별 수확 EXP
|--------------------------------------------------------------------------
*/

const CROP_EXP = (() => {
    const table = {};

    for (const [cropType, dropId] of Object.entries(CROP_DROPS)) {
        const shopItem = FARMER_ITEMS.find(
            item =>
                item.category === "판매.수확물" &&
                item.id === dropId
        );

        if (shopItem) {
            table[cropType] = shopItem.exp;
        }
    }

    if (table["minecraft:nether_wart"] === undefined) {
        table["minecraft:nether_wart"] = 3;
    }

    return table;
})();

/*
|--------------------------------------------------------------------------
| 구매 품목
|--------------------------------------------------------------------------
*/

const BUY_ITEMS = [
    {
        id: "minecraft:wheat_seeds",
        name: "밀 씨앗",
        icon: "textures/items/seeds_wheat",
        category: "구매.씨앗",
        price: 20
    },

    {
        id: "minecraft:carrot",
        name: "당근",
        icon: "textures/items/carrot",
        category: "구매.씨앗",
        price: 30
    },

    {
        id: "minecraft:potato",
        name: "감자",
        icon: "textures/items/potato",
        category: "구매.씨앗",
        price: 30
    },

    {
        id: "minecraft:beetroot_seeds",
        name: "비트 씨앗",
        icon: "textures/items/seeds_beetroot",
        category: "구매.씨앗",
        price: 34
    },

    {
        id: "minecraft:pumpkin_seeds",
        name: "호박 씨앗",
        icon: "textures/items/seeds_pumpkin",
        category: "구매.씨앗",
        price: 50
    },

    {
        id: "minecraft:melon_seeds",
        name: "수박 씨앗",
        icon: "textures/items/seeds_melon",
        category: "구매.씨앗",
        price: 44
    },

    {
        id: "minecraft:cocoa_beans",
        name: "코코아 콩",
        icon:
            "textures/items/dye_powder_brown",
        category: "구매.씨앗",
        price: 40
    },

    {
        id: "minecraft:sugar_cane",
        name: "사탕수수",
        icon: "textures/items/reeds",
        category: "구매.씨앗",
        price: 24
    },

    {
        id: "farmersdelight:rice_seeds",
        name: "쌀",
        icon: "textures/items/rice",
        category: "구매.씨앗",
        price: 24
    },

    {
        id: "farmersdelight:onion_seeds",
        name: "양파",
        icon: "textures/items/onion",
        category: "구매.씨앗",
        price: 40
    },

    {
        id: "farmersdelight:tomato_seeds",
        name: "토마토 씨앗",
        icon:
            "textures/items/tomato_seeds",
        category: "구매.씨앗",
        price: 40
    },

    {
        id: "farmersdelight:cabbage_seeds",
        name: "양배추 씨앗",
        icon:
            "textures/items/cabbage_seeds",
        category: "구매.씨앗",
        price: 40
    }
];

/*
|--------------------------------------------------------------------------
| 구매 최대 수량
|--------------------------------------------------------------------------
*/

const BUY_MAX_AMOUNT = 1000;

/*
|--------------------------------------------------------------------------
| 농부 스코어보드
|--------------------------------------------------------------------------
*/

function initializeFarmerObjectives() {
    getOrCreateObjective(
        FARMER_LEVEL_OBJECTIVE,
        "Farmer Level"
    );

    getOrCreateObjective(
        FARMER_EXP_OBJECTIVE,
        "Farmer EXP"
    );

    getOrCreateObjective(
        "FarmerCooldown",
        "Farmer Cooldown"
    );

    getOrCreateObjective(
        MONEY_OBJECTIVE,
        "Gold"
    );
}

function initializeFarmerPlayer(player) {
    initializeFarmerObjectives();

    const levelObjective =
        world.scoreboard.getObjective(
            FARMER_LEVEL_OBJECTIVE
        );

    const expObjective =
        world.scoreboard.getObjective(
            FARMER_EXP_OBJECTIVE
        );

    if (!levelObjective || !expObjective) {
        return;
    }

    // 농부 레벨은 jobUnlock.js를 통해 해금할 때 1이 되므로 자동 1 부여를 하지 않는다.

    if (
        expObjective.getScore(
            player.scoreboardIdentity
        ) === undefined
    ) {
        expObjective.setScore(
            player.scoreboardIdentity,
            0
        );
    }
}

function getFarmerLevel(player) {
    const level = getScore(
        player,
        FARMER_LEVEL_OBJECTIVE
    );

    return Math.max(
        0,
        Math.min(
            MAX_FARMER_LEVEL,
            Math.floor(level)
        )
    );
}

function getFarmerExp(player) {
    return Math.max(
        0,
        Math.floor(
            getScore(
                player,
                FARMER_EXP_OBJECTIVE
            )
        )
    );
}

function getMoney(player) {
    return Math.max(
        0,
        Math.floor(
            getScore(
                player,
                MONEY_OBJECTIVE
            )
        )
    );
}

function addMoney(player, amount) {
    const objective =
        world.scoreboard.getObjective(
            MONEY_OBJECTIVE
        );

    if (!objective || !player?.scoreboardIdentity) {
        return false;
    }

    const currentMoney = getMoney(player);
    if (!Number.isSafeInteger(amount) || currentMoney + amount > 2147483647 || currentMoney + amount < 0) {
        return false;
    }

    objective.setScore(
        player.scoreboardIdentity,
        currentMoney + amount
    );

    return true;
}

function addFarmerExp(player, amount) {
    if (!player?.scoreboardIdentity || amount <= 0) return 0;
    const level = getFarmerLevel(player);
    if (level < 1 || level >= MAX_FARMER_LEVEL) return 0;

    const objective =
        world.scoreboard.getObjective(
            FARMER_EXP_OBJECTIVE
        );

    if (!objective) {
        return 0;
    }

    const currentExp = getFarmerExp(player);
    const requirement = FARMER_LEVEL_REQUIREMENTS[level];
    const cap = Number.isFinite(requirement) ? requirement * 2 : currentExp;
    const nextExp = Math.min(cap, currentExp + amount);
    const awarded = Math.max(0, nextExp - currentExp);
    if (awarded <= 0) return 0;
    objective.setScore(player.scoreboardIdentity, nextExp);

    return awarded;
}

/*
|--------------------------------------------------------------------------
| 인벤토리
|--------------------------------------------------------------------------
*/

function getInventory(player) {
    return player
        .getComponent(
            EntityComponentTypes.Inventory
        )
        ?.container;
}

function countItem(player, itemId) {
    const container = getInventory(player);

    if (!container) {
        return 0;
    }

    let amount = 0;

    for (
        let slot = 0;
        slot < container.size;
        slot++
    ) {
        const item = container.getItem(slot);

        if (item?.typeId === itemId) {
            amount += item.amount;
        }
    }

    return amount;
}

function removeItems(
    player,
    itemId,
    amount
) {
    const container = getInventory(player);

    if (
        !container ||
        amount <= 0
    ) {
        return 0;
    }

    let remaining = Math.floor(amount);
    let removed = 0;

    for (
        let slot = 0;
        slot < container.size;
        slot++
    ) {
        if (remaining <= 0) {
            break;
        }

        const item = container.getItem(slot);

        if (
            !item ||
            item.typeId !== itemId
        ) {
            continue;
        }

        const removeAmount = Math.min(
            item.amount,
            remaining
        );

        const leftAmount =
            item.amount - removeAmount;

        if (leftAmount <= 0) {
            container.setItem(slot);
        } else {
            item.amount = leftAmount;
            container.setItem(slot, item);
        }

        remaining -= removeAmount;
        removed += removeAmount;
    }

    return removed;
}

/*
|--------------------------------------------------------------------------
| 아이템 반환
|--------------------------------------------------------------------------
*/

function returnItems(
    player,
    itemId,
    amount
) {
    if (amount <= 0) {
        return 0;
    }

    const container = getInventory(player);

    if (!container) {
        return 0;
    }

    let remaining =
        Math.floor(amount);

    let returned = 0;

    while (remaining > 0) {
        const addAmount = Math.min(
            remaining,
            64
        );

        try {
            const leftover =
                container.addItem(
                    new ItemStack(
                        itemId,
                        addAmount
                    )
                );

            if (!leftover) {
                returned += addAmount;
                remaining -= addAmount;

                continue;
            }

            const leftoverAmount =
                Math.max(
                    0,
                    Math.floor(
                        leftover.amount
                    )
                );

            if (
                leftoverAmount >= addAmount
            ) {
                break;
            }

            const insertedAmount =
                addAmount -
                leftoverAmount;

            returned += insertedAmount;
            remaining -= insertedAmount;

        } catch (error) {
            console.warn(
                `[Farmer] returnItems 오류: ${itemId} x${remaining}`,
                error
            );

            break;
        }
    }

    return returned;
}

/*
|--------------------------------------------------------------------------
| 아이템 1개 제거
|--------------------------------------------------------------------------
*/

function removeOneItem(
    container,
    typeId
) {
    for (
        let i = 0;
        i < container.size;
        i++
    ) {
        const item =
            container.getItem(i);

        if (
            !item ||
            item.typeId !== typeId
        ) {
            continue;
        }

        if (item.amount <= 1) {
            container.setItem(i);
        } else {
            item.amount--;
            container.setItem(i, item);
        }

        return true;
    }

    return false;
}

/*
|--------------------------------------------------------------------------
| 농부 판매 금액 계산
|--------------------------------------------------------------------------
*/

function calculateFarmerGold(
    player,
    item,
    amount
) {
    const baseGold =
        item.price * amount;

    const hasBonus =
        getFarmerLevel(player) >= 2;

    const bonusGold =
        hasBonus
            ? Math.floor(
                  baseGold *
                      FARMER_LEVEL_UP_BONUS
              )
            : 0;

    const totalGold =
        baseGold + bonusGold;

    return {
        baseGold,
        bonusGold,
        totalGold
    };
}

/*
|--------------------------------------------------------------------------
| 상점
|--------------------------------------------------------------------------
*/

const SHOP_GRID_COLUMNS = 6;

function groupFarmerItemsByCategory(
    items
) {
    const grouped = [];

    for (const item of items) {
        let group = grouped.find(
            g =>
                g.category ===
                item.category
        );

        if (!group) {
            group = {
                category: item.category,
                items: []
            };

            grouped.push(group);
        }

        group.items.push(item);
    }

    return grouped;
}

/*
|--------------------------------------------------------------------------
| 농부 판매 상점
|--------------------------------------------------------------------------
*/

async function openFarmerShop(player) {
    initializeFarmerPlayer(player);

    const level =
        getFarmerLevel(player);

    const form =
        new ActionFormData()
            .title("shop");

    const buttonRefs = [];

    const categorizedItems =
        groupFarmerItemsByCategory(
            FARMER_ITEMS
        );

    for (
        const group of categorizedItems
    ) {
        for (
            const item of group.items
        ) {
            const priceText =
                level >= 2
                    ? `§e${item.price}§7(+${Math.floor(
                          item.price *
                              FARMER_LEVEL_UP_BONUS
                      )})`
                    : `§e${item.price}`;

            form.button(
                `§f${item.name}\n${priceText} §6G`,
                item.icon
            );

            buttonRefs.push(item);
        }

        const remainder =
            buttonRefs.length %
            SHOP_GRID_COLUMNS;

        if (remainder !== 0) {
            const padCount =
                SHOP_GRID_COLUMNS -
                remainder;

            for (
                let i = 0;
                i < padCount;
                i++
            ) {
                form.button("");
                buttonRefs.push(null);
            }
        }
    }

    try {
        const result =
            await form.show(player);

        if (
            result.canceled ||
            result.selection === undefined
        ) {
            return;
        }

        const selected =
            buttonRefs[
                result.selection
            ];

        if (!selected) {
            return;
        }

        system.run(() =>
            openFarmerSellForm(
                player,
                selected
            )
        );

    } catch (error) {
        console.warn(
            `[FarmerShop] ActionForm 오류: ${error}`
        );
    }
}

/*
|--------------------------------------------------------------------------
| 농부 구매 상점
|--------------------------------------------------------------------------
*/

async function openFarmerBuyShop(player) {
    initializeFarmerPlayer(player);

    const form =
        new ActionFormData()
            .title("buy_shop");

    const buttonRefs = [];

    const categorizedItems =
        groupFarmerItemsByCategory(
            BUY_ITEMS
        );

    for (
        const group of categorizedItems
    ) {
        for (
            const item of group.items
        ) {
            form.button(
                `§f${item.name}\n§e${item.price} §6G`,
                item.icon
            );

            buttonRefs.push(item);
        }

        const remainder =
            buttonRefs.length %
            SHOP_GRID_COLUMNS;

        if (remainder !== 0) {
            const padCount =
                SHOP_GRID_COLUMNS -
                remainder;

            for (
                let i = 0;
                i < padCount;
                i++
            ) {
                form.button("");
                buttonRefs.push(null);
            }
        }
    }

    try {
        const result =
            await form.show(player);

        if (
            result.canceled ||
            result.selection === undefined
        ) {
            return;
        }

        const selected =
            buttonRefs[
                result.selection
            ];

        if (!selected) {
            return;
        }

        system.run(() =>
            openFarmerBuyForm(
                player,
                selected
            )
        );

    } catch (error) {
        console.warn(
            `[FarmerBuyShop] ActionForm 오류: ${error}`
        );
    }
}

/*
|--------------------------------------------------------------------------
| 농부 판매 Modal
|--------------------------------------------------------------------------
*/

async function openFarmerSellForm(
    player,
    item
) {
    const currentAmount =
        countItem(
            player,
            item.id
        );

    if (currentAmount <= 0) {
        player.sendMessage(
            `§c[농부 상점] ${item.name}이(가) 없습니다.`
        );

        system.run(() =>
            openFarmerShop(player)
        );

        return;
    }

    const level =
        getFarmerLevel(player);

    const hasBonus =
        level >= 2;

    const bonusPerItem =
        hasBonus
            ? Math.floor(
                  item.price *
                      FARMER_LEVEL_UP_BONUS
              )
            : 0;

    const sellPrice =
        item.price +
        bonusPerItem;

    const priceDescription =
        hasBonus
            ? `${item.price} (+${bonusPerItem}) G §7${sellPrice} G`
            : `원가 ${item.price} G`;

    const form =
        new ModalFormData()
            .title(
                `§2${item.name} 판매`
            )
            .slider(
                `§f판매 수량 (개)\n\n` +
                    `§6개당 가격: §e${priceDescription}\n\n` +
                    `§7수량 : `,
                0,
                currentAmount,
                {
                    defaultValue:
                        currentAmount > 0
                            ? 1
                            : 0,
                    valueStep: 1
                }
            )
            .toggle(
                `§e보유량 전체 판매\n` +
                    `§7현재 보유: ${currentAmount}개\n\n`,
                {
                    defaultValue: false,
                    tooltip:
                        "체크하면 현재 인벤토리에 보유한 해당 작물을 전부 판매합니다."
                }
            )
            .submitButton("판매");

    try {
        const result =
            await form.show(player);

        if (result.canceled) {
            system.run(() =>
                openFarmerShop(player)
            );

            return;
        }

        const formValues =
            result.formValues;

        if (
            !formValues ||
            formValues.length < 2
        ) {
            system.run(() =>
                openFarmerShop(player)
            );

            return;
        }

        const sliderAmount =
            Math.floor(
                Number(
                    formValues[0]
                ) || 0
            );

        const toggleValue =
            formValues[1];

        const sellAll =
            toggleValue === true ||
            toggleValue === 1 ||
            toggleValue === "true";

        const latestAmount =
            countItem(
                player,
                item.id
            );

        if (latestAmount <= 0) {
            player.sendMessage(
                `§c[농부 상점] ${item.name}이(가) 없습니다.`
            );

            system.run(() =>
                openFarmerShop(player)
            );

            return;
        }

        let selectedAmount;

        if (sellAll) {
            selectedAmount =
                latestAmount;
        } else {
            selectedAmount =
                Math.min(
                    sliderAmount,
                    latestAmount
                );
        }

        if (selectedAmount <= 0) {
            player.sendMessage(
                "§c[농부 상점] 판매 수량을 1개 이상 선택해주세요."
            );

            system.run(() =>
                openFarmerSellForm(
                    player,
                    item
                )
            );

            return;
        }

        sellFarmerItem(
            player,
            item,
            selectedAmount
        );

    } catch (error) {
        console.warn(
            `[FarmerShop] ModalForm 오류: ${error}`
        );
    }
}

/*
|--------------------------------------------------------------------------
| 농부 판매 처리
|--------------------------------------------------------------------------
*/

function sellFarmerItem(
    player,
    item,
    requestedAmount
) {
    initializeFarmerPlayer(player);

    const actualAmount =
        countItem(
            player,
            item.id
        );

    if (actualAmount <= 0) {
        player.sendMessage(
            `§c[농부 상점] ${item.name}이(가) 없습니다.`
        );

        system.run(() =>
            openFarmerShop(player)
        );

        return;
    }

    const amount =
        Math.min(
            Math.floor(
                Number(
                    requestedAmount
                ) || 0
            ),
            actualAmount
        );

    if (amount <= 0) {
        system.run(() =>
            openFarmerSellForm(
                player,
                item
            )
        );

        return;
    }

    const gold =
        calculateFarmerGold(
            player,
            item,
            amount
        );

    const removedAmount =
        removeItems(
            player,
            item.id,
            amount
        );

    if (
        removedAmount !== amount
    ) {
        if (removedAmount > 0) {
            returnItems(
                player,
                item.id,
                removedAmount
            );
        }

        player.sendMessage(
            "§c[농부 상점] 판매 처리 중 수량이 변경되었습니다."
        );

        system.run(() =>
            openFarmerShop(player)
        );

        return;
    }

    if (
        !addMoney(
            player,
            gold.totalGold
        )
    ) {
        returnItems(
            player,
            item.id,
            amount
        );

        player.sendMessage(
            "§c[농부 상점] 골드 지급에 실패했습니다."
        );

        system.run(() =>
            openFarmerShop(player)
        );

        return;
    }

    try {
        addQuestProgress(
            player,
            "money",
            gold.totalGold
        );
    } catch {}

    player.sendMessage(
        `§6[골드] §f+${gold.totalGold.toLocaleString()}`
    );

    system.run(() =>
        openFarmerShop(player)
    );
}

/*
|--------------------------------------------------------------------------
| 농부 구매 - ModalForm
|--------------------------------------------------------------------------
*/

async function openFarmerBuyForm(
    player,
    item
) {
    initializeFarmerPlayer(player);

    const money =
        getMoney(player);

    const price =
        Math.floor(
            Number(item.price) || 0
        );

    if (price <= 0) {
        player.sendMessage(
            "§c[농부 상점] 해당 아이템의 가격이 올바르지 않습니다."
        );

        system.run(() =>
            openFarmerBuyShop(player)
        );

        return;
    }

    const maxAffordable =
        Math.floor(
            money / price
        );

    if (maxAffordable <= 0) {
        player.sendMessage(
            `§c[농부 상점] 골드가 부족합니다.\n` +
                `§7필요 골드: §e${price.toLocaleString()} G`
        );

        system.run(() =>
            openFarmerBuyShop(player)
        );

        return;
    }

    const sliderMax =
        Math.min(
            BUY_MAX_AMOUNT,
            maxAffordable
        );

    const form =
        new ModalFormData()
            .title(
                `§2${item.name} 구매`
            )
            .slider(
                `§f구매 수량 (개)\n\n` +
                    `§6개당 가격: §e${price.toLocaleString()} G\n` +
                    `§6보유 골드: §e${money.toLocaleString()} G\n` +
                    `§7최대 구매: §e${sliderMax.toLocaleString()}개\n\n` +
                    `§7수량 : `,
                1,
                sliderMax,
                {
                    defaultValue: 1,
                    valueStep: 1
                }
            )
            .submitButton("구매");

    try {
        const result =
            await form.show(player);

        if (
            result.canceled ||
            !result.formValues
        ) {
            system.run(() =>
                openFarmerBuyShop(player)
            );

            return;
        }

        const selectedAmount =
            Math.floor(
                Number(
                    result.formValues[0]
                ) || 0
            );

        if (selectedAmount <= 0) {
            player.sendMessage(
                "§c[농부 상점] 구매 수량이 올바르지 않습니다."
            );

            system.run(() =>
                openFarmerBuyForm(
                    player,
                    item
                )
            );

            return;
        }

        /*
        |--------------------------------------------------------------------------
        | 구매 직전 골드 재확인
        |--------------------------------------------------------------------------
        */

        const latestMoney =
            getMoney(player);

        const latestMaxAffordable =
            Math.floor(
                latestMoney / price
            );

        const amount =
            Math.min(
                selectedAmount,
                BUY_MAX_AMOUNT,
                latestMaxAffordable
            );

        if (amount <= 0) {
            player.sendMessage(
                "§c[농부 상점] 골드가 부족합니다."
            );

            system.run(() =>
                openFarmerBuyShop(player)
            );

            return;
        }

        /*
        |--------------------------------------------------------------------------
        | 실제 구매 처리
        |--------------------------------------------------------------------------
        */

        system.run(() =>
            buyFarmerItem(
                player,
                item,
                amount
            )
        );

    } catch (error) {
        console.warn(
            `[FarmerBuyShop] ModalForm 오류: ${error}`
        );
    }
}

/*
|--------------------------------------------------------------------------
| 구매 가능한 인벤토리 공간
|--------------------------------------------------------------------------
*/

function getItemInventoryCapacity(
    player,
    itemId
) {
    const container =
        getInventory(player);

    if (!container) {
        return 0;
    }

    let maxStackSize = 64;

    try {
        const sampleStack =
            new ItemStack(
                itemId,
                1
            );

        maxStackSize =
            sampleStack.maxAmount ??
            64;

    } catch {
        maxStackSize = 64;
    }

    let capacity = 0;

    for (
        let slot = 0;
        slot < container.size;
        slot++
    ) {
        const item =
            container.getItem(slot);

        if (!item) {
            capacity += maxStackSize;
            continue;
        }

        if (
            item.typeId === itemId
        ) {
            capacity += Math.max(
                0,
                maxStackSize -
                    item.amount
            );
        }
    }

    return capacity;
}

/*
|--------------------------------------------------------------------------
| 농부 아이템 구매 처리
|--------------------------------------------------------------------------
|
| 구매 순서:
|
| 1. 수량 검증
| 2. 골드 확인
| 3. 인벤토리 공간 확인
| 4. 아이템 지급
| 5. 골드 차감
|
|--------------------------------------------------------------------------
*/

function buyFarmerItem(
    player,
    item,
    requestedAmount
) {
    initializeFarmerPlayer(player);

    const amount =
        Math.floor(
            Number(
                requestedAmount
            ) || 0
        );

    const price =
        Math.floor(
            Number(
                item.price
            ) || 0
        );

    if (amount <= 0) {
        player.sendMessage(
            "§c[농부 상점] 구매 수량이 올바르지 않습니다."
        );

        system.run(() =>
            openFarmerBuyShop(player)
        );

        return;
    }

    /*
    |--------------------------------------------------------------------------
    | 1000개 제한
    |--------------------------------------------------------------------------
    */

    if (
        amount >
        BUY_MAX_AMOUNT
    ) {
        player.sendMessage(
            `§c[농부 상점] 한 번에 최대 ${BUY_MAX_AMOUNT.toLocaleString()}개까지 구매할 수 있습니다.`
        );

        system.run(() =>
            openFarmerBuyShop(player)
        );

        return;
    }

    if (price <= 0) {
        player.sendMessage(
            "§c[농부 상점] 아이템 가격이 올바르지 않습니다."
        );

        system.run(() =>
            openFarmerBuyShop(player)
        );

        return;
    }

    /*
    |--------------------------------------------------------------------------
    | 총 가격
    |--------------------------------------------------------------------------
    */

    const totalPrice =
        price * amount;

    if (
        !Number.isFinite(
            totalPrice
        ) ||
        totalPrice <= 0
    ) {
        player.sendMessage(
            "§c[농부 상점] 구매 금액 계산에 실패했습니다."
        );

        system.run(() =>
            openFarmerBuyShop(player)
        );

        return;
    }

    /*
    |--------------------------------------------------------------------------
    | 실제 골드 확인
    |--------------------------------------------------------------------------
    */

    const actualMoney =
        getMoney(player);

    if (
        actualMoney <
        totalPrice
    ) {
        player.sendMessage(
            `§c[농부 상점] 골드가 부족합니다.\n` +
                `§7필요: §e${totalPrice.toLocaleString()} G\n` +
                `§7보유: §e${actualMoney.toLocaleString()} G`
        );

        system.run(() =>
            openFarmerBuyShop(player)
        );

        return;
    }

    /*
    |--------------------------------------------------------------------------
    | 인벤토리 확인
    |--------------------------------------------------------------------------
    */

    const inventory =
        getInventory(player);

    if (!inventory) {
        player.sendMessage(
            "§c[농부 상점] 인벤토리를 확인할 수 없습니다."
        );

        return;
    }

    const capacity =
        getItemInventoryCapacity(
            player,
            item.id
        );

    if (capacity < amount) {
        player.sendMessage(
            `§c[농부 상점] 인벤토리 공간이 부족합니다.\n\n` +
                `§7구매 수량: §e${amount.toLocaleString()}개\n` +
                `§7수용 가능: §e${capacity.toLocaleString()}개`
        );

        system.run(() =>
            openFarmerBuyForm(
                player,
                item
            )
        );

        return;
    }

    /*
    |--------------------------------------------------------------------------
    | 아이템 지급
    |--------------------------------------------------------------------------
    */

    let remaining =
        amount;

    let insertedAmount = 0;

    while (remaining > 0) {
        /*
        | 64개 단위로 처리
        */

        const addAmount =
            Math.min(
                remaining,
                64
            );

        try {
            const leftover =
                inventory.addItem(
                    new ItemStack(
                        item.id,
                        addAmount
                    )
                );

            /*
            |--------------------------------------------------------------------------
            | 전부 지급
            |--------------------------------------------------------------------------
            */

            if (!leftover) {
                insertedAmount +=
                    addAmount;

                remaining -=
                    addAmount;

                continue;
            }

            const leftoverAmount =
                Math.max(
                    0,
                    Math.floor(
                        leftover.amount
                    )
                );

            /*
            |--------------------------------------------------------------------------
            | 아무것도 들어가지 않음
            |--------------------------------------------------------------------------
            |
            | 여기서 반드시 종료해야 한다.
            | 그렇지 않으면 인벤토리가 가득 찼을 때
            | 무한 루프가 발생할 수 있다.
            |--------------------------------------------------------------------------
            */

            if (
                leftoverAmount >=
                addAmount
            ) {
                break;
            }

            const insertedThisRound =
                addAmount -
                leftoverAmount;

            insertedAmount +=
                insertedThisRound;

            remaining -= insertedThisRound;

        } catch (error) {
            console.warn(
                `[FarmerBuyShop] 아이템 지급 오류: ${item.id} x${remaining}`,
                error
            );

            break;
        }
    }

    /*
    |--------------------------------------------------------------------------
    | 아이템 지급 실패
    |--------------------------------------------------------------------------
    */

    if (remaining > 0) {
        /*
        | 이미 지급된 아이템 롤백
        */

        if (
            insertedAmount > 0
        ) {
            const removed =
                removeItems(
                    player,
                    item.id,
                    insertedAmount
                );

            if (
                removed !==
                insertedAmount
            ) {
                console.warn(
                    `[FarmerBuyShop] 아이템 롤백 실패: ` +
                        `${item.id} 지급=${insertedAmount}, 회수=${removed}`
                );
            }
        }

        player.sendMessage(
            "§c[농부 상점] 아이템 지급에 실패했습니다.\n" +
                "§7골드는 차감되지 않았습니다."
        );

        system.run(() =>
            openFarmerBuyForm(
                player,
                item
            )
        );

        return;
    }

    /*
    |--------------------------------------------------------------------------
    | 아이템 지급 성공
    | → 골드 차감
    |--------------------------------------------------------------------------
    */

    if (
        !addMoney(
            player,
            -totalPrice
        )
    ) {
        /*
        |--------------------------------------------------------------------------
        | 골드 차감 실패
        | → 지급한 아이템 회수
        |--------------------------------------------------------------------------
        */

        const removed =
            removeItems(
                player,
                item.id,
                insertedAmount
            );

        if (
            removed !==
            insertedAmount
        ) {
            console.warn(
                `[FarmerBuyShop] 골드 차감 실패 후 아이템 회수 실패: ` +
                    `${item.id} 지급=${insertedAmount}, 회수=${removed}`
            );
        }

        player.sendMessage(
            "§c[농부 상점] 골드 차감에 실패했습니다.\n" +
                "§7구매가 취소되었습니다."
        );

        system.run(() =>
            openFarmerBuyShop(player)
        );

        return;
    }

    /*
    |--------------------------------------------------------------------------
    | 구매 완료
    |--------------------------------------------------------------------------
    */

    player.sendMessage(
        `§a[구매] §f${item.name} §7x${amount.toLocaleString()} ` +
            `§6-${totalPrice.toLocaleString()}G`
    );

    /*
    |--------------------------------------------------------------------------
    | 상점 재오픈
    |--------------------------------------------------------------------------
    */

    system.run(() =>
        openFarmerBuyShop(player)
    );
}

/*
|--------------------------------------------------------------------------
| 농부 NPC 대화
|--------------------------------------------------------------------------
*/

const activeFarmerDialogs = new Set();

async function showFarmerNpcDialogForm(
    player
) {
    if (activeFarmerDialogs.has(player.id)) return;
    activeFarmerDialogs.add(player.id);
    try {
        const result = await showJobNpcDialog(player, "farmer", {
            text: "§7작물은 매일 조금씩 자라지만, 그 작은 변화가 쌓여서 결국 풍성한 수확이 되지. \n급하게 생각하지 말고 세심하게 돌봐야 해.",
            portrait: "textures/assets/npc_dialog/Farmer_Profile_Icon",
            name: "테오",
            choices: [
                "§e새로운 직업 기술§f을 배우고 싶어요.",
                "§f물건을 §e구매§r 하고 싶어요.",
                "§f물건을 §e판매§r 하고 싶어요.",
                "§f안녕히 계세요."
            ]
        });

        if (
            result.canceled ||
            result.selection === undefined
        ) {
            return;
        }

        if (result.selection === 3) {
            if (getFarmerLevel(player) >= MAX_FARMER_LEVEL) {
                await showJobNpcDialog(player, "farmer", {
                    text: "대단해! 이제 내가 더 가르쳐 줄 건 없겠는데. 네 손으로 키운 작물들도 분명 고마워할 거야.",
                    portrait: "textures/assets/npc_dialog/Farmer_Profile_Icon",
                    name: "테오",
                    choices: ["§f떠나기"]
                });
                return;
            }
            getOrCreateObjective(JOB_LEVEL_TICKET_OBJECTIVE, JOB_LEVEL_TICKET_OBJECTIVE);
            const currentLevel = getFarmerLevel(player);
            const requiredTickets = FARMER_LEVEL_UP_TICKETS[currentLevel] ?? 0;
            const promotion = await showJobNpcDialog(player, "farmer", {
                text: `직업이 어느정도 숙련된다면 나에게 §e${requiredTickets}§f개의 증표를 제출하여 더욱 좋은 직업 기술을 배울 수 있어.\n§7보유 티켓: ${Math.max(0, getScore(player, JOB_LEVEL_TICKET_OBJECTIVE))}개 · 경험치: ${Math.max(0, getFarmerExp(player))}/${FARMER_LEVEL_REQUIREMENTS[currentLevel]}`,
                portrait: "textures/assets/npc_dialog/Farmer_Profile_Icon",
                name: "테오",
                preserveFormatting: true,
                choices: [
                    "§f제출하기",
                    "§f직업 레벨 업 티켓은 어디서 얻나요?",
                    "§f다음에 올게요."
                ]
            });
            if (promotion.canceled || promotion.selection === 5) return;
            if (promotion.selection === 4) {
                await showJobNpcDialog(player, "farmer", {
                    text: "협회가 제공하는 일일 퀘스트를 달성 시 받을 수 있어. 오늘의 퀘스트가 뭔지 확인해봐.",
                    portrait: "textures/assets/npc_dialog/Farmer_Profile_Icon",
                    name: "테오",
                    choices: ["§f다음에 올게요."]
                });
                return;
            }
            if (promotion.selection === 3) await showFarmerLevelUpForm(player);
            return;
        }

        switch (
            result.selection
        ) {
            case 4:
                system.run(() =>
                    openFarmerBuyShop(
                        player
                    )
                );
                break;

            case 5:
                system.run(() =>
                    openFarmerShop(
                        player
                    )
                );
                break;

            default:
                break;
        }

    } catch (error) {
        console.warn(
            `[FarmerNpcDialog] ActionForm 오류: ${error}`
        );
    } finally {
        activeFarmerDialogs.delete(player.id);
    }
}

async function showFarmerLevelUpForm(player) {
    initializeFarmerPlayer(player);
    const level = getFarmerLevel(player);
    if (level < 1) {
        player.sendMessage("§c승급 실패: 농부 직업을 먼저 해금해주세요.");
        return;
    }
    if (level >= MAX_FARMER_LEVEL) {
        player.sendMessage("§c승급 실패: 이미 농부 최고 레벨입니다.");
        return;
    }
    const requiredExp = FARMER_LEVEL_REQUIREMENTS[level];
    const exp = getFarmerExp(player);
    const requiredTickets = FARMER_LEVEL_UP_TICKETS[level];
    const tickets = Math.max(0, getScore(player, JOB_LEVEL_TICKET_OBJECTIVE));
    if (exp < requiredExp) {
        player.sendMessage(`§c승급 실패: 경험치가 부족합니다. §f(${exp}/${requiredExp})`);
        return;
    }
    if (tickets < requiredTickets) {
        player.sendMessage(`§c승급 실패: 직업 레벨 업 티켓이 부족합니다. §f(${tickets}/${requiredTickets})`);
        return;
    }
    const identity = player.scoreboardIdentity;
    const ticketObjective = getOrCreateObjective(JOB_LEVEL_TICKET_OBJECTIVE, JOB_LEVEL_TICKET_OBJECTIVE);
    const levelObjective = world.scoreboard.getObjective(FARMER_LEVEL_OBJECTIVE);
    const expObjective = world.scoreboard.getObjective(FARMER_EXP_OBJECTIVE);
    if (!identity || !ticketObjective || !levelObjective || !expObjective) {
        player.sendMessage("§c승급 실패: 직업 정보를 불러오지 못했습니다.");
        return;
    }
    try {
        ticketObjective.setScore(identity, tickets - requiredTickets);
        expObjective.setScore(identity, Math.max(0, exp - requiredExp));
        levelObjective.setScore(identity, level + 1);
    } catch (error) {
        for (const [obj, val] of [[ticketObjective, tickets], [expObjective, exp], [levelObjective, level]]) {
            try { obj.setScore(identity, val); } catch {}
        }
        console.warn(`[FarmerShop] 승급 처리 오류: ${error}`);
        player.sendMessage("§c승급 처리에 실패했습니다. 다시 시도해주세요.");
        return;
    }
    player.sendMessage(`§a승급 성공! 농부 레벨이 ${level + 1}(으)로 올랐습니다.`);
}

/*
|--------------------------------------------------------------------------
| 농부 NPC
|--------------------------------------------------------------------------
*/

world.beforeEvents.playerInteractWithEntity.subscribe(
    event => {
        const { player, target } = event;
        if (player.getGameMode() !== GameMode.Survival || !target.hasTag(FARMER_NPC_TAG)) return;
        event.cancel = true;
        system.run(() => showFarmerNpcDialogForm(player));
    }
);

world.afterEvents.playerInteractWithEntity.subscribe(
    event => {
        const {
            player,
            target
        } = event;

        if (
            player.getGameMode() === GameMode.Survival ||
            !target.hasTag(
                FARMER_NPC_TAG
            )
        ) {
            return;
        }

        system.run(() =>
            showFarmerNpcDialogForm(
                player
            )
        );
    }
);

/*
|--------------------------------------------------------------------------
| 농부 직업 정보
|--------------------------------------------------------------------------
*/

const FARMER_GAUGE_GLYPH = {
    filledLeft: "\uE1B8",
    filledMid: "\uE1B9",
    filledRight: "\uE1BA",
    emptyLeft: "\uE1BB",
    emptyMid: "\uE1BC",
    emptyRight: "\uE1BD"
};

const FARMER_GAUGE_SLOTS = 50;

function buildFarmerGaugeBar(
    filledSlots
) {
    const clamped =
        Math.max(
            0,
            Math.min(
                FARMER_GAUGE_SLOTS,
                filledSlots
            )
        );

    let bar = "";

    for (
        let i = 0;
        i < FARMER_GAUGE_SLOTS;
        i++
    ) {
        const isFilled =
            i < clamped;

        if (i === 0) {
            bar += isFilled
                ? FARMER_GAUGE_GLYPH.filledLeft
                : FARMER_GAUGE_GLYPH.emptyLeft;

        } else if (
            i ===
            FARMER_GAUGE_SLOTS - 1
        ) {
            bar += isFilled
                ? FARMER_GAUGE_GLYPH.filledRight
                : FARMER_GAUGE_GLYPH.emptyRight;

        } else {
            bar += isFilled
                ? FARMER_GAUGE_GLYPH.filledMid
                : FARMER_GAUGE_GLYPH.emptyMid;
        }
    }

    return bar;
}

function buildFarmerLevelExpText(
    player
) {
    const level =
        getFarmerLevel(player);

    const exp =
        getFarmerExp(player);

    if (
        level >=
        MAX_FARMER_LEVEL
    ) {
        const gaugeBar =
            buildFarmerGaugeBar(
                FARMER_GAUGE_SLOTS
            );

        return (
            `§l§oLv . ${level}§r\n\n` +
            `${gaugeBar}\n` +
            `§7( 현재 EXP : ${exp} ) §e( MAX 레벨 )`
        );
    }

    const nextRequirement =
        FARMER_LEVEL_REQUIREMENTS[
            level
        ];

    const remain =
        Math.max(
            0,
            nextRequirement - exp
        );

    const percent =
        Math.max(
            0,
            Math.min(
                100,
                (exp /
                    nextRequirement) *
                    100
            )
        );

    const filledSlots =
        Math.floor(
            percent /
                (100 /
                    FARMER_GAUGE_SLOTS)
        );

    const gaugeBar =
        buildFarmerGaugeBar(
            filledSlots
        );

    return (
        `§l§oLv . ${level}§r\n\n` +
        `${gaugeBar}\n` +
        `§7( 현재 EXP : ${exp}/${nextRequirement} ) ( ${remain} 남음 )`
    );
}

function showFarmerJobInfoForm(
    player
) {
    initializeFarmerPlayer(player);

    const form =
        new ActionFormData();

    form.title("job_info");

    form.button(
        "§0직업 배우기 \n§8§o농부 전용 상점 오픈",
        "textures/assets/job_info/job_lv_icon (1)"
    );

    form.button(
        "§0초보 숙련가 \n§8§o수확물 판매시 20%%의 추가 수익",
        "textures/assets/job_info/job_lv_icon (2)"
    );

    form.button(
        "§0중급 숙련가 \n§8§o수확 시 30%% 확률로 추가 작물 1개 드롭",
        "textures/assets/job_info/job_lv_icon (3)"
    );

    form.button(
        "§0고급 숙련가 \n§8§o괭이를 들고 수확 시 \n수확 범위 증가 ( 5 * 5 )",
        "textures/assets/job_info/job_lv_icon (4)"
    );

    form.button(
        "§0직업 장인 \n§8§o수확 시 낮은 확률로 \n특수 상태가 붙은 농작물 1개 추가 획득 \n\n[특수 골드] - 기존 판매가의 50배\n[특수 레인보우] - 기존 판매가의 100배",
        "textures/assets/job_info/job_lv_icon (5)"
    );

    form.button(
        "",
        ""
    );

    form.button(
        "§l농부",
        "textures/assets/transparent_button"
    );

    form.button(
        buildFarmerLevelExpText(
            player
        ),
        "textures/assets/transparent_button"
    );

    form.button(
        " ",
        "textures/assets/job_info/farmerbanner"
    );

    form.button(
        "9",
        "textures/assets/transparent_button"
    );

    form.show(player).catch(
        error => {
            console.warn(
                `[FarmerJobInfo] 오류: ${error}`
            );
        }
    );
}

/*
|--------------------------------------------------------------------------
| 철 주괴 → 농부 직업 정보
|--------------------------------------------------------------------------
*/

// 금 주괴 우클릭 레거시 직업 정보 폼 트리거 제거 (클로버 프로필 UI로 통합됨)

/*
|--------------------------------------------------------------------------
| 농부 스코어보드 초기화
|--------------------------------------------------------------------------
*/

system.runTimeout(() => {
    initializeFarmerObjectives();

    for (
        const player of world.getPlayers()
    ) {
        initializeFarmerPlayer(
            player
        );
    }
}, 1);

world.afterEvents.playerSpawn.subscribe(
    event => {
        if (!event.initialSpawn) {
            return;
        }

        initializeFarmerPlayer(
            event.player
        );
    }
);

/*
|--------------------------------------------------------------------------
| 농부 수확 유틸
|--------------------------------------------------------------------------
*/

function getFortuneLevel(
    player
) {
    const equip =
        player.getComponent(
            EntityComponentTypes.Equippable
        );

    const mainhand =
        equip?.getEquipment(
            EquipmentSlot.Mainhand
        );

    if (!mainhand) {
        return 0;
    }

    const enchantable =
        mainhand.getComponent(
            ItemComponentTypes.Enchantable
        );

    if (!enchantable) {
        return 0;
    }

    return (
        enchantable.getEnchantment(
            "fortune"
        )?.level ?? 0
    );
}

function isHoldingHoe(
    player
) {
    const equip =
        player.getComponent(
            EntityComponentTypes.Equippable
        );

    const mainhand =
        equip?.getEquipment(
            EquipmentSlot.Mainhand
        );

    return (
        mainhand?.typeId.endsWith(
            "_hoe"
        ) ?? false
    );
}

function rollFortuneCount(
    fortuneLv
) {
    return 1 + rollWheatSeedCount(fortuneLv);
}

function rollWheatSeedCount(
    fortuneLv
) {
    let count = 0;

    const totalRolls =
        3 + fortuneLv;

    for (
        let i = 0;
        i < totalRolls;
        i++
    ) {
        if (
            Math.random() <
            0.57
        ) {
            count++;
        }
    }

    return count;
}

function rollNetherWartCount(fortuneLv = 0) {
    return (
        2 +
        Math.floor(
            Math.random() * (3 + Math.max(0, fortuneLv))
        )
    );
}

/*
|--------------------------------------------------------------------------
| 특수 작물 드롭
|--------------------------------------------------------------------------
*/

function trySpecialCropDrop(
    typeId,
    player,
    dimension,
    pos,
    fortuneLv
) {
    if (
        getScore(
            player,
            "FarmerLv"
        ) < 5
    ) {
        return false;
    }

    const table =
        SPECIAL_DROPS[typeId];

    if (!table) {
        return false;
    }

    const chance =
        Math.random();

    const bonus =
        fortuneLv * 0.0005;

    for (
        const entry of table
    ) {
        if (
            chance <
            entry.chance + bonus
        ) {
            dimension.spawnItem(
                new ItemStack(
                    entry.item,
                    1
                ),
                pos
            );

            player.sendMessage(
                entry.message
            );

            return true;
        }
    }

    return false;
}

function tryFarmerBonusCropDrop(typeId, player, dimension, pos) {
    if (
        getFarmerLevel(player) < FARMER_BONUS_CROP_LEVEL ||
        Math.random() >= FARMER_BONUS_CROP_CHANCE
    ) {
        return false;
    }

    const dropItem = CROP_DROPS[typeId];
    if (!dropItem) return false;

    dimension.spawnItem(new ItemStack(dropItem, 1), pos);
    return true;
}

/*
|--------------------------------------------------------------------------
| 블록 하나 수확
|--------------------------------------------------------------------------
*/

function harvestCropAt(
    player,
    dimension,
    block,
    fortuneLv
) {
    const typeId =
        block.typeId;

    const maxGrowth =
        CROPS[typeId];

    if (
        maxGrowth === undefined
    ) {
        return 0;
    }

    const growthState =
        CROP_GROWTH_STATE[
            typeId
        ] ?? "growth";

    if (
        block.permutation.getState(
            growthState
        ) !== maxGrowth
    ) {
        return 0;
    }

    const pos = {
        x:
            block.location.x +
            0.5,
        y:
            block.location.y +
            0.5,
        z:
            block.location.z +
            0.5
    };

    // Lv.5 특수 작물은 기본 작물/씨앗 드롭에 추가로 획득된다.
    trySpecialCropDrop(
        typeId,
        player,
        dimension,
        pos,
        fortuneLv
    );

    {
        const dropItem =
            CROP_DROPS[typeId];

        let count;

        if (
            typeId ===
            "minecraft:nether_wart"
        ) {
            count =
                rollNetherWartCount(fortuneLv);

        } else if (
            typeId ===
                "minecraft:wheat" ||
            typeId ===
                "minecraft:beetroot"
        ) {
            count = 1;

        } else {
            count =
                rollFortuneCount(
                    fortuneLv
                );
        }

        dimension.spawnItem(
            new ItemStack(
                dropItem,
                count
            ),
            pos
        );

        const seedItem =
            SEED_DROPS[typeId];

        if (seedItem) {
            const seedCount =
                rollWheatSeedCount(
                    fortuneLv
                );

            if (seedCount > 0) {
                dimension.spawnItem(
                    new ItemStack(
                        seedItem,
                        seedCount
                    ),
                    pos
                );
            }
        }
    }

    // Lv.3부터 수확한 작물과 같은 아이템을 30% 확률로 1개 추가 지급한다.
    tryFarmerBonusCropDrop(typeId, player, dimension, pos);

    const autoreplant =
        player.hasTag(
            "autoreplant"
        ) &&
        REPLANT_DATA[typeId];

    if (autoreplant) {
        const inv =
            player.getComponent(
                EntityComponentTypes.Inventory
            )?.container;

        if (
            inv &&
            removeOneItem(
                inv,
                REPLANT_DATA[
                    typeId
                ].seed
            )
        ) {
            system.run(() => {
                try {
                    block.setType(
                        REPLANT_DATA[
                            typeId
                        ].plant
                    );
                } catch {}
            });

            return (
                CROP_EXP[typeId] ?? 0
            );
        }
    }

    block.setType(
        "minecraft:air"
    );

    return (
        CROP_EXP[typeId] ?? 0
    );
}

/*
|--------------------------------------------------------------------------
| 농부 EXP 지급
|--------------------------------------------------------------------------
*/

function grantFarmerHarvestExp(
    player,
    totalExp,
    dimension,
    cropLocation
) {
    if (totalExp <= 0) {
        return;
    }

    initializeFarmerPlayer(
        player
    );

    const oldExp =
        getFarmerExp(player);

    const oldLevel =
        getFarmerLevel(player);

    const awardedExp = addFarmerExp(
        player,
        totalExp
    );
    if (awardedExp <= 0) {
        return;
    }

    showFarmerExperienceIndicator(
        player,
        dimension,
        cropLocation,
        awardedExp
    );

    const newExp =
        oldExp + totalExp;

    if (
        oldLevel <
            MAX_FARMER_LEVEL &&
        newExp >=
            FARMER_LEVEL_REQUIREMENTS[
                oldLevel
            ]
    ) {
        // 기존 시스템의 레벨 표시 구조 유지
    }
}

/*
|--------------------------------------------------------------------------
| 농부 수확
|--------------------------------------------------------------------------
*/

world.afterEvents.playerBreakBlock.subscribe(
    event => {
        const {
            player,
            block,
            dimension,
            brokenBlockPermutation
        } = event;

        if (player.getGameMode() === GameMode.Creative) {
            return;
        }

        const typeId =
            brokenBlockPermutation
                .type.id;

        const maxGrowth =
            CROPS[typeId];

        if (
            maxGrowth === undefined
        ) {
            return;
        }

        const growthState =
            CROP_GROWTH_STATE[
                typeId
            ] ?? "growth";

        const fortuneLv =
            getFortuneLevel(
                player
            );

        let totalExp = 0;

        const isMature =
            brokenBlockPermutation.getState(
                growthState
            ) === maxGrowth;

        if (!isMature) {
            return;
        }

        if (isMature) {
            const pos = {
                x:
                    block.location.x +
                    0.5,
                y:
                    block.location.y +
                    0.5,
                z:
                    block.location.z +
                    0.5
            };

            trySpecialCropDrop(
                typeId,
                player,
                dimension,
                pos,
                fortuneLv
            );

            tryFarmerBonusCropDrop(typeId, player, dimension, pos);

            totalExp +=
                CROP_EXP[typeId] ??
                0;
        }

        /*
        |--------------------------------------------------------------------------
        | 괭이가 아니면 일반 수확
        |--------------------------------------------------------------------------
        */

        if (
            !isHoldingHoe(player)
        ) {
            grantFarmerHarvestExp(
                player,
                totalExp,
                dimension,
                block.location
            );

            return;
        }

        /*
        |--------------------------------------------------------------------------
        | 자동 재배
        |--------------------------------------------------------------------------
        */

        if (
            player.hasTag(
                "autoreplant"
            ) &&
            REPLANT_DATA[typeId]
        ) {
            const inv =
                player.getComponent(
                    EntityComponentTypes.Inventory
                )?.container;

            if (
                inv &&
                removeOneItem(
                    inv,
                    REPLANT_DATA[
                        typeId
                    ].seed
                )
            ) {
                system.run(() => {
                    try {
                        block.setType(
                            REPLANT_DATA[
                                typeId
                            ].plant
                        );
                    } catch {}
                });
            }
        }

        /*
        |--------------------------------------------------------------------------
        | Lv.4 미만
        |--------------------------------------------------------------------------
        */

        if (
            getScore(
                player,
                "FarmerLv"
            ) < 4
        ) {
            grantFarmerHarvestExp(
                player,
                totalExp,
                dimension,
                block.location
            );

            return;
        }

        /*
        |--------------------------------------------------------------------------
        | 수확 쿨타임
        |--------------------------------------------------------------------------
        */

        const cooldown =
            getScore(
                player,
                "FarmerCooldown"
            );

        if (cooldown > 0) {
            const lastWarn =
                farmerWarnCooldown.get(
                    player.id
                ) ?? 0;

            if (
                system.currentTick -
                    lastWarn >=
                WARN_COOLDOWN_TICKS
            ) {
                const remainSec =
                    (
                        cooldown /
                        20
                    ).toFixed(1);

                player.sendMessage(
                    `§c수확 쿨타임 중입니다. (${remainSec}초 남음)`
                );

                farmerWarnCooldown.set(
                    player.id,
                    system.currentTick
                );
            }

            grantFarmerHarvestExp(
                player,
                totalExp,
                dimension,
                block.location
            );

            return;
        }

        /*
        |--------------------------------------------------------------------------
        | 5 * 5 수확
        |--------------------------------------------------------------------------
        */

        const center =
            block.location;

        for (
            let dx = -2;
            dx <= 2;
            dx++
        ) {
            for (
                let dz = -2;
                dz <= 2;
                dz++
            ) {
                if (
                    dx === 0 &&
                    dz === 0
                ) {
                    continue;
                }

                const pos = {
                    x:
                        center.x +
                        dx,
                    y:
                        center.y,
                    z:
                        center.z +
                        dz
                };

                const b =
                    dimension.getBlock(
                        pos
                    );

                if (!b) {
                    continue;
                }

                totalExp +=
                    harvestCropAt(
                        player,
                        dimension,
                        b,
                        fortuneLv
                    );
            }
        }

        world.scoreboard
            .getObjective(
                "FarmerCooldown"
            )
            ?.setScore(
                player.scoreboardIdentity,
                FARMER_COOLDOWN_MAX
            );

        grantFarmerHarvestExp(
            player,
            totalExp,
            dimension,
            block.location
        );
    }
);

/*
|--------------------------------------------------------------------------
| 농부 수확 쿨타임
|--------------------------------------------------------------------------
*/

system.runInterval(() => {
    const cooldownObj =
        world.scoreboard.getObjective(
            "FarmerCooldown"
        );

    if (!cooldownObj) {
        return;
    }

    for (
        const player of
        world.getPlayers()
    ) {
        const cur =
            getScore(
                player,
                "FarmerCooldown"
            );

        if (cur > 0) {
            cooldownObj.setScore(
                player.scoreboardIdentity,
                cur - 1
            );
        }
    }
}, 1);

/*
|--------------------------------------------------------------------------
| 농지 낙하 방지
|--------------------------------------------------------------------------
*/

const SCAN_RANGE = 10;
const EFFECT_DURATION = 10;

system.runInterval(() => {
    for (
        const player of
        world.getAllPlayers()
    ) {
        const velocity =
            player.getVelocity();

        if (
            velocity.y >= -0.08
        ) {
            continue;
        }

        const dimension =
            player.dimension;

        const loc =
            player.location;

        const baseX =
            Math.floor(loc.x);

        const baseY =
            Math.floor(loc.y);

        const baseZ =
            Math.floor(loc.z);

        const minY =
            dimension.heightRange
                ?.min ?? -64;

        for (
            let dy = 1;
            dy <= SCAN_RANGE;
            dy++
        ) {
            const targetY =
                baseY - dy;

            if (
                targetY < minY
            ) {
                break;
            }

            const block =
                dimension.getBlock({
                    x: baseX,
                    y: targetY,
                    z: baseZ
                });

            if (!block) {
                break;
            }

            if (
                block.typeId ===
                "minecraft:farmland"
            ) {
                player.addEffect(
                    "slow_falling",
                    EFFECT_DURATION,
                    {
                        amplifier: 0,
                        showParticles: false
                    }
                );

                break;
            }

            if (
                block.typeId !==
                "minecraft:air"
            ) {
                break;
            }
        }
    }
}, 2);
