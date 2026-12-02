import { ActionFormData } from "@minecraft/server-ui";
import { buildQuestBookPayload } from "./questBookProtocol.js";

const activePlayers = new Set();
export async function showQuestBook(player, { getSnapshot, claimDaily, claimAll, completeMain, onBack, focus = "d0" }) {
    if (activePlayers.has(player.id)) return;
    activePlayers.add(player.id);
    let back = false;
    try {
        while (player.isValid) {
            const payload = buildQuestBookPayload(getSnapshot(player));
            const form = new ActionFormData().title("quest_book_" + focus).body("");
            for (const button of payload.buttons) form.button(button.text, button.icon ?? "");
            const result = await form.show(player);
            if (result.canceled || !player.isValid) return;
            const action = payload.actions.get(result.selection);
            if (!action) return;
            if (action.type === "close") { back = true; break; }
            focus = action.focus;
            if (action.type === "daily") claimDaily(player, action.daily, action.id);
            else if (action.type === "all") claimAll(player, action.daily);
            else if (action.type === "main") {
                const completed = completeMain(player, action.track, action.id);
                if (player.isValid) player.sendMessage(completed.message);
            }
            // Claiming refreshes the snapshot; radio tab/row switches never submit this form.
        }
    } catch (error) {
        console.warn(`[QuestBook] 화면 표시 실패: ${error}`);
        if (player.isValid) player.sendMessage("§c퀘스트 창을 열지 못했습니다. 다시 시도해 주세요.");
    } finally { activePlayers.delete(player.id); }
    if (back && typeof onBack === "function") onBack(player);
}