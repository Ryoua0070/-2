export const TUTORIAL_COMPLETE_TAG = "tutorial_complete";

// EXP는 누적 숙련도이며, gold/gems/seal만 승급 시 제출한다.
// bonusCr / bonusCdm / bonusMaxHealth는 해당 티어 도달 시 새로 해금되는 능력치이며,
// 실제 적용 능력치는 1티어부터 현재 티어까지 누적 합산된다.
export const ADVENTURER_TIERS = Object.freeze([
    { level: 1, name: "새싹", description: "이제 막 첫 모험을 시작하는 모험가.", exp: 0, gold: 0, gems: 0, bonusCr: 0, bonusCdm: 0, bonusMaxHealth: 0 },
    { level: 2, name: "나무", description: "야생에 적응하며 경험을 쌓기 시작한 모험가.", exp: 500, gold: 5000, gems: 0, tutorial: true, unlockTickets: 2, bonusCr: 5, bonusCdm: 0, bonusMaxHealth: 0 },
    { level: 3, name: "브론즈", description: "초급 모험가로 인정받은 모험가.", exp: 5000, gold: 10000, gems: 0, seal: "pa:trial_seal_beginner", sealName: "초급 시험의 인장", bonusCr: 0, bonusCdm: 0, bonusMaxHealth: 4 },
    { level: 4, name: "실버", description: "다양한 경험을 쌓은 숙련된 모험가.", exp: 10000, gold: 150000, gems: 10, bonusCr: 0, bonusCdm: 10, bonusMaxHealth: 0 },
    { level: 5, name: "골드", description: "누구나 인정하는 상급 모험가.", exp: 30000, gold: 500000, gems: 25, seal: "pa:trial_seal_intermediate", sealName: "중급 시험의 인장", bonusCr: 0, bonusCdm: 0, bonusMaxHealth: 4 },
    { level: 6, name: "다이아", description: "수많은 모험을 극복한 베테랑 모험가.", exp: 50000, gold: 1000000, gems: 50, bonusCr: 5, bonusCdm: 10, bonusMaxHealth: 0 },
    { level: 7, name: "마스터", description: "최고의 실력을 인정받은 전설적인 모험가.", exp: 100000, gold: 5000000, gems: 500, seal: "pa:trial_seal_advanced", sealName: "상급 시험의 인장", bonusCr: 0, bonusCdm: 0, bonusMaxHealth: 4 },
].map(tier => Object.freeze(tier)));

export function normalizeTierLevel(value) {
    return Number.isFinite(value) ? Math.max(1, Math.min(7, Math.floor(value))) : 1;
}

export function getAdventurerTier(value) {
    return ADVENTURER_TIERS[normalizeTierLevel(value) - 1];
}

export function getNextAdventurerTier(value) {
    return ADVENTURER_TIERS[normalizeTierLevel(value)];
}

/** 1티어부터 현재 티어까지의 누적 추가 능력치(치명타 확률%, 치명타 피해%, 영구 최대 체력) */
export function getTierBonusStats(value) {
    const level = normalizeTierLevel(value);
    let cr = 0;
    let cdm = 0;
    let maxHealth = 0;
    for (let i = 0; i < level; i++) {
        const tier = ADVENTURER_TIERS[i];
        cr += tier.bonusCr ?? 0;
        cdm += tier.bonusCdm ?? 0;
        maxHealth += tier.bonusMaxHealth ?? 0;
    }
    return { cr, cdm, maxHealth };
}

/** 특정 티어 도달 시 새로 해금되는 능력치 설명 텍스트 */
export function formatTierUnlockBonus(tier) {
    if (!tier) return "";
    const parts = [];
    if (tier.bonusCr > 0) parts.push(`치명타 확률 +${tier.bonusCr}%`);
    if (tier.bonusCdm > 0) parts.push(`치명타 피해 +${tier.bonusCdm}%`);
    if (tier.bonusMaxHealth > 0) parts.push(`최대 체력 영구 +${tier.bonusMaxHealth}`);
    return parts.join(" · ");
}
