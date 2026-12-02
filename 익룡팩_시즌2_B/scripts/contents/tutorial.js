import { uiManager } from "@minecraft/server-ui";
import { createTutorialDailyQuests } from "./tutorialQuests.js";
import { world, system, ItemStack, CustomCommandStatus, CommandPermissionLevel } from "@minecraft/server";
import { showNpcNarration } from "../system/npcDialog.js";
import { TUTORIAL_COMPLETE_TAG } from "./tierConfig.js";

export const TUTORIAL_TAGS = Object.freeze({
    started: "pa_tutorial:started", cloverGiven: "pa_tutorial:clover_given",
    cloverUsed: "pa_tutorial:clover_used", dailyDone: "pa_tutorial:daily_done",
    dailyClaimed: "pa_tutorial:daily_claimed", dailyNotified: "pa_tutorial:daily_notified",
    villageUnlocked: "pa_tutorial:village_unlocked", villageSeen: "pa_tutorial:village_seen",
    rewarded: "pa_tutorial:rewarded", complete: TUTORIAL_COMPLETE_TAG,
});
const STEP_PREFIX = "pa_tutorial:step_";
const sessions = new Set();
const revisions = new Map();
const MAX_SCORE = 2147483647;

const LINES = [
    "안녕하세요 ! 새로 오신 모험가님이시죠? 반갑습니다. 저는 모험가 길드 협회에서 안내를 맡고 있는 릴리예요.",
    "모험가가 되신 것을 진심으로 축하드려요 ! 본격적인 여정을 시작하기 전에, 몇 가지 안내해 드릴게요.",
    "이건 모험가 여러분께 나눠 드리는 <클로버>예요. 모험에 도움이 되는 다양한 편의 기능이 담겨 있답니다. 한번 열어 보시겠어요? 충분히 살펴보셨다면 저에게 다시 말을 걸어 주세요 !",
    "클로버에서는 내 정보와 일일·주간·메인 퀘스트를 확인할 수 있어요. 그 밖에도 다양한 기능이 있으니, 하나씩 살펴보며 익혀 보세요.",
    "이번에는 <야생>에 대해 설명해 드릴게요. 야생에서는 자유롭게 탐험하며 원하는 자원을 마음껏 모을 수 있어요.",
    "다만, 협회에서는 주기적으로 야생을 정리하고 있어요. 중요한 물건을 두고 오거나, 오래 머무를 집을 짓는 건 추천하지 않아요 !",
    "또한, 다른 모험가님들께 불편을 줄 수 있는 <공장>을 야생에 짓는 것은 엄격히 금지되어 있어요 ! 적발되면 협회의 감옥에 갇힐 수도 있으니 꼭 기억해 주세요.",
    "작물이나 블록을 생산하는 등, 생명체가 생성되지 않는 공장은 허용돼요. 다만, 이런 공장도 바닥에 아이템이 지나치게 많이 쌓이지 않도록 관리해 주세요 !",
    "야생에 대한 설명은 여기까지예요 ! 이제 야생으로 나가 <일일 퀘스트> 다섯 개를 모두 완료해 보세요. 전부 마쳤다면 저에게 다시 와 주세요. 행운을 빌어요 !",
    "첫 일일 퀘스트를 모두 완료하셨군요 ! 축하드려요. 일일 퀘스트는 매일 자정, 한국 시간 00:00에 초기화돼요. 완료하지 못한 퀘스트도 다음 날로 이월되지 않으니 기억해 주세요 !",
    "이번에는 <마을>을 소개해 드릴게요. 클로버를 열고 <마을> 메뉴로 들어가 보시겠어요? 살펴보셨다면 저에게 다시 말을 걸어 주세요 !",
    "마을은 모험가 여러분이 함께 모여 생활하고 쉬어 갈 수 있는 보금자리예요. 마을에 가입하면 마을원들과 함께 자신의 마을에서 자유롭게 건축할 수 있어요.",
    "야생에서는 어려웠던 장기적인 건축도 마을에서는 가능해요. 다만, 마을에도 지켜야 할 규칙과 몇 가지 제한이 있어요. 자세한 내용은 마을에 가입할 때 안내해 드릴게요 !",
    "마을에 들어가는 방법이 궁금하신가요? 클로버의 마을 메뉴에서 직접 마을을 <생성>하거나, 이미 만들어진 마을에 <가입>할 수 있어요.",
    "마을에 가입하면 마을 레벨에 따라 다양한 혜택도 받을 수 있어요. 물론, 가입 여부는 모험가님께서 자유롭게 선택하시면 돼요 !",
    "이번에는 모험가님의 실력을 증명할 수 있는 <티어> 시스템을 설명해 드릴게요.",
    "<일일 퀘스트>를 완료하면 난이도에 따라 <모험 EXP>를 얻을 수 있어요. 클로버의 <내 정보>에서 현재 보유한 EXP와 다음 티어에 필요한 EXP를 확인할 수 있답니다.",
    "필요한 EXP를 채웠다면 저에게 <승급 신청>을 해 주세요. 승급할 때는 골드와 젬을 제출해야 하고, 특정 티어에서는 <시험의 인장>도 필요해요. 모험 EXP는 승급해도 줄어들지 않아요 !",
    "모험가님은 벌써 나무 티어에 필요한 EXP를 모으셨네요 ! 튜토리얼이 끝나면 저에게 다시 말을 걸어 승급을 신청해 보세요. 골드 5,000도 준비해 주시면 돼요. 마지막으로, 시험의 인장을 얻는 방법을 알려드릴게요.",
    "<시험의 인장>은 제작대에서 이름을 검색하면 제작법을 확인할 수 있어요. 높은 티어에 필요한 인장일수록 재료를 구하기 어려워지니, 모험하면서 차근차근 준비해 보세요 !",
    "이것으로 튜토리얼이 모두 끝났어요 ! 끝까지 함께해 주셔서 감사합니다. 모험 중 궁금한 점이 생기면 채팅으로 다른 모험가님들께도 물어보세요.",
    "이제 무엇을 하면 좋을지는 <메인 퀘스트>에 적어 둘게요. 모험가님의 여정에 행운이 함께하길 바라요 !",
];

