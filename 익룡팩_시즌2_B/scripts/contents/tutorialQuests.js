// Tutorial-only definitions stay outside the random daily quest pool.
export const TUTORIAL_DAILY_QUESTS = Object.freeze([
    { id: "tutorial_log", category: "tutorial_collect", collection: "log", star: 1, goal: 5, title: "나무 원목 5개 수집", description: "종류에 상관없이 원목 5개를 수집하세요." },
    { id: "tutorial_cobblestone", category: "tutorial_collect", items: ["minecraft:cobblestone"], star: 1, goal: 10, title: "조약돌 10개 수집", description: "조약돌 10개를 수집하세요." },
    { id: "tutorial_coal", category: "tutorial_collect", items: ["minecraft:coal"], star: 1, goal: 15, title: "석탄 15개 수집", description: "석탄 15개를 수집하세요. 목탄은 포함되지 않습니다." },
    { id: "tutorial_iron", category: "tutorial_collect", items: ["minecraft:raw_iron", "minecraft:iron_ingot"], star: 1, goal: 3, title: "철 3개 수집", description: "철 원석 또는 철 주괴를 합해 3개 수집하세요." },
    { id: "tutorial_food", category: "tutorial_eat", star: 1, goal: 1, title: "아무 음식 1회 섭취", description: "음식을 한 번 끝까지 먹으세요." },
].map(quest => Object.freeze(quest)));

export function createTutorialDailyQuests(previous = [], completedBeforeMigration = false) {
    return TUTORIAL_DAILY_QUESTS.map((quest, index) => ({
        id: quest.id,
        progress: completedBeforeMigration && previous[index]?.claimed ? quest.goal : 0,
        claimed: completedBeforeMigration && previous[index]?.claimed === true,
        // Keep today's previously received slot rewards when switching from random quests.
        rewardClaimed: previous[index]?.claimed === true || previous[index]?.rewardClaimed === true,
    }));
}

// Read each native inventory slot once for all four collection objectives.
export function getTutorialCollectionCounts(container) {
    const counts = new Map();
    let logs = 0;
    const size = container.size;
    for (let slot = 0; slot < size; slot++) {
        const item = container.getItem(slot);
        if (!item) continue;
        counts.set(item.typeId, (counts.get(item.typeId) ?? 0) + item.amount);
        if (item.typeId.startsWith("minecraft:") && (item.typeId.endsWith("_log") || item.typeId.endsWith("_stem"))) logs += item.amount;
    }
    counts.set("log", logs);
    return counts;
}

export function countTutorialCollection(quest, counts) {
    const total = quest.collection === "log" ? counts.get("log") ?? 0
        : quest.items.reduce((sum, id) => sum + (counts.get(id) ?? 0), 0);
    return Math.min(quest.goal, total);
}
