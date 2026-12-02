// Static structure/math checks; this is not a Minecraft rendering/input test.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const rp = path.resolve(__dirname, "../../../../development_resource_packs/Klaude'sGl(1)/Klaude'sGl(1)");
const ui = JSON.parse(fs.readFileSync(path.join(rp, 'ui/virtual_bag.json'), 'utf8'));
const base = JSON.parse(fs.readFileSync(path.join(__dirname, 'virtual_bag.before-search.json'), 'utf8'));
for (const name of ['player_grid', 'hotbar_grid']) assert.deepEqual(ui[name],base[name]);
// Preserve slot geometry while inheriting vanilla's standard selection button
// on both profiles. The old Pocket override emitted auto_place_one instead.
const expectedSlot = structuredClone(base['slot@common.container_item']);
delete expectedSlot.variables;
assert.deepEqual(ui['slot@common.container_item'],expectedSlot);
const oldScroll = base.body.controls.find(c=>c['bag_scroll@common.scrolling_panel'])['bag_scroll@common.scrolling_panel'];
const newScroll = ui.body.controls.find(c=>c['bag_scroll@common.scrolling_panel'])['bag_scroll@common.scrolling_panel'];
const {bindings:normalBindings,visible:normalVisible,...normalConfig} = newScroll;
const expectedScroll = structuredClone(oldScroll);
for (const key of ['size','$scrolling_pane_size','$scrolling_pane_size_touch']) expectedScroll[key]=[206,108];
for (const key of ['$view_port_size','$view_port_size_touch']) expectedScroll[key]=[198,108];
assert.deepEqual(normalConfig,expectedScroll);
assert.deepEqual(ui.bag_grid.grid_dimensions,[11,15]);
assert.equal(ui.bag_grid.maximum_grid_items,165);
assert.deepEqual(ui.bag_grid.size,[198,270]);
assert.deepEqual(ui.body.size,[220,220]);
const search=ui['search_box@common.text_edit_box'];
assert.deepEqual(search.size,[124,16]);
assert.equal(search.$place_holder_control,'virtual_bag.search_placeholder');
assert.equal(ui.search_placeholder.text,'아이템 검색');
assert.equal(ui.body.controls.find(c=>c.title).title.visible,false);
assert.deepEqual(ui.body.controls.find(c=>c['search@virtual_bag.search_box'])['search@virtual_bag.search_box'].offset,[48,3]);
const entity=JSON.parse(fs.readFileSync(path.join(__dirname,'../entities/personal_bag_162.json'),'utf8'));
assert.equal(entity['minecraft:entity'].components['minecraft:inventory'].inventory_size,165);
assert.equal(normalVisible,true);
const nodes=[];
function expand(name, definition, parent=null) {
  const reference=name.split('@')[1];
  const inherited=reference?.startsWith('virtual_bag.') ? ui[reference.slice(12)] ?? ui[reference.slice(12)+'@common.text_edit_box'] : {};
  const control={...inherited,...definition};
  const node={name:name.split('@')[0], control, parent, children:[]};
  nodes.push(node);
  for(const entry of control.controls??[]) for(const [childName,child] of Object.entries(entry)) node.children.push(expand(childName,child,node));
  if(reference==='virtual_bag.search_box' && control.$text_edit_text_control) {
    node.children.push(expand(control.$text_edit_text_control,{visible:true,property_bag:{'#item_name':''},bindings:[]},node));
  }
  return node;
}
const tree=expand('body',ui.body);
for(const node of nodes) {
  assert.ok(!node.control.modifications,'No nested modifications');
  if (node.control.type==='label' && (node.control.bindings??[]).some(b=>b.target_property_name==='#text')) {
    assert.equal(node.control.text,'#text',`${node.name}: a literal text masks the calculated #text`);
  }
  if('collection_index' in node.control) {
    assert.equal(node.parent.control.type,'collection_panel');
    assert.equal(node.parent.control.collection_name,'container_items');
  }
  for(const b of node.control.bindings??[]) {
    if (b.binding_type==='view') {
      assert.match(b.source_property_name.replace(/'[^']*'/g,''), /#[a-zA-Z0-9_]+/,
        `${node.name}: a constant-only view has no source property in Bedrock`);
    }
    if(b.source_control_name && b.resolve_sibling_scope) {
      const candidates=[node.parent,...(node.parent?.children??[])].filter(Boolean);
      assert.ok(candidates.some(c=>c.name===b.source_control_name), `${node.name}: unavailable local source ${b.source_control_name}`);
    }
  }
}
const scroll=nodes.find(n=>n.name==='vb_search_scroll');
const result=nodes.find(n=>n.name==='vb_results');
assert.equal(result.control.type,'panel');
const cells=result.children.filter(n=>/^vb_result_[0-9]+$/.test(n.name));
assert.equal(cells.length,165);
const itemOf=cell=>cell.children[0].children[0];
const readerOf=cell=>cell.children[0].children.find(n=>n.name.startsWith('vb_data_'));
assert.deepEqual(cells.map(n=>itemOf(n).control.collection_index),Array.from({length:165},(_,i)=>i));
assert.equal(scroll.control.scroll_content,result.name);
assert.equal(scroll.control.scroll_view_port,'vb_viewport');
assert.deepEqual(nodes.find(n=>n.name==='vb_viewport').control.size,[198,108]);
const raw = fs.readFileSync(path.join(rp,'ui/virtual_bag.json'),'utf8');
assert.equal((raw.match(/"#anchored_offset_value_[xy]": 0\.0/g)??[]).length,330,'Float initializers must survive JSON.stringify');
const searchBox = ui['search_box@common.text_edit_box'];
const rootControls = Object.assign({},...ui['root@common.root_panel'].controls);
const reset = rootControls['bag_clear@common_toggles.light_text_toggle'];
assert.ok(ui.search_session.controls[0]['body@virtual_bag.body']);
assert.deepEqual(reset.size,[16,16]);
for (const [side,expression] of [['first','(1 - #toggle_state)'],['second','(1 * #toggle_state)']]) {
  const session = rootControls['search_session_'+side];
  assert.equal(session.bindings[0].source_control_name,reset.$toggle_view_binding_name);
  assert.equal(session.bindings[0].source_property_name,expression);
  assert.equal(session.factory.control_name,'virtual_bag.search_session');
}
assert.equal(searchBox.controls,undefined,'Use the native edit box controls');
assert.equal(searchBox.button_mappings,undefined,'Use the native edit box input routing');
assert.ok(!raw.includes('button.vb_clear_search'),'Custom button IDs must not be treated as a relay');
for(const cell of cells) {
  assert.equal(cell.control.type,'panel');
  assert.equal(cell.children[0].control.type,'collection_panel');
  assert.equal(cell.control.use_anchored_offset,true);
  assert.ok(!cell.children[0].control.use_anchored_offset);
  assert.ok(!('collection_index' in cell.control),'Rank metadata must stay outside the item context');
  const rank = cell.control.bindings.find(b=>b.target_property_name==='#vb_before');
  if (itemOf(cell).control.collection_index===0) {
    assert.equal(rank,undefined,'Slot 0 must use its initial zero, not a constant view binding');
    assert.equal(cell.control.property_bag['#vb_before'],0);
  } else {
    assert.equal(rank.source_control_name,'vb_results','Ranks must come from the direct parent, never an indexed sibling');
    assert.equal(rank.resolve_sibling_scope,true);
    assert.ok(!rank.source_property_name.includes('#vb_prefix_'),'Ranks must not depend on a prefix chain');
    const index=itemOf(cell).control.collection_index, row=Math.floor(index/11), rowStart=row*11;
    assert.deepEqual(rank.source_property_name.match(/#vb_row_count_[0-9]+/g)??[],
      Array.from({length:row},(_,i)=>'#vb_row_count_'+i));
    assert.deepEqual(rank.source_property_name.match(/#vb_hit_[0-9]+/g)??[],
      Array.from({length:index-rowStart},(_,i)=>'#vb_hit_'+(rowStart+i)));
  }
  const item = itemOf(cell);
  const reader = readerOf(cell);
  assert.ok(reader,'Each slot needs an independent indexed search-data reader');
  assert.equal(reader.control.visible,true);
  assert.equal(reader.control.collection_index,item.control.collection_index);
  assert.ok(!reader.control.bindings.some(b=>b.target_property_name==='#visible'));
  assert.ok(!item.control.bindings.some(b=>b.binding_name==='#hover_text'),'A hidden item must not own the search input');
}
assert.ok(!raw.includes('#vb_prefix_'),'Remove prefix-chain state from generated UI');
const totalBinding=result.control.bindings.find(b=>b.target_property_name==='#vb_count');
assert.deepEqual(totalBinding.source_property_name.match(/#vb_hit_[0-9]+/g),
  Array.from({length:165},(_,i)=>'#vb_hit_'+i));
assert.equal(result.control.bindings.length,182+(result.children.some(n=>n.name==='vb_probe_root')?2:0));
const state=new Map(nodes.map(n=>[n,{...n.control.property_bag}]));
const queryNode=nodes.find(n=>n.name==='vb_search_text');
assert.ok(queryNode);
const inputWrites=queryNode.control.bindings.filter(b=>b.target_property_name==='#item_name');
assert.equal(inputWrites.length,0,'Only the native edit box may write the input');
assert.equal(queryNode.control.visible,true);
assert.ok(!queryNode.control.bindings.some(b=>b.target_property_name==='#visible'));
assert.ok(!ui.body.bindings.some(binding=>binding.source_control_name==='vb_reset_state'));
assert.ok(!raw.includes('4096'),'No rejected format expression');
const compiled=new Map();
function evalExpr(s,p) {
  if(!compiled.has(s)) {
    const js=s.replace(/\(#vb_text - #vb_query\)/g,'strip(#vb_text, #vb_query)')
      .replace(/#[a-zA-Z0-9_]+/g,k=>`p[${JSON.stringify(k)}]`)
      .replace(/\band\b/g,'&&').replace(/\bor\b/g,'||').replace(/\bnot\b/g,'!').replace(/ = /g,' === ');
    compiled.set(s,new Function('p','strip',`return (${js});`));
  }
  return compiled.get(s)(p,(s,q)=>s.split(q).join(''));
}
function source(node,b) {
  if(!b.source_control_name) return node;
  if(b.resolve_sibling_scope) return [node.parent,...node.parent.children].find(n=>n.name===b.source_control_name);
  return nodes.find(n=>n.name===b.source_control_name);
}
function tick(items) {
  let changed=false;
  for(const n of nodes) for(const b of n.control.bindings??[]) {
    // Native visibility transitions / edit-box reset are not emulated here.
    // The S11 formatter mock passed but disagreed with the actual client.
    if(b.binding_condition==='visibility_changed') continue;
    let key,value;
    if(b.binding_type==='collection') {key=b.binding_name_override;value=items[n.control.collection_index];}
    else if(b.binding_type==='view') {key=b.target_property_name;value=evalExpr(b.source_property_name,state.get(source(n,b)));}
    else continue;
    if(state.get(n)[key]!==value){state.get(n)[key]=value;changed=true;}
  }
  return changed;
}
let scenarios=0;
function check(query,items,enter=true) {
  if (enter) state.get(queryNode)['#item_name']=query;
  let settled=false;
  for(let i=0;i<120;i++) if(!tick(items)){settled=true;break;}
  assert.ok(settled);
  assert.equal(state.get(queryNode)['#item_name'],query,'The edit value must survive typing or be cleared by X');
  assert.equal(state.get(nodes.find(n=>n.name==='bag_scroll'))['#visible'],query==='');
  assert.equal(state.get(scroll)['#visible'],query!=='');
  const expected=query ? items.flatMap((text,i)=>text.includes(query)?[i]:[]) : [];
  assert.equal(state.get(scroll)['#vb_count'],expected.length);
  assert.equal(state.get(result)['#vb_count'],expected.length);
  assert.equal(state.get(nodes.find(n=>n.name==='vb_no_results'))['#visible'],query!=='' && expected.length===0);
  const shown=cells.filter(n=>state.get(n)['#vb_match']);
  assert.deepEqual(shown.map(n=>itemOf(n).control.collection_index),expected);
  for(const [rank,n] of shown.entries()) {
    const p=state.get(n);
    assert.ok(Math.abs(p['#anchored_offset_value_x']*198-(rank%11)*18)<1e-8);
    assert.ok(Math.abs(p['#anchored_offset_value_y']*270-Math.floor(rank/11)*18)<1e-8);
    assert.equal(state.get(itemOf(n))['#visible'],true);
  }
  for (const n of nodes.filter(n=>n.name.startsWith('vb_probe_'))) {
    const displayed=state.get(n)[n.control.text];
    assert.equal(typeof displayed,'string',`${n.name}: displayed text must resolve to a string`);
    assert.ok(!displayed.includes('UNREAD'),`${n.name}: unresolved displayed diagnostic`);
  }
  for (const cell of cells) {
    const reader=readerOf(cell);
    assert.equal(reader.control.visible,true);
    assert.equal(state.get(reader)['#vb_text'],items[reader.control.collection_index]);
  }
  scenarios++;
}
let items=Array(165).fill('');
check('',items); check('금',items);
items[154]='금 주괴';items[161]='금 블록';items[162]='금 주괴';items[164]='금 블록';items[0]='철 주괴';
check('금',items);check('철',items);check('',items);
for(const count of [1,8,10,11,12,66,67,107,108,109,154,155,161,162,163,164,165]) {
  items=Array.from({length:165},(_,i)=>i>=165-count?'금 주괴':'철 주괴');
  check('금',items);check('철',items);check('',items);
}
// Typing remains untouched. Do not claim this JS checker verifies X clicks:
// visibility_changed and the native keyboard buffer require the actual client.
for (const query of ['황금','금','없는 아이템','minecraft:gold_ingot','%s %.0s','가'.repeat(48)]) {
  check(query,items);
}
for (const partial of ['철','철 주','철 주괴']) check(partial,items);
// Actual clearing/click dispatch is a native action, not emulated. Check that
// repeated empty / nonempty input changes do not latch the list into one mode.
for (const query of ['','금','','철','','황금']) check(query,items);
console.log(`PASS: ${scenarios} static query/layout scenarios, binding scope graph, fixed indices 0..164, row-batched ranks, 11 columns, six-row viewport and reset control structure.`);
console.log('Actual Bedrock rendering, native drag/split, touch and performance remain unverified.');