function addProgressTag(player, tag) {
    player.addTag(tag);
    if (!player.hasTag(tag)) throw new Error("튜토리얼 진행 태그를 저장하지 못했습니다: " + tag);
}

export function isTutorialActive(player) {
    return player.hasTag(TUTORIAL_TAGS.started) && !player.hasTag(TUTORIAL_TAGS.complete);
}
export function isTutorialSceneActive(player) { return sessions.has(player.id); }
export function getTutorialStep(player) {
    const steps = player.getTags().filter(tag => tag.startsWith(STEP_PREFIX)).map(tag => Number(tag.slice(STEP_PREFIX.length))).filter(Number.isInteger);
    return steps.length ? Math.max(0, Math.min(LINES.length, Math.max(...steps))) : 0;
}
function setStep(player, step) {
    // Add the new checkpoint before removing the old one, so an interrupted write resumes forward.
    const next = STEP_PREFIX + step;
    addProgressTag(player, next);
    for (const tag of player.getTags()) if (tag.startsWith(STEP_PREFIX) && tag !== next) player.removeTag(tag);
}
export function canUseVillageMenu(player) {
    return player.hasTag(TUTORIAL_TAGS.complete) || player.hasTag(TUTORIAL_TAGS.villageUnlocked);
}
export function canVisitVillage(player) { return player.hasTag(TUTORIAL_TAGS.complete); }
export function recordTutorialCloverUse(player) {
    if (isTutorialActive(player) && getTutorialStep(player) >= 3) addProgressTag(player, TUTORIAL_TAGS.cloverUsed);
}
export function recordTutorialVillageMenu(player) {
    if (isTutorialActive(player) && getTutorialStep(player) >= 11 && canUseVillageMenu(player)) addProgressTag(player, TUTORIAL_TAGS.villageSeen);
}
export function recordTutorialDailyProgress(player, { completed, claimed }) {
    if (!isTutorialActive(player) || getTutorialStep(player) < 9) return;
    if (completed || claimed) addProgressTag(player, TUTORIAL_TAGS.dailyDone);
    if (claimed) addProgressTag(player, TUTORIAL_TAGS.dailyClaimed);
    if (player.hasTag(TUTORIAL_TAGS.dailyDone) && !player.hasTag(TUTORIAL_TAGS.dailyNotified)) {
        addProgressTag(player, TUTORIAL_TAGS.dailyNotified);
        player.sendMessage("§a오늘의 일일 퀘스트를 모두 완료했습니다 ! 모험가 협회 안내데스크에서 튜토리얼을 이어 갈 수 있습니다.");
    }
}
function refreshClaimedQuests(player) {
    try {
        const daily = JSON.parse(player.getDynamicProperty("DailyQuest") ?? "null");
        if (daily?.tutorial === true && daily.quests?.length === 5 && daily.quests.every(quest => quest.claimed)) recordTutorialDailyProgress(player, { completed: true, claimed: true });
    } catch { /* Quest storage is owned by quest.js. */ }
}
function giveClover(player) {
    if (player.hasTag(TUTORIAL_TAGS.cloverGiven)) return true;
    const container = player.getComponent("minecraft:inventory")?.container;
    if (!container) return false;
    for (let slot = 0; slot < container.size; slot++) {
        if (container.getItem(slot)?.typeId === "pa:clover") {
            addProgressTag(player, TUTORIAL_TAGS.cloverGiven);
            return true;
        }
    }
    for (let slot = 0; slot < container.size; slot++) {
        if (container.getItem(slot)) continue;
        try {
            container.setItem(slot, new ItemStack("pa:clover", 1));
            addProgressTag(player, TUTORIAL_TAGS.cloverGiven);
            return true;
        } catch (error) {
            container.setItem(slot, undefined);
            throw error;
        }
    }
    player.sendMessage("§c클로버를 받을 인벤토리 한 칸을 비운 뒤 릴리에게 다시 말을 걸어 주세요.");
    return false;
}

