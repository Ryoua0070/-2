import { buildQuestBookPayload, QUEST_BOOK_BUTTON_COUNT } from "./questBookProtocol.js";

export const CLOVER_MENU_COUNT = 8;
export const CLOVER_PROFILE_COUNT = 49;
export const CLOVER_PROFILE_RETURN_INDEX = CLOVER_PROFILE_COUNT;
export const CLOVER_PROFILE_UNEQUIP_ALL_INDEX = CLOVER_PROFILE_RETURN_INDEX + 1;
export const CLOVER_QUEST_RETURN_INDEX = QUEST_BOOK_BUTTON_COUNT;

const FOCUS = new Set(["d0", "d1", "d2", "d3", "d4", "m0", "m1", "w0", "w1", "w2", "w3", "w4"]);
export function cloverPageKey(page = "home", focus = "d0") {
    return page === "profile" ? "profile" : page === "quest" ? "q_" + (FOCUS.has(focus) ? focus : "d0") : "home";
}

export function buildCloverHomePayload(isAdmin) {
    const buttons = [
        { text: " " }, { text: "§6기타", icon: "textures/formicon/CB01" },
        { text: "§6퀘스트", icon: "textures/formicon/CB02" }, { text: " " },
        { text: " " }, { text: "§6텔레포트", icon: "textures/formicon/CB03" },
        { text: " " }, { text: isAdmin ? " " : "", icon: isAdmin ? "textures/assets/admin_icon" : "" },
    ];
    const actions = new Map([
        [0, { type: "page", page: "profile" }],
        [2, { type: "page", page: "quest" }],
        [6, { type: "exit" }],
    ]);
    for (const index of [1, 3, 4, 5, ...(isAdmin ? [7] : [])]) actions.set(index, { type: "menu", index });
    return { title: "clover_home", buttons, actions };
}

export function buildCloverProfilePayload(profileButtons) {
    if (profileButtons.length !== CLOVER_PROFILE_COUNT) throw Error(`Clover profile requires ${CLOVER_PROFILE_COUNT} data slots.`);
    const buttons = [...profileButtons, { text: " " }, { text: "전체 해제" }];
    const actions = new Map([
        [2, { type: "nickname" }],
        [CLOVER_PROFILE_RETURN_INDEX, { type: "page", page: "home" }],
        [CLOVER_PROFILE_UNEQUIP_ALL_INDEX, { type: "unequip_all_artifacts" }],
    ]);
    for (let slot = 1; slot <= 3; slot++) actions.set(4 + slot, { type: "artifact", slot });
    return { title: "clover_profile", buttons, actions };
}

export function buildCloverQuestPayload(questSnapshot) {
    const quest = buildQuestBookPayload(questSnapshot);
    const buttons = [...quest.buttons, { text: " " }];
    const actions = new Map([[CLOVER_QUEST_RETURN_INDEX, { type: "page", page: "home" }]]);
    for (const [index, action] of quest.actions) {
        if (action.type !== "close") actions.set(index, { type: "quest", action });
    }
    return { title: "clover_quest", buttons, actions };
}
