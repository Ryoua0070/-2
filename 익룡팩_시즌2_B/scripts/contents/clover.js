import { isTutorialSceneActive, recordTutorialCloverUse, canUseVillageMenu } from "./tutorial.js";
import { getAdventurerTier, getNextAdventurerTier, normalizeTierLevel } from "./tierConfig.js";
import { appendProfileJobButtons } from "./profileJobs.js";
import { world, system } from "@minecraft/server";

import { ActionFormData , ModalFormData } from "@minecraft/server-ui";
import { showEtcMenu, tpaDisabled , showHomeSaveForm } from "../etc/etc.js";
import { villageManager, showVillageMenu  } from "./village.js";
import { getQuestBookSnapshot, handleQuestBookAction } from "./quest.js";
import { showCloverShell } from "./cloverShell.js";
import { getDisplayName, getVillageName, showChangeNicknameForm } from "../system/namesystem.js";
import { ARTIFACT_SLOT_COUNT, getArtifactProfileButton, handleArtifactProfileButton, getArtifactBonusStatsText, unequipAllArtifacts } from "./artifact.js";
import { requestTrade } from "../system/trade.js";
import { showBags } from "./personalBags.js";
import { setArmorHidden } from "./armorVisibility.js";
import { isBgmEnabled, setBgmEnabled } from "../system/endBgm.js";

const getScore = (player, objectiveName) => {
    const objective = world.scoreboard.getObjective(objectiveName);
    if (!objective) return 0;
    try {
        return objective.getScore(player) ?? 0;
    } catch {
        return 0;
    }
};

// 프로필 EXP 프로그레스 바는 50단계(2% 단위) 문자열 길이 프로토콜("p" + "a"*N)로 전달한다.
const TIER_EXP_BAR_STEPS = 50;

function buildTierExpBarToken(tierExp, maxExp, hasNextTier) {
    if (!hasNextTier) return "p" + "a".repeat(TIER_EXP_BAR_STEPS);
    if (maxExp <= 0 || tierExp <= 0) return "p";
    const progress = Math.max(0, Math.min(1, tierExp / maxExp));
    const steps = Math.round(progress * TIER_EXP_BAR_STEPS);
    return "p" + "a".repeat(Math.max(1, steps));
}

/** Clover owns the full profile UI; artifact.js supplies only artifact slot data/actions. */
function getCloverProfileButtons(player) {
    const level = normalizeTierLevel(getScore(player, "Level"));
    const tierExp = getScore(player, "TierExp");
    const tierIconLevel = level;
    const currentTier = getAdventurerTier(level);
    const nextTier = getNextAdventurerTier(level);
    const maxExp = nextTier?.exp ?? currentTier.exp;
    const buttons = [];
    const form = { button(text, icon) { buttons.push({ text, icon }); return this; } };

    form.button(" ", `textures/assets/TierIcon/TierIcon${tierIconLevel}`);
    form.button(`§f${getDisplayName(player)}`);
    form.button(" ", "textures/assets/edit_button");
    form.button(buildTierExpBarToken(tierExp, maxExp, Boolean(nextTier)));
    form.button(`§f현재 티어 : §b${currentTier.name}§f | §7${nextTier ? `${tierExp.toLocaleString()} / ${maxExp.toLocaleString()} EXP` : "최고 티어 · " + tierExp.toLocaleString() + " EXP"}`);
    for (let slotIndex = 1; slotIndex <= ARTIFACT_SLOT_COUNT; slotIndex++) {
        const { label, icon } = getArtifactProfileButton(player, slotIndex);
        form.button(label, icon);
    }
    appendProfileJobButtons(form, player, getScore);
    form.button(getArtifactBonusStatsText(player));
    return buttons;
}

export function showMyInfoForm(player) {
    return showMainMenu(player, { page: "profile" });
}

const ignoreNextItemUse = new Set();
export const nightVisionSetting = new Map();