export function completeTutorial(player) {
    if (player.hasTag(TUTORIAL_TAGS.complete)) return true;
    if (!isTutorialActive(player) || getTutorialStep(player) < LINES.length
        || !player.hasTag(TUTORIAL_TAGS.cloverUsed) || !player.hasTag(TUTORIAL_TAGS.dailyClaimed)
        || !player.hasTag(TUTORIAL_TAGS.villageSeen)) {
        player.sendMessage("§c튜토리얼의 모든 단계를 먼저 진행해 주세요.");
        return false;
    }
    const attempted = [];
    try {
        if (!player.hasTag(TUTORIAL_TAGS.rewarded)) {
            const plan = [["Money", 10000], ["Gem", 100], ["job_unlock_ticket", 1]].map(([name, amount]) => {
                const objective = world.scoreboard.getObjective(name) ?? world.scoreboard.addObjective(name, name);
                const before = objective.getScore(player) ?? 0;
                if (before > MAX_SCORE - amount) throw Error("보유 재화 한도를 초과합니다.");
                return { objective, before, after: before + amount };
            });
            for (const change of plan) {
                attempted.push(change);
                change.objective.setScore(player, change.after);
            }
            addProgressTag(player, TUTORIAL_TAGS.rewarded);
        }
        addProgressTag(player, TUTORIAL_TAGS.complete);
    } catch (error) {
        // Once reward receipt is tagged, retry only completion, never the rewards.
        if (!player.hasTag(TUTORIAL_TAGS.rewarded)) {
            for (const change of attempted.reverse()) {
                try { change.objective.setScore(player, change.before); }
                catch (restoreError) { console.warn(`[Tutorial] 보상 복원 실패: ${restoreError}`); }
            }
        }
        console.warn(`[Tutorial] 완료 처리 실패: ${error}`);
        player.sendMessage("§c튜토리얼 보상을 지급하지 못했습니다. 재화 보유량을 확인한 뒤 릴리에게 다시 말을 걸어 주세요.");
        return false;
    }
    player.sendMessage("§a튜토리얼을 완료했습니다 !");
    player.sendMessage("§e보상: 직업 확장 티켓 1장 · 골드 10,000 · 젬 100");
    player.sendMessage("§a이제 릴리에게 나무 티어 승급을 신청하고 마을 방문 기능을 이용할 수 있습니다.");
    return true;
}

