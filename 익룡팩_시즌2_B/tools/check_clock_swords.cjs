const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm'),path=require('node:path');
const bp=path.resolve(__dirname,'..'),rp=path.resolve(bp,'../../development_resource_packs/익룡팩_시즌2_R');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const materials=['wooden','stone','copper','iron','golden','diamond','netherite'];
const maxes=[59,131,190,250,32,1561,2031],damage=[4,5,5,6,4,7,8];
let hooks;
class ItemStack {
 constructor(typeId,amount=1){this.typeId=typeId;this.amount=amount;this.lore=[];this.props={};this.lockMode='none';this.keepOnDeath=false;this.destroy=[];this.place=[];this.dur={maxDurability:maxes[materials.findIndex(m=>typeId.endsWith(`:${m}_sword`)||typeId.endsWith(`clock_${m}_sword`))],damage:0};this.enchants=[];}
 getComponent(name){if(name==='minecraft:durability')return this.dur;if(name==='minecraft:enchantable')return {getEnchantments:()=>structuredClone(this.enchants),addEnchantment:e=>this.enchants.push(structuredClone(e)),getEnchantment:id=>this.enchants.find(e=>e.type.id===id)};}
 getLore(){return this.lore.slice()} setLore(v){this.lore=v.slice()}
 getCanDestroy(){return this.destroy.slice()} setCanDestroy(v){this.destroy=v.slice()}
 getCanPlaceOn(){return this.place.slice()} setCanPlaceOn(v){this.place=v.slice()}
 getDynamicPropertyIds(){return Object.keys(this.props)} getDynamicProperty(k){return this.props[k]} setDynamicProperty(k,v){this.props[k]=structuredClone(v)}
}
const context=vm.createContext({ItemStack,EquipmentSlot:{Mainhand:'main',Offhand:'off'},console,system:{beforeEvents:{startup:{subscribe:fn=>fn({itemComponentRegistry:{registerCustomComponent:(id,h)=>hooks=h}})}}}});
const load=p=>fs.readFileSync(path.join(bp,p),'utf8').replace(/^import .*;\r?\n/gm,'').replace(/\bexport /g,'');
vm.runInContext(load('scripts/contents/clockSwordTypes.js')+'\n'+load('scripts/contents/clockSwordSwap.js')+'\nthis.copy=copySwordAs;this.sync=syncClockSwords;',context);
for(const [index,m] of materials.entries()){
 const source=new ItemStack(`minecraft:${m}_sword`);source.nameTag='§e테스트';source.lore=['강화 정보'];source.dur.damage=8;source.enchants=[{type:{id:'sharpness'},level:5},{type:{id:'unbreaking'},level:3}];source.props={reforge_cr:37,reforge_cdm:81,reforge_attempts:4,other:{x:1,y:2,z:3}};source.keepOnDeath=true;source.lockMode='inventory';source.destroy=['minecraft:web'];source.place=['minecraft:stone'];
 const converted=context.copy(source,`pa:clock_${m}_sword`);
 converted.dur.damage+=7;converted.props.reforge_cr=49;converted.nameTag='변경된 이름';converted.enchants.push({type:{id:'mending'},level:1});
 const restored=context.copy(converted,source.typeId);
 assert.equal(restored.dur.damage,15);assert.equal(restored.props.reforge_cr,49);assert.equal(restored.props.reforge_cdm,81);assert.equal(restored.props.reforge_attempts,4);assert.equal(restored.nameTag,'변경된 이름');assert.equal(restored.enchants.length,3);assert.deepEqual(restored.lore,source.lore);assert.deepEqual(restored.destroy,source.destroy);assert.equal(restored.keepOnDeath,true);assert.equal(source.dur.damage,8);
 const data=read(path.join(bp,`items/pa_clock_${m}_sword.json`))['minecraft:item'];assert.equal(data.components['minecraft:damage'],damage[index]);assert.equal(data.components['minecraft:durability'].max_durability,maxes[index]);assert.equal(data.components['minecraft:enchantable'].slot,'sword');for(const entry of data.components['minecraft:digger'].destroy_speeds)assert(Number.isInteger(entry.speed), 'digger speed must be integer');
 const a=read(path.join(rp,`attachables/pa_clock_${m}_sword.json`))['minecraft:attachable'].description;assert.equal(a.identifier,converted.typeId);assert.equal(a.item,undefined);
}
const slots=new Array(36).fill(null);slots[0]=new ItemStack('minecraft:netherite_sword');slots[1]=new ItemStack('minecraft:diamond_sword');const player={id:'test',selectedSlotIndex:0,getComponent:()=>({container:{size:36,getItem:i=>slots[i],setItem:(i,v)=>slots[i]=v}}),sendMessage:()=>{}};const eq={getEquipment:()=>undefined};
context.sync(player,eq,8);assert.equal(slots[0].typeId,'pa:clock_netherite_sword');slots[0].dur.damage=40;player.selectedSlotIndex=1;context.sync(player,eq,8);assert.equal(slots[0].typeId,'minecraft:netherite_sword');assert.equal(slots[0].dur.damage,40);assert.equal(slots[1].typeId,'pa:clock_diamond_sword');context.sync(player,eq,9);assert.equal(slots[1].typeId,'minecraft:diamond_sword');
// Fail closed if a future game version changes vanilla durability.
slots[1].dur.maxDurability=999;const saved=slots[1];context.sync(player,eq,8);assert.equal(slots[1],saved);
for(const incoming of [0,1,2]){const e={durabilityDamage:incoming};hooks.onBeforeDurabilityDamage(e);assert.equal(e.durabilityDamage,Math.min(incoming,1));}
assert(!fs.existsSync(path.join(rp,'entity/player.entity.json')),'obsolete generated player overlay should be removed');
console.log('PASS: 7 live-state round trips; changed durability/enchantments/name/CR/CDM preserved; slot and skin restoration; fail-closed conversion; custom-only rendering and item definitions.');