world.afterEvents.itemUse.subscribe((event) => {

    if (event.itemStack.typeId !== "pa:clover")
        return;

    if (ignoreNextItemUse.has(event.source.id)) {
        ignoreNextItemUse.delete(event.source.id);
        return;
    }

    // 쉬프트 + 우클릭: 가방 선택 폼으로 바로 이동
    if (event.source.isSneaking) {
        void showBags(event.source);
        return;
    }

    if (isTutorialSceneActive(event.source)) return;
    recordTutorialCloverUse(event.source);
    showMainMenu(event.source);

});

world.beforeEvents.playerInteractWithEntity.subscribe((ev) => {
    if (ev.itemStack?.typeId !== "pa:clover") return;
    if (ev.target.typeId !== "minecraft:player") return;

        // 클로버 기본 사용 막기
        ev.cancel = true;

        // 다음 itemUse는 무시
        ignoreNextItemUse.add(ev.player.id);

    
        system.run(async () => {
        const target = ev.target;

        const nickname = getDisplayName(target);

        const objective = world.scoreboard.getObjective("Level");
        let rawLevel = 0;
        try {
            if (objective && target.scoreboardIdentity) {
                rawLevel = objective.getScore(target.scoreboardIdentity) ?? 0;
            }
        } catch {
            rawLevel = 0;
        }
        const level = normalizeTierLevel(rawLevel);

        const village = getVillageName(target);

        const form = new ActionFormData()
                .title("플레이어 정보")
                .body(
            ` \n §f닉네임 : §b${nickname} §7(@${target.name})

 §f티어 : §b${getAdventurerTier(level).name}

 §f마을 : §b${village}\n\n`
                )
                .button("송금하기","textures/formicon/Icons_01.png")
                .button("거래하기","textures/formicon/Icons_02.png")
                .button("닫기");

            const result = await form.show(ev.player);

            if (result.canceled) return;

            switch (result.selection) {
                case 0:
                    showMoneyTransferForm(ev.player, target);
                    break;
                case 1:
                    requestTrade(ev.player, target);
                    break;
            }
    });
});

async function showMoneyTransferForm(sender, target) {

    if (moneyDisabled.get(target.id)) {
        sender.sendMessage("§c해당 플레이어는 송금을 받지 않습니다.");
        return;
    }

    const form = new ModalFormData()
        .title("송금")
        .textField(
            `
§e${getDisplayName(target)}§f님에게 보낼 금액
            
            `,
            "1000"
        );

    const result = await form.show(sender);

    if (result.canceled) return;

    const amount = Number(result.formValues[0]);

    if (!Number.isInteger(amount) || amount <= 0) {
        sender.sendMessage("§c올바른 금액을 입력하세요.");
        return;
    }

    const objective = world.scoreboard.getObjective("Money");

    if (!objective) {
        sender.sendMessage("§cMoney 스코어보드가 없습니다.");
        return;
    }

    const myMoney = objective.getScore(sender) ?? 0;

    if (myMoney < amount) {
        sender.sendMessage("§c돈이 부족합니다.");
        return;
    }

    objective.setScore(sender, myMoney - amount);
    objective.setScore(target, (objective.getScore(target) ?? 0) + amount);

    sender.sendMessage(
        `§a${getDisplayName(target)}님에게 ${amount.toLocaleString()}원을 송금했습니다.`
    );

    target.sendMessage(
        `§a${getDisplayName(sender)}님에게 ${amount.toLocaleString()}원을 송금받았습니다.`
    );

    target.playSound("notification");
}

export async function showMainMenu(player, { page = "home", focus = "d0" } = {}) {
    if (isTutorialSceneActive(player)) return;
    return showCloverShell(player, {
        page, focus, getProfileButtons: getCloverProfileButtons, getQuestSnapshot: getQuestBookSnapshot,
        handleQuestAction: handleQuestBookAction,
        editNickname: showChangeNicknameForm,
        editArtifact: (target, slot) => handleArtifactProfileButton(target, slot),
        unequipAllArtifacts: (target) => unequipAllArtifacts(target),
        onMenu: selection => handleCloverMenuAction(player, selection),
    });
}