export async function continueTutorial(player) {
    if (!isTutorialActive(player) || sessions.has(player.id)) return;
    sessions.add(player.id);
    const revision = revisions.get(player.id) ?? 0;
    try {
        while (player.isValid && isTutorialActive(player) && revision === (revisions.get(player.id) ?? 0)) {
            const step = getTutorialStep(player);
            if (step >= 2 && !giveClover(player)) return;
            if (step === 3 && !player.hasTag(TUTORIAL_TAGS.cloverUsed)) {
                player.sendMessage("클로버를 먼저 열어 주세요 !\n§7(클로버를 들고 우클릭하거나 길게 누르세요.)");
                return;
            }
            if (step === 9) {
                refreshClaimedQuests(player);
                if (!player.hasTag(TUTORIAL_TAGS.dailyDone)) {
                    player.sendMessage("§e일일 퀘스트 다섯 개를 모두 완료한 뒤 릴리에게 다시 와 주세요 !");
                    return;
                }
                if (!player.hasTag(TUTORIAL_TAGS.dailyClaimed)) {
                    player.sendMessage("§e일일 퀘스트 다섯 개의 보상까지 모두 받은 뒤 릴리에게 다시 와 주세요 !");
                    return;
                }
            }
            if (step >= 11 && !player.hasTag(TUTORIAL_TAGS.villageUnlocked)) {
                addProgressTag(player, TUTORIAL_TAGS.villageUnlocked);
                player.sendMessage("§a마을이 해금되었습니다. 클로버를 열어 마을 메뉴로 이동하세요.");
            }
            if (step === 11 && !player.hasTag(TUTORIAL_TAGS.villageSeen)) {
                player.sendMessage("§e클로버를 열어 마을 메뉴를 살펴본 뒤 릴리에게 다시 말을 걸어 주세요 !");
                return;
            }
            if (step >= LINES.length) { completeTutorial(player); return; }
            const result = await showNpcNarration(player, { name: "릴리", text: LINES[step], choice: step === LINES.length - 1 ? "<완료>" : "<다음>" });
            if (result.canceled || !player.isValid || revision !== (revisions.get(player.id) ?? 0)) return;
            setStep(player, step + 1);
            if (step === 2) return;
            if (step === 8) { refreshClaimedQuests(player); return; }
            // Let the loop persist the village unlock immediately after the introduction.
        }
    } catch (error) {
        console.warn(`[Tutorial] 진행 실패: ${error}`);
        if (player.isValid) player.sendMessage("§c튜토리얼 진행이 중단되었습니다. 릴리에게 다시 말을 걸어 주세요.");
    } finally {
        sessions.delete(player.id);
    }
}
export async function startTutorial(player) {
    if (player.hasTag(TUTORIAL_TAGS.complete)) {
        player.sendMessage("§e이미 튜토리얼을 완료했습니다.");
        return;
    }
    addProgressTag(player, TUTORIAL_TAGS.started);
    await continueTutorial(player);
}

system.afterEvents.scriptEventReceive.subscribe(event => {
    const player = event.sourceEntity;
    if (player?.typeId !== "minecraft:player") return;
    if (event.id === "pa:tutorial_start") system.run(() => { void startTutorial(player); });
    if (event.id === "pa:tutorial_complete") system.run(() => completeTutorial(player));
});

export function resetTutorial(player) {
    if (!player.isValid) return;
    revisions.set(player.id, (revisions.get(player.id) ?? 0) + 1);
    if (sessions.has(player.id)) uiManager.closeAllForms(player);
    // Replay progress without paying the clover or completion rewards a second time.
    for (const tag of player.getTags()) {
        if ((tag.startsWith("pa_tutorial:") || tag === TUTORIAL_TAGS.complete)
            && tag !== TUTORIAL_TAGS.cloverGiven && tag !== TUTORIAL_TAGS.rewarded) player.removeTag(tag);
    }
    addProgressTag(player, TUTORIAL_TAGS.started);
    setStep(player, 0);
    const saved = player.getDynamicProperty("DailyQuest");
    if (typeof saved === "string") {
        const daily = JSON.parse(saved);
        if (Array.isArray(daily?.quests)) {
            daily.quests = createTutorialDailyQuests(daily.quests);
            daily.tutorial = true;
            player.setDynamicProperty("DailyQuest", JSON.stringify(daily));
        }
    }
    player.sendMessage("§a튜토리얼 진행을 초기화했습니다. 릴리에게 말을 걸면 처음부터 시작합니다.");
    player.sendMessage("§7이미 받은 클로버·완료 보상·오늘의 일퀘 보상은 다시 지급되지 않습니다.");
}

system.beforeEvents.startup.subscribe(event => {
    event.customCommandRegistry.registerCommand({
        name: "custom:튜토리얼초기화",
        description: "내 튜토리얼을 처음부터 다시 진행합니다. 받은 보상은 유지됩니다.",
        permissionLevel: CommandPermissionLevel.Any,
    }, origin => {
        const player = origin.sourceEntity;
        if (player?.typeId !== "minecraft:player") return { status: CustomCommandStatus.Failure, message: "플레이어만 사용할 수 있습니다." };
        system.run(() => {
            try { resetTutorial(player); }
            catch (error) {
                console.warn(`[Tutorial] 초기화 실패: ${error}`);
                if (player.isValid) player.sendMessage("§c튜토리얼 초기화 중 오류가 발생했습니다. 다시 시도해 주세요.");
            }
        });
        return { status: CustomCommandStatus.Success };
    });
});
