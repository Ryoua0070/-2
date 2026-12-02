import { world, system, DisplaySlotId, ObjectiveSortOrder, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";

// Dedicated HUD transport. Money/Gem/title/actionbar channels are not modified.
const OBJECTIVE = "pa_online_list";
const TITLE = "§b접속자 목록";
let lastError = "";


function showOnlineNames(player) {
    const rows = onlineNames();
    return new ActionFormData().title(`접속자 ${rows.length}명`)
        .body(rows.map(row => `§a● §f${row.label}`).join("\n") || "접속자가 없습니다.")
        .button("닫기").show(player);
}

function onlineNames() {
    return world.getAllPlayers().map(player => {
        const nickname = String(player.getDynamicProperty("nickname") || player.name);
        return { xbox: player.name, label: `${nickname}§7(@${player.name})§r`.replace(/[\r\n]/g, " ") };
    }).sort((a, b) => a.xbox.localeCompare(b.xbox));
}

function refreshOnlineList() {
    try {
        const rows = onlineNames();
        const objective = world.scoreboard.getObjective(OBJECTIVE)
            ?? world.scoreboard.addObjective(OBJECTIVE, TITLE);
        const desired = new Map(rows.map((row, index) => [row.label, rows.length - index]));
        const current = new Map();
        for (const { participant, score } of objective.getScores()) {
            current.set(participant.displayName, score);
            if (!desired.has(participant.displayName)) objective.removeParticipant(participant);
        }
        for (const [label, score] of desired) {
            // New names have no identity yet: setScore creates it; getScore can throw.
            if (current.get(label) !== score) objective.setScore(label, score);
        }
        const slot = world.scoreboard.getObjectiveAtDisplaySlot(DisplaySlotId.Sidebar);
        if (!slot) {
            world.scoreboard.setObjectiveAtDisplaySlot(DisplaySlotId.Sidebar, {
                objective, sortOrder: ObjectiveSortOrder.Descending,
            });
        } else if (slot.objective.id !== OBJECTIVE) {
            throw new Error("다른 사이드바가 사용 중입니다. 접속자 HUD는 대기합니다. /custom:접속자로 목록을 확인할 수 있습니다.");
        }
        lastError = "";
    } catch (error) {
        const message = String(error);
        if (lastError !== message) console.warn(`[OnlineList] ${message}`);
        lastError = message;
    }
}

system.runInterval(refreshOnlineList, 20);
world.afterEvents.playerSpawn.subscribe(() => system.run(refreshOnlineList));
world.afterEvents.playerLeave.subscribe(() => system.run(refreshOnlineList));

// Also provides a way to test the data independently of the resource-pack HUD.
system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
customCommandRegistry.registerCommand({
        name: "custom:접속자진단", description: "접속자 HUD 데이터 연결 상태 확인",
        permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false,
    }, origin => {
        const player = origin.sourceEntity;
        if (player?.typeId !== "minecraft:player") return { status: CustomCommandStatus.Failure, message: "플레이어가 실행하세요." };
        system.run(() => {
            try {
                const objective = world.scoreboard.getObjective(OBJECTIVE);
                const slot = world.scoreboard.getObjectiveAtDisplaySlot(DisplaySlotId.Sidebar);
                const participants = objective?.getParticipants() ?? [];
                player.sendMessage([
                    "§b[접속자 HUD 진단]§r",
                    `실제 접속자: ${world.getAllPlayers().length}명`,
                    `목록 기록: ${objective ? `${participants.length}개` : "오브젝트 없음"}`,
                    `사이드바: ${slot?.objective.id ?? "없음"}`,
                    `목록 제목: ${objective?.displayName ?? "없음"}`,
                    `최근 갱신 오류: ${lastError || "없음"}`,
                ].join("\n"));
            } catch (error) {
                player.sendMessage(`§c[접속자 HUD 진단 실패]§r ${String(error)}`);
            }
        });
        return { status: CustomCommandStatus.Success };
    });
    customCommandRegistry.registerCommand({
        name: "custom:접속자", description: "현재 온라인 플레이어 목록",
        permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false,
    }, origin => {
        const player = origin.sourceEntity;
        if (player?.typeId !== "minecraft:player") return { status: CustomCommandStatus.Failure, message: "플레이어가 실행하세요." };
        system.run(() => {
            showOnlineNames(player).catch(error => console.warn(`[OnlineList] ${error}`));
        });
        return { status: CustomCommandStatus.Success };
    });
});
