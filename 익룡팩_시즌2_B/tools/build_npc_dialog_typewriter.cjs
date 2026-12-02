// Regenerate only the typewriter parts of the existing NPC layout.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'scripts/system/npcDialog.js'), 'utf8');
const frameCount = Number(source.match(/NPC_DIALOG_FRAME_COUNT = ([\d.]+)/)[1]);
const duration = Number(source.match(/NPC_DIALOG_DURATION = ([\d.]+)/)[1]);
const choiceDelay = Number(source.match(/NPC_DIALOG_CHOICE_DELAY = ([\d.]+)/)[1]);
const choicesAt = duration + choiceDelay;
const file = path.resolve(root, "../../development_resource_packs/Klaude'sGl(1)/Klaude'sGl(1)/ui/npc_dialog.json");
const ui = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const ns = ui.namespace;
const ref = name => `@${ns}.${name}`;
const rounded = value => Number(value.toFixed(6));
const step = duration / frameCount;
const fade = 0.001;
const textOverlap = 0.016;

// A single label has no reliable multiline wrapping in this resource UI. Use
// separate lines and expand the text area while keeping the original panel.

// Use the full screen as the percentage coordinate space for the dialogue.
const rootPanel = ui[ns];
// Unwrap the previously generated local-state layout before rebuilding.
const existingTyping = rootPanel.controls.find(c => c.npc_live_typing);
if (existingTyping) rootPanel.controls = existingTyping.npc_live_typing.controls;
const designerPanel = rootPanel.controls.find(c => c['70miy8ub-panel'])['70miy8ub-panel'];
for (const panel of [rootPanel, designerPanel]) {
    panel.size = ['100%', '100%'];
    panel.offset = [0, 0];
    panel.anchor_from = 'center';
    panel.anchor_to = 'center';
}
const collection = designerPanel.controls.find(c => c.form_buttons_panel).form_buttons_panel;
collection.controls = collection.controls.filter(c => !Object.keys(c)[0].startsWith('npc_typewriter_'));
rootPanel.controls = rootPanel.controls.filter(c => !c.npc_typing_input_lock && !c.npc_skip_panel);
for (const key of Object.keys(ui)) if (key.startsWith('npc_tw_')) delete ui[key];

ui.custom_button['$show_text|default'] = true;
const content = ui.custom_button.controls.find(c => c.panel_name).panel_name;
const dialogueLabel = content.controls.find(c => c.text).text;
dialogueLabel.visible = '$show_text';
// A label's explicit percentage width does not track its rendered glyph
// bounds reliably here. Anchor natural-sized text to the common row's right
// edge; size the background from the row, never from the label.
dialogueLabel.size = ['default', 'default'];
dialogueLabel.anchor_from = 'right_middle';
dialogueLabel.anchor_to = 'right_middle';
delete dialogueLabel.controls;
// Remove the unsupported label property from older generated layouts.
delete dialogueLabel.text_wrap;
ui.custom_button.size = ['100%', '100%'];
content.anchor_from = 'top_left';
content.anchor_to = 'top_left';
ui.custom_button['$button_size|default'] = ['76%', '27%'];
ui.custom_button['$button_offset|default'] = ['12%', '70%'];
ui.custom_button['$text_offset|default'] = [0, 0];
const originalButtons = collection.controls.map(c => Object.values(c)[0]);
const dialogue = originalButtons.find(c => c.collection_index === 0);
dialogue.$show_text = false;
dialogue.visible = false;
dialogue.$button_size = ['76%', '27%'];
dialogue.$button_offset = ['12%', '70%'];
dialogue.$text_offset = [0, 0];
const name = originalButtons.find(c => c.collection_index === 2);
name.$button_size = ['68%', '5%'];
name.$button_offset = ['16%', '74%'];
name.$text_offset = [0, 0];
name.visible = false;

