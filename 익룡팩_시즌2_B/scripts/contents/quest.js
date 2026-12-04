import { getActiveMainQuest, getMainObjectiveProgress, completeMainQuest } from "./mainQuest.js";
import { recordTutorialDailyProgress, isTutorialActive, TUTORIAL_TAGS } from "./tutorial.js";
import { TUTORIAL_DAILY_QUESTS, createTutorialDailyQuests, countTutorialCollection, getTutorialCollectionCounts } from "./tutorialQuests.js";
import { world , system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { showMainMenu } from "./clover.js";

// Form text is a snapshot calculated when the daily quest list opens.
function formatDailyQuestResetCountdown(now = Date.now()) {
    const day = 24 * 60 * 60 * 1000;
    const koreaTime = now + 9 * 60 * 60 * 1000;
    const elapsed = ((koreaTime % day) + day) % day;
    const remaining = Math.ceil((day - elapsed) / 1000);
    const pad = value => String(value).padStart(2, "0");
    return [Math.floor(remaining / 3600), Math.floor(remaining / 60) % 60, remaining % 60].map(pad).join(" : ");
}

function canClaimDailyQuest(saved) {
    const quest = getQuest(saved.id);
    return !saved.claimed && quest && saved.progress >= quest.goal;
}

// Individual and bulk claims use the latest saved list and the same synchronous transaction.
function claimDailyQuestRewards(player, expectedDaily, ids, options) {
    return claimQuestRewards(player, expectedDaily, ids, options);
}

function claimQuestRewards(player, expected, ids, { showReceipt = false, weekly = false } = {}) {
    const current = weekly ? getWeeklyQuests(player) : checkDailyReset(player);
    const questFor = weekly ? id => WEEKLY_BY_ID.get(id) : getQuest;
    const storageKey = weekly ? "WeeklyQuest" : "DailyQuest";
    const label = weekly ? "주간 퀘스트" : "일일 퀘스트";
    if (current.date !== expected.date || current.quests.map(q => q.id).join("|") !== expected.quests.map(q => q.id).join("|")) {
        player.sendMessage("§e" + label + "가 변경되었습니다. 목록에서 다시 확인해 주세요.");
        return 0;
    }
    const selected = new Set(ids);
    const ready = current.quests.filter(saved => selected.has(saved.id) && !saved.claimed && saved.progress >= (questFor(saved.id)?.goal ?? Infinity));
    if (!ready.length) {
        player.sendMessage("§e지금 받을 수 있는 " + label + " 보상이 없습니다.");
        return 0;
    }
    const totals = { Money: 0, Gem: 0, TierExp: 0, joblevelticket: 0 };
    const paidQuests = [];
    for (const saved of ready) {
        if (saved.rewardClaimed) continue;
        const quest = questFor(saved.id);
        const reward = weekly ? getWeeklyReward(quest.star) : STAR_REWARD[quest.star];
        totals.Money += reward.Money;
        totals.Gem += reward.Gem;
        totals.TierExp += reward.TierExp;
        if (!weekly) totals.joblevelticket += LEVEL_TICKET_AMOUNT;
        paidQuests.push(quest.title);
    }
    const claimedIds = new Set(ready.map(saved => saved.id));
    const updated = { ...current, quests: current.quests.map(saved => claimedIds.has(saved.id) ? { ...saved, claimed: true, rewardClaimed: true } : { ...saved }) };
    const originalStorage = player.getDynamicProperty(storageKey);
    const attempted = [];
    let storageAttempted = false;
    try {
        const changes = Object.entries(totals).filter(([, amount]) => amount > 0).map(([name, amount]) => {
            const objective = world.scoreboard.getObjective(name) ?? world.scoreboard.addObjective(name, name);
            const before = objective.getScore(player) ?? 0;
            const after = before + amount;
            if (!Number.isSafeInteger(after) || after > 2147483647) throw Error("보유 재화 한도를 초과합니다.");
            return { objective, before, after };
        });
        for (const change of changes) {
            attempted.push(change);
            change.objective.setScore(player, change.after);
        }
        storageAttempted = true;
        player.setDynamicProperty(storageKey, JSON.stringify(updated));
    } catch (error) {
        for (const change of attempted.reverse()) {
            try { change.objective.setScore(player, change.before); }
            catch (restoreError) { console.warn(`[${storageKey}] 보상 복원 실패: ${restoreError}`); }
        }
        if (storageAttempted) {
            try { player.setDynamicProperty(storageKey, originalStorage); }
            catch (restoreError) { console.warn(`[${storageKey}] 기록 복원 실패: ${restoreError}`); }
        }
        console.warn(`[${storageKey}] 보상 수령 실패: ${error}`);
        player.sendMessage("§c보상을 받지 못했습니다. 재화 보유량을 확인한 뒤 다시 시도해 주세요.");
        return 0;
    }
    // Completion tracking runs after committing payment and claim receipts.
    if (!weekly && updated.tutorial && updated.quests.length === 5) {
        try {
            recordTutorialDailyProgress(player, {
                completed: updated.quests.every(saved => saved.claimed || saved.progress >= (getQuest(saved.id)?.goal ?? Infinity)),
                claimed: updated.quests.every(saved => saved.claimed),
            });
        } catch (error) { console.warn(`[${storageKey}] 튜토리얼 완료 감지 실패: ${error}`); }
    }
    if (paidQuests.length && showReceipt) {
        const ticketSummary = weekly ? "" : ` · 직업 레벨 업 티켓 ${totals.joblevelticket}장`;
        player.sendMessage([
            `§a${label} ${paidQuests.length}개의 보상을 받았습니다!`,
            ...paidQuests.map(title => `§f• ${title}`),
            `§e합계 §f${totals.Money.toLocaleString()} 골드 · ${totals.Gem} 젬 · ${totals.TierExp.toLocaleString()} 모험 EXP${ticketSummary}`,
        ].join("\n"));
    } else {
        player.sendMessage(paidQuests.length ? "§a" + label + " 보상을 받았습니다!" : "§a퀘스트 완료를 기록했습니다. 오늘의 보상은 이미 수령했습니다.");
    }
    return ready.length;
}

const placedLogs = new Set();


// ====================
// 레벨업 티켓 (스코어보드)
// ====================

const LEVEL_TICKET_OBJECTIVE = "joblevelticket";
const LEVEL_TICKET_AMOUNT = 1; // 별 등급 상관없이 일퀘 1개당 1개 지급

const MONEY_OBJECTIVE = "Money";
const GEM_OBJECTIVE = "Gem";
const TIER_EXP_OBJECTIVE = "TierExp";

function addScoreboardValue(player, objectiveName, amount) {

    let objective = world.scoreboard.getObjective(objectiveName);

    if (!objective) {
        objective = world.scoreboard.addObjective(
            objectiveName,
            objectiveName
        );
    }

    objective.addScore(player, amount);
}

function addLevelTicket(player, amount) {
    addScoreboardValue(player, LEVEL_TICKET_OBJECTIVE, amount);
}

function addMoney(player, amount) {
    addScoreboardValue(player, MONEY_OBJECTIVE, amount);
}

function addGem(player, amount) {
    addScoreboardValue(player, GEM_OBJECTIVE, amount);
}

function addTierExp(player, amount) {
    addScoreboardValue(player, TIER_EXP_OBJECTIVE, amount);
}


// ====================
// 성급별 보상
// ====================

const STAR_REWARD = {

    1: {
        Money: 2000,
        Gem: 5,
        TierExp: 100
    },

    2: {
        Money: 3000,
        Gem: 10,
        TierExp: 200
    },

    3: {
        Money: 7000,
        Gem: 40,
        TierExp: 350
    }

};


// ====================
// 레벨별 등장 확률
// ====================

const LEVEL_RATE = {

    1: [90, 10, 0],

    2: [70, 25, 5],
    3: [70, 25, 5],

    4: [50, 30, 20],
    5: [50, 30, 20],

    6: [20, 45, 35],

    7: [10, 45, 45]

};


// ====================
// 퀘스트 카테고리
// ====================
const QUEST_CATEGORY = [
    "monster",
    "farm",
    "animal",
    "mining",
    "money",
    "eat",
    "wood"
];

// ====================
// 퀘스트 풀
// ====================

const REDSTONE_ORE_BLOCKS = [
    "minecraft:redstone_ore",
    "minecraft:lit_redstone_ore",
    "minecraft:deepslate_redstone_ore",
    "minecraft:lit_deepslate_redstone_ore",
];

const QUEST_POOL = [


    // ====================
    // 몬스터
    // ====================

    {
        id: "monster_1",
        category: "monster",
        star: 1,
        goal: 10,

        title: "몬스터 10마리 처치",
        description: "몬스터를 10마리 처치하세요."
    },

    {
        id: "monster_2",
        category: "monster",
        star: 2,
        goal: 25,

        title: "몬스터 25마리 처치",
        description: "몬스터를 25마리 처치하세요."
    },

    {
        id: "monster_3",
        category: "monster",
        star: 3,
        goal: 40,

        title: "몬스터 40마리 처치",
        description: "몬스터를 40마리 처치하세요."
    },

    // ====================
    // 농사 - 밀
    // ====================

    {
        id: "wheat_1",
        category: "farm",
        block: "minecraft:wheat",
        star: 1,
        goal: 20,

        title: "밀 20개 수확",
        description: "밀을 20개 수확하세요."
    },

    {
        id: "wheat_2",
        category: "farm",
        block: "minecraft:wheat",
        star: 2,
        goal: 40,

        title: "밀 40개 수확",
        description: "밀을 40개 수확하세요."
    },

    {
        id: "wheat_3",
        category: "farm",
        block: "minecraft:wheat",
        star: 3,
        goal: 64,

        title: "밀 64개 수확",
        description: "밀을 64개 수확하세요."
    },

    // ====================
    // 농사 - 당근
    // ====================

    {
        id: "carrot_1",
        category: "farm",
        block: "minecraft:carrots",
        star: 1,
        goal: 20,

        title: "당근 20개 수확",
        description: "당근을 20개 수확하세요."
    },

    {
        id: "carrot_2",
        category: "farm",
        block: "minecraft:carrots",
        star: 2,
        goal: 40,

        title: "당근 40개 수확",
        description: "당근을 40개 수확하세요."
    },

    {
        id: "carrot_3",
        category: "farm",
        block: "minecraft:carrots",
        star: 3,
        goal: 64,

        title: "당근 64개 수확",
        description: "당근을 64개 수확하세요."
    },

    // ====================
    // 농사 - 감자
    // ====================

    {
        id: "potato_1",
        category: "farm",
        block: "minecraft:potatoes",
        star: 1,
        goal: 20,

        title: "감자 20개 수확",
        description: "감자를 20개 수확하세요."
    },

    {
        id: "potato_2",
        category: "farm",
        block: "minecraft:potatoes",
        star: 2,
        goal: 40,

        title: "감자 40개 수확",
        description: "감자를 40개 수확하세요."
    },

    {
        id: "potato_3",
        category: "farm",
        block: "minecraft:potatoes",
        star: 3,
        goal: 64,

        title: "감자 64개 수확",
        description: "감자를 64개 수확하세요."
    },

    // ====================
    // 농사 - 비트
    // ====================

    {
        id: "beetroot_1",
        category: "farm",
        block: "minecraft:beetroot",
        star: 1,
        goal: 20,

        title: "비트 20개 수확",
        description: "비트를 20개 수확하세요."
    },

    {
        id: "beetroot_2",
        category: "farm",
        block: "minecraft:beetroot",
        star: 2,
        goal: 40,

        title: "비트 40개 수확",
        description: "비트를 40개 수확하세요."
    },

    {
        id: "beetroot_3",
        category: "farm",
        block: "minecraft:beetroot",
        star: 3,
        goal: 64,

        title: "비트 64개 수확",
        description: "비트를 64개 수확하세요."
    },


    // ====================
    // 동물 - 돼지
    // ====================

    {
        id: "pig_1",
        category: "animal",
        entity: "minecraft:pig",
        star: 1,
        goal: 5,

        title: "돼지 5마리 처치",
        description: "돼지를 5마리 처치하세요."
    },

    {
        id: "pig_2",
        category: "animal",
        entity: "minecraft:pig",
        star: 2,
        goal: 7,

        title: "돼지 7마리 처치",
        description: "돼지를 7마리 처치하세요."
    },

    {
        id: "pig_3",
        category: "animal",
        entity: "minecraft:pig",
        star: 3,
        goal: 10,

        title: "돼지 10마리 처치",
        description: "돼지를 10마리 처치하세요."
    },

    // ====================
    // 동물 - 양
    // ====================

    {
        id: "sheep_1",
        category: "animal",
        entity: "minecraft:sheep",
        star: 1,
        goal: 5,

        title: "양 5마리 처치",
        description: "양을 5마리 처치하세요."
    },

    {
        id: "sheep_2",
        category: "animal",
        entity: "minecraft:sheep",
        star: 2,
        goal: 7,

        title: "양 7마리 처치",
        description: "양을 7마리 처치하세요."
    },

    {
        id: "sheep_3",
        category: "animal",
        entity: "minecraft:sheep",
        star: 3,
        goal: 10,

        title: "양 10마리 처치",
        description: "양을 10마리 처치하세요."
    },

    // ====================
    // 동물 - 소
    // ====================

    {
        id: "cow_1",
        category: "animal",
        entity: "minecraft:cow",
        star: 1,
        goal: 5,

        title: "소 5마리 처치",
        description: "소를 5마리 처치하세요."
    },

    {
        id: "cow_2",
        category: "animal",
        entity: "minecraft:cow",
        star: 2,
        goal: 7,

        title: "소 7마리 처치",
        description: "소를 7마리 처치하세요."
    },

    {
        id: "cow_3",
        category: "animal",
        entity: "minecraft:cow",
        star: 3,
        goal: 10,

        title: "소 10마리 처치",
        description: "소를 10마리 처치하세요."
    },

    // ====================
    // 동물 - 닭
    // ====================

    {
        id: "chicken_1",
        category: "animal",
        entity: "minecraft:chicken",
        star: 1,
        goal: 5,

        title: "닭 5마리 처치",
        description: "닭을 5마리 처치하세요."
    },

    {
        id: "chicken_2",
        category: "animal",
        entity: "minecraft:chicken",
        star: 2,
        goal: 7,

        title: "닭 7마리 처치",
        description: "닭을 7마리 처치하세요."
    },

    {
        id: "chicken_3",
        category: "animal",
        entity: "minecraft:chicken",
        star: 3,
        goal: 10,

        title: "닭 10마리 처치",
        description: "닭을 10마리 처치하세요."
    },



    // ====================
    // 광질 - 석탄
    // ====================

    {
        id: "coal_1",
        category: "mining",
        blocks: [
            "minecraft:coal_ore",
            "minecraft:deepslate_coal_ore"
        ],
        star: 1,
        goal: 10,

        title: "석탄 10개 채굴",
        description: "석탄 광석을 10개 채굴하세요.\n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    {
        id: "coal_2",
        category: "mining",
        blocks: [
            "minecraft:coal_ore",
            "minecraft:deepslate_coal_ore"
        ],
        star: 2,
        goal: 20,

        title: "석탄 20개 채굴",
        description: "석탄 광석을 20개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    {
        id: "coal_3",
        category: "mining",
        blocks: [
            "minecraft:coal_ore",
            "minecraft:deepslate_coal_ore"
        ],
        star: 3,
        goal: 30,

        title: "석탄 30개 채굴",
        description: "석탄 광석을 30개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    // ====================
    // 광질 - 구리
    // ====================

    {
        id: "copper_1",
        category: "mining",
        blocks: [
            "minecraft:copper_ore",
            "minecraft:deepslate_copper_ore"
        ],
        star: 1,
        goal: 15,

        title: "구리 15개 채굴",
        description: "구리 광석을 15개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    {
        id: "copper_2",
        category: "mining",
        blocks: [
            "minecraft:copper_ore",
            "minecraft:deepslate_copper_ore"
        ],
        star: 2,
        goal: 25,

        title: "구리 25개 채굴",
        description: "구리 광석을 25개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    {
        id: "copper_3",
        category: "mining",
        blocks: [
            "minecraft:copper_ore",
            "minecraft:deepslate_copper_ore"
        ],
        star: 3,
        goal: 35,

        title: "구리 35개 채굴",
        description: "구리 광석을 35개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    // ====================
    // 광질 - 철
    // ====================

    {
        id: "iron_1",
        category: "mining",
        blocks: [
            "minecraft:iron_ore",
            "minecraft:deepslate_iron_ore"
        ],
        star: 1,
        goal: 5,

        title: "철 5개 채굴",
        description: "철 광석을 5개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    {
        id: "iron_2",
        category: "mining",
        blocks: [
            "minecraft:iron_ore",
            "minecraft:deepslate_iron_ore"
        ],
        star: 2,
        goal: 10,

        title: "철 10개 채굴",
        description: "철 광석을 10개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    {
        id: "iron_3",
        category: "mining",
        blocks: [
            "minecraft:iron_ore",
            "minecraft:deepslate_iron_ore"
        ],
        star: 3,
        goal: 20,

        title: "철 20개 채굴",
        description: "철 광석을 20개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    // ====================
    // 광질 - 청금석
    // ====================

    {
        id: "lapis_1",
        category: "mining",
        blocks: [
            "minecraft:lapis_ore",
            "minecraft:deepslate_lapis_ore"
        ],
        star: 1,
        goal: 5,

        title: "청금석 5개 채굴",
        description: "청금석 광석을 5개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    {
        id: "lapis_2",
        category: "mining",
        blocks: [
            "minecraft:lapis_ore",
            "minecraft:deepslate_lapis_ore"
        ],
        star: 2,
        goal: 15,

        title: "청금석 15개 채굴",
        description: "청금석 광석을 15개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    {
        id: "lapis_3",
        category: "mining",
        blocks: [
            "minecraft:lapis_ore",
            "minecraft:deepslate_lapis_ore"
        ],
        star: 3,
        goal: 32,

        title: "청금석 32개 채굴",
        description: "청금석 광석을 32개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    // ====================
    // 광질 - 레드스톤
    // ====================

    {
        id: "redstone_1",
        category: "mining",
        blocks: REDSTONE_ORE_BLOCKS,
        star: 1,
        goal: 10,

        title: "레드스톤 10개 채굴",
        description: "레드스톤 광석을 10개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    {
        id: "redstone_2",
        category: "mining",
        blocks: REDSTONE_ORE_BLOCKS,
        star: 2,
        goal: 15,

        title: "레드스톤 15개 채굴",
        description: "레드스톤 광석을 15개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    {
        id: "redstone_3",
        category: "mining",
        blocks: REDSTONE_ORE_BLOCKS,
        star: 3,
        goal: 20,

        title: "레드스톤 20개 채굴",
        description: "레드스톤 광석을 20개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    // ====================
    // 광질 - 금
    // ====================

    {
        id: "gold_1",
        category: "mining",
        blocks: [
            "minecraft:gold_ore",
            "minecraft:deepslate_gold_ore"
        ],
        star: 1,
        goal: 5,

        title: "금 5개 채굴",
        description: "금 광석을 5개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    {
        id: "gold_2",
        category: "mining",
        blocks: [
            "minecraft:gold_ore",
            "minecraft:deepslate_gold_ore"
        ],
        star: 2,
        goal: 7,

        title: "금 7개 채굴",
        description: "금 광석을 7개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    {
        id: "gold_3",
        category: "mining",
        blocks: [
            "minecraft:gold_ore",
            "minecraft:deepslate_gold_ore"
        ],
        star: 3,
        goal: 10,

        title: "금 10개 채굴",
        description: "금 광석을 10개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다.§f"
    },

    // ====================
    // 광질 - 다이아몬드
    // ====================

    {
        id: "diamond_3",
        category: "mining",
        blocks: [
            "minecraft:diamond_ore",
            "minecraft:deepslate_diamond_ore"
        ],
        star: 3,
        goal: 5,

        title: "다이아몬드 5개 채굴",
        description: "다이아몬드 광석을 5개 채굴하세요. \n §c※섬세한 손길은 카운트되지 않습니다. §f"
    },



    // ====================
    // 골드 벌기
    // ※ 송금 / 유저상점 판매 / 출석 보상으로 인한 소득은 카운트하지 않음
    //   -> 해당 소득을 지급하는 코드에서는 addQuestProgress("money", ...)를 호출하지 않을 것
    // ====================

    {
        id: "money_1",
        category: "money",
        star: 1,
        goal: 1000,

        title: "골드 1000 벌기",
        description: "골드를 1000 버세요. \n §c※ 송금 · 유저상점 판매 · 출석 보상으로\n 얻은 골드는 카운트되지 않습니다.§f"
    },

    {
        id: "money_2",
        category: "money",
        star: 2,
        goal: 3000,

        title: "골드 3000 벌기",
        description: "골드를 3000 버세요. \n §c※ 송금 · 유저상점 판매 · 출석 보상으로\n 얻은 골드는 카운트되지 않습니다.§f"
    },

    {
        id: "money_3",
        category: "money",
        star: 3,
        goal: 8000,

        title: "골드 8000 벌기",
        description: "골드를 8000 버세요. \n §c※ 송금 · 유저상점 판매 · 출석 보상으로\n 얻은 골드는 카운트되지 않습니다.§f"
    },

    

    // ====================
    // 나무 베기
    // ====================
            {
            id: "log_1",
            category: "wood",
            goal: 64,
            star: 1,

            title: "나무 64개 베기",
            description: "원목을 64개 채집하세요."
        },
        {
            id: "log_2",
            category: "wood",
            goal: 128,
            star: 2,

            title: "나무 128개 베기",
            description: "원목을 128개 채집하세요."
        },
        {
            id: "log_3",
            category: "wood",
            goal: 200,
            star: 3,

            title: "나무 200개 베기",
            description: "원목을 200개 채집하세요."
        },


    // ====================
    // 음식
    // ====================

    {
        id: "eat_1",
        category: "eat",
        star: 1,
        goal: 3,

        title: "음식 3개 섭취",
        description: "음식을 3개 섭취하세요."
    },

    {
        id: "eat_2",
        category: "eat",
        star: 2,
        goal: 13,

        title: "음식 13개 섭취",
        description: "음식을 13개 섭취하세요."
    },

    {
        id: "eat_3",
        category: "eat",
        star: 3,
        goal: 20,

        title: "음식 20개 섭취",
        description: "음식을 20개 섭취하세요."
    },
];

// [성능 최적화] id -> quest 조회를 위한 인덱스.
// getQuest()가 진행도 갱신(addQuestProgress)마다 호출되기 때문에,
// QUEST_POOL.find()로 매번 선형 탐색하는 대신 Map으로 O(1) 조회.
const QUEST_BY_ID = new Map(
    [...QUEST_POOL, ...TUTORIAL_DAILY_QUESTS].map(quest => [quest.id, quest])
);





const WEEKLY_GOALS = {
    coal: [20, 40, 60], copper: [30, 50, 70], iron: [15, 30, 60], lapis: [5, 14, 30],
    redstone: [15, 23, 30], gold: [15, 21, 30], diamond: [null, null, 25],
    monster: [18, 44, 70], log: [80, 160, 250], eat: [5, 23, 35],
};
for (const crop of ["wheat", "carrot", "potato", "beetroot"]) WEEKLY_GOALS[crop] = [25, 50, 80];
for (const animal of ["pig", "sheep", "cow", "chicken"]) WEEKLY_GOALS[animal] = [20, 28, 40];
const WEEKLY_BY_ID = new Map();
const WEEKLY_POOLS = new Map();
const WEEKLY_CATEGORIES = QUEST_CATEGORY.filter(category => category !== "money");
for (const daily of QUEST_POOL) {
    const goal = WEEKLY_GOALS[daily.id.slice(0, -2)]?.[daily.star - 1];
    if (!goal) continue;
    const updateGoal = value => value.replace(/\d+(?=(?:개|마리))/, String(goal));
    const quest = { ...daily, goal, title: updateGoal(daily.title), description: updateGoal(daily.description) };
    WEEKLY_BY_ID.set(quest.id, quest);
    const key = quest.category + ":" + quest.star;
    if (!WEEKLY_POOLS.has(key)) WEEKLY_POOLS.set(key, []);
    WEEKLY_POOLS.get(key).push(quest);
}

const WEEK_MS = 7 * 86400000;
function getWeeklyStart(now = new Date().getTime()) {
    const korea = new Date(now + 9 * 3600000);
    const daysSinceMonday = (korea.getUTCDay() + 6) % 7;
    return Date.UTC(korea.getUTCFullYear(), korea.getUTCMonth(), korea.getUTCDate() - daysSinceMonday) - 9 * 3600000;
}

function getWeeklyReward(star) {
    const daily = STAR_REWARD[star];
    return { Money: daily.Money * 2, Gem: daily.Gem * 2, TierExp: 1000 };
}

function getWeeklyQuests(player, date = getWeeklyStart()) {
    const raw = player.getDynamicProperty("WeeklyQuest");
    if (typeof raw === "string") {
        try {
            const current = JSON.parse(raw);
            if (current?.date === date && Array.isArray(current.quests) && current.quests.length === 5 &&
                current.quests.every(saved => saved && WEEKLY_BY_ID.has(saved.id) && Number.isFinite(saved.progress))) return current;
        } catch { /* Regenerate invalid saved data. */ }
    }
    const stars = getSharedTierStars(getPlayerLevel(player), date, "WeeklyQuestTierStars");
    const categories = shuffle([...WEEKLY_CATEGORIES]);
    const quests = stars.map((star, index) => {
        const pool = WEEKLY_POOLS.get(categories[index] + ":" + star);
        return { id: pool[Math.floor(Math.random() * pool.length)].id, progress: 0, claimed: false };
    });
    const weekly = { date, quests };
    player.setDynamicProperty("WeeklyQuest", JSON.stringify(weekly));
    return weekly;
}

function getWeeklyQuestBookData(player) {
    const now = new Date().getTime();
    const weekly = getWeeklyQuests(player, getWeeklyStart(now));
    const weeklyEntries = weekly.quests.map(saved => {
        const quest = WEEKLY_BY_ID.get(saved.id);
        const reward = getWeeklyReward(quest.star);
        const canClaim = !saved.claimed && saved.progress >= quest.goal;
        return {
            id: quest.id, title: quest.title, description: "§f" + quest.description,
            value: saved.progress, maximum: quest.goal,
            progress: "진행률 " + saved.progress + " / " + quest.goal,
            reward: reward.Money.toLocaleString() + " 골드 · " + reward.Gem + " 젬\n" +
                reward.TierExp.toLocaleString() + " EXP",
            claimLabel: saved.claimed ? "수령 완료" : canClaim ? "보상 받기" : "진행 중",
            canClaim, icon: getQuestIconPath(quest, saved),
        };
    });
    const seconds = Math.ceil((weekly.date + WEEK_MS - now) / 1000);
    const remaining = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
        .map(value => String(value).padStart(2, "0")).join(" : ");
    return {
        weekly, weeklyEntries, hasWeeklyRewards: weeklyEntries.some(entry => entry.canClaim),
        weeklyResetText: "매주 월요일 00:00 초기화 (한국 시간)\n다음 초기화 까지 : " + remaining,
    };
}

export function getQuestBookSnapshot(player) {
    const daily = checkDailyReset(player);
    updateTutorialCollectionProgress(player, daily);
    const dailyEntries = daily.quests.map(saved => {
        const quest = getQuest(saved.id), reward = STAR_REWARD[quest.star];
        return {
            id: saved.id, title: quest.title,
            description: "§f" + quest.description,
            value: saved.progress, maximum: quest.goal,
            progress: `진행률 ${saved.progress} / ${quest.goal}`,
            reward: `${reward.Money.toLocaleString()} 골드 · ${reward.Gem} 젬\n${reward.TierExp} EXP · 직업 레벨 업 티켓 ${LEVEL_TICKET_AMOUNT}장`,
            claimLabel: saved.claimed ? "수령 완료" : saved.progress >= quest.goal ? (saved.rewardClaimed ? "완료" : "보상 받기") : "진행 중",
            canClaim: !saved.claimed && saved.progress >= quest.goal,
            icon: getQuestIconPath(quest, saved),
        };
    });
    const mainEntries = [0, 1].map(track => {
        const quest = getActiveMainQuest(player, track);
        if (!quest) return { title: (track === 0 ? "야생" : "직업") + " 메인 퀘스트 완료", description: "§f모든 메인 퀘스트를 완료했습니다 !", value: 1, maximum: 1, progress: "진행률 1 / 1", reward: "", claimLabel: "완료됨", canClaim: false };
        const values = quest.objectives.map(objective => getMainObjectiveProgress(player, objective));
        const finished = quest.objectives.filter((objective, index) => values[index] >= objective.goal).length;
        return {
            id: quest.id, title: quest.id + ". " + quest.title,
            description: quest.objectives.map((objective, index) => `${values[index] >= objective.goal ? "§a✔" : "§f-"} ${objective.text} (${values[index]}/${objective.goal})`).join("\n"),
            value: finished, maximum: quest.objectives.length,
            progress: `완료 목표 ${finished} / ${quest.objectives.length}`,
            reward: quest.gold === null ? "보상: 미정" : `보상: ${quest.gold.toLocaleString()} 골드`,
            claimLabel: finished === quest.objectives.length ? (quest.gold ? "보상 받기" : "완료") : "진행 중",
            canClaim: finished === quest.objectives.length,
            icon: finished === quest.objectives.length && quest.gold
                ? "textures/formicon/quest_gift_closed.png"
                : "",
        };
    });
    return {
        daily, dailyEntries, mainEntries,
        ...getWeeklyQuestBookData(player),
        resetText: `매일 00:00 초기화 (한국 시간)\n다음 초기화 까지 : ${formatDailyQuestResetCountdown()}`,
        hasDailyRewards: daily.quests.some(saved => canClaimDailyQuest(saved) && !saved.rewardClaimed),
    };
}

export function handleQuestBookAction(player, action) {
    if (action.type === "daily") return claimDailyQuestRewards(player, action.daily, [action.id]);
    if (action.type === "all") return claimDailyQuestRewards(player, action.daily, action.daily.quests.map(saved => saved.id), { showReceipt: true });
    if (action.type === "weekly" || action.type === "weekly_all") {
        const ids = action.type === "weekly_all" ? action.weekly.quests.map(saved => saved.id) : [action.id];
        return claimQuestRewards(player, action.weekly, ids, { weekly: true, showReceipt: true });
    }
    if (action.type === "main") {
        const result = completeMainQuest(player, action.track, action.id);
        if (player.isValid) player.sendMessage(result.message);
        return result;
    }
}

export async function showQuestMenu(player) {
    return showMainMenu(player, { page: "quest" });
}

    async function showQuestDetail(
        player,
        daily,
        saveQuest,
        quest
    ) {

    const reward = STAR_REWARD[quest.star];

    const percent = Math.floor(
        saveQuest.progress / quest.goal * 100
    );

    const form = new ActionFormData()
        .title(quest.title)
        .body(
` 
  §f설명
  ${quest.description}

  진행률
  ${saveQuest.progress}/${quest.goal} §7(${percent}%%)

  보상
  +${reward.Money}
  +${reward.Gem}
  +${reward.TierExp} 티어 경험치
   ×${LEVEL_TICKET_AMOUNT}
 `
        );

    if (saveQuest.claimed) {

        form.button("이미 수령했습니다.");

    } else if (saveQuest.progress >= quest.goal) {

        form.button("보상 받기");

    } else {

        form.button("보상 받기 \n§7(아직 완료되지 않았습니다.)");

    }

    form.button("⬅ 뒤로");

    const result = await form.show(player);

    if (result.canceled)
        return;

    switch (result.selection) {

        case 0:
            claimDailyQuestRewards(player, daily, [saveQuest.id]);
            showDailyQuestMenu(player);
            break;

        case 1:

            showDailyQuestMenu(player);

            break;

        case 2:
                player.sendMessage("§c퀘스트를 완료하세요.");

        break;

    }

}

async function showDailyQuestMenu(player) {
    const daily = checkDailyReset(player);
    const form = new ActionFormData().title("일일 퀘스트")
        .body(`§7퀘스트 초기화: 매일 자정 00:00 (한국 시간)\n§f다음 초기화 까지 : ${formatDailyQuestResetCountdown()}\n`);
    for (const saved of daily.quests) {
        const quest = getQuest(saved.id);
        form.button(quest.title, getQuestIconPath(quest, saved));
    }
    const hasRewards = daily.quests.some(saved => canClaimDailyQuest(saved) && !saved.rewardClaimed);
    const collectAllIndex = hasRewards ? daily.quests.length : -1;
    if (hasRewards) form.button("§a모두 받기");
    const backIndex = daily.quests.length + (hasRewards ? 1 : 0);
    form.button("⬅ 뒤로");
    const result = await form.show(player);
    if (result.canceled) return;
    if (result.selection === backIndex) { showQuestMenu(player); return; }
    if (result.selection === collectAllIndex) {
        claimDailyQuestRewards(player, daily, daily.quests.map(saved => saved.id), { showReceipt: true });
        showDailyQuestMenu(player);
        return;
    }
    const saved = daily.quests[result.selection];
    if (!saved) return;
    showQuestDetail(player, daily, saved, getQuest(saved.id));
}

function getPlayerLevel(player) {

    const objective = world.scoreboard.getObjective("Level");

    if (!objective)
        return 1;

    const score = objective.getScore(player);

    if (score === undefined)
        return 1;

    return Math.max(1, Math.min(Math.floor(score), 7));
}




function getRandomStar(level) {

    const rate = LEVEL_RATE[level];

    const random = Math.random() * 100;

    if (random < rate[0])
        return 1;

    if (random < rate[0] + rate[1])
        return 2;

    return 3;

}




// 날짜와 티어별 별 등급은 서버에 저장해 재접속/재시작 후에도 공유한다.
function getDailyTierStars(level) {
    return getSharedTierStars(level, getQuestDate(), "DailyQuestTierStars");
}

function getSharedTierStars(level, date, property) {
    const saved = world.getDynamicProperty(property);
    let data;
    try {
        data = typeof saved === "string" ? JSON.parse(saved) : null;
    } catch {
        data = null;
    }
    if (!data || data.date !== date || !data.tiers || typeof data.tiers !== "object") {
        data = { date, tiers: {} };
    }

    const stars = data.tiers[level];
    if (Array.isArray(stars) && stars.length === 5 &&
        stars.every(star => Number.isInteger(star) && star >= 1 && star <= 3)) {
        return stars;
    }

    data.tiers[level] = generateStars(level);
    world.setDynamicProperty(property, JSON.stringify(data));
    return data.tiers[level];
}

function getRandomQuest(category, star) {
    const pool = QUEST_POOL.filter(
        quest => quest.category === category && quest.star === star
    );
    if (pool.length === 0) return null;
    return pool[Math.floor(Math.random() * pool.length)];
}

function generateDailyQuest(player) {
    if (isTutorialActive(player)) return createTutorialDailyQuests();
    const level = getPlayerLevel(player);
    const stars = getDailyTierStars(level);
    const categories = shuffle([...QUEST_CATEGORY]);

    return stars.map((star, index) => {
        const quest = getRandomQuest(categories[index], star);
        if (!quest) {
            throw new Error(`Missing daily quest: ${categories[index]}, star ${star}`);
        }
        return {
            id: quest.id,
            progress: 0,
            claimed: false
        };
    });
}

function generateStars(level) {

    const stars = [];

    for (let i = 0; i < 5; i++) {
        stars.push(getRandomStar(level));
    }

    return stars;

}


function shuffle(array) {

    for (let i = array.length - 1; i > 0; i--) {

        const j = Math.floor(Math.random() * (i + 1));

        [array[i], array[j]] = [array[j], array[i]];

    }

    return array;

}



function saveDailyQuest(player, data) {

    player.setDynamicProperty(
        "DailyQuest",
        JSON.stringify(data)
    );

    const quests = data.quests ?? [];
    if (quests.length === 5 && data.tutorial) {
        recordTutorialDailyProgress(player, {
            completed: quests.every(saved => saved.claimed || saved.progress >= (getQuest(saved.id)?.goal ?? Infinity)),
            claimed: quests.every(saved => saved.claimed),
        });
    }

}


function getDailyQuest(player) {

    const data = player.getDynamicProperty("DailyQuest");

    if (!data)
        return null;

    return JSON.parse(data);

}


function getQuestDate() {

    const now = new Date();

    now.setHours(now.getHours() + 9);

    return Number(
        now.toISOString()
            .slice(0, 10)
            .replace(/-/g, "")
    );

}


    function checkDailyReset(player) {

        const today = getQuestDate();

        let data = getDailyQuest(player);

        if (data && data.date === today) {
            if (isTutorialActive(player) && !data.tutorial) {
                data = { date: today, tutorial: true, quests: createTutorialDailyQuests(data.quests, player.hasTag(TUTORIAL_TAGS.dailyClaimed)) };
                saveDailyQuest(player, data);
                player.sendMessage("§a일일 퀘스트가 튜토리얼 전용 1성 퀘스트로 변경되었습니다.");
            }
            return data;
        }

        data = {

            date: today,

            tutorial: isTutorialActive(player),

            quests: generateDailyQuest(player)

        };

        saveDailyQuest(player, data);

        player.sendMessage(
            "§6[퀘스트] §a일일 퀘스트가 초기화되었습니다! §7새로운 퀘스트를 확인해보세요."
        );

        return data;

    }


function getQuest(id) {

    return QUEST_BY_ID.get(id);

}

function getStarText(star) {

    switch (star) {

        case 1: return "★☆☆";
        case 2: return "★★☆";
        case 3: return "★★★";

    }

}

function getQuestIcon(progress, goal, claimed) {

    if (claimed)
        return "📦";

    if (progress >= goal)
        return "🎁";

    return null;

}



function getQuestIconPath(quest, saveQuest) {
    if (saveQuest.claimed || saveQuest.rewardClaimed)
        return "textures/formicon/quest_gift_open.png";

    if (saveQuest.progress >= quest.goal)
        return "textures/formicon/quest_gift_closed.png";

    return `textures/formicon/quest_stars_${quest.star}.png`;
}



function matchesQuestEvent(quest, category, extra) {
    if (quest?.category !== category) return false;
    switch (category) {
        case "animal": return quest.entity === extra.entity;
        case "farm": return quest.block === extra.block;
        case "mining": return quest.blocks.includes(extra.block);
        case "wood": return extra.block?.endsWith("_log") ||
            extra.block === "minecraft:crimson_stem" || extra.block === "minecraft:warped_stem";
        default: return true;
    }
}

export function addQuestProgress(player, category, value = 1, extra = {}) {
    if (!Number.isFinite(value) || value <= 0) return;
    const daily = checkDailyReset(player);
    if (advanceQuests(player, daily, getQuest, category, value, extra, "일일 퀘스트")) saveDailyQuest(player, daily);
    if (!WEEKLY_CATEGORIES.includes(category)) return;
    const weekly = getWeeklyQuests(player);
    if (advanceQuests(player, weekly, id => WEEKLY_BY_ID.get(id), category, value, extra, "주간 퀘스트")) {
        player.setDynamicProperty("WeeklyQuest", JSON.stringify(weekly));
    }
}

function advanceQuests(player, data, questFor, category, value, extra, label) {
    let changed = false;
    for (const saved of data.quests) {
        const quest = questFor(saved.id);
        if (saved.claimed || !matchesQuestEvent(quest, category, extra) || saved.progress >= quest.goal) continue;
        saved.progress = Math.min(saved.progress + value, quest.goal);
        changed = true;
        if (saved.progress === quest.goal) {
            player.sendMessage("§e[" + label + "] §a" + quest.title + " 완료!\n§7퀘스트 탭에서 보상을 받을 수 있습니다.");
        }
    }
    return changed;
}
        function hasSilkTouch(item) {

        if (!item)
            return false;

        const enchantable = item.getComponent("minecraft:enchantable");

        if (!enchantable)
            return false;

        return enchantable.hasEnchantment("silk_touch");

    }


            // ====================
            // 퀘스트 프로그레스
            // ====================

        const MONSTER_TYPES = new Set([
            "minecraft:zombie",
            "minecraft:skeleton",
            "minecraft:creeper",
            "minecraft:spider",
            "minecraft:cave_spider",
            "minecraft:enderman",
            "minecraft:witch",
            "minecraft:husk",
            "minecraft:stray",
            "minecraft:drowned",
            "minecraft:slime",
            "minecraft:magma_cube",
            "minecraft:phantom",
            "minecraft:warden",
            "minecraft:blaze",
            "minecraft:ghast",
            "minecraft:piglin",
            "minecraft:piglin_brute",
            "minecraft:zombified_piglin",
            "minecraft:wither_skeleton",
            "minecraft:hoglin",
            "minecraft:zoglin",
            "minecraft:silverfish",
            "minecraft:endermite"
        ]);

        function isMonster(typeId) {
            return MONSTER_TYPES.has(typeId);
        }


        world.afterEvents.entityDie.subscribe(event => {

        const player = event.damageSource?.damagingEntity;

        if (!player || player.typeId !== "minecraft:player")
            return;

        const dead = event.deadEntity;

        // 몬스터 퀘스트
        if (isMonster(dead.typeId)) {
            addQuestProgress(player, "monster");
        }

        // 동물 퀘스트
        addQuestProgress(player, "animal", 1, {
            entity: dead.typeId
        });

    });




        const ALL_QUEST_DEFS = [...QUEST_POOL, ...WEEKLY_BY_ID.values()];
        const QUEST_MINING_BLOCKS = new Set(
            ALL_QUEST_DEFS.filter(q => q.category === "mining" && Array.isArray(q.blocks)).flatMap(q => q.blocks)
        );
        const QUEST_FARM_BLOCKS = new Set(
            ALL_QUEST_DEFS.filter(q => q.category === "farm" && typeof q.block === "string").map(q => q.block)
        );

        world.afterEvents.playerBreakBlock.subscribe(event => {
            const player = event.player;
            const block = event.brokenBlockPermutation.type.id;

            const isWoodBlock = block.endsWith("_log") || block === "minecraft:crimson_stem" || block === "minecraft:warped_stem";
            const isMiningBlock = QUEST_MINING_BLOCKS.has(block);
            const isFarmBlock = QUEST_FARM_BLOCKS.has(block);

            if (!isWoodBlock && !isMiningBlock && !isFarmBlock) return;

            if (isWoodBlock) {
                const key = `${event.block.dimension.id}:${event.block.location.x}:${event.block.location.y}:${event.block.location.z}`;
                const placed = placedLogs.has(key);
                if (placed) {
                    placedLogs.delete(key);
                } else {
                    addQuestProgress(player, "wood", 1, { block });
                }
            }

            if (isMiningBlock && !hasSilkTouch(event.itemStackBeforeBreak)) {
                addQuestProgress(player, "mining", 1, { block });
            }

            if (isFarmBlock) {
                addQuestProgress(player, "farm", 1, { block });
            }
        });



        // "이동" 카테고리 삭제로 인해 거리 추적 인터벌은 더 이상 사용하지 않음
        // (골드 획득량은 addQuestProgress(player, "money", amount)를 각 지급처에서 직접 호출해서 갱신)


// [성능 최적화] itemCompleteUse(모든 음식/음료 섭취)마다 호출되는 함수.
// 기존에는 매 호출마다 40개짜리 배열을 새로 만들고 .includes()로 선형 탐색했음.
// 모듈 로드 시 한 번만 Set을 만들어 O(1) 조회로 변경 (목록은 동일).
const FOOD_TYPES = new Set([
    // Also recognize the cooked dishes supported by Chef.js.
    "farmersdelight:apple_cider",
    "farmersdelight:hot_cocoa",
    "farmersdelight:melon_juice",
    "farmersdelight:pasta_with_meatballs",
    "farmersdelight:pasta_with_mutton_chop",
    "farmersdelight:squid_ink_pasta",
    "farmersdelight:vegetable_noodles",
    "farmersdelight:baked_cod_stew",
    "farmersdelight:beef_stew",
    "farmersdelight:bone_broth",
    "farmersdelight:chicken_soup",
    "farmersdelight:fish_stew",
    "farmersdelight:onion_soup",
    "farmersdelight:pumpkin_soup",
    "farmersdelight:noodle_soup",
    "farmersdelight:vegetable_soup",
    "farmersdelight:cod_roll",
    "farmersdelight:salmon_roll",
    "farmersdelight:rice_roll_medley_item",
    "farmersdelight:bacon_sandwich",
    "farmersdelight:chicken_sandwich",
    "farmersdelight:egg_sandwich",
    "farmersdelight:hamburger",
    "farmersdelight:mutton_wrap",
    "farmersdelight:fruit_salad",
    "farmersdelight:mixed_salad",
    "farmersdelight:nether_salad",
    "farmersdelight:cooked_rice",
    "farmersdelight:fried_rice",
    "farmersdelight:mushroom_rice",
    "farmersdelight:apple_pie",
    "farmersdelight:chocolate_pie",
    "farmersdelight:cake_slice",
    "farmersdelight:glow_berry_custard",
    "farmersdelight:honey_cookie",
    "farmersdelight:melon_popsicle",
    "farmersdelight:sweet_berry_cookie",
    "farmersdelight:bacon_and_eggs",
    "farmersdelight:barbecue_stick",
    "farmersdelight:cabbage_rolls",
    "farmersdelight:dumplings",
    "farmersdelight:ratatouille",
    "farmersdelight:roasted_mutton_chops",
    "farmersdelight:steak_and_potatoes",
    "farmersdelight:stuffed_potato",
    "farmersdelight:honey_glazed_ham_item",
    "farmersdelight:roast_chicken_item",
    "farmersdelight:stuffed_pumpkin_item",
    "farmersdelight:sweet_berry_cheesecake_slice",
    "farmersdelight:kelp_roll_slice",
    "farmersdelight:salmon_slice",
    "pa:golden_beetroot",
    "pa:golden_carrot",
    "pa:golden_potato",
    "pa:rainbow_beetroot",
    "pa:rainbow_carrot",
    "pa:rainbow_potato",
    "minecraft:apple",
    "minecraft:baked_potato",
    "minecraft:beef",
    "minecraft:beetroot",
    "minecraft:beetroot_soup",
    "minecraft:bread",
    "minecraft:carrot",
    "minecraft:chicken",
    "minecraft:chorus_fruit",
    "minecraft:cooked_beef",
    "minecraft:cooked_chicken",
    "minecraft:cooked_cod",
    "minecraft:cooked_mutton",
    "minecraft:cooked_porkchop",
    "minecraft:cooked_rabbit",
    "minecraft:cooked_salmon",
    "minecraft:cod",
    "minecraft:cookie",
    "minecraft:dried_kelp",
    "minecraft:enchanted_golden_apple",
    "minecraft:golden_apple",
    "minecraft:golden_carrot",
    "minecraft:honey_bottle",
    "minecraft:melon_slice",
    "minecraft:mushroom_stew",
    "minecraft:mutton",
    "minecraft:poisonous_potato",
    "minecraft:porkchop",
    "minecraft:potato",
    "minecraft:pufferfish",
    "minecraft:pumpkin_pie",
    "minecraft:rabbit",
    "minecraft:rabbit_stew",
    "minecraft:rotten_flesh",
    "minecraft:salmon",
    "minecraft:spider_eye",
    "minecraft:suspicious_stew",
    "minecraft:sweet_berries",
    "minecraft:glow_berries",
    "minecraft:tropical_fish",
    "minecraft:milk_bucket"
]);

function isFood(typeId) {

    return FOOD_TYPES.has(typeId);

}


//---음식 섭취---
world.afterEvents.itemCompleteUse.subscribe(event => {

    const item = event.itemStack;

    if (!item)
        return;

    if (!isFood(item.typeId))
        return;

    if (item.typeId !== "minecraft:milk_bucket") {
        addQuestProgress(event.source, "tutorial_eat", 1, { item: item.typeId });
    }
    addQuestProgress(event.source, "eat", 1, {
        item: item.typeId
    });

});



//---나무 베기---
world.afterEvents.playerPlaceBlock.subscribe(event => {

    const block = event.block;

    if (!block.typeId.endsWith("_log") &&
        block.typeId !== "minecraft:crimson_stem" &&
        block.typeId !== "minecraft:warped_stem")
        return;

    placedLogs.add(
        `${block.dimension.id}:${block.location.x}:${block.location.y}:${block.location.z}`
    );

});


export function resetDailyQuest(player) {

    const data = {

        date: getQuestDate(),

        tutorial: isTutorialActive(player),

            quests: generateDailyQuest(player)

    };

    saveDailyQuest(player, data);

    player.sendMessage(
        "§6[퀘스트] §a일일 퀘스트가 초기화되었습니다! §7새로운 퀘스트를 확인해보세요."
    );

}


//---일퀘 초기화 명령어 (관리자용)---
world.beforeEvents.chatSend.subscribe((event) => {

    const player = event.sender;
    const message = event.message.trim();

    if (message !== "!일퀘초기화")
        return;

    event.cancel = true;

    if (!player.hasTag("OP")) {
        player.sendMessage("§c권한이 없습니다.");
        return;
    }

    let count = 0;

    for (const target of world.getPlayers()) {

        resetDailyQuest(target);

        count++;
    }

    player.sendMessage(
        `§a모든 플레이어(${count}명)의 일일 퀘스트를 초기화했습니다.`
    );

});
// Inventory possession, rather than ore block breaks, determines the collected item amounts.
export function updateTutorialCollectionProgress(player, daily) {
    if (!isTutorialActive(player)) return;
    daily ??= checkDailyReset(player);
    let changed = false;
    let inventoryCounts;
    for (const saved of daily.quests) {
        const quest = getQuest(saved.id);
        if (saved.claimed || quest?.category !== "tutorial_collect" || saved.progress >= quest.goal) continue;
        if (!inventoryCounts) {
            const container = player.getComponent("minecraft:inventory")?.container;
            if (!container) return;
            inventoryCounts = getTutorialCollectionCounts(container);
        }
        const progress = Math.max(saved.progress, countTutorialCollection(quest, inventoryCounts));
        if (progress === saved.progress) continue;
        const before = saved.progress;
        saved.progress = progress;
        changed = true;
        if (before < quest.goal && progress >= quest.goal) {
            player.sendMessage(`§e[퀘스트] §a${quest.title} 완료 !\n§7퀘스트 탭에서 보상을 받을 수 있습니다.`);
        }
    }
    if (changed) saveDailyQuest(player, daily);
    else recordTutorialDailyProgress(player, {
        completed: daily.quests.every(saved => saved.claimed || saved.progress >= (getQuest(saved.id)?.goal ?? Infinity)),
        claimed: daily.quests.every(saved => saved.claimed),
    });
}
system.runInterval(() => {
    for (const player of world.getPlayers()) {
        try { updateTutorialCollectionProgress(player); }
        catch (error) { console.warn(`[TutorialQuests] 수집 확인 실패: ${error}`); }
    }
}, 20);
