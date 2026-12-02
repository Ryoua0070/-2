const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm"), assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const rp = path.resolve(root, "../../development_resource_packs/익룡팩_시즌2_R");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const body = s => s.replace(/^import .*;\r?\n/gm, "").replace(/\bexport /g, "");
function snapshot() {
    return { resetText: "매일 00:00\n다음 초기화 까지 : 03 : 02 : 01", hasDailyRewards: true,
        weeklyResetText: "월요일", weekly: {}, weeklyEntries: Array.from({ length: 5 }, (_, i) => ({ id: "w" + i, title: "주간 " + i, value: i, maximum: 5, canClaim: false })),
        daily: { date: 20261117, quests: Array.from({ length: 5 }, (_, i) => ({ id: "daily_" + i })) },
        dailyEntries: Array.from({ length: 5 }, (_, i) => ({ id: "daily_" + i, title: "퀘스트 " + i, description: "상세 내용 " + i, progress: "진행률 3 / 5", value: 3, maximum: 5, reward: "2,000 골드 · 5 젬", claimLabel: "보상 받기", canClaim: true, icon: "textures/items/coal" })),
        mainEntries: Array.from({ length: 2 }, (_, i) => ({ id: (i + 1) + "-1", title: (i + 1) + "-1. 현재 묶음", description: "목표 내용", progress: "완료 목표 2 / 3", value: 2, maximum: 3, reward: i ? "보상: 미정" : "보상: 2,000 골드", claimLabel: i ? "진행 중" : "보상 받기", canClaim: i === 0 })),
    };
}
(async () => {
    const forms = [], responses = [], events = [];
    class Form {
        title(value) { this.titleValue = value; return this; }
        body(value) { this.bodyValue = value; return this; }
        button(text, icon) { (this.buttons ??= []).push({ text, icon }); return this; }
        async show() { forms.push(this); const response = responses.shift(); return typeof response === "function" ? response() : response ?? { canceled: true }; }
    }
    const context = vm.createContext({ ActionFormData: Form, console });
    vm.runInContext(body(read("scripts/contents/questBookProtocol.js")) + "\n" + body(read("scripts/contents/questBook.js")), context);
    context.questBookFieldIndex = vm.runInContext("questBookFieldIndex", context);
    const data = snapshot(), payload = context.buildQuestBookPayload(data);
    assert.equal(payload.buttons.length, 91);
    assert.deepEqual(Array.from(payload.buttons.slice(-2), row => row.text), ["1. 광활한 세계", "2. 생업 전선"]);
    assert.equal(payload.actions.has(89), false);
    assert.equal(payload.actions.has(90), false);
    for (let entry = 0; entry < 7; entry++) {
        const index = context.questBookFieldIndex(entry, "title");
        assert.equal(index, 3 + entry * 6);
        assert.equal(payload.buttons[index].text, [...data.dailyEntries, ...data.mainEntries][entry].title);
        assert.equal(payload.buttons[context.questBookFieldIndex(entry, "ratio")].text, "6");
        assert.equal(payload.buttons[45 + entry].text, entry < 5 ? "60%%" : "66%%");
        assert(!payload.actions.has(45 + entry));
        for (const field of ["title", "description", "progress", "ratio", "reward"]) assert.equal(payload.actions.has(context.questBookFieldIndex(entry, field)), false);
    }
    assert.equal(payload.actions.get(20).id, "daily_2");
    assert.equal(payload.actions.get(38).id, "1-1");
    assert.equal(payload.actions.has(44), false);
    const noRewards = snapshot(); noRewards.hasDailyRewards = false;
    assert.equal(context.buildQuestBookPayload(noRewards).buttons[1].text, "");
    assert.equal(context.buildQuestBookPayload(noRewards).actions.has(1), false);

    const player = { id: "p", isValid: true, sendMessage: text => events.push(text) };
    let fetches = 0;
    responses.push({ selection: 20 }, { selection: 38 }, { selection: 2 });
    await context.showQuestBook(player, {
        getSnapshot: () => { fetches++; return snapshot(); },
        claimDaily: (_, daily, id) => { assert.equal(daily.date, 20261117); events.push("daily:" + id); },
        claimAll: () => events.push("all"),
        completeMain: (_, track, id) => { events.push("main:" + track + ":" + id); return { success: true, message: "메인 완료" }; },
        onBack: () => events.push("close"),
    });
    assert.equal(forms.length, 3); assert.equal(fetches, 3);
    assert.deepEqual(forms.map(f => f.titleValue), ["quest_book_d0", "quest_book_d2", "quest_book_m0"]);
    assert(forms.every(f => f.buttons.length === 91));
    assert(events.includes("daily:daily_2")); assert(events.includes("main:0:1-1")); assert(events.includes("close"));
    const startForms = forms.length;
    let resolveOpen;
    responses.push(() => new Promise(resolve => { resolveOpen = resolve; }));
    const options = { getSnapshot: snapshot };
    const pending = context.showQuestBook(player, options);
    await context.showQuestBook(player, options);
    assert.equal(forms.length, startForms + 1);
    resolveOpen({ canceled: true }); await pending;
    const beforeInvalid = events.length;
    responses.push({ selection: 3 }); await context.showQuestBook(player, { getSnapshot: snapshot, claimDaily: () => events.push("bad") });
    assert.equal(events.length, beforeInvalid);
    console.log("PASS: one 91-slot form carries all twelve entries; only claim/close slots submit; reward refresh preserves selected row/category; duplicate opens and payload-field actions are blocked.");

    const ui = JSON.parse(fs.readFileSync(path.join(rp, "ui/quest_book.json"), "utf8"));
    const variants = ["d0", "d1", "d2", "d3", "d4", "m0", "m1"];
    function walk(value, callback) { if (!value || typeof value !== "object") return; callback(value); for (const child of Object.values(value)) if (child && typeof child === "object") walk(child, callback); }
    for (const variant of variants) {
        const panel = ui["book_" + variant]; assert(panel); assert.deepEqual(panel.size, [540, 266]);
        const groups = new Map(), states = new Set(), references = [], slots = [];
        walk(panel, value => {
            if (value.$toggle_name) {
                const group = groups.get(value.$toggle_name) ?? []; group.push(value); groups.set(value.$toggle_name, group);
                states.add(value.$toggle_view_binding_name);
                assert.equal(value.$radio_toggle_group, true);
                assert.equal(value.$toggle_binding_type, "none");
                assert.equal(value.$toggle_property_bag["#toggle_state"], value.$toggle_default_state);
                assert.equal(value.$pressed_button_name, undefined);
            }
            if (value.source_control_name) references.push(value.source_control_name);
            if (value.collection_index !== undefined) slots.push(value.collection_index);
        });
        assert.deepEqual([...groups.values()].map(group => group.length).sort(), [2, 3, 5, 5]);
        for (const group of groups.values()) assert.equal(group.filter(toggle => toggle.$toggle_default_state).length, 1);
        for (const reference of references) assert(states.has(reference), "Unknown local toggle state: " + reference);
        assert(slots.every(index => Number.isInteger(index) && index >= 0 && index < 91));
        for (let entry = 0; entry < 7; entry++) {
            const detailSlots = [];
            walk(ui["entry_detail_" + entry], value => { if (value.collection_index !== undefined) detailSlots.push(value.collection_index); });
            assert(detailSlots.includes(context.questBookFieldIndex(entry, "claim")));
            assert(detailSlots.every(index => index >= 0 && index < 91));
            assert(JSON.stringify(panel).includes("detail_" + entry + "@pa_quest_ui.entry_detail_" + entry));
        }
        const category = groups.get("pa_quest_" + variant + "_categories");
        assert.equal(category.find(toggle => toggle.$toggle_default_state).$toggle_group_forced_index, variant[0] === "m" ? 1 : 0);
    }
    for (const variant of variants) {
        const panel = ui["book_" + variant];
        assert(!panel.controls.some(c => c.common_actions));
        for (const category of [0, 1]) {
            const page = panel.controls.find(c => c["category_page_" + category])["category_page_" + category];
            const heading = page.controls.find(c => c.heading).heading;
            assert.equal(heading.text, "퀘스트");
            assert.equal(heading.anchor_from, "top_left");
            if (category === 0) {
                const reset = page.controls.find(c => c.reset_text).reset_text.controls[0].value;
                assert.deepEqual(reset.offset, [238, 9]);
                const all = page.controls.find(c => c.all_rewards).all_rewards.controls[0]["all@pa_quest_ui.action"];
                const detail = Object.assign({}, ...ui.entry_detail_0.controls);
                const claim = detail["claim@pa_quest_ui.action"];
                assert.deepEqual(all.size, claim.size);
                assert.equal(all.offset[1], claim.offset[1]);
                assert.equal(all.offset[0] + all.size[0] + 4, claim.offset[0]);
                assert(detail.reward.offset[0] + detail.reward.size[0] < all.offset[0]);
                assert.equal(reset.anchor_from, "top_left");
                assert.equal(reset.anchor_to, "top_left");
                assert.equal(reset.text_alignment, "right");
            }
        }
        assert.equal(panel.controls.find(c => c.close_button).close_button.button_mappings[0].to_button_id, "button.menu_exit");
    }
    for (let entry = 0; entry < 7; entry++) {
        const controls = Object.assign({}, ...ui["entry_detail_" + entry].controls);
        assert.equal(controls.percentage.collection_index, 45 + entry);
        assert(controls.progress_track.offset[0] + controls.progress_track.size[0] < controls.percentage.offset[0]);
        const reward = controls.reward_skin, claim = controls["claim@pa_quest_ui.action"];
        assert.equal(reward.offset[1] + reward.size[1], 66 + 4 * 38 + 32);
        for (let axis = 0; axis < 2; axis++) {
            assert(claim.offset[axis] >= reward.offset[axis]);
            assert(claim.offset[axis] + claim.size[axis] <= reward.offset[axis] + reward.size[axis]);
        }
        for (const name of ["title", "progress", "reward"]) {
            assert.equal(controls[name].anchor_from, "top_left", name + " must start at parent top");
            assert.equal(controls[name].anchor_to, "left_middle", name + " must center its own glyph block");
            assert.equal(controls[name].size[1], "default");
        }
        assert.equal(controls.title.offset[1], 49);
        assert.equal(controls.progress.offset[1], 188);
        assert.equal(controls.reward.offset[1], 230);
        assert.equal(controls.title.font_scale_factor, 1.33);
    }
    for (const state of ["checked", "unchecked"]) {
        const icon = ui["row_" + state].controls.find(c => c.icon).icon;
        assert.deepEqual(icon.size, [24.96, 24.96]);
        assert.deepEqual(icon.offset, [-7, -2.88]);
        assert.equal(icon.anchor_from, "right_middle");
    }
    console.log("PASS: footer removed, reward aligned to last row, claim inside reward, profile close reused, larger centered labels and smaller centered icons.");
    const allowed = ui.action.controls.find(c => c["hit@common_buttons.light_content_button"])["hit@common_buttons.light_content_button"].bindings.at(-1).source_property_name;
    assert(allowed.includes("모두 받기") && allowed.includes("보상 받기") && allowed.includes("완료"));
    assert(!allowed.includes("진행 중") && !allowed.includes("수령 완료"));
    const plates = Object.assign({}, ...ui.action.controls);
    assert.equal(plates.disabled_plate.texture, "textures/assets/quest_book/olive_gray");
    const activeExpression = plates.plate.bindings.at(-1).source_property_name;
    const disabledExpression = plates.disabled_plate.bindings.at(-1).source_property_name;
    assert.equal(disabledExpression, "(not " + activeExpression + ")");
    for (const text of ["보상 받기", "완료", "진행 중", "수령 완료", "완료됨"]) {
        const evaluate = expression => Function("return " + expression.replaceAll(/#form_button_text/g, JSON.stringify(text)).replaceAll(" = ", " === ").replaceAll(" or ", " || ").replaceAll("not ", "!"))();
        const eligible = text === "보상 받기" || text === "완료";
        assert.equal(evaluate(activeExpression), eligible);
        assert.equal(evaluate(disabledExpression), !eligible);
        assert.equal(evaluate(allowed), eligible);
    }
    const parts = JSON.parse(fs.readFileSync(path.join(rp, "textures/assets/quest_book/parts.json"), "utf8"));
    assert.equal(Object.keys(parts).length, 7);
    for (const part of Object.values(parts)) {
        const image = fs.readFileSync(path.join(rp, part.texture + ".png"));
        const original = fs.readFileSync(path.join(rp, part.source + ".png"));
        if (part.saturation === 0) {
            assert(!image.equals(original));
            assert.equal(image.readUInt32BE(16), original.readUInt32BE(16));
            assert.equal(image.readUInt32BE(20), original.readUInt32BE(20));
        } else assert(image.equals(original));
        assert(part.nineslice * 2 <= Math.min(image.readUInt32BE(16), image.readUInt32BE(20)));
    }
    const server = JSON.parse(fs.readFileSync(path.join(rp, "ui/server_form.json"), "utf8"));
    assert.equal(server.main_screen_content.controls.filter(c => c.title_router?.factory.control_ids.home === "@pa_clover_shell.shell_home").length, 1);
    assert.deepEqual(server.main_screen_content.controls.find(c => c.title_router).title_router.size, ["100%", "100%"]);
    assert(!server.long_form.controls.some(c => c["clover@server_form.form_route_gate"]));
    assert(JSON.parse(fs.readFileSync(path.join(rp, "ui/_ui_defs.json"), "utf8")).ui_defs.includes("ui/clover_shell.json"));
    console.log("PASS: local radio groups match the working profile pattern; all variants resolve payload slots and toggle states; seven reusable skins have valid nine-slice margins and conditional gray states; new routes isolated.");

    const questSource = read("scripts/contents/quest.js");
    const start = questSource.indexOf("function getQuestBookSnapshot(player)"), end = questSource.indexOf("async function showQuestDetail", start);
    let captured, scans = 0;
    const daily = { quests: Array.from({ length: 5 }, (_, i) => ({ id: "q" + i, progress: i, claimed: false })) };
    const mainQuests = [0, 1].map(i => ({ id: (i + 1) + "-1", title: "현재 단계", gold: i ? null : 2000, objectives: [{ text: "목표", goal: 1 }] }));
    const integration = vm.createContext({
        showMainMenu: async (_, options) => { captured = options; },
        updateTutorialCollectionProgress: () => scans++, checkDailyReset: () => daily,
        getQuest: id => ({ id, title: id, star: 1, goal: 4, description: "설명" }),
        STAR_REWARD: { 1: { Money: 2000, Gem: 5, TierExp: 100 } }, LEVEL_TICKET_AMOUNT: 1,
        getQuestIconPath: () => "icon", canClaimDailyQuest: saved => saved.progress >= 4 && !saved.claimed,
        getActiveMainQuest: (_, track) => mainQuests[track], getMainObjectiveProgress: () => 1,
        getWeeklyQuestBookData: () => ({ weeklyEntries: snapshot().weeklyEntries }),
        completeMainQuest: () => ({ success: true }), claimDailyQuestRewards() {}, formatDailyQuestResetCountdown: () => "03 : 02 : 01",
    });
    vm.runInContext(body(questSource.slice(start, end)), integration);
    await integration.showQuestMenu(player); assert(captured);
    assert.equal(captured.page, "quest");
    const live = integration.getQuestBookSnapshot(player); assert.equal(scans, 1);
    assert.equal(live.dailyEntries.length, 5); assert.equal(live.mainEntries.length, 2);
    assert.equal(live.dailyEntries[0].description, "§f설명");
    assert(!live.dailyEntries[0].description.includes("퀘스트 상세 내용"));
    assert(live.hasDailyRewards); assert(live.resetText.includes("03 : 02 : 01"));
    assert.equal(live.mainEntries[1].reward, "보상: 미정");
    assert(!live.mainEntries[0].description.includes("★"));
    assert.equal(live.mainEntries[0].canClaim, true);
    assert.equal(live.mainEntries[0].icon, "textures/formicon/quest_gift_closed.png");
    assert.equal(live.mainEntries[1].icon, "");
    console.log("PASS: actual Clover quest entry opens the combined book; daily/main snapshots retain existing rewards, tutorial counts, countdown, current groups and hidden early-count metadata.");
})().catch(error => { console.error(error); process.exitCode = 1; });