// The inherited vanilla button can apply its own layout variables. Keep its
// local geometry neutral; position the content and hit area in one wrapper.
content.controls = content.controls.filter(c => !Object.keys(c)[0].startsWith('npc_choice_hit_area@') && !c.npc_choice_background);
// Paint beside the label, in exactly the same parent coordinate space.
// The vanilla button's state layout must not position the visible background.
content.controls.unshift({ npc_choice_background: {
    type: 'image', texture: 'textures/assets/npc_dialog/select_background',
    size: ['100%', '100%'], offset: ['25%', 0],
    anchor_from: 'right_middle', anchor_to: 'right_middle', layer: 0,
    // JSON UI uses uv/uv_size; texture_width/height are not UI properties.
    // https://learn.microsoft.com/en-us/minecraft/creator/reference/content/jsonuireference/examples/jsonuicomponents/ui_element
    uv: [21, 0], uv_size: [140, 15]
} });
const hitAreaEntry = ui.custom_button.controls.find(c => c['form_button@common_buttons.light_content_button']);
if (hitAreaEntry) {
    const hitArea = hitAreaEntry['form_button@common_buttons.light_content_button'];
    hitArea.size = ['100%', '100%'];
    hitArea.offset = [0, 0];
    hitArea.$button_size = ['100%', '100%'];
    hitArea.$button_offset = [0, 0];
    ui.npc_choice_hit_area = hitArea;
    ui.custom_button.controls = ui.custom_button.controls.filter(c => c !== hitAreaEntry);
}
// Preserve the vanilla base on the definition, not only its overrides.
const hitArea = ui.npc_choice_hit_area ?? ui['npc_choice_hit_area@common_buttons.light_content_button'];
if (!hitArea) throw new Error('Missing NPC choice button definition');
hitArea.$default_button_texture = 'textures/assets/transparent_button';
hitArea.$hover_button_texture = 'textures/assets/transparent_button';
hitArea.$pressed_button_texture = 'textures/assets/transparent_button';
// Give each visual state the exact hit-area bounds instead of the vanilla
// content button's internal background sizing and alignment.
hitArea.default_control = 'npc_default';
hitArea.hover_control = 'npc_hover';
hitArea.pressed_control = 'npc_pressed';
hitArea.controls = ['default', 'hover', 'pressed'].map(state => ({
    [`npc_${state}`]: {
        type: 'image', size: ['100%', '100%'], offset: [0, 0],
        anchor_from: 'top_left', anchor_to: 'top_left', layer: 0,
        texture: 'textures/assets/transparent_button'
    }
}));
delete ui.npc_choice_hit_area;
ui['npc_choice_hit_area@common_buttons.light_content_button'] = hitArea;
content.controls.push({ [`npc_choice_hit_area@${ns}.npc_choice_hit_area`]: {} });

// Alpha alone would leave invisible buttons clickable. Move them outside the
// screen as well, and keep focus inside a temporary modal input panel below.
for (const choice of originalButtons.filter(c => c.collection_index >= 3 && c.collection_index <= 6)) {
    delete choice.bindings; // Inherit the empty-text visibility rule.
    choice.$button_size = ['38%', '5%'];
    choice.$button_offset = ['50%', `${44 + (choice.collection_index - 3) * 6}%`];
    choice.$text_offset = ['5% - 4px', 0];
    choice.$text_alignment = 'right';
    choice.$font_size = 0.9792;
    choice.offset = [0, '200%'];
    choice.alpha = 0;
    choice.propagate_alpha = true;
    choice.anims = [ref('npc_tw_choices_wait_alpha'), ref('npc_tw_choices_wait_offset')];
}
ui.npc_tw_choices_wait_alpha = { anim_type: 'wait', duration: choicesAt, next: ref('npc_tw_choices_alpha') };
ui.npc_tw_choices_alpha = { anim_type: 'alpha', from: 0, to: 1, duration: 0.15, easing: 'out_quad' };
ui.npc_tw_choices_wait_offset = { anim_type: 'wait', duration: choicesAt, next: ref('npc_tw_choices_offset') };
ui.npc_tw_choices_offset = { anim_type: 'offset', from: [0, 0], to: [0, 0], duration: fade };

ui.npc_tw_label = {
    type: 'label', size: ['100%', '100%'], anchor_from: 'top_left', anchor_to: 'top_left',
    text: '#form_button_text', font_type: 'MinecraftRegular', font_scale_factor: 1.2,
    text_alignment: 'left', shadow: false, localize: false, alpha: 0,
    tts_skip_message: true,
    bindings: [{ binding_name: '#form_button_text', binding_type: 'collection', binding_collection_name: 'form_buttons', binding_condition: 'once' }]
};
// Show each prepared prefix in sequence, with a brief overlap at handoff.
ui.npc_tw_frame_wait = { anim_type: 'wait', duration: '$npc_tw_delay', next: ref('npc_tw_frame_show') };
ui.npc_tw_frame_show = { anim_type: 'alpha', from: 0, to: 1, duration: fade, next: ref('npc_tw_frame_hold') };
ui.npc_tw_frame_hold = { anim_type: 'wait', duration: rounded(step + textOverlap), next: ref('npc_tw_frame_hide') };
ui.npc_tw_frame_hide = { anim_type: 'alpha', from: 1, to: 1, duration: fade, destroy_at_end: '$npc_tw_control' };
ui.npc_tw_final_wait = { anim_type: 'wait', duration: '$npc_tw_delay', next: ref('npc_tw_final_show') };
ui.npc_tw_final_show = { anim_type: 'alpha', from: 0, to: 1, duration: fade };
const frames = [];
for (let index = 0; index < frameCount; index++) {
    const controlName = `npc_typewriter_frame_${index}`;
    frames.push({ [`${controlName}@${ns}.npc_tw_label`]: {
        collection_index: 7 + index,
        $npc_tw_delay: rounded(index * step + fade),
        $npc_tw_control: controlName,
        anims: [ref(index === frameCount - 1 ? 'npc_tw_final_wait' : 'npc_tw_frame_wait')]
    } });
}
collection.controls.push({ npc_typewriter_dialogue: {
    type: 'panel', size: ['82%', '30%'], offset: [0, '-2%'],
    anchor_from: 'bottom_middle', anchor_to: 'bottom_middle',
    controls: [
        { background: {
            type: 'image', texture: 'textures/assets/npc_dialog/panel',
            // Source PNG is 183x31; its first 23 columns are transparent.
            // Crop in UV space so the visible frame fills the shared panel.
            uv: [23, 0], uv_size: [160, 31],
            anchor_from: 'top_left', anchor_to: 'top_left',
            size: ['100%', '100%'], layer: 4
        } },
        { speaker: {
            type: 'collection_panel', collection_name: 'form_buttons',
            size: ['82%', '18%'], offset: ['13%', '15%'],
            anchor_from: 'top_left', anchor_to: 'top_left', layer: 10,
            controls: [{ name: {
                type: 'label', collection_index: 2, text: '#form_button_text',
                size: ['100%', '100%'], anchor_from: 'top_left', anchor_to: 'top_left',
                font_type: 'MinecraftRegular', font_scale_factor: 1.44,
                text_alignment: 'left', shadow: false,
                bindings: [{ binding_name: '#form_button_text', binding_type: 'collection', binding_collection_name: 'form_buttons' }]
            } }]
        } },
        { npc_typewriter_text: {
    type: 'collection_panel', collection_name: 'form_buttons',
    size: ['82%', '57%'], offset: ['13%', '36%'], layer: 10,
    anchor_from: 'top_left', anchor_to: 'top_left', clips_children: true,
    controls: frames
        } }
    ]
} });

