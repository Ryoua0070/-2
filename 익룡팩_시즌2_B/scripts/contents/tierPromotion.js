import { world, system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import {
    TUTORIAL_COMPLETE_TAG,
    getAdventurerTier,
    getNextAdventurerTier,
    getTierBonusStats,
    formatTierUnlockBonus,
    normalizeTierLevel,
} from "./tierConfig.js";

const BASE_PLAYER_MAX_HEALTH = 20;
const TIER_HEALTH_EVENTS = new Map([
    [20, "pa:set_tier_health_20"],
    [24, "pa:set_tier_health_24"],
    [28, "pa:set_tier_health_28"],
    [32, "pa:set_tier_health_32"],
]);

/** 플레이어의 현재 티어에 맞춰 영구 최대 체력 component_group을 동기화한다. */
export function syncPlayerTierHealth(player) {
    if (!player?.isValid) return;
    const level = getPlayerTierLevel(player);
    const targetMax = BASE_PLAYER_MAX_HEALTH + getTierBonusStats(level).maxHealth;
    const eventName = TIER_HEALTH_EVENTS.get(targetMax);
    if (!eventName) return;

    const health = player.getComponent("minecraft:health");
    if (!health) return;

    const prevBaseMax = Math.round(health.defaultValue ?? BASE_PLAYER_MAX_HEALTH);
    if (prevBaseMax === targetMax) return;

    const prevCurrent = health.currentValue;
    try {
        player.triggerEvent(eventName);
        if (Number.isFinite(prevCurrent) && prevCurrent > 0) {
            const delta = Math.max(0, targetMax - prevBaseMax);
            const restored = Math.min(prevCurrent + delta, health.effectiveMax ?? targetMax);
            health.setCurrentValue(restored);
        }
    } catch (error) {
        console.warn(`[TierPromotion] 최대 체력 동기화 실패: ${error}`);
    }
}

const MAX_SCORE = 2147483647;
const activePlayers = new Set();

function score(player, name) {
    return world.scoreboard.getObjective(name)?.getScore(player.scoreboardIdentity ?? player) ?? 0;
}

export function getPlayerTierLevel(player) {
    return normalizeTierLevel(score(player, "Level"));
}

function getSealSlot(player, seal) {
    if (!seal) return undefined;
    const container = player.getComponent("minecraft:inventory")?.container;
    if (!container) return undefined;
    for (let slot = 0; slot < container.size; slot++) {
        const item = container.getItem(slot);
        if (item?.typeId === seal && item.amount > 0) return { container, slot, item };
    }
    return undefined;
}

function failure(message) {
    return { success: false, message: "§c[티어 승급] " + message };
}

export function tryPromoteTier(player, expectedLevel) {
    if (!player.isValid || !player.scoreboardIdentity) return failure("플레이어 정보를 확인할 수 없습니다.");
    const level = getPlayerTierLevel(player);
    if (level !== expectedLevel) return failure("티어가 변경되었습니다. 다시 신청해 주세요.");
    const next = getNextAdventurerTier(level);
    if (!next) return failure("이미 최고 티어인 마스터입니다.");
    const exp = score(player, "TierExp");
    const gold = score(player, "Money");
    const gems = score(player, "Gem");
    if (exp < next.exp) return failure(`모험 EXP가 부족합니다. (${exp.toLocaleString()}/${next.exp.toLocaleString()})`);
    if (next.tutorial && !player.hasTag(TUTORIAL_COMPLETE_TAG)) return failure("튜토리얼 마지막 퀘스트까지 완료해 주세요.");
    if (gold < next.gold) return failure(`골드가 부족합니다. (${gold.toLocaleString()}/${next.gold.toLocaleString()})`);
    if (gems < next.gems) return failure(`젬이 부족합니다. (${gems.toLocaleString()}/${next.gems.toLocaleString()})`);
    const sealSlot = getSealSlot(player, next.seal);
    if (next.seal && !sealSlot) return failure(`${next.sealName} 1개가 필요합니다.`);
    const rewardTickets = next.unlockTickets ?? 0;
    const currentTickets = score(player, "job_unlock_ticket");
    if (rewardTickets && currentTickets > MAX_SCORE - rewardTickets) return failure("직업 확장 티켓 보유 한도를 초과합니다.");

    // await 없이 재화 제출, 보상 지급, 티어 변경을 한 번에 처리한다.
    const changes = [];
    const attempted = [];
    let sealAttempted = false;
    try {
        const plan = [];
        if (next.gold) plan.push(["Money", gold, gold - next.gold]);
        if (next.gems) plan.push(["Gem", gems, gems - next.gems]);
        if (rewardTickets) plan.push(["job_unlock_ticket", currentTickets, currentTickets + rewardTickets]);
        plan.push(["Level", score(player, "Level"), next.level]);
        for (const [name, before, after] of plan) {
            const objective = world.scoreboard.getObjective(name) ?? world.scoreboard.addObjective(name, name);
            changes.push({ objective, before, after });
        }
        if (sealSlot) {
            const remaining = sealSlot.item.amount > 1 ? sealSlot.item.clone() : undefined;
            if (remaining) remaining.amount--;
            sealAttempted = true;
            sealSlot.container.setItem(sealSlot.slot, remaining);
        }
        for (const change of changes) {
            attempted.push(change);
            change.objective.setScore(player.scoreboardIdentity, change.after);
        }
    } catch (error) {
        for (const change of attempted.reverse()) {
            try { change.objective.setScore(player.scoreboardIdentity, change.before); }
            catch (restoreError) { console.warn(`[TierPromotion] 점수 복원 실패: ${restoreError}`); }
        }
        if (sealAttempted) {
            try { sealSlot.container.setItem(sealSlot.slot, sealSlot.item); }
            catch (restoreError) { console.warn(`[TierPromotion] 인장 복원 실패: ${restoreError}`); }
        }
        console.warn(`[TierPromotion] 승급 실패: ${error}`);
        return failure("처리에 실패했습니다. 다시 신청해 주세요.");
    }
    syncPlayerTierHealth(player);
    const bonusText = formatTierUnlockBonus(next);
    const extraParts = [];
    if (rewardTickets) extraParts.push(`직업 확장 티켓 ${rewardTickets}장`);
    if (bonusText) extraParts.push(bonusText);
    const extraSuffix = extraParts.length > 0 ? ` (${extraParts.join(" · ")})` : "";
    return { success: true, message: `§a[티어 승급] ${next.name} 티어로 승급했습니다 !${extraSuffix}` };
}

const CHECK_OK_ICON = "textures/ui/pa_tier_promotion/check_ok";
const CHECK_NO_ICON = "textures/ui/pa_tier_promotion/check_no";
const PROMOTION_CONFIRM_INDEX = 8;

function buildPromotionChecklist(player, next) {
    const exp = score(player, "TierExp");
    const gold = score(player, "Money");
    const gems = score(player, "Gem");
    const items = [
        {
            ok: exp >= next.exp,
            text: `모험 EXP (유지): ${exp.toLocaleString()} / ${next.exp.toLocaleString()}`,
        },
        {
            ok: gold >= next.gold,
            text: `골드 제출: ${gold.toLocaleString()} / ${next.gold.toLocaleString()}`,
        },
        {
            ok: gems >= next.gems,
            text: `젬 제출: ${gems.toLocaleString()} / ${next.gems.toLocaleString()}`,
        },
    ];
    if (next.tutorial) {
        items.push({
            ok: player.hasTag(TUTORIAL_COMPLETE_TAG),
            text: "튜토리얼 마지막 퀘스트 완료",
        });
    }
    if (next.seal) {
        items.push({
            ok: Boolean(getSealSlot(player, next.seal)),
            text: `${next.sealName} 1개 제출`,
        });
    }
    return items.slice(0, 5);
}

export async function showTierPromotion(player) {
    if (activePlayers.has(player.id)) return;
    activePlayers.add(player.id);
    try {
        if (!player.isValid) return;
        const level = getPlayerTierLevel(player);
        const next = getNextAdventurerTier(level);
        if (!next) {
            const form = new ActionFormData()
                .title("pa_tier_promotion")
                .button("티어 승급")
                .button("§h마스터\n§8최고의 실력을 인정받은 전설적인 모험가입니다 !");
            for (let i = 0; i < 6; i++) form.button("");
            form.button("").button("돌아가기");
            await form.show(player);
            return;
        }
        const checklist = buildPromotionChecklist(player, next);
        const form = new ActionFormData()
            .title("pa_tier_promotion")
            .button("티어 승급 신청")
            .button(`§h${getAdventurerTier(level).name} → ${next.name}\n§8${next.description}`);
        for (let i = 0; i < 5; i++) {
            const entry = checklist[i];
            if (entry) form.button(entry.text, entry.ok ? CHECK_OK_ICON : CHECK_NO_ICON);
            else form.button("");
        }
        const rewardParts = [];
        if (next.unlockTickets) rewardParts.push(`직업 확장 티켓 ${next.unlockTickets}장`);
        const bonusText = formatTierUnlockBonus(next);
        if (bonusText) rewardParts.push(bonusText);
        form.button(rewardParts.length > 0 ? `승급 보상: ${rewardParts.join(" · ")}` : "");
        form.button("제출하고 승급하기");
        form.button("다음에 올게요");
        const result = await form.show(player);
        if (result.canceled || result.selection !== PROMOTION_CONFIRM_INDEX) return;
        const promotion = tryPromoteTier(player, level);
        if (player.isValid) player.sendMessage(promotion.message);
    } catch (error) {
        console.warn(`[TierPromotion] 화면 표시 실패: ${error}`);
    } finally {
        activePlayers.delete(player.id);
    }
}

// 기존 티어를 보존하고, 신규/미설정 플레이어만 새싹(1)으로 초기화한다.
function initializeTier(player) {
    if (!player.isValid) return;
    const objective = world.scoreboard.getObjective("Level") ?? world.scoreboard.addObjective("Level", "Level");
    if ((objective.getScore(player) ?? 0) < 1) objective.setScore(player, 1);
    syncPlayerTierHealth(player);
}
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (initialSpawn) {
        system.run(() => initializeTier(player));
    } else {
        system.run(() => syncPlayerTierHealth(player));
    }
});
system.run(() => { for (const player of world.getPlayers()) initializeTier(player); });
system.runInterval(() => {
    for (const player of world.getPlayers()) syncPlayerTierHealth(player);
}, 20);
