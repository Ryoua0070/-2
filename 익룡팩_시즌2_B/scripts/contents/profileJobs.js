// Collection indices 8..35: four local UI tabs, seven display-only entries each.
// Collection indices 44..47: four 50-step progress bar tokens ("p" + "a"*N) for each job tab.
const JOB_EXP_BAR_STEPS = 50;

function buildJobExpBarToken(value, maximum, full = false) {
    if (full) return "p" + "a".repeat(JOB_EXP_BAR_STEPS);
    if (maximum <= 0 || value <= 0) return "p";
    const progress = Math.max(0, Math.min(1, value / maximum));
    const steps = Math.round(progress * JOB_EXP_BAR_STEPS);
    return "p" + "a".repeat(Math.max(1, steps));
}
// Values are a snapshot taken when the profile is opened; tab clicks stay client-side.
export function appendProfileJobButtons(form, player, score) {
    const farmer = score(player, "FarmerLv");
    const farmerExp = score(player, "FarmerExp");
    const requirement = [0, 500, 2000, 5000, 20000][farmer];
    const miner = score(player, "MinerLv");
    const minerExp = score(player, "MinerExp");
    const minerRequirement = [0, 500, 2000, 5000, 20000][miner];
    const chef = score(player, "ChefLv");
    const chefExp = score(player, "ChefExp");
    const chefRequirement = [0, 500, 2000, 5000, 20000][chef];
    const alchemist = score(player, "AlchemistLv");
    const alchemistExp = score(player, "AlchemistExp");
    const alchemistRequirement = [0, 500, 2000, 5000, 20000][alchemist];
    const jobs = [
        ["농사", farmer, farmer >= 5 ? `EXP ${farmerExp} · 최고 레벨` : farmer > 0 ? `EXP ${farmerExp} / ${requirement}` : "직업 미해금", [
            "1 LV · 직업 배우기\n농부 전용 상점 이용",
            "2 LV · 초보 숙련가\n수확물 판매 시 20%% 추가 수익",
            "3 LV · 중급 숙련가\n수확 시 30%% 확률로 같은 작물 1개 추가",
            "4 LV · 고급 숙련가\n괭이 수확 범위 증가 ( 5 × 5 )",
            "5 LV · 직업 장인\n수확 시 낮은 확률로 §5특수 작물 §r획득\n§5[특수] 골드 - 기존 작물의 50배 가격\n§5[특수] 레인보우 - 기존 작물의 100배 가격"
        ]],
        ["채광", miner, miner >= 5 ? `EXP ${minerExp} · 최고 레벨` : miner > 0 ? `EXP ${minerExp} / ${minerRequirement}` : "직업 미해금", [
            "1 LV · 직업 배우기\n광부 전용 상점 오픈",
            "2 LV · 초보 숙련가\n광물·돌 채굴 시 피버 게이지 충전\n100%% 도달 시 성급함 III (15초) 발동",
            "3 LV · 중급 숙련가\n광물 판매 시 20%% 추가 수익",
            "4 LV · 고급 숙련가\n광산 입장권 구매 및 사용 오픈",
            "5 LV · 직업 장인\n광물 채굴 시 10%% 확률로 광물 골렘 소환"
        ]],
        ["요리", chef, chef >= 5 ? `EXP ${chefExp} · 최고 레벨` : chef > 0 ? `EXP ${chefExp} / ${chefRequirement}` : "직업 미해금", [
            "1 LV · 직업 배우기\n요리사 전용 상점 오픈",
            "2 LV · 초보 숙련가\n레시피 해금 · 판매 수익 10%% 추가",
            "3 LV · 중급 숙련가\n레시피 해금",
            "4 LV · 고급 숙련가\n레시피 해금 · 판매 수익 20%% 추가",
            "5 LV · 직업 장인\n레시피 해금, 요리 완료 시 10%% 확률로 요리에 *§5미슐랭 효과 §r부여\n*§5[미슐랭 효과] §r: 기존 판매가의 10배"
        ]],
        ["연금술", alchemist, alchemist >= 5 ? `EXP ${alchemistExp} · 최고 레벨` : alchemist > 0 ? `EXP ${alchemistExp} / ${alchemistRequirement}` : "직업 미해금", [
            "1 LV · 직업 배우기\n연금술사 전용 상점 오픈",
            "2 LV · 초보 숙련가\n양조 완료 시 30%% 확률로 양조 재료 반환",
            "3 LV · 중급 숙련가\n해로운 상태이상 부여 시 60%% 확률로 즉시 정화",
            "4 LV · 고급 숙련가\n강화 포션 레시피 구매 및 제작 가능",
            "5 LV · 직업 장인\n아티팩트 제작 해금"
        ]]
    ];
    for (const [jobIndex, [title, level, status, rows]] of jobs.entries()) {
        form.button(`§f${title}`);
        const detail = jobIndex === 0 && level > 0 && level < 5 ? status + " · " + Math.max(0, requirement - farmerExp) + " 남음" : jobIndex === 1 && level > 0 && level < 5 ? status + " · " + Math.max(0, minerRequirement - minerExp) + " 남음" : jobIndex === 2 && level > 0 && level < 5 ? status + " · " + Math.max(0, chefRequirement - chefExp) + " 남음" : jobIndex === 3 && level > 0 && level < 5 ? status + " · " + Math.max(0, alchemistRequirement - alchemistExp) + " 남음" : status;
        form.button(`§fLv. ${level}\n\n\n§h${level <= 0 ? "직업 미해금" : detail}`);
        for (const [rowIndex, row] of rows.entries()) {
            const requiredLevel = rowIndex + 1;
            const iconName = level < requiredLevel ? "job_lv_icon_lock" : "job_lv_icon";
            form.button(`§0${row.replace("\n", "\n§8")}`, `textures/assets/job_info/${iconName} (${requiredLevel})`);
        }
    }
    // Keep these eight overlay entries at 36–43.
    for (const [, level] of jobs) {
        form.button("", level <= 0 ? "textures/assets/job_info/locked_job" : "");
        form.button(level <= 0 ? "§f해금되지 않은 직업입니다" : "");
    }
    // Append four job EXP progress bar tokens at collection indices 44–47.
    form.button(farmer > 0 ? buildJobExpBarToken(farmerExp, requirement, farmer >= 5) : "p");
    form.button(miner > 0 ? buildJobExpBarToken(minerExp, minerRequirement, miner >= 5) : "p");
    form.button(chef > 0 ? buildJobExpBarToken(chefExp, chefRequirement, chef >= 5) : "p");
    form.button(alchemist > 0 ? buildJobExpBarToken(alchemistExp, alchemistRequirement, alchemist >= 5) : "p");
}
