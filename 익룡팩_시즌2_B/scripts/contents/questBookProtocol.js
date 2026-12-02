export const QUEST_BOOK_FIELDS = Object.freeze({ title: 0, description: 1, progress: 2, ratio: 3, reward: 4, claim: 5 });
export const QUEST_BOOK_HEADER_COUNT = 3;
export const QUEST_BOOK_ENTRY_COUNT = 7;
export const QUEST_BOOK_FIELD_COUNT = 6;
export const QUEST_BOOK_PERCENTAGE_OFFSET = QUEST_BOOK_HEADER_COUNT + QUEST_BOOK_ENTRY_COUNT * QUEST_BOOK_FIELD_COUNT;
export const QUEST_BOOK_WEEKLY_RESET_INDEX = QUEST_BOOK_PERCENTAGE_OFFSET + QUEST_BOOK_ENTRY_COUNT;
export const QUEST_BOOK_WEEKLY_ALL_INDEX = QUEST_BOOK_WEEKLY_RESET_INDEX + 1;
export const QUEST_BOOK_WEEKLY_ENTRY_OFFSET = QUEST_BOOK_WEEKLY_ALL_INDEX + 1;
export const QUEST_BOOK_WEEKLY_ENTRY_COUNT = 5;
export const QUEST_BOOK_MAIN_ROW_OFFSET = QUEST_BOOK_WEEKLY_ENTRY_OFFSET + QUEST_BOOK_WEEKLY_ENTRY_COUNT * (QUEST_BOOK_FIELD_COUNT + 1);
export const QUEST_BOOK_BUTTON_COUNT = QUEST_BOOK_MAIN_ROW_OFFSET + 2;
export const questBookFieldIndex = (entry, field) => QUEST_BOOK_HEADER_COUNT + entry * QUEST_BOOK_FIELD_COUNT + QUEST_BOOK_FIELDS[field];

// Every visible tab receives its data in one ActionForm. Only claim/close slots are actions.
export function buildQuestBookPayload(snapshot) {
    const buttons = [
        { text: snapshot.resetText ?? "" },
        { text: snapshot.hasDailyRewards ? "모두 받기" : "" },
        { text: "닫기" },
    ];
    const actions = new Map([[2, { type: "close" }]]);
    if (snapshot.hasDailyRewards) actions.set(1, { type: "all", daily: snapshot.daily, focus: "d0" });
    const entries = [...snapshot.dailyEntries, ...snapshot.mainEntries];
    if (entries.length !== QUEST_BOOK_ENTRY_COUNT) throw Error("Quest book requires five daily and two main entries.");
    const percentages = [];
    entries.forEach((entry, index) => {
        const complete = completionRatio(entry);
        percentages.push({ text: Math.floor(complete * 100) + "%%" });
        buttons.push(...questFields(entry, complete));
        if (entry.canClaim) actions.set(questBookFieldIndex(index, "claim"), index < 5
            ? { type: "daily", daily: snapshot.daily, id: entry.id, focus: "d" + index }
            : { type: "main", track: index - 5, id: entry.id, focus: "m" + (index - 5) });
    });
    // Append display slots so existing claim and navigation indices stay fixed.
    buttons.push(...percentages, { text: snapshot.weeklyResetText }, { text: snapshot.hasWeeklyRewards ? "모두 받기" : "" });
    if (snapshot.weeklyEntries.length !== QUEST_BOOK_WEEKLY_ENTRY_COUNT) throw Error("Quest book requires five weekly entries.");
    if (snapshot.hasWeeklyRewards) actions.set(QUEST_BOOK_WEEKLY_ALL_INDEX, { type: "weekly_all", weekly: snapshot.weekly, focus: "w0" });
    snapshot.weeklyEntries.forEach((entry, index) => {
        const complete = completionRatio(entry);
        const claimIndex = buttons.length + QUEST_BOOK_FIELDS.claim;
        buttons.push(...questFields(entry, complete), { text: Math.floor(complete * 100) + "%%" });
        if (entry.canClaim) actions.set(claimIndex, { type: "weekly", weekly: snapshot.weekly, id: entry.id, focus: "w" + index });
    });
    const mainRowTitles = ["1. 광활한 세계", "2. 생업 전선"];
    buttons.push(...snapshot.mainEntries.map((entry, index) => ({
        text: mainRowTitles[index],
        icon: entry.icon ?? "",
    })));
    return { buttons, actions };
}
function completionRatio(entry) {
    return Math.max(0, Math.min(1, entry.maximum > 0 ? entry.value / entry.maximum : 0));
}

function questFields(entry, complete) {
    return [
        { text: entry.title, icon: entry.icon ?? "" },
        { text: entry.description },
        { text: entry.progress },
        { text: String(Math.floor(complete * 10)) },
        { text: entry.reward },
        { text: entry.claimLabel },
    ];
}
