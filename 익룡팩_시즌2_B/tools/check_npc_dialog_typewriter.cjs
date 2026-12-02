const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'scripts/system/npcDialog.js'), 'utf8');
const forms = [];
let now = 0;
const timers = new Map();
const warnings = [];
let nextTimer = 0;
const system = {
    runInterval(callback) { const id = ++nextTimer; timers.set(id, callback); return id; },
    clearRun(id) { timers.delete(id); }
};
const advance = milliseconds => {
    now += milliseconds;
    for (const callback of [...timers.values()]) callback();
};
class ActionFormData {
    constructor() { this.buttons = []; forms.push(this); }
    title(value) { this.titleText = value; return this; }
    button(text, icon) { this.buttons.push({ text, icon }); return this; }
    show() { return new Promise((resolve, reject) => { this.resolve = resolve; this.reject = reject; }); }
}
const context = vm.createContext({ ActionFormData, system, console: { warn: message => warnings.push(message) }, Date: { now: () => now } });
vm.runInContext(source.replace(/^import .*;\r?\n/gm, '').replace(/\bexport /g, '')
    + '\nthis.api = { createDialoguePages, showNpcDialog, NPC_DIALOG_FRAME_COUNT, NPC_DIALOG_COLUMNS, NPC_DIALOG_DURATION, NPC_DIALOG_CHOICE_DELAY };', context);
const { createDialoguePages, showNpcDialog, NPC_DIALOG_FRAME_COUNT: count, NPC_DIALOG_COLUMNS: columns, NPC_DIALOG_DURATION: duration, NPC_DIALOG_CHOICE_DELAY: choiceDelay } = context.api;
const choicesAt = duration + choiceDelay;
assert.equal(choicesAt, 4.2, 'Choices should open exactly one second later than the original 3.2s');
const plain = text => text.replace(/§./gu, '').replace(/[\r\n]/g, '');
const flatten = pages => pages.flatMap(page => Array.from(page.cells)).join('');

