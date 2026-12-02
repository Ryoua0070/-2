const objective = (key, text, goal = 1, early = false, extra = {}) => Object.freeze({ key, text, goal, early, ...extra });
const jobObjectives = level => [
    ["FarmerLv", "농부", "테오"], ["ChefLv", "요리사", "에밀리"],
    ["MinerLv", "광부", "알프레드"], ["AlchemistLv", "연금술사", "라스티야"],
].map(([score, job, name]) => objective(score + "_" + level,
    level === 1 ? name + "에게 말을 걸어 <" + job + "> 직업을 해금하세요" : "<" + job + ">의 레벨을 " + level + "로 올리세요",
    1, false, { score, level }));

export const MAIN_QUEST_TRACKS = Object.freeze([
    Object.freeze([
        { id: "1-1", title: "야생 기초 생활", gold: 2000, objectives: [
            objective("iron_pickaxe", "철 곡괭이를 만드세요", 1, true),
            objective("iron_armor", "철 갑옷을 착용해 전신을 감싸세요", 4),
            objective("smelters", "용광로와 훈연기를 각각 제작하세요", 2, true, { sources: ["blast_furnace", "smoker"] }),
        ] },
        { id: "1-2", title: "더욱 좋은 것으로", gold: 5000, objectives: [
            objective("diamond", "다이아몬드를 채광하세요"),
            objective("diamond_pickaxe", "다이아몬드 곡괭이를 제작하세요", 1, true),
            objective("obsidian", "흑요석을 채광하세요"),
            objective("enchanting_table", "인챈트 테이블과 상호작용하세요"),
        ] },
        { id: "1-3", title: "새로운 곳으로", gold: 7000, objectives: [
            objective("nether", "네더에 입장하세요"),
            objective("quartz", "석영을 채광하세요", 32),
            objective("blaze", "블레이즈를 처치하세요", 2),
        ] },
        { id: "1-4", title: "숙련된 야생 전문가", gold: 25000, objectives: [
            objective("ancient_debris", "고대 잔해를 채광하세요", 4),
            objective("netherite_tool", "네더라이트 도구 하나를 제작하세요", 1, true),
            objective("end_raid_reward", "엔드 레이드에 참여해 보상을 획득하세요", 1, true),
        ] },
        { id: "1-5", title: "여정의 끝", gold: 100000, objectives: [
            objective("elytra", "겉날개를 제작하세요", 1, true),
            objective("unlimited_firework", "충전형 무제한 폭죽을 제작하세요", 1, true),
            objective("master_tier", "최고 티어를 달성하세요", 1, true),
        ] },
    ].map(quest => Object.freeze({ ...quest, objectives: Object.freeze(quest.objectives) }))),
    Object.freeze(["직업 기초 생활", "초급자", "숙련자", "전문가", "마스터"].map((title, index) => Object.freeze({
        id: "2-" + (index + 1), title, gold: null, objectives: Object.freeze(jobObjectives(index + 1)),
    }))),
]);
