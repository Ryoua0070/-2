import { world, EntityComponentTypes, ItemStack } from "@minecraft/server";
import { showNpcDialog } from "../system/npcDialog.js";

const TICKET_OBJECTIVE = "job_unlock_ticket";
const activePlayers = new Set();

// 직업별 NPC 말투는 이곳에서 수정한다.
const JOB_DIALOGS = {
    farmer: {
        objective: "FarmerLv",
        request: "농사를 배우고 싶다면 §e직업 해금 티켓 §f을 나에게 제출해 줘.",
        source: "모험 티어를 올린 뒤에 모험가 협회에 가 봐. 네가 흘린 땀과 노력을 알아주는 보상을 줄 거야.",
        starterItems: [
            { id: "minecraft:iron_hoe", amount: 1 },
            { id: "minecraft:wheat_seeds", amount: 16 },
            { id: "minecraft:carrot", amount: 16 },
            { id: "minecraft:potato", amount: 16 },
        ],
    },
    miner: {
        objective: "MinerLv",
        request: "채광을 배우려면 §e직업 해금 티켓 §f을 내게 제출하게.",
        source: "모험 티어부터 올리고 모험가 협회에 가 보게. 자네의 노고를 증명해 줄 보상이 기다리고 있을 걸세.",
        starterItems: [
            { id: "minecraft:iron_pickaxe", amount: 1 },
            { id: "minecraft:furnace", amount: 1 },
            { id: "minecraft:coal", amount: 16 },
        ],
    },
    alchemist: {
        objective: "AlchemistLv",
        request: "연금술을 배우고 싶다면 §e직업 해금 티켓 §f을 저에게 제출하세요.",
        source: "모험 티어를 올린 뒤에 모험가 협회에 가보세요. 당신의 노고를 증명해 줄 보상을 줄 거예요.",
    },
    chef: {
        objective: "ChefLv",
        request: "요리사 일을 배우고 싶다면 §e직업 해금 티켓 §f을 저에게 제출해 주세요.",
        source: "모험 티어를 올린 뒤에 모험가 협회에 가 보세요. 요리사의 길을 열어 줄 직업 해금 티켓을 받을 수 있어요.",
    },
};

function score(player, objective) {
    const identity = player.scoreboardIdentity;
    return identity ? (world.scoreboard.getObjective(objective)?.getScore(identity) ?? 0) : 0;
}

export async function showJobNpcDialog(player, job, normalDialog) {
    if (activePlayers.has(player.id)) return { canceled: true };
    activePlayers.add(player.id);
    try {
        const config = JOB_DIALOGS[job];
        if (!config) throw new Error("Unknown job: " + job);
        const dialog = options => showNpcDialog(player, { ...normalDialog, ...options });
        if (score(player, config.objective) <= 0) {
            const greeting = await dialog({ choices: ["직업을 배우고 싶어요"] });
            if (greeting.canceled || greeting.selection !== 3) return { canceled: true };
            while (score(player, config.objective) <= 0) {
                const result = await dialog({
                    text: config.request + "\n§7(현재 보유 티켓 갯수:" + score(player, TICKET_OBJECTIVE) + "장)",
                    preserveFormatting: true,
                    choices: ["제출하기", "직업 확장 티켓은 어디서 얻을 수 있나요?", "다음에 올게요"],
                });
                if (result.canceled || result.selection === 5) return { canceled: true };
                if (result.selection === 4) {
                    const help = await dialog({ text: config.source, choices: ["돌아가기", "다음에 올게요"] });
                    if (help.canceled || help.selection !== 3) return { canceled: true };
                    continue;
                }
                if (result.selection !== 3) return { canceled: true };
                // 폼을 연 뒤의 최신 점수로 다시 확인하고, await 없이 한 번에 처리한다.
                if (score(player, config.objective) > 0) break;
                const tickets = score(player, TICKET_OBJECTIVE);
                if (tickets < 1) {
                    player.sendMessage("§c티켓이 부족합니다");
                    continue;
                }
                const identity = player.scoreboardIdentity;
                const ticketObjective = world.scoreboard.getObjective(TICKET_OBJECTIVE);
                const levelObjective = world.scoreboard.getObjective(config.objective)
                    ?? world.scoreboard.addObjective(config.objective, config.objective);
                const oldLevel = levelObjective.getScore(identity) ?? 0;
                const inventory = config.starterItems
                    ? player.getComponent(EntityComponentTypes.Inventory)?.container
                    : undefined;
                if (config.starterItems) {
                    if (!inventory) {
                        player.sendMessage("§c인벤토리를 확인할 수 없어 직업 해금을 취소했습니다.");
                        return { canceled: true };
                    }
                    let emptySlots = 0;
                    for (let slot = 0; slot < inventory.size; slot++) {
                        if (!inventory.getItem(slot)) emptySlots++;
                    }
                    if (emptySlots < config.starterItems.length) {
                        player.sendMessage(`§c기본 아이템 지급에 빈 칸 ${config.starterItems.length}개가 필요합니다. 인벤토리를 비운 뒤 다시 시도해 주세요.`);
                        return { canceled: true };
                    }
                }

                const inventorySnapshot = inventory
                    ? Array.from({ length: inventory.size }, (_, slot) => inventory.getItem(slot)?.clone())
                    : undefined;
                ticketObjective.setScore(identity, tickets - 1);
                try {
                    levelObjective.setScore(identity, 1);
                    for (const starterItem of config.starterItems ?? []) {
                        const leftover = inventory.addItem(
                            new ItemStack(starterItem.id, starterItem.amount)
                        );
                        if (leftover) {
                            throw new Error(`Could not add starter item: ${starterItem.id}`);
                        }
                    }
                } catch (error) {
                    if (inventorySnapshot) {
                        for (let slot = 0; slot < inventorySnapshot.length; slot++) {
                            inventory.setItem(slot, inventorySnapshot[slot]);
                        }
                    }
                    ticketObjective.setScore(identity, tickets);
                    levelObjective.setScore(identity, oldLevel);
                    player.sendMessage("§c기본 아이템 지급에 실패하여 직업 해금을 취소했습니다.");
                    throw error;
                }
            }
        }
        return await dialog({});
    } finally {
        activePlayers.delete(player.id);
    }
}
