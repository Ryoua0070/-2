const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "scripts/job/Alchemist.js"), "utf8");
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
const testedSource = section('const SCOREBOARD_OBJECTIVE', 'const ALCHEMIST_NPC_TAG')
    + section('function getAlchemistScore', 'async function showAlchemistNpcDialogForm')
    + section('function getAlchemistLevel', 'function addAlchemistExp');
function setup(level, exp, tickets, failName) {
    const scores = { AlchemistLv: level, AlchemistExp: exp, joblevelticket: tickets };
    const messages = [], dialogs = [], responses = [];
    let failure = failName;
    const objectives = Object.fromEntries(Object.keys(scores).map(name => [name, {
        getScore: () => scores[name],
        setScore: (_, value) => {
            // Fail after applying the value to exercise restoration too.
            scores[name] = value;
            if (failure === name) { failure = undefined; throw Error("Injected write failure"); }
        },
    }]));
    const player = { scoreboardIdentity: {}, sendMessage: message => messages.push(message) };
    const context = vm.createContext({
        world: { scoreboard: { getObjective: name => objectives[name] } },
        console: { warn() {} },
        showJobNpcDialog: async (_, job, options) => {
            assert.equal(job, "alchemist");
            dialogs.push(options);
            return responses.shift() ?? { canceled: true };
        },
    });
    vm.runInContext(testedSource, context);
    return { scores, messages, dialogs, responses, player, objectives, context,
        promote: () => context.promoteAlchemist(player),
        dialog: () => context.showAlchemistPromotion(player) };
}
(async () => {
    const requirements = [0, 500, 2000, 5000, 20000];
    for (let level = 1; level <= 4; level++) {
        const t = setup(level, requirements[level] + 37, level + 6);
        t.promote();
        assert.deepEqual(t.scores, { AlchemistLv: level + 1, AlchemistExp: 37, joblevelticket: 6 });
        assert.match(t.messages[0], /승급 성공/);
        for (const [exp, tickets] of [[requirements[level] - 1, level], [requirements[level], level - 1]]) {
            const insufficient = setup(level, exp, tickets);
            insufficient.promote();
            assert.deepEqual(insufficient.scores, { AlchemistLv: level, AlchemistExp: exp, joblevelticket: tickets });
            assert.match(insufficient.messages[0], /부족/);
        }
    }
    const all = setup(1, 27500 + 99, 10);
    for (let i = 0; i < 4; i++) all.promote();
    assert.deepEqual(all.scores, { AlchemistLv: 5, AlchemistExp: 99, joblevelticket: 0 });
    all.promote();
    assert.equal(all.scores.AlchemistLv, 5);
    for (const level of [0, 5]) {
        const t = setup(level, 99999, 100);
        t.promote();
        assert.deepEqual(t.scores, { AlchemistLv: level, AlchemistExp: 99999, joblevelticket: 100 });
    }
    const missingIdentity = setup(1, 500, 1);
    missingIdentity.player.scoreboardIdentity = undefined;
    missingIdentity.promote();
    assert.equal(missingIdentity.scores.AlchemistLv, 1);
    for (const failName of ["AlchemistLv", "AlchemistExp", "joblevelticket"]) {
        const t = setup(2, 2100, 4, failName);
        t.promote();
        assert.deepEqual(t.scores, { AlchemistLv: 2, AlchemistExp: 2100, joblevelticket: 4 });
        assert.match(t.messages[0], /실패/);
    }
    const canceled = setup(1, 500, 1);
    await canceled.dialog();
    assert.equal(canceled.scores.AlchemistLv, 1);
    assert.equal(canceled.dialogs[0].choices.length, 3);
    const submit = setup(1, 500, 1);
    submit.responses.push({ selection: 3 });
    await submit.dialog();
    assert.equal(submit.scores.AlchemistLv, 2);
    const help = setup(1, 500, 1);
    help.responses.push({ selection: 4 });
    await help.dialog();
    assert.equal(help.dialogs.length, 2);
    assert.match(help.dialogs[1].text, /일일 퀘스트/);
    assert.equal(help.scores.AlchemistLv, 1);
    const max = setup(5, 99999, 10);
    await max.dialog();
    assert.equal(max.dialogs[0].choices.length, 1);
    const profile = vm.createContext({});
    vm.runInContext(fs.readFileSync(path.join(root, "scripts/contents/profileJobs.js"), "utf8").replace('export function', 'function'), profile);
    const buttons = [];
    profile.appendProfileJobButtons({ button: (...args) => buttons.push(args) }, {}, (_, name) => ({ AlchemistLv: 2, AlchemistExp: 123 })[name] ?? 0);
    assert.equal(buttons.length, 36);
    assert.match(buttons[22][0], /123 \/ 2000/);
    assert.match(buttons[22][0], /1877 남음/);
    console.log("PASS: four promotions (10 tickets total), EXP carryover, insufficient resources, locked/max level, rollback, dialogue, and profile.");
})().catch(error => { console.error(error); process.exitCode = 1; });