function handleCloverMenuAction(player, selection) {
    const isAdmin = player.hasTag("OP");
    switch (selection) {

        case 1:
            showEtcMenu(player);
            break;

        case 3:
            if (!canUseVillageMenu(player)) {
                player.sendMessage("§c마을 메뉴는 튜토리얼의 마을 안내를 받은 뒤 이용할 수 있습니다.");
                break;
            }
            showVillageMenu(player);
            break;

        case 4:
            return showSettingMenu(player);
            break;

        case 5:
            showTpMenu(player);
            break;

        case 6:
            // 닫기 (기능 없음)
        break;

        case 7:
            if (isAdmin) {
                showAdminMenu(player);
            }
        break;
    }
}






async function showAdminMenu(player) {
    // TODO: 실제 관리자 메뉴 내용 구현
    // 이중 안전장치: 혹시 다른 경로로 호출되더라도 태그 재확인
    if (!player.hasTag("OP")) {
        player.sendMessage("§c권한이 없습니다.");
        return;
    }

    player.sendMessage("§a관리자 메뉴 (구현 예정)");
}

import { isDurabilityHudEnabled, setDurabilityHudEnabled } from "../system/durabilityHud.js";

export const moneyDisabled = new Map();

async function showSettingMenu(player) {



    const hasNightVision =
    nightVisionSetting.get(player.id) ?? true;
    const hideArmorDefault = player.getDynamicProperty("pa:armor_hidden_setting")
        ?? player.getProperty("estex:hide_armor")
        ?? false;
    const durabilityHudDefault = isDurabilityHudEnabled(player);

    const form = new ModalFormData()
        .title("설정")
        .label("\n§7 설정을 변경하고 아래 저장하기 버튼으로 저장하세요. \n-----------------------------------------\n")
        .toggle("§7========================== §f야간투시", {
            defaultValue: hasNightVision
        })
        .toggle("§7========================== §f배경음악", {
            defaultValue: isBgmEnabled(player)
        })
        .toggle("§7=================== §fTP 요청 받지않기", {
            defaultValue: tpaDisabled.get(player.id) ?? false
        })
        .toggle("§7===================== §f송금 받지않기", {
            defaultValue: moneyDisabled.get(player.id) ?? false
        })
        .toggle("§7======================== §f갑옷 숨기기", {
            defaultValue: hideArmorDefault
        })
        .toggle("§7==================== §f갑옷 내구도 표시", {
            defaultValue: durabilityHudDefault
        })
        .submitButton("적용");

   const result = await form.show(player);
        if (result.canceled) {
            return showMainMenu(player);
        }

       // Some Bedrock builds include a placeholder for the leading label in
       // ModalFormData.formValues; tolerate both response shapes.
       const formValues = result.formValues ?? [];
       const valueOffset = formValues.length === 7 ? 1 : 0;
       const [nightVision, bgm, noTpa, noMoney, requestedHideArmor, requestedDurabilityHud] = formValues.slice(valueOffset);
       const hideArmor = typeof requestedHideArmor === "boolean" ? requestedHideArmor : hideArmorDefault;
       const durabilityHud = typeof requestedDurabilityHud === "boolean" ? requestedDurabilityHud : durabilityHudDefault;

       

            const oldNoTpa = tpaDisabled.get(player.id) ?? false;
             const oldNoMoney = moneyDisabled.get(player.id) ?? false;
            const oldHideArmor = hideArmorDefault;

            nightVisionSetting.set(player.id, nightVision);
            if (typeof bgm === "boolean") setBgmEnabled(player, bgm);
            tpaDisabled.set(player.id, noTpa);
            moneyDisabled.set(player.id, noMoney);
            if (durabilityHud !== durabilityHudDefault) {
                setDurabilityHudEnabled(player, durabilityHud);
                player.sendMessage(durabilityHud
                    ? "§a장비 내구도 HUD를 표시합니다."
                    : "§7장비 내구도 HUD를 숨겼습니다.");
            }
            if (oldHideArmor !== hideArmor && !setArmorHidden(player, hideArmor)) {
                player.sendMessage("§c갑옷 숨기기 설정을 변경하지 못했습니다.");
            }
            if (nightVision) {
                player.runCommand("effect @s night_vision infinite 0 true");
            } else {
                player.runCommand("effect @s clear night_vision");
            }

            if (!oldNoTpa && noTpa) {
                player.sendMessage("§aTP 요청 받지않기가 활성화되었습니다.");
            } else if (oldNoTpa && !noTpa) {
                player.sendMessage("§7TP 요청을 다시 받을 수 있습니다.");
            }

            if (!oldNoMoney && noMoney) {
                player.sendMessage("§a송금을 받지 않도록 설정되었습니다.");
            } else if (oldNoMoney && !noMoney) {
                player.sendMessage("§7다시 송금을 받을 수 있습니다.");
            }
            if (!oldHideArmor && hideArmor && player.getProperty("estex:hide_armor")) {
                player.sendMessage("§7갑옷이 숨겨졌습니다.");
            } else if (oldHideArmor && !hideArmor && !player.getProperty("estex:hide_armor")) {
                player.sendMessage("§7원래 갑옷으로 되돌렸습니다.");
            }
}