// Completed layout: same dialogue, no typewriter or choice delay.
const completed = JSON.parse(JSON.stringify(rootPanel));
function finishControls(node) {
    if (!node || typeof node !== 'object') return;
    if (node.collection_index >= 3 && node.collection_index <= 6) {
        delete node.anims;
        node.offset = [0, 0];
        node.alpha = 1;
    }
    if (Array.isArray(node.controls)) {
        node.controls = node.controls.filter(control => {
            const key = Object.keys(control)[0];
            return !key.startsWith('npc_typewriter_frame_') || key.startsWith('npc_typewriter_frame_' + (frameCount - 1) + '@');
        });
        for (const control of node.controls) {
            for (const [key, child] of Object.entries(control)) {
                if (key.startsWith('npc_typewriter_frame_')) {
                    child.anims = [];
                    child.alpha = 1;
                }
            }
        }
    }
    for (const value of Object.values(node)) finishControls(value);
}
finishControls(completed);
ui.npc_dialog_completed = completed;
// Keep both visual states in the same ActionForm. A local toggle never
// submits button.form_button_click, so skipping cannot close the screen.
const stateBinding = skipped => [{
    binding_type: 'view', source_control_name: 'npc_skip_state',
    source_property_name: skipped ? '#toggle_state' : '(not #toggle_state)',
    target_property_name: '#visible'
}];
ui.npc_skip_visual = { type: 'panel', size: ['100%', '100%'] };
const typingControls = rootPanel.controls;
rootPanel.controls = [
    { npc_live_typing: {
        type: 'panel', size: ['100%', '100%'],
        bindings: stateBinding(false), controls: typingControls
    } },
    { ['npc_live_completed@' + ns + '.npc_dialog_completed']: {
        bindings: stateBinding(true)
    } },
    { 'npc_skip_toggle@common_toggles.light_text_toggle': {
        size: ['82%', '30%'], offset: [0, '-2%'], layer: 1000,
        anchor_from: 'bottom_middle', anchor_to: 'bottom_middle',
        $button_text: '',
        $toggle_name: 'npc_dialog_skip',
        $toggle_view_binding_name: 'npc_skip_state',
        $toggle_binding_type: 'none',
        $toggle_default_state: false,
        $toggle_property_bag: { '#toggle_state': false },
        $radio_toggle_group: true,
        $toggle_group_forced_index: 0,
        $toggle_group_default_selected: -1,
        $unchecked_control: ns + '.npc_skip_visual',
        $checked_control: ns + '.npc_skip_visual',
        $unchecked_hover_control: ns + '.npc_skip_visual',
        $checked_hover_control: ns + '.npc_skip_visual',
        $unchecked_locked_control: ns + '.npc_skip_visual',
        $checked_locked_control: ns + '.npc_skip_visual',
        $unchecked_locked_hover_control: ns + '.npc_skip_visual',
        $checked_locked_hover_control: ns + '.npc_skip_visual'
    } }
];

fs.writeFileSync(file, JSON.stringify(ui, null, 2) + '\n');
console.log(`NPC typewriter: ${frameCount} frames, ${duration}s; choices at ${choicesAt}s; ${Buffer.byteLength(JSON.stringify(ui, null, 2) + '\n')} bytes; updated ${file}`);