// Real NPC scripts must still use the shared transport, and every visible
// character must appear without truncating colors, Unicode or line breaks.
for (const job of ['Farmer', 'MinerShop']) {
    const script = fs.readFileSync(path.join(root, `scripts/job/${job}.js`), 'utf8');
    assert.match(script, /await showNpcDialog\(player,/);
    const text = JSON.parse(script.match(/text: ("[^\r\n]+"),\r?\n\s+portrait:/)[1]);
    const pages = Array.from(createDialoguePages(text));
    assert.equal(pages.length, 1, 'Existing NPC dialogue must fit one page');
    assert.equal(plain(flatten(pages)), plain(text), 'No missing or duplicated glyphs');
    const bytes = Buffer.byteLength(JSON.stringify(pages[0].cells));
    assert.ok(bytes < 1000, 'Do not transmit repeated whole-line prefixes');
    console.log(`${job}: single-glyph payload ${bytes} bytes`);
}
const cached = createDialoguePages('cache test');
assert.equal(createDialoguePages('cache test'), cached, 'Reuse layout on repeated NPC interactions');
assert.equal(Object.isFrozen(cached), true, 'Cached frames must not be mutable');
for (let i = 0; i < 40; i++) createDialoguePages(`cache eviction ${i}`);
assert.notEqual(createDialoguePages('cache test'), cached, 'Bound the text cache');
for (const text of ['§7한글\n§e🙂 끝§r', '', '가'.repeat(300), 'e\u0301🙂']) {
    const pages = Array.from(createDialoguePages(text));
    assert.equal(plain(flatten(pages)), plain(text));
    for (const page of pages) {
        assert.equal(page.cells.length, count);
        assert.ok(Object.isFrozen(page.cells));
        for (const cell of page.cells) {
            assert.ok(!cell.endsWith('§'));
            assert.ok(!/[\uD800-\uDBFF]$/.test(cell));
        }
    }
}
const colored = createDialoguePages('§7가\n나§e다')[0].cells;
assert.equal(colored[0], '§7가');
assert.equal(colored[columns], '§7나');
assert.equal(plain(colored[columns + 1]), '다');
assert.ok(colored[columns + 1].includes('§e'));
assert.equal(createDialoguePages('가'.repeat(columns) + '\n나')[0].cells[columns], '나');

const ui = JSON.parse(fs.readFileSync(path.resolve(root, "../../development_resource_packs/Klaude'sGl(1)/Klaude'sGl(1)/ui/npc_dialog.json"), 'utf8'));
const ns = ui.namespace;
const collection = ui[ns].controls.find(c => c['70miy8ub-panel'])['70miy8ub-panel'].controls.find(c => c.form_buttons_panel).form_buttons_panel;
const textPanel = collection.controls.find(c => c.npc_typewriter_text).npc_typewriter_text;
assert.equal(textPanel.controls.length, count / columns);
const glyphControls = textPanel.controls.flatMap(row => {
    const panel = Object.values(row)[0];
    assert.equal(panel.type, 'stack_panel');
    assert.equal(panel.orientation, 'horizontal');
    assert.equal(panel.controls.length, columns);
    return panel.controls;
});
assert.equal(glyphControls.length, count);
assert.deepEqual(ui.npc_tw_label.size, ['default', 16], 'Each glyph reserves its own natural width');
assert.equal(ui.npc_tw_label.bindings[0].binding_condition, 'once');
const animationCount = Object.values(ui).filter(control => control.anim_type).length;
assert.ok(animationCount <= 7, 'Only reveal animations are needed');
for (let index = 0; index < count; index++) {
    const animationNames = new Set();
    const [key, control] = Object.entries(glyphControls[index])[0];
    assert.equal(control.collection_index, 7 + index);
    let animationRef = control.anims[0], time = 0, shownAt, fullyShownAt, destroyedAt;
    while (animationRef) {
        assert.ok(!animationNames.has(animationRef), `Reused/cyclic animation: ${animationRef}`);
        animationNames.add(animationRef);
        const animation = ui[animationRef.slice(ns.length + 2)];
        assert.ok(animation, `Missing animation ${animationRef}`);
        const seconds = typeof animation.duration === 'string' ? control[animation.duration] : animation.duration;
        assert.ok(seconds > 0);
        if (animation.anim_type === 'alpha' && animation.from === 0 && animation.to === 1) {
            shownAt = time;
            fullyShownAt = time + seconds;
        }
        assert.equal(animation.destroy_at_end, undefined, 'A revealed glyph must never be destroyed');
        if (animation.anim_type === 'alpha') {
            assert.equal(animation.from, 0);
            assert.equal(animation.to, 1, 'Glyph alpha may only increase once');
            assert.equal(animation.next, undefined, 'No fading, swapping or hiding after reveal');
        }
        time += seconds;
        if (animation.destroy_at_end) {
            const target = animation.destroy_at_end.startsWith('$') ? control[animation.destroy_at_end] : animation.destroy_at_end;
            assert.equal(target, key.split('@')[0]);
            destroyedAt = time;
        }
        animationRef = animation.next;
    }
    assert.ok(Math.abs(shownAt - (index * duration / count + 0.001)) < 1e-6);
    assert.equal(destroyedAt, undefined);
    assert.ok(fullyShownAt < duration);
}
const gate = ui[ns].controls.find(c => c.npc_typing_input_lock).npc_typing_input_lock;
assert.equal(gate.modal, true);
assert.equal(ui.npc_tw_unlock.duration, choicesAt);
assert.equal(ui.npc_tw_unlock.destroy_at_end, 'npc_typing_input_lock');
assert.equal(ui.npc_tw_choices_wait_alpha.duration, choicesAt);
assert.equal(ui.npc_tw_choices_wait_offset.duration, choicesAt);
for (const item of collection.controls) {
    const control = Object.values(item)[0];
    if (control.collection_index >= 3 && control.collection_index <= 6) {
        assert.equal(control.alpha, 0);
        assert.deepEqual(control.offset, [0, 10000]);
        assert.equal(control.bindings, undefined, 'Empty choices must inherit visibility filtering');
    }
}

(async () => {
    const sounds = [];
    const player = { id: 'test-player', runCommand(command) {
        const match = command.match(/^execute at @s run playsound (note\.hat) @s ~ ~ ~ (300) (\d+\.\d{3})$/);
        assert.ok(match, `Unexpected typing sound command: ${command}`);
        sounds.push({ id: match[1], volume: Number(match[2]), pitch: Number(match[3]) });
        return { successCount: 1 };
    } };
    const options = { text: '§7테스트\n대사', portrait: 'portrait', name: '광부', choices: ['', '', '판매', '닫기'] };
    const first = showNpcDialog(player, options);
    assert.equal(forms.length, 1);
    assert.equal(forms[0].buttons.length, 7 + count);
    assert.equal(forms[0].buttons[5].text, '판매');
    assert.equal(forms[0].buttons[6].text, '닫기');
    assert.equal(plain(forms[0].buttons.slice(7).map(button => button.text).join('')), plain(options.text));
    assert.equal((await showNpcDialog(player, options)).canceled, true);
    assert.equal(forms.length, 1, 'Repeated interaction must not replace an active dialogue');
    assert.equal(timers.size, 1, 'Only one sound timer per active dialogue');
    now += choicesAt * 1000;
    forms[0].resolve({ canceled: false, selection: 5 });
    assert.equal((await first).selection, 5);
    assert.equal(timers.size, 0);

    for (const [selection, elapsed] of [[5, 0], [5, 3200], [5, 4199], [0, 5000], [7, 5000], [3, 5000]]) {
        const pending = showNpcDialog(player, options);
        now += elapsed;
        forms.at(-1).resolve({ canceled: false, selection });
        assert.equal((await pending).canceled, true);
    }
    const canceled = showNpcDialog(player, options);
    forms.at(-1).resolve({ canceled: true });
    assert.equal((await canceled).canceled, true);
    const failed = showNpcDialog(player, options);
    forms.at(-1).reject(new Error('Disconnected'));
    await assert.rejects(failed, /Disconnected/);
    const reopened = showNpcDialog(player, options);
    now += choicesAt * 1000;
    forms.at(-1).resolve({ canceled: false, selection: 6 });
    assert.equal((await reopened).selection, 6, 'Cancel/error must release the active-dialog guard');
    const sounding = showNpcDialog(player, { ...options, text: '§7가 나' });
    for (let i = 0; i < 65; i++) advance(50);
    assert.equal(sounds.length, 2, 'Only newly revealed non-space glyphs play sound');
    for (const sound of sounds) {
        assert.equal(sound.id, 'note.hat');
        assert.ok(sound.pitch >= 0.94 && sound.pitch <= 1.06);
        assert.equal(sound.volume, 300);
    }
    assert.equal(timers.size, 0, 'Audio stops at the end of typing, before choices');
    advance(1000);
    assert.equal(sounds.length, 2);
    forms.at(-1).resolve({ canceled: true });
    await sounding;
    const interrupted = showNpcDialog(player, options);
    advance(50);
    forms.at(-1).resolve({ canceled: true });
    await interrupted;
    const afterCancel = sounds.length;
    advance(1000);
    assert.equal(sounds.length, afterCancel);
    assert.equal(timers.size, 0, 'Closing the form must stop the timer');
    const longText = '가나다라마바사아자차카타파하'.repeat(6);
    const lagged = showNpcDialog(player, { ...options, text: longText });
    advance(50);
    const beforeLag = sounds.length;
    advance(5000);
    assert.equal(sounds.length, beforeLag + 1, 'A stall after the first sound must not end playback or burst missed sounds');
    assert.equal(timers.size, 1);
    advance(50);
    assert.equal(sounds.length, beforeLag + 2);
    forms.at(-1).resolve({ canceled: true });
    await lagged;
    const delayed = showNpcDialog(player, { ...options, text: longText });
    const beforeOpen = sounds.length;
    advance(5000); // Slow form construction/client loading before the first callback.
    assert.equal(sounds.length, beforeOpen + 1, 'A slow opening must not consume the sound timeline');
    assert.equal(timers.size, 1);
    advance(300);
    assert.equal(sounds.length, beforeOpen + 2, 'Sound must continue after the opening sound');
    advance(300);
    assert.equal(sounds.length, beforeOpen + 3);
    forms.at(-1).resolve({ canceled: true });
    await delayed;
    let attempts = 0;
    const retrying = showNpcDialog({ id: 'retrying', runCommand() { if (++attempts === 1) throw new Error('Transient'); return { successCount: 1 }; } }, options);
    advance(50);
    assert.equal(timers.size, 1, 'A single sound error must not end playback');
    advance(50);
    assert.equal(attempts, 2);
    forms.at(-1).resolve({ canceled: true });
    await retrying;
    const disconnected = showNpcDialog({ id: 'gone', runCommand() { throw new Error('Disconnected'); } }, options);
    advance(50);
    advance(50);
    advance(50);
    assert.equal(timers.size, 0, 'Repeated audio errors must stop their timer');
    forms.at(-1).resolve({ canceled: true });
    await disconnected;
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /NpcDialogTypingSound.*Transient/);
    assert.match(warnings[1], /NpcDialogTypingSound.*Disconnected/);
    const paged = showNpcDialog(player, { ...options, text: '§7가'.repeat(300) });
    for (let page = 0; page < 4; page++) {
        const form = forms.at(-1);
        assert.equal(form.buttons[5].text, page === 3 ? '판매' : '');
        assert.equal(form.buttons[6].text, page === 3 ? '닫기' : '§f계속');
        now += choicesAt * 1000;
        form.resolve({ canceled: false, selection: 6 });
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal((await paged).selection, 6);
    assert.equal(timers.size, 0);
    console.log('PASS: typing sound timing, pitch range, whitespace, completion, cancellation and lag');
    console.log(`PASS: NPC text, ${count} timelines / ${animationCount} shared definitions, 4.2s input gate, slot routing, cancellation and re-entry`);
})().catch(error => { console.error(error); process.exitCode = 1; });