// Removed the empty synchronization interval; no state was being synchronized.



system.runInterval(() => {

    for (const player of world.getPlayers()) {

        if (!(nightVisionSetting.get(player.id) ?? true))
            continue;

        const hasNightVision = player.getEffects()
            .some(effect => effect.typeId === "minecraft:night_vision");

        if (hasNightVision)
            continue;

        try {
            player.addEffect("night_vision", 999999, {
                amplifier: 0,
                showParticles: false
            });
        } catch {}

    }

}, 20); // 5초마다










async function showTpMenu(player) {

    const hasHome2 = player.hasTag("sethome2");

    const home1 = JSON.parse(player.getDynamicProperty("home1") ?? "null");
    const home2 = JSON.parse(player.getDynamicProperty("home2") ?? "null");

    const form = new ActionFormData()
        .title("순간이동")
        .body("§f이동할 위치를 선택하세요.");

    const actions = [];

    // 광장
    form.button("광장", "textures/formicon/Icons_");
    actions.push("spawn");

    // 홈1 (저장되어 있을 때만)
    if (home1) {
        form.button(`${home1.name}\n§7( 저장됨 )`, "textures/formicon/Icons_41");
        actions.push("home1");
    }

    // 홈2 (잠금 해제 + 저장되어 있을 때만)
    if (hasHome2 && home2) {
        form.button(`${home2.name}\n§7( 저장됨 )`, "textures/formicon/Icons_41");
        actions.push("home2");
    }

    // 뒤로
    form.button("⬅ 뒤로");
    actions.push("back");

    const result = await form.show(player);

    if (result.canceled) return;

    switch (actions[result.selection]) {

        case "spawn":
            player.teleport(
                { x: 0.5, y: 180, z: 0.5 },
                {
                    dimension: world.getDimension("overworld")
                }
            );
            break;

        case "home1":
            player.teleport(home1.location, {
                dimension: world.getDimension(home1.dimension)
            });
            player.sendMessage(`§a'${home1.name}'(으)로 이동했습니다.`);
            break;

        case "home2":
            player.teleport(home2.location, {
                dimension: world.getDimension(home2.dimension)
            });
            player.sendMessage(`§a'${home2.name}'(으)로 이동했습니다.`);
            break;

        case "back":
            showMainMenu(player);
            break;
    }
}
