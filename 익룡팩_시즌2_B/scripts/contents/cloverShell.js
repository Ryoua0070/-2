import { ActionFormData } from "@minecraft/server-ui";
import {
    buildCloverHomePayload,
    buildCloverProfilePayload,
    buildCloverQuestPayload,
    cloverPageKey,
} from "./cloverShellProtocol.js";

const activePlayers = new Set();

export async function showCloverShell(player, options) {
    if (activePlayers.has(player.id)) return;
    activePlayers.add(player.id);
    let page = options.page ?? "home", focus = options.focus ?? "d0", external;
    try {
        while (player.isValid) {
            const payload = page === "profile"
                ? buildCloverProfilePayload(options.getProfileButtons(player))
                : page === "quest"
                    ? buildCloverQuestPayload(options.getQuestSnapshot(player))
                    : buildCloverHomePayload(player.hasTag("OP"));
            const form = new ActionFormData().title(payload.title).body(cloverPageKey(page, focus));
            for (const button of payload.buttons) form.button(button.text, button.icon ?? "");
            const result = await form.show(player);
            if (result.canceled || !player.isValid) return;
            const action = payload.actions.get(result.selection);
            if (!action || action.type === "exit") return;
            if (action.type === "page") {
                page = action.page;
                continue;
            }
            if (action.type === "menu") { external = () => options.onMenu(action.index); break; }
            if (action.type === "nickname") {
                await options.editNickname(player);
                page = "profile";
            } else if (action.type === "artifact") {
                await options.editArtifact(player, action.slot);
                page = "profile";
            } else if (action.type === "unequip_all_artifacts") {
                await options.unequipAllArtifacts?.(player);
                page = "profile";
            } else if (action.type === "quest") {
                options.handleQuestAction(player, action.action);
                page = "quest";
                focus = action.action.focus;
            }
        }
    } catch (error) {
        console.warn(`[CloverShell] 화면 표시 실패: ${error}`);
        if (player.isValid) player.sendMessage("§c클로버를 열지 못했습니다. 다시 시도해 주세요.");
    } finally { activePlayers.delete(player.id); }
    // Release the guard before opening an external form that may return to Clover.
    if (external && player.isValid) return external();
}
