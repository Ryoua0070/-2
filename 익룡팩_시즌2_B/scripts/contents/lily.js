import { isTutorialActive, continueTutorial } from "./tutorial.js";
import { world, system } from "@minecraft/server";
import { showNpcDialog } from "../system/npcDialog.js";
import { showExchange } from "./exchange.js";
import { showTierPromotion } from "./tierPromotion.js";

const NPC_TAG = "npc_lily";
const activePlayers = new Set();

// 환전과 승급 신청을 연결하고, 안내 기능은 추후 연결한다.
async function showLilyDialog(player) {
    if (activePlayers.has(player.id)) return;
    activePlayers.add(player.id);
    try {
        if (!player.isValid) return;
        if (isTutorialActive(player)) { await continueTutorial(player); return; }
        const result = await showNpcDialog(player, {
            name: "릴리",
            text: "환영합니다 모험가님 ! 궁금한 사항이 있다면 제가 도와드릴게요 !",
            portrait: "",
            choices: [
                "이곳은 뭐하는 곳인가요?",
                "환전하고싶어요",
                "모험가 티어 승급 신청을 하고싶어요",
                "안녕히 계세요",
            ],
        });
        if (!result.canceled) {
            if (result.selection === 4) await showExchange(player);
            else if (result.selection === 5) await showTierPromotion(player);
        }
    } catch (error) {
        console.warn(`[Lily] 대화 표시 실패: ${error}`);
    } finally {
        activePlayers.delete(player.id);
    }
}

world.beforeEvents.playerInteractWithEntity.subscribe(event => {
    if (event.target.typeId !== "minecraft:npc" || !event.target.hasTag(NPC_TAG)) return;
    event.cancel = true;
    system.run(() => showLilyDialog(event.player));
});
