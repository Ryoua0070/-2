import {
    world,
    system,
    ItemStack,
    EnchantmentTypes,
} from "@minecraft/server";

import { ActionFormData, ModalFormData } from "@minecraft/server-ui";

import {
    getScore,
    setScore,
    warn,
    showForm,
    formatMoney,
} from "./system.js";

/* =========================================================
   기본 설정
========================================================= */

// 스코어보드 objective
const GACHA_MONEY_OBJECTIVE = "Money";
const GACHA_SEAL_OBJECTIVE = "Seal";
const GACHA_GEM_OBJECTIVE = "Gem";

// 상점 상단 재화 표시용 글리프
// font/glyph_E2.png 시트의 01/02/03 칸에 각각 Coin/Seal/Gem 아이콘 배치 가정
const GLYPH_COIN = "";
const GLYPH_SEAL = "";
const GLYPH_GEM = "";

// 가챠 가격
const GACHA_COST_SINGLE = 2000;
const GACHA_COST_TEN = 20000;

/* =========================================================
   인챈트 테이블 상호작용
   인챈트 테이블 우클릭 → 가챠 메뉴
========================================================= */

world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    const player = event.player;
    const block = event.block;

    if (block.typeId !== "minecraft:enchanting_table") {
        return;
    }

    event.cancel = true;

    system.run(() => {
        showGachaMenu(player);
    });
});

/* =========================================================
   티어 확률
========================================================= */

const TIER_WEIGHTS = {
    1: 2,
    2: 8,
    3: 30,
    4: 60,
};

const TIER_LIST = Object.keys(TIER_WEIGHTS).map(Number);

const TOTAL_WEIGHT = TIER_LIST.reduce(
    (sum, tier) => sum + TIER_WEIGHTS[tier],
    0
);

/* =========================================================
   인챈트 풀
   모든 인챈트 레벨 1
========================================================= */

const ENCHANT_POOL = {
    1: [
        { id: "mending", name: "수선" },
        { id: "looting", name: "약탈" },
        { id: "fortune", name: "행운" },
        { id: "protection", name: "보호" },
    ],

    2: [
        { id: "efficiency", name: "효율" },
        { id: "silk_touch", name: "섬세한 손길" },
        { id: "sharpness", name: "날카로움" },
        { id: "feather_falling", name: "가벼운 착지" },
        { id: "channeling", name: "집전" },
        { id: "infinity", name: "무한" },
    ],

    3: [
        { id: "unbreaking", name: "내구성" },
        { id: "swift_sneak", name: "신속한 잠행" },
        { id: "power", name: "힘" },
        { id: "flame", name: "화염" },
        { id: "fire_aspect", name: "발화" },
        { id: "lunge", name: "돌진" },
        { id: "soul_speed", name: "영혼 가속" },
        { id: "fire_protection", name: "화염으로부터 보호" },
        { id: "blast_protection", name: "폭발로부터 보호" },
        { id: "projectile_protection", name: "발사체로부터 보호" },
        { id: "depth_strider", name: "물갈퀴" },
        { id: "wind_burst", name: "돌풍" },
        { id: "density", name: "육중" },
    ],

    4: [
        { id: "luck_of_the_sea", name: "바다의 행운" },
        { id: "lure", name: "미끼" },
        { id: "knockback", name: "밀치기" },
        { id: "punch", name: "밀어내기" },
        { id: "thorns", name: "가시" },
        { id: "smite", name: "강타" },
        { id: "bane_of_arthropods", name: "살충" },
        { id: "frost_walker", name: "차가운 걸음" },
        { id: "breach", name: "격파" },
        { id: "piercing", name: "관통" },
        { id: "quick_charge", name: "빠른 장전" },
        { id: "multishot", name: "다중 발사" },
        { id: "riptide", name: "급류" },
        { id: "loyalty", name: "충성" },
        { id: "impaling", name: "찌르기" },
    ],
};

/* =========================================================
   교환 상점 설정
========================================================= */

// 티어별 교환 상점 Seal 가격
const EXCHANGE_TIER_PRICE = {
    1: 300,
    2: 200,
    3: 120,
    4: 50,
};

