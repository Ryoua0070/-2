const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'scripts/system/onlineList.js'), 'utf8').replace(/^import .*;\r?\n/gm, '');
const scores = new Map([['OldOffline', 1]]);
let players = [], slot, refresh, commands = new Map(), warnings = [];
const objective = {
    id: 'pa_online_list', displayName: '§b접속자 목록',
    getParticipants: () => [...scores.keys()].map(displayName => ({ displayName })),
    getScores: () => [...scores].map(([displayName, score]) => ({ participant: { displayName }, score })),
    removeParticipant: participant => scores.delete(participant.displayName),
    getScore: label => {
        if (!scores.has(label)) throw new Error(`Failed to resolve identity for '${label}'.`);
        return scores.get(label);
    },
    setScore: (label, score) => scores.set(label, score),
};
vm.runInNewContext(source, {
    console: { warn: value => warnings.push(value) },
    world: {
        getAllPlayers: () => players,
        scoreboard: {
            getObjective: () => objective, getObjectiveAtDisplaySlot: () => slot,
            setObjectiveAtDisplaySlot: (_, value) => { slot = value; },
        },
        afterEvents: { playerSpawn: { subscribe() {} }, playerLeave: { subscribe() {} } },
    },
    system: {
        run: callback => callback(), runInterval: callback => { refresh = callback; },
        beforeEvents: { startup: { subscribe: callback => callback({ customCommandRegistry: {
            registerCommand: (definition, callback) => commands.set(definition.name, callback),
        } }) } },
    },
    DisplaySlotId: { Sidebar: 'sidebar' }, ObjectiveSortOrder: { Descending: 1 },
    CommandPermissionLevel: { Any: 0 }, CustomCommandStatus: { Success: 0, Failure: 1 }, ActionFormData: class {},
});
const player = (name, nickname) => ({ name, getDynamicProperty: () => nickname });
players = [player('Zed', '제드'), player('Amy', '에이미')];
refresh();
assert.deepEqual([...scores], [['에이미§7(@Amy)§r', 2], ['제드§7(@Zed)§r', 1]]);
assert.equal(slot.objective.id, objective.id);
players = [player('Amy', '새닉')];
refresh();
assert.deepEqual([...scores], [['새닉§7(@Amy)§r', 1]]);
const foreign = { objective: { id: 'Money' } };
slot = foreign;
refresh(); refresh();
assert.equal(slot, foreign);
assert.equal(warnings.length, 1);
players = [];
refresh();
assert.equal(scores.size, 0);
assert.ok(commands.has('custom:접속자'));
assert.ok(commands.has('custom:접속자진단'));
const messages = [];
const inspect = () => commands.get('custom:접속자진단')({ sourceEntity: {
    typeId: 'minecraft:player', sendMessage: message => messages.push(message),
} });
inspect();
assert.match(messages.at(-1), /사이드바: Money/);
assert.match(messages.at(-1), /최근 갱신 오류: Error: 다른 사이드바/);
slot = undefined;
players = [player('Amy', '에이미')];
refresh();
inspect();
assert.match(messages.at(-1), /실제 접속자: 1명/);
assert.match(messages.at(-1), /목록 기록: 1개/);
assert.match(messages.at(-1), /사이드바: pa_online_list/);
assert.match(messages.at(-1), /최근 갱신 오류: 없음/);
assert.equal(commands.get('custom:접속자진단')({}).status, 1);
const uiRoot = path.resolve(root, '../../development_resource_packs/Klaude\'sGl(1)/Klaude\'sGl(1)/ui');
const ui = JSON.parse(fs.readFileSync(path.join(uiRoot, 'online_list.json'), 'utf8'));
const hud = JSON.parse(fs.readFileSync(path.join(uiRoot, 'hud_screen.json'), 'utf8'));
const defs = JSON.parse(fs.readFileSync(path.join(uiRoot, '_ui_defs.json'), 'utf8'));
assert.ok(defs.ui_defs.includes('ui/online_list.json'));
assert.ok(hud.root_panel.modifications[0].value.some(value => value['online_list@pa_online.root']));
assert.ok(hud.root_panel.modifications[0].value.some(value => value['currency_panel@hud.currency_panel']));
assert.equal(ui['toggle@common_toggles.light_text_toggle'].$toggle_view_binding_name, 'pa_online_state');
assert.ok(ui['toggle@common_toggles.light_text_toggle'].$button_mappings.some(value => value.from_button_id === 'button.scoreboard'));
assert.equal(hud.hud_screen.always_accepts_input, true);
assert.ok(ui['toggle@common_toggles.light_text_toggle'].$button_mappings.some(value => value.from_button_id === 'button.menu_select' && value.mapping_type === 'pressed'));
assert.deepEqual(ui.touch_visual.size, [0, 0]);
const countBinding = ui.rows.bindings.find(value => value.binding_name === '#scoreboard_sidebar_size');
assert.equal(countBinding.binding_type, 'global');
assert.equal(countBinding.binding_condition, 'always');
assert.equal(countBinding.binding_name_override, '#collection_length');
function checkGlobalBindings(value) {
    if (!value || typeof value !== 'object') return;
    if (['#scoreboard_sidebar_size', '#objective_sidebar_name', '#scoreboard_sidebar_visible'].includes(value.binding_name)) {
        assert.equal(value.binding_type, 'global', `Missing global source: ${value.binding_name}`);
    }
    for (const child of Object.values(value)) checkGlobalBindings(child);
}
checkGlobalBindings(ui);
checkGlobalBindings(hud['root_panel/sidebar']);
console.log('PASS: online-only data, ordering, rename, disconnect, empty server, foreign sidebar preservation, command and JSON UI wiring');
