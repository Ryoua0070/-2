import { EquipmentSlot, GameMode, system, world } from "@minecraft/server";
import { showNpcDialog } from "../system/npcDialog.js";
import { VALID_WEAPON_TYPES } from "../contents/constants.js";
import { tryStartReforge } from "../contents/reforgeSystem.js";
import { originalSwordType } from "../contents/clockSwordTypes.js";

const BLACKSMITH_NPC_TAG = "npc_blacksmith";
const PORTRAIT = "textures/items/pamobile/pa_reforge_coin";
const NPC_NAME = "§e브루노";
const REPAIR_GOLD_PER_DAMAGE = 100;
const FAREWELL_CHOICES = ["안녕히 계세요."];
const activePlayers = new Set();

function dialog(player, text, choices = FAREWELL_CHOICES, preserveFormatting = false) {
    return showNpcDialog(player, {
        text, portrait: PORTRAIT, name: NPC_NAME, choices, preserveFormatting,
    });
}

function mainhand(player) {
    return player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
}

async function showEnhanceDialog(player) {
    if (!VALID_WEAPON_TYPES.includes(mainhand(player)?.typeId)) {
        await dialog(player,
            "물론. 내게 강화할 무기를 보여주면 가능한지 알려주겠네. 지금 들고 있는 건 강화가 어려울 것 같군.\n§7(강화할 무기를 들고 다시 대화하세요. 현재 가능한 무기: 검, 도끼, 창, 삼지창)",
            FAREWELL_CHOICES, true);
        return;
    }

    const result = await dialog(player,
        "물론. 내게 1개의 강화 코인과 5000 골드만 준다면 지금 자네가 §b들고 있는 장비§r를 강화시켜 주겠네.",
        ["강화 코인이 뭔가요?", "강화하기", "다음에 올게요"], true);
    if (result.canceled) return;
    if (result.selection === 3) {
        await dialog(player,
            "모험가 협회에서 발행하는 증표지. 어디서 구하는지는 나도 잘 모른다네. 자네는 아는가?");
    } else if (result.selection === 4) {
        await tryStartReforge(player);
    }
}

async function showRepairDialog(player) {
    const slot = player.selectedSlotIndex;
    const item = mainhand(player);
    const durability = item?.getComponent("minecraft:durability");
    if (!durability) {
        await dialog(player, "수리할 장비를 들고 다시 나에게 말을 걸어주게.");
        return;
    }
    if (durability.damage <= 0) {
        await dialog(player, "들고 있는 장비는 이미 멀쩡하군. 수리가 필요하지 않네.");
        return;
    }

    const damage = durability.damage;
    const cost = damage * REPAIR_GOLD_PER_DAMAGE;
    const result = await dialog(player,
        `들고 있는 장비를 수리하려면 총 ${cost.toLocaleString()} 골드가 필요하네. 맡겨 볼 텐가?`,
        ["네", "다음에 올게요"]);
    if (result.canceled || result.selection !== 3) return;

    const equipment = player.getComponent("minecraft:equippable");
    const current = equipment?.getEquipment(EquipmentSlot.Mainhand);
    const currentDurability = current?.getComponent("minecraft:durability");
    if (player.selectedSlotIndex !== slot || !current || originalSwordType(current.typeId) !== originalSwordType(item.typeId)
        || currentDurability?.damage !== damage) {
        player.sendMessage("§c[대장간] 들고 있는 장비가 바뀌었습니다. 다시 대화해 주세요.");
        return;
    }

    const money = world.scoreboard.getObjective("Money");
    const balance = money?.getScore(player) ?? 0;
    if (balance < cost) {
        player.sendMessage(`§c[대장간] 골드가 부족합니다. §7(${balance.toLocaleString()}/${cost.toLocaleString()} G)`);
        return;
    }

    const original = current.clone();
    try {
        currentDurability.damage = 0;
        equipment.setEquipment(EquipmentSlot.Mainhand, current);
        money.setScore(player, balance - cost);
    } catch (error) {
        try { equipment.setEquipment(EquipmentSlot.Mainhand, original); } catch { /* 복원 실패는 로그에 남긴다. */ }
        console.warn(`[Blacksmith] 수리 처리 실패: ${error}`);
        player.sendMessage("§c[대장간] 수리에 실패했습니다. 다시 시도해 주세요.");
        return;
    }
    player.sendMessage(`§a[대장간] 장비를 수리했습니다. §6-${cost.toLocaleString()} G`);
    try {
        player.runCommand("execute at @s run playsound random.anvil_use @s ~ ~ ~ 1 1");
    } catch (error) {
        console.warn(`[Blacksmith] 수리 완료 소리 재생 실패: ${error}`);
    }
}

async function openBlacksmithDialog(player) {
    if (activePlayers.has(player.id)) return;
    activePlayers.add(player.id);
    try {
        const result = await dialog(player,
            "어서오게 젊은 모험가여. 이곳에 무슨 볼 일인가?",
            ["<대장간>은 뭐 하는 곳 인가요?", "장비를 강화하고 싶어요.", "장비를 수리 하고싶어요.", "안녕히 계세요."]);
        if (result.canceled) return;
        if (result.selection === 3) {
            await dialog(player,
                "이곳은 장비들을 강화해 주고 수리해 주는 곳이라네. 자네에게 망가진 장비가 있거나 혹은 더 좋은 것을 노리고 있다면 나에게 방문해 주게.");
        } else if (result.selection === 4) {
            await showEnhanceDialog(player);
        } else if (result.selection === 5) {
            await showRepairDialog(player);
        }
    } catch (error) {
        console.warn(`[Blacksmith] 대화 처리 실패: ${error}`);
        try { player.sendMessage("§c[대장간] 대화를 처리하지 못했습니다. 다시 시도해 주세요."); } catch { /* 접속 종료 */ }
    } finally {
        activePlayers.delete(player.id);
    }
}

world.beforeEvents.playerInteractWithEntity.subscribe(event => {
    const { player, target } = event;
    if (player.getGameMode() !== GameMode.Survival
        || target.typeId !== "minecraft:npc" || !target.hasTag(BLACKSMITH_NPC_TAG)) return;
    event.cancel = true;
    system.run(() => openBlacksmithDialog(player));
});

world.afterEvents.playerInteractWithEntity.subscribe(({ player, target }) => {
    if (player.getGameMode() === GameMode.Survival
        || target.typeId !== "minecraft:npc" || !target.hasTag(BLACKSMITH_NPC_TAG)) return;
    system.run(() => openBlacksmithDialog(player));
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => activePlayers.delete(playerId));