// shop.json의 그리드 열 개수와 반드시 일치 (Farmer 상점과 동일 그리드 가정)
const SHOP_GRID_COLUMNS = 6;

/* =========================================================
   스코어보드 재화 안전 처리
========================================================= */

/**
 * 골드 가져오기
 */
function getMoney(player) {
    return getScore(GACHA_MONEY_OBJECTIVE, player);
}

/**
 * Bedrock 스크립팅 엔진은 Intl을 지원하지 않아
 * Number.prototype.toLocaleString()이 콤마를 찍지 못함.
 * 정규식으로 천 단위 콤마를 직접 삽입.
 */
function addCommas(num) {
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatLargeNumber(value) {
    value = Math.floor(Number(value) || 0);

    if (value >= 100000000) {
        const eok = value / 100000000;

        if (eok >= 100) {
            return `${addCommas(Math.floor(eok))}억`;
        }

        const truncated = Math.floor(eok * 100) / 100;

        return `${truncated}억`;
    }

    if (value >= 10000) {
        const man = value / 10000;

        if (man >= 100) {
            return `${addCommas(Math.floor(man))}만`;
        }

        const truncated = Math.floor(man * 100) / 100;

        return `${truncated}만`;
    }

    return addCommas(value);
}

/**
 * 마법의 인장 가져오기
 */
function getSeal(player) {
    return getScore(GACHA_SEAL_OBJECTIVE, player);
}

/**
 * 보석 가져오기
 */
function getGem(player) {
    return getScore(GACHA_GEM_OBJECTIVE, player);
}

/**
 * 마법의 인장 지급
 */
function addSeal(player, amount) {
    if (amount <= 0) {
        return;
    }

    const current = getSeal(player);

    setScore(
        GACHA_SEAL_OBJECTIVE,
        player,
        current + amount
    );
}

/**
 * 마법의 인장 차감
 */
function removeSeal(player, amount) {
    if (amount <= 0) {
        return false;
    }

    const current = getSeal(player);

    if (current < amount) {
        return false;
    }

    setScore(
        GACHA_SEAL_OBJECTIVE,
        player,
        current - amount
    );

    return true;
}

/* =========================================================
   메인 가챠 메뉴
========================================================= */

function showGachaMenu(player) {
    const money = getMoney(player);
    const seal = getSeal(player);

    const form = new ActionFormData()
        .title("enchant_main")

        // 0 - 닫기
        .button(
            "",
            "textures/assets/transparent_button"
        )

        // 1 - 1회 뽑기
        .button(
            "§b1§f 회 뽑기 (§e2,000 골드§f)",
            "textures/assets/transparent_button"
        )

        // 2 - 골드
        .button(
            `${formatLargeNumber(money)}`,
            "textures/assets/Coin"
        )

        // 3 - 마법의 인장
        .button(
            `${formatLargeNumber(seal)}`,
            "textures/assets/Seal"
        )

        // 4 - 글씨 패널
        .button(
            "---------- 인첸트 설명 서브타이틀 ----------",
            "textures/assets/transparent_button"
        )

        // 5 - 상세정보
        .button(
            "",
            "textures/assets/transparent_button"
        )

        // 6 - 10회 뽑기
        .button(
            "§b10§f 회 뽑기 (§e20,000 골드§f)",
            "textures/assets/transparent_button"
        )

        // 7 - 상점
        .button(
            "",
            "textures/assets/transparent_button"
        );

    showForm(player, form).then((response) => {

    if (!response) {
        return;
    }

    if (
        response.canceled ||
        response.selection === undefined
    ) {
        return;
    }

    switch (response.selection) {

        case 0:
            // 닫기
            return;

        case 1:
            // 1회 뽑기
            tryGachaPull(
                player,
                1,
                GACHA_COST_SINGLE
            );
            return;

        case 2:
            // 골드 표시
            return;

        case 3:
            // 마법의 인장 표시
            return;

        case 4:
            // 장식 패널
            return;

        case 5:
            // 상세정보
            showGachaInfo(player);
            return;

        case 6:
            // 10회 뽑기
            tryGachaPull(
                player,
                10,
                GACHA_COST_TEN
            );
            return;

        case 7:
            // 상점
            showGachaShop(player);
            return;

        default:
            return;
    }

}).catch((error) => {

    console.warn(
        `[Gacha] 메인 메뉴 표시 오류: ${error}`
    );

});
}

/* =========================================================
   상세정보
========================================================= */

function showGachaInfo(player) {

    const form = new ActionFormData()
        .title("가챠 상세정보")
        .body(
            "§f티어별 등장 확률\n\n" +

            "§7━━━━━━━━━━━━━━\n" +
            "§cTier 1 §8: §e2%%\n" +
            "§6Tier 2 §8: §e8%%\n" +
            "§1Tier 3 §8: §e30%%\n" +
            "§aTier 4 §8: §e60%%\n" +
            "§7━━━━━━━━━━━━━━\n\n" +

            "§f1회 뽑기 §8: §e2,000 골드\n" +
            "§f10회 뽑기 §8: §e20,000 골드\n" +
            "§7모든 인챈트는 레벨 1로 지급됩니다.\n\n" +

            "§f티어별 인챈트 상세 확률\n§7티어 항목당 모든 등장 인첸트의 확률은 같습니다.\n\n" +

            "§e[Tier 1]\n" +
"§f● 수선\n" +
"§f● 약탈\n" +
"§f● 행운\n" +
"§f● 보호\n\n" +

"§e[Tier 2]\n" +
"§f● 효율\n" +
"§f● 섬세한 손길\n" +
"§f● 날카로움\n" +
"§f● 가벼운 착지\n" +
"§f● 집전\n" +
"§f● 무한\n\n" +

"§e[Tier 3]\n" +
"§f● 내구성\n" +
"§f● 신속한 잠행\n" +
"§f● 힘\n" +
"§f● 화염\n" +
"§f● 발화\n" +
"§f● 돌격\n" +
"§f● 영혼 가속\n" +
"§f● 화염으로부터 보호\n" +
"§f● 폭발로부터 보호\n" +
"§f● 발사체로부터 보호\n" +
"§f● 물갈퀴\n" +
"§f● 돌풍\n" +
"§f● 육중\n\n" +

"§e[Tier 4]\n" +
"§f● 바다의 행운\n" +
"§f● 미끼\n" +
"§f● 밀치기\n" +
"§f● 밀어내기\n" +
"§f● 가시\n" +
"§f● 강타\n" +
"§f● 살충\n" +
"§f● 차가운 걸음\n" +
"§f● 격파\n" +
"§f● 관통\n" +
"§f● 빠른 장전\n" +
"§f● 다중 발사\n" +
"§f● 급류\n" +
"§f● 충성\n" +
"§f● 찌르기"
        )

        .button(
            "닫기",
            "textures/assets/transparent_button"
        );

    showForm(player, form).catch((error) => {
        console.warn(
            `[Gacha] 상세정보 표시 오류: ${error}`
        );
    });
}

/* =========================================================
   상점
========================================================= */

function buildGachaShopItems() {
    const items = [];

    for (const tier of TIER_LIST) {
        const pool = ENCHANT_POOL[tier];

        if (!pool) {
            continue;
        }

        for (const entry of pool) {
            items.push({
                tier,
                id: entry.id,
                name: entry.name,
                price: EXCHANGE_TIER_PRICE[tier] ?? 0,
            });
        }
    }

    return items;
}

function groupGachaItemsByTier(items) {
    const grouped = [];

    for (const item of items) {
        let group = grouped.find((g) => g.tier === item.tier);

        if (!group) {
            group = { tier: item.tier, items: [] };
            grouped.push(group);
        }

        group.items.push(item);
    }

    return grouped;
}
function showGachaShop(player) {
    const form = new ActionFormData()
        .title("shop") // 라우팅 키워드만 유지
        .body(
            // §f로 리셋 후 글리프를 찍어야 아이콘이 이전 색코드에 틴트되지 않음
            `§f${GLYPH_SEAL} ${formatLargeNumber(getSeal(player))}` +

            ` §f${GLYPH_COIN} ${formatLargeNumber(getMoney(player))}` +
            
            `  §f${GLYPH_GEM} ${formatLargeNumber(getGem(player))}`
        ); // 아이콘이 텍스트 스트림에 포함되어 자릿수 변해도 숫자 바로 앞에 고정됨

    const buttonRefs = [];
    const shopItems = buildGachaShopItems();
    const groupedItems = groupGachaItemsByTier(shopItems);

    for (const group of groupedItems) {
        for (const item of group.items) {
            form.button(
                `§f${item.name}\n§b${item.price} `,
                "textures/items/book_enchanted"
            );

            buttonRefs.push(item);
        }

        const remainder = buttonRefs.length % SHOP_GRID_COLUMNS;

        if (remainder !== 0) {
            const padCount = SHOP_GRID_COLUMNS - remainder;

            for (let i = 0; i < padCount; i++) {
                form.button("");
                buttonRefs.push(null);
            }
        }
    }


    showForm(player, form).then((response) => {

        if (!response) {
            return;
        }

        if (response.canceled) {
            // 상점을 닫으면 가챠 메인 메뉴로 복귀
            showGachaMenu(player);
            return;
        }

        if (response.selection === undefined) {
            return;
        }

        const selected = buttonRefs[response.selection];

        if (!selected) {
            return; // 패딩 칸은 선택될 일이 없지만 안전장치
        }

        showGachaExchangeForm(player, selected);

    }).catch((error) => {
        console.warn(
            `[Gacha] 상점 표시 오류: ${error}`
        );
    });
}

/* =========================================================
   교환 수량 선택 (ModalFormData)
========================================================= */

function showGachaExchangeForm(player, item) {
    const seal = getSeal(player);
    const emptySlots = getEmptySlotCount(player);

    const maxBySeal = item.price > 0
        ? Math.floor(seal / item.price)
        : 0;

    const maxBuyable = Math.max(
        0,
        Math.min(maxBySeal, emptySlots)
    );

    if (maxBuyable <= 0) {
        warn(
            player,
            `Seal 또는 인벤토리 공간이 부족합니다. ` +
            `(필요: ${item.price} Seal / 보유: ${seal} Seal)`
        );

        showGachaShop(player);
        return;
    }

    const form = new ModalFormData()
        .title(`§b${item.name} 교환`)

        .slider(
            `§f교환 수량 (개)\n\n` +
            `§6개당 가격: §e${item.price} Seal\n` +
            `§f보유 Seal: §b${seal}\n\n` +
            `§7수량 : `,
            1,
            maxBuyable,
            {
                defaultValue: 1,
                valueStep: 1
            }
        )

        .toggle(
            `§e최대 수량 교환\n§7최대 교환 가능: ${maxBuyable}개\n\n`,
            {
                defaultValue: false,
                tooltip: "체크하면 보유 Seal과 인벤토리 공간 내에서 최대 수량을 교환합니다."
            }
        )

        .submitButton("교환");

    showForm(player, form).then((response) => {

        if (!response) {
            return;
        }

        if (response.canceled) {
            showGachaShop(player);
            return;
        }

        const formValues = response.formValues;

        if (!formValues || formValues.length < 2) {
            showGachaShop(player);
            return;
        }

        /*
        |--------------------------------------------------------------------------
        | [0] 교환 수량 슬라이더
        | [1] 최대 수량 교환 토글
        |--------------------------------------------------------------------------
        */

        const sliderValue = formValues[0];
        const toggleValue = formValues[1];

        const quantity = toggleValue
            ? maxBuyable
            : sliderValue;

        processGachaExchange(player, item, quantity);

    }).catch((error) => {
        console.warn(
            `[Gacha] 교환 폼 표시 오류: ${error}`
        );
    });
}

/* =========================================================
   교환 처리
========================================================= */

function processGachaExchange(player, item, quantity) {
    if (!player || quantity <= 0) {
        showGachaShop(player);
        return;
    }

    const requiredSeal = item.price * quantity;
    const seal = getSeal(player);

    if (seal < requiredSeal) {
        warn(
            player,
            `마법의 인장이 부족합니다. ` +
            `(필요: ${requiredSeal} / 보유: ${seal})`
        );

        showGachaShop(player);
        return;
    }

    const emptySlots = getEmptySlotCount(player);

    if (emptySlots < quantity) {
        warn(
            player,
            `인벤토리 공간이 부족합니다. ` +
            `(필요: ${quantity}칸 / 남은 칸: ${emptySlots}칸)`
        );

        showGachaShop(player);
        return;
    }

    if (!removeSeal(player, requiredSeal)) {
        warn(
            player,
            "Seal 차감에 실패했습니다."
        );

        showGachaShop(player);
        return;
    }

    let successCount = 0;

    for (let i = 0; i < quantity; i++) {
        const success = giveGachaReward(player, {
            id: item.id,
            name: item.name,
        });

        if (success) {
            successCount++;
        }
    }

    if (successCount === 0) {
        // 전부 실패 -> Seal 전액 환불
        addSeal(player, requiredSeal);

        warn(
            player,
            `${item.name} 교환에 실패했습니다.`
        );

        showGachaShop(player);
        return;
    }

    if (successCount < quantity) {
        const refund = item.price * (quantity - successCount);

        addSeal(player, refund);

        warn(
            player,
            `${item.name} ${successCount}개만 교환되었습니다. (${refund} Seal 환불)`
        );
    } else {
        warn(
            player,
            `${item.name} ${quantity}개를 교환했습니다.`
        );
    }

    showGachaShop(player);
}

/* =========================================================
   인벤토리 빈 슬롯
========================================================= */

function getEmptySlotCount(player) {
    const inventory =
        player.getComponent("minecraft:inventory");

    if (!inventory || !inventory.container) {
        return 0;
    }

    return inventory.container.emptySlotsCount;
}

/* =========================================================
   가챠 실행
========================================================= */

function tryGachaPull(player, pullCount, cost) {
    if (!player) {
        return;
    }

    if (pullCount <= 0) {
        return;
    }

    /*
     * 골드 확인
     */
    const money = getMoney(player);

    if (money < cost) {
        warn(
            player,
            `골드가 부족합니다. ` +
            `(필요: ${formatMoney(cost)} / ` +
            `보유: ${formatMoney(money)})`
        );
        return;
    }

    /*
     * 인벤토리 공간 확인
     */
    const emptySlots = getEmptySlotCount(player);

    if (emptySlots < pullCount) {
        warn(
            player,
            `인벤토리 공간이 부족합니다. ` +
            `(필요: ${pullCount}칸 / ` +
            `남은 칸: ${emptySlots}칸)`
        );
        return;
    }

    /*
     * 골드 차감
     */
    setScore(
        GACHA_MONEY_OBJECTIVE,
        player,
        money - cost
    );

    /*
     * 가챠 결과 생성
     */
    const results = rollGacha(pullCount);

    /*
     * 결과가 정상적으로 생성되지 않았으면
     * 차감한 골드를 복구
     */
    if (!results || results.length !== pullCount) {
        setScore(
            GACHA_MONEY_OBJECTIVE,
            player,
            money
        );

        warn(
            player,
            "가챠 결과 생성에 실패했습니다."
        );

        return;
    }

    /*
     * 보상 지급
     */
    for (const result of results) {
        giveGachaReward(player, result);
    }

    /*
     * 마법의 인장 지급
     * 1회 뽑기당 2개
     */
    addSeal(player, pullCount * 2);

    /*
     * 결과 UI
     */
    showGachaRevealForm(player, results);
}


/* =========================================================
   가챠 결과 추첨
========================================================= */

function rollGacha(pullCount) {
    const results = [];

    for (let i = 0; i < pullCount; i++) {
        const tier = rollTier();

        const pool = ENCHANT_POOL[tier];

        if (!pool || pool.length === 0) {
            continue;
        }

        const picked =
            pool[
                Math.floor(
                    Math.random() * pool.length
                )
            ];

        results.push({
            tier,
            id: picked.id,
            name: picked.name,
        });
    }

    return results;
}

/* =========================================================
   티어 추첨
========================================================= */

function rollTier() {
    let roll =
        Math.random() * TOTAL_WEIGHT;

    for (const tier of TIER_LIST) {
        roll -= TIER_WEIGHTS[tier];

        if (roll < 0) {
            return tier;
        }
    }

    return TIER_LIST[
        TIER_LIST.length - 1
    ];
}

/* =========================================================
   인챈트북 지급
========================================================= */

function giveGachaReward(player, result) {
    const inventory =
        player.getComponent("minecraft:inventory");

    if (!inventory || !inventory.container) {
        return false;
    }

    let enchantType;

    /*
     * 잘못된 인챈트 ID가 있어도
     * 전체 가챠가 죽지 않도록 try/catch
     */
    try {
        enchantType =
            EnchantmentTypes.get(result.id);
    } catch (error) {
        console.warn(
            `[Gacha] 인챈트 조회 실패: ${result.id} / ${error}`
        );

        warn(
            player,
            `인챈트 정보를 찾을 수 없습니다: ${result.name}`
        );

        return false;
    }

    if (!enchantType) {
        warn(
            player,
            `알 수 없는 인챈트 id입니다: ${result.id}`
        );

        return false;
    }

    let book;

    try {
        book = new ItemStack(
            "minecraft:enchanted_book",
            1
        );

        const enchantable =
            book.getComponent(
                "minecraft:enchantable"
            );

        if (!enchantable) {
            warn(
                player,
                "인챈트북 생성에 실패했습니다."
            );

            return false;
        }

        enchantable.addEnchantment({
            type: enchantType,
            level: 1,
        });

        inventory.container.addItem(book);

        return true;
    } catch (error) {
        console.warn(
            `[Gacha] 인챈트북 지급 실패: ` +
            `${result.id} / ${error}`
        );

        warn(
            player,
            `${result.name} 지급 중 오류가 발생했습니다.`
        );

        return false;
    }
}

/* =========================================================
   가챠 결과 표시
========================================================= */

function showGachaRevealForm(player, results) {

    if (!results || results.length === 0) {
        warn(
            player,
            "가챠 결과를 표시할 수 없습니다."
        );

        showGachaMenu(player);
        return;
    }

    const resultData = results.map((result) => ({
        t: result.tier,
        n: result.name,
    }));

    const isSinglePull = results.length === 1;

    const form = new ActionFormData()
        .title(isSinglePull ? "gacha_single" : "gacha_reveal")
        .body(
            JSON.stringify(resultData)
        );

    /*
     * 뽑기 결과 카드
     */
    for (const result of results) {
        form.button(
            result.name.replace(/로부터 보호$/u, "로부터\n보호"),
            `textures/assets/card_front (${result.tier})`
        );
    }

    /*
     * 마지막 버튼
     * 다시 뽑기
     */
    form.button(
        "다시 뽑기",
        "textures/assets/transparent_button"
    );

    /*
     * 마지막 + 1 버튼
     * 확인
     */
    form.button(
        "확인",
        "textures/assets/transparent_button"
    );

    showForm(player, form).then((response) => {

        if (!response) {
            return;
        }

        /*
         * 폼을 그냥 닫은 경우
         */
        if (response.canceled) {
            return;
        }

        if (response.selection === undefined) {
            return;
        }

        /*
         * 결과 카드 개수
         *
         * 예:
         * 1회 뽑기 → 결과 1개
         * 10회 뽑기 → 결과 10개
         */
        const resultCount = results.length;

        /*
         * 다시 뽑기 버튼
         *
         * 결과 카드 마지막 다음 인덱스
         */
        const retryIndex = resultCount;

        /*
         * 확인 버튼
         *
         * 다시 뽑기 다음 인덱스
         */
        const confirmIndex = resultCount + 1;

        /*
         * 다시 뽑기
         */
        if (response.selection === retryIndex) {

            tryGachaPull(
                player,
                resultCount,
                resultCount === 1
                    ? GACHA_COST_SINGLE
                    : GACHA_COST_TEN
            );

            return;
        }

        /*
         * 확인
         *
         * 메인 가챠 메뉴로 돌아감
         */
        if (response.selection === confirmIndex) {

            showGachaMenu(player);

            return;
        }

    }).catch((error) => {

        console.warn(
            `[Gacha] 결과 UI 처리 오류: ${error}`
        );

    });
}
