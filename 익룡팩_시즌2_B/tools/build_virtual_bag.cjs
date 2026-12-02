const fs = require("fs");
const path = require("path");
// Development-only generator. Minecraft loads the generated RP JSON and scripts/main.js,
// never this CommonJS file. --trace-ui temporarily marks vanilla fallback screens.
const traceUi = process.argv.includes("--trace-ui");
const rp = path.resolve(__dirname, "../../../../development_resource_packs/Klaude'sGl(1)/Klaude'sGl(1)");
// Validate supplied assets before writing generated files.
const bagGeometryPath = path.join(rp, "models/entity/virtual_bag.geo.json");
const bagTexturePath = path.join(rp, "textures/entity/adventure_backpack_textures.png");
const bagGeometry = JSON.parse(fs.readFileSync(bagGeometryPath, "utf8").replace(/^\uFEFF/, ""));
const bagDescription = bagGeometry["minecraft:geometry"].find(
  entry => entry.description.identifier === "geometry.adventure_backpack"
)?.description;
const bagPng = fs.readFileSync(bagTexturePath);
if (!bagDescription || bagPng.length < 24 ||
    bagPng.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
    bagPng.readUInt32BE(16) !== bagDescription.texture_width ||
    bagPng.readUInt32BE(20) !== bagDescription.texture_height) {
  throw new Error("Adventure backpack geometry/texture mismatch; no generated files were changed.");
}
function write(relative, value) {
  const file = path.join(rp, relative);
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const json = JSON.stringify(value, null, 2).replace(/("#anchored_offset_value_[xy]"\s*:\s*)0(?=[,\n])/g, (_, prefix) => prefix + "0.0");
  fs.writeFileSync(file, json + "\n");
}
const anchor = {anchor_from:"top_left", anchor_to:"top_left"};
const BAG_SLOTS = 165;
const BAG_COLUMNS = 11;
const BAG_ROWS = Math.ceil(BAG_SLOTS / BAG_COLUMNS);
const BAG_WIDTH = BAG_COLUMNS * 18;
const BAG_HEIGHT = BAG_ROWS * 18;
const SCROLL_WIDTH = BAG_WIDTH + 8;
const BODY_WIDTH = BAG_WIDTH + 22;
function grid(collection, rows, columns=9, count=columns*rows) {
  return {type:"grid",size:[columns*18,rows*18],...anchor,grid_dimensions:[columns,rows],
    maximum_grid_items:count,
    grid_item_template:"virtual_bag.slot",collection_name:collection,"$item_collection_name":collection};
}
// Global/descendant and local scope are deliberately separate. Never force
// sibling scope on a reference to a control in a different branch of the UI.
function readView(source, expression, target, local = false) {
  return {binding_type:"view", ...(source ? {source_control_name:source} : {}),
    ...(local ? {resolve_sibling_scope:true} : {}),
    source_property_name:expression,target_property_name:target,binding_condition:"always"};
}
// Count directly from match flags. S8's 108-link prefix chain produced P1=1
// but TOTAL=0 in the client; no rank may depend on another calculated rank.
function matchSum(end) {
  return '(0' + Array.from({length:end},(_,i)=>' + (1 * #vb_hit_'+i+')').join('') + ')';
}
function matchRange(start,end) {
  return '(0' + Array.from({length:end-start},(_,i)=>' + (1 * #vb_hit_'+(start+i)+')').join('') + ')';
}
function rankBefore(index) {
  const row=Math.floor(index/BAG_COLUMNS), start=row*BAG_COLUMNS;
  const rows=Array.from({length:row},(_,r)=>'#vb_row_count_'+r);
  const cells=Array.from({length:index-start},(_,i)=>'#vb_hit_'+(start+i));
  return '(0'+[...rows,...cells].map(name=>' + (1 * '+name+')').join('')+')';
}
function searchCell(index) {
  const name = 'vb_result_' + index;
  const collectionName = 'vb_collection_' + index;
  const slotName = 'vb_native_' + index;
  // A plain panel owns placement. The nested collection panel only assigns
  // immutable inventory indices; it is not asked to apply dynamic offsets.
  return {[name]:{type:'panel',...anchor,size:[18,18],use_anchored_offset:true,
    property_bag:{'#vb_query':'','#vb_text':'','#vb_match':false,
      '#vb_before':0,'#vb_row':0,
      '#vb_column_step':1/BAG_COLUMNS,'#vb_row_step':1/BAG_ROWS,
      '#anchored_offset_value_x':0,'#anchored_offset_value_y':0},
    bindings:[
      readView('vb_results','#vb_query','#vb_query',true),
      readView(collectionName,'#vb_text','#vb_text'),
      readView(null,"((not (#vb_query = '')) and (not (#vb_text = '')) and (not ((#vb_text - #vb_query) = #vb_text)))",'#vb_match'),
      // A constant-only view expression such as (0) has no source property:
      // Bedrock reports a parse failure. Slot 0 keeps the property_bag default.
      ...(index ? [readView('vb_results',rankBefore(index),'#vb_before',true)] : []),
      readView(null,'(0 + '+Array.from({length:BAG_ROWS-1},(_,r)=>'(#vb_before > '+(BAG_COLUMNS*(r+1)-1)+')').join(' + ')+')','#vb_row'),
      readView(null,'(#vb_column_step * (#vb_before - ('+BAG_COLUMNS+' * #vb_row)))','#anchored_offset_value_x'),
      readView(null,'(#vb_row_step * #vb_row)','#anchored_offset_value_y')
    ],
    controls:[{[collectionName]:{type:'collection_panel',...anchor,size:[18,18],
      collection_name:'container_items','$item_collection_name':'container_items',
      property_bag:{'#vb_text':'','#vb_match':false},
      bindings:[
        readView('vb_data_'+index,'#vb_text','#vb_text'),
        readView(name,'#vb_match','#vb_match',true)
      ],
      controls:[{[slotName+'@virtual_bag.slot']:{visible:false,collection_index:index,
        bindings:[
          {binding_type:'$tts_header_binding_type',binding_condition:'always',binding_name:'$tts_control_header'},
          readView(collectionName,'#vb_match','#visible',true)
        ]
      }},
      {['vb_data_'+index]:{type:'panel',...anchor,size:[1,1],visible:true,
        collection_index:index,property_bag:{'#vb_text':''},
        bindings:[{binding_type:'collection',binding_collection_name:'container_items',
          binding_name:'#hover_text',binding_name_override:'#vb_text',binding_condition:'always'}]
      }}]
    }}]
  }};
}
const ui = {namespace:"virtual_bag",
  "slot@common.container_item":{
    // Vanilla pocket_ui_container_item also inherits the standard slot button.
    // pocket_ui_container_slot sends auto_place_one instead of selecting a stack.
    size:[18,18],"$cell_image_size":[18,18],"$item_renderer_panel_size":[18,18],"$item_renderer_size":[16,16]
  },
  bag_grid:grid("container_items",BAG_ROWS,BAG_COLUMNS,BAG_SLOTS),
  player_grid:grid("inventory_items",3),
  hotbar_grid:grid("hotbar_items",1),
  body:{type:"panel",size:[BODY_WIDTH,220],layer:5,controls:[
    {"background@common.common_panel":{}},
    {title:{type:"label",text:"가상 가방 · 162칸",localize:false,color:"$title_text_color",...anchor,offset:[7,7],size:[150,10],layer:2}},
    {"bag_scroll@common.scrolling_panel":{
      ...anchor,offset:[7,20],size:[SCROLL_WIDTH,108],layer:2,
      "$scrolling_content":"virtual_bag.bag_grid","$scrolling_pane_size":[SCROLL_WIDTH,108],
      "$scrolling_pane_size_touch":[SCROLL_WIDTH,108],"$view_port_size":[BAG_WIDTH,108],"$view_port_size_touch":[BAG_WIDTH,108],
      "$scroll_bar_contained":false,"$scroll_bar_contained_touch":false,
      "$scroll_size":[4,108],"$scroll_size_touch":[4,108],
      "$scroll_bar_left_padding_size":[2,0],"$scroll_bar_right_padding_size":[2,0],
      "$scroll_bar_left_padding_size_touch":[2,0],"$scroll_bar_right_padding_size_touch":[2,0],
      "$scroll_box_visible":true,"$scroll_box_visible_touch":true,
      "$allow_scrolling_even_when_content_fits":false,"$show_background":false
    }},
    {inventory_label:{type:"label",text:"container.inventory",color:"$title_text_color",...anchor,offset:[25,130],size:[162,10],layer:2}},
    {"player@virtual_bag.player_grid":{offset:[25,140],layer:2}},
    {"hotbar@virtual_bag.hotbar_grid":{offset:[25,198],layer:2}}
  ]},
  panel:{type:"panel",controls:[
    {"container_gamepad_helpers@common.container_gamepad_helpers":{}},
    {"selected_item_details_factory@common.selected_item_details_factory":{}},
    {"item_lock_notification_factory@common.item_lock_notification_factory":{}},
    {"root_panel@virtual_bag.root":{}}
  ]},
  "root@common.root_panel":{size:[BODY_WIDTH,220],layer:1,controls:[
      {"body@virtual_bag.body":{}},
      {"inventory_take_progress_icon_button@common.inventory_take_progress_icon_button":{}},
      {"flying_item_renderer@common.flying_item_renderer":{layer:15}},
      {"inventory_selected_icon_button@common.inventory_selected_icon_button":{}},
      {"gamepad_cursor@common.gamepad_cursor_button":{}}
    ]}
};
// Preserve standard six-row scrolling while expanding the bag to 162 slots.
// The body reads its descendant edit label. Search state then travels down only
// through immediate parents. Ranks are calculated together on the result panel.
// Keep the native edit-box control tree for keyboard input.
ui["search_box@common.text_edit_box"] = {
  "size": [
    124,
    16
  ],
  "enabled": true,
  "max_length": 48,
  "$text_box_name": "$vb_input_name",
  "$text_edit_text_control": "vb_search_text",
  "$text_edit_box_content_binding_type": "none",
  "$text_edit_clipping_panel_size": [
    "100% - 18px",
    "100%"
  ],
  "$place_holder_control": "virtual_bag.search_placeholder",
  "property_bag": {
    "#vb_query": ""
  },
  "bindings": [
    {
      "binding_type": "view",
      "source_control_name": "vb_search_text",
      "source_property_name": "#item_name",
      "target_property_name": "#vb_query",
      "binding_condition": "always"
    }
  ]
};
ui.search_placeholder = {
  "type": "label",
  "text": "아이템 검색",
  "localize": false,
  "font_size": "small",
  "font_scale_factor": 2,
  "text_alignment": "left",
  "color": [
    0.65,
    0.65,
    0.65
  ]
};
// Both views follow the same actual input value; no latched cancel state.
ui.body.property_bag = {'#vb_query':'','#vb_search_active':false};
ui.body.bindings = [
  readView('search','#vb_query','#vb_query'),
  readView(null,"(not (#vb_query = ''))",'#vb_search_active')
];
const title = ui.body.controls.find(c => c.title).title;
title.text = '가방 162'; title.size = [60,10]; title.visible = false;
// Keep the search input and its list in the same generated control tree.
ui.body.controls.splice(2,0,{'search@virtual_bag.search_box':{...anchor,offset:[48,3],layer:3}});
const searchSessions = [['first','(1 - #toggle_state)'],['second','(1 * #toggle_state)']].map(([side, length])=>({
  ['search_session_'+side]:{
    type:'stack_panel',size:['100%','100%'],orientation:'vertical',
    factory:{name:'vb_session_'+side,control_name:'virtual_bag.search_session'},
    bindings:[{
      binding_type:'view',source_control_name:'vb_reset_state',source_property_name:length,
      target_property_name:'#collection_length'
    }],
    '$vb_input_name':'virtual_bag_search_'+side
  }
}));
ui.search_session = {
  type:'panel',size:['100%','100%'],
  controls:[{'body@virtual_bag.body':{size:['100%','100%']}}]
};
ui['root@common.root_panel'].controls.splice(0,1,...searchSessions,{'bag_clear@common_toggles.light_text_toggle':{
  ...anchor,offset:[153,3],size:[16,16],layer:20,
  '$toggle_name':'vb_reset_search','$toggle_view_binding_name':'vb_reset_state','$toggle_default_state':false,
  '$radio_toggle_group':false,'$toggle_binding_type':'none','$toggle_property_bag':{'#toggle_state':false},
  '$button_text':'','$unchecked_control':'common.text_close_X_button_image','$checked_control':'common.text_close_X_button_image',
  '$unchecked_hover_control':'common.text_close_X_button_image_hover','$checked_hover_control':'common.text_close_X_button_image_hover'
}});
const normal = ui.body.controls.find(c => c['bag_scroll@common.scrolling_panel'])['bag_scroll@common.scrolling_panel'];
normal.visible = true;
normal.bindings = [readView('body','(not #vb_search_active)','#visible',true)];
ui.body.controls.splice(4,0,{'vb_search_scroll@common.scroll_view_control':{
  ...anchor,size:[SCROLL_WIDTH,108],offset:[7,20],layer:2,visible:false,
  '$scroll_view_control_size':[SCROLL_WIDTH,108],'$use_touch_mode':'$touch',
  '$scroll_box_visible':true,'$scroll_box_size':[4,'100%'],
  '$scroll_track_image_control':'common.scroll_indent_image',
  scroll_view_port:'vb_viewport',scroll_content:'vb_results',
  scroll_box_and_track_panel:'vb_bar',allow_scroll_even_when_content_fits:false,
  property_bag:{'#vb_query':'','#vb_count':0},
  bindings:[
    {binding_name:'#gesture_control_enabled'},
    {binding_name:'(not #is_using_gamepad)',binding_name_override:'#focus_for_tts_enabled_binding'},
    readView('body','#vb_query','#vb_query',true),
    readView('body','#vb_search_active','#visible',true),
    readView('vb_viewport','#vb_count','#vb_count')
  ],
  controls:[
    {vb_viewport:{type:'panel',...anchor,size:[BAG_WIDTH,108],clips_children:true,
      property_bag:{'#vb_query':'','#vb_count':0},
      bindings:[readView('vb_search_scroll','#vb_query','#vb_query',true),
        readView('vb_results','#vb_count','#vb_count')],
      controls:[{vb_results:{type:'panel',...anchor,size:[BAG_WIDTH,BAG_HEIGHT],
        property_bag:{'#vb_query':'','#vb_count':0,
          ...Object.fromEntries(Array.from({length:BAG_ROWS},(_,r)=>['#vb_row_count_'+r,0])),
          ...Object.fromEntries(Array.from({length:BAG_SLOTS},(_,i)=>['#vb_hit_'+i,false]))},
        bindings:[readView('vb_viewport','#vb_query','#vb_query',true),
          ...Array.from({length:BAG_SLOTS},(_,i)=>readView('vb_result_'+i,'#vb_match','#vb_hit_'+i)),
          ...Array.from({length:BAG_ROWS},(_,r)=>readView(null,matchRange(r*BAG_COLUMNS,Math.min((r+1)*BAG_COLUMNS,BAG_SLOTS)),'#vb_row_count_'+r)),
          readView(null,matchSum(BAG_SLOTS),'#vb_count')],
        controls:Array.from({length:BAG_SLOTS},(_,index)=>searchCell(index))
      }}]
    }},
    {vb_bar:{type:'panel',...anchor,offset:[BAG_WIDTH+4,0],size:[4,108],controls:[
      {'track@common.scrollbar_track':{layer:2}},
      {'scroll_box@common.scroll_box':{layer:5}}
    ]}},
    {vb_no_results:{type:'label',...anchor,offset:[0,44],size:[BAG_WIDTH,18],layer:3,
      text:'검색 결과 없음',localize:false,text_alignment:'center',color:[0.4,0.4,0.4],visible:false,
      bindings:[readView('vb_search_scroll',"((not (#vb_query = '')) and (#vb_count = 0))",'#visible',true)]}}
  ]
}});
// Temporary in-game instrumentation. The engine cannot be reproduced by the
// JS expression checks; show real values in the user's running client instead.
if (process.argv.includes('--trace-search')) {
  title.text = 'S14'; title.size = [24,10];
  const scroll = ui.body.controls.find(c=>c['vb_search_scroll@common.scroll_view_control'])['vb_search_scroll@common.scroll_view_control'];
  const results = scroll.controls[0].vb_viewport.controls[0].vb_results;
  results.property_bag['#vb_probe_rank1'] = false;
  results.property_bag['#vb_probe_x1'] = false;
  results.bindings.push(
    readView('vb_result_1','(#vb_before = 1)','#vb_probe_rank1'),
    readView('vb_result_1','(#anchored_offset_value_x > 0.0)','#vb_probe_x1')
  );
  // Boolean probes avoid concatenating floats into label text, which JSON UI
  // does not support. For a matching first slot, R1 and X1 should both be 1.
  results.controls.push({vb_probe_root:{type:'label',...anchor,size:[160,10],
    offset:[0,94],text:'#text',property_bag:{'#text':'S14 UNREAD'},localize:false,
    font_size:'small',color:[0.1,0.1,0.8],layer:102,
    bindings:[readView('vb_results',
      "('S14 N>1:' + (1 * (#vb_count > 1)) + ' R1:' + (1 * #vb_probe_rank1) + ' X1:' + (1 * #vb_probe_x1))",'#text',true)]
  }});
}
write("ui/virtual_bag.json",ui);
const chest = {namespace:"chest"};
const pocket = {namespace:"pocket_containers"};
for(const kind of ["small","large"]) {
  // Copy the engine-supplied title before using it in a JSON UI expression.
  // Route desktop and Pocket to their own panels after the vanilla branches.
  // Reference: bedrock-energistics-core Getting Started, RP/ui/chest_screen.json.
  chest[kind+"_chest_screen"]={
    "$vb_container_title|default":"$container_title",
    modifications:[{array_name:"variables",operation:"insert_back",value:[{
      requires:"(($desktop_screen) and (($vb_container_title = 'VB162') or (not (($vb_container_title - '§0§1§6§2§r') = $vb_container_title))))",
      "$screen_content":"virtual_bag.panel",
      "$screen_bg_content":"common.screen_background",
      "$screen_background_alpha":0.4
    },{
      requires:"(($pocket_screen) and (($vb_container_title = 'VB162') or (not (($vb_container_title - '§0§1§6§2§r') = $vb_container_title))))",
      "$use_custom_pocket_toast":true,
      "$screen_content":"pocket_containers.virtual_bag_panel"
    }]}]
  };
}
if (traceUi) {
  const marker = {type:"label",text:"VB-UI-6",localize:false,font_size:"small",
    size:[60,8],color:[0.8,0.1,0.1],layer:100,
    anchor_from:"top_right",anchor_to:"top_right",offset:[-7,-10]};
  for (const kind of ["small","large"]) {
    chest[kind+"_chest_panel_top_half"]={modifications:[{
      array_name:"controls",operation:"insert_back",value:{virtual_bag_load_marker:marker}
    }]};
  }
  // panel owns its controls. Editing small/large_chest_panel's inherited controls
  // instead would shadow the vanilla array and remove the ordinary Pocket UI.
  pocket.panel={modifications:[{array_name:"controls",operation:"insert_back",
    value:{virtual_bag_load_marker:{...marker,anchor_from:"bottom_right",
      anchor_to:"bottom_right",offset:[-7,-7]}}}]};
}
pocket["virtual_bag_panel@virtual_bag.panel"]={};
write("ui/chest_screen.json",chest);
write("ui/pocket_containers.json",pocket);
write('entity/personal_bag_162.entity.json',{
  format_version:"1.10.0","minecraft:client_entity":{description:{
    identifier:"custom:personal_bag_162",materials:{default:"entity_alphatest"},
    textures:{default:"textures/entity/adventure_backpack_textures"},geometry:{default:"geometry.adventure_backpack"},
    render_controllers:["controller.render.estex.virtual_bag"]
  }}
});
// The supplied model and PNG are maintained directly in the RP; never regenerate them.
write("render_controllers/virtual_bag.render_controllers.json",{
  format_version:"1.8.0",render_controllers:{"controller.render.estex.virtual_bag":{
    geometry:"Geometry.default",materials:[{"*":"Material.default"}],textures:["Texture.default"]
  }}
});
const defsPath = path.join(rp,"ui/_ui_defs.json");
const defs = JSON.parse(fs.readFileSync(defsPath,"utf8").replace(/^\uFEFF/,""));
// chest_screen.json is already loaded by vanilla _ui_defs; register only our own namespace.
defs.ui_defs = defs.ui_defs.filter(name => name !== "ui/virtual_bag_chest.json" && name !== "ui/chest_screen.json" && name !== "ui/virtual_bag216.json");
for(const name of ["ui/virtual_bag.json"]) {
  if(!defs.ui_defs.includes(name)) defs.ui_defs.push(name);
}
write("ui/_ui_defs.json",defs);
console.log("Generated virtual bag RP and registered UI definitions.");
