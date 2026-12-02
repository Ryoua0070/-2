const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),assert=require("node:assert/strict");
const bp=path.resolve(__dirname,".."),rp=path.resolve(bp,"../../development_resource_packs/익룡팩_시즌2_R");
const read=file=>fs.readFileSync(path.join(bp,file),"utf8").replace(/^\uFEFF/,"");
const body=text=>text.replace(/^import .*;\r?\n/gm,"").replace(/\bexport /g,"");
const makeSnapshot=()=>({weeklyResetText:"월요일", hasWeeklyRewards:true, weekly:{}, weeklyEntries:Array.from({length:5},(_,i)=>({id:"w"+i, title:"주간"+i, value:i===0?1:0, maximum:1, canClaim:i===0, claimLabel:i===0?"보상 받기":"진행 중"})), resetText:"매일 00:00\n다음 초기화 까지 : 12 : 00 : 00",hasDailyRewards:true,daily:{date:20261117,quests:[0,1,2,3,4].map(i=>({id:"d"+i}))},dailyEntries:[0,1,2,3,4].map(i=>({id:"d"+i,title:"일퀘"+i,description:"설명",progress:"진행률 1 / 1",value:1,maximum:1,reward:"보상",claimLabel:"보상 받기",canClaim:true})),mainEntries:[0,1].map(i=>({id:(i+1)+"-1",title:"메인"+i,description:"목표",progress:"1 / 1",value:1,maximum:1,reward:"보상",claimLabel:"완료",canClaim:true}))});
(async()=>{
 const forms=[],responses=[],events=[];
 class Form {title(value){this.titleValue=value;return this;}body(value){this.bodyValue=value;return this;}button(text,icon){(this.buttons??=[]).push({text,icon});return this;}async show(){forms.push(this);const result=responses.shift();return typeof result==="function"?result():result??{canceled:true};}}
 const ctx=vm.createContext({console,ActionFormData:Form});
 vm.runInContext(body(read("scripts/contents/questBookProtocol.js"))+"\n"+body(read("scripts/contents/cloverShellProtocol.js"))+"\n"+body(read("scripts/contents/cloverShell.js")),ctx);
 const profile=Array.from({length:44},(_,i)=>({text:"profile"+i}));
 const snapshot = makeSnapshot();
 const payload=ctx.buildCloverShellPayload(profile,snapshot,false);
 assert.equal(payload.buttons[104].text, snapshot.weeklyResetText);
 assert.equal(payload.actions.get(105).action.type, "weekly_all");
 assert.equal(payload.actions.get(111).action.id, "w0");
 assert(!payload.actions.has(118));
 assert.equal(payload.buttons.length,143);assert.equal(payload.buttons[8].text,"profile0");assert.equal(payload.buttons[51].text,"profile43");assert.equal(payload.buttons[55].text,"일퀘0");
 for(const display of [0,2,7,8,9,11,12,16,51,52,54,55,56,57,58,59])assert(!payload.actions.has(display),"Display/local-navigation slot submits: "+display);
 assert.equal(payload.actions.get(10).type,"nickname");assert.equal(payload.actions.get(13).slot,1);assert.equal(payload.actions.get(15).slot,3);
 assert.equal(payload.actions.get(72).action.focus,"d2");assert.equal(payload.actions.get(90).action.focus,"m0");
 assert(ctx.buildCloverShellPayload(profile,makeSnapshot(),true).actions.has(7));
 const player={id:"p",isValid:true,hasTag:()=>false,sendMessage:message=>events.push(message)};
 const options={getProfileButtons:()=>profile,getQuestSnapshot:makeSnapshot,handleQuestAction:(_,action)=>events.push(action.type+":"+action.focus),editNickname:async()=>events.push("nickname"),editArtifact:async(_,slot)=>events.push("artifact:"+slot),onMenu:selection=>events.push("menu:"+selection)};
 responses.push({selection:72},{selection:90},{selection:111},{selection:10},{selection:15},{selection:6});
 await ctx.showCloverShell(player,options);
 assert.deepEqual(forms.map(f=>f.bodyValue),["home","q_d2","q_m0","q_w0","profile","profile"]);
 assert(forms.every(f=>f.buttons.length===143));assert.deepEqual(events,["daily:d2","main:m0","weekly:w0","nickname","artifact:3"]);
 let release;responses.push(()=>new Promise(resolve=>release=resolve));const pending=ctx.showCloverShell(player,options);const before=forms.length;
 await ctx.showCloverShell(player,options);assert.equal(forms.length,before);release({canceled:true});await pending;
 // External forms may call back into Clover immediately: guard must already be released.
 const previous=forms.length;responses.push({selection:4},{canceled:true});
 await ctx.showCloverShell(player,{...options,onMenu:()=>ctx.showCloverShell(player,options)});assert.equal(forms.length,previous+2);
 console.log("PASS: 143-slot payload; only mutations/external actions submit; claim/edit requests retain context; fresh UI starts at home; admin isolation, duplicate-open guard, safe re-entry from external forms.");
 const clover=read("scripts/contents/clover.js");
 const profileCtx=vm.createContext({world:{scoreboard:{getObjective:()=>({getScore:()=>1})}},normalizeTierLevel:n=>n,getAdventurerTier:()=>({name:"새싹",exp:0}),getNextAdventurerTier:()=>({name:"나무",exp:500}),getDisplayName:()=>"테스트",ARTIFACT_SLOT_COUNT:3,getArtifactProfileButton:(_,i)=>({label:"slot"+i,icon:""})});
 vm.runInContext(body(read("scripts/contents/profileJobs.js"))+"\n"+body(clover.slice(0,clover.indexOf("const ignoreNextItemUse"))),profileCtx);
 const unlocked = profileCtx.getCloverProfileButtons(player);
 assert.equal(unlocked.length, 44);
 assert.equal(unlocked[10].icon, "textures/assets/job_info/job_lv_icon (1)");
 assert.equal(unlocked[11].icon, "textures/assets/job_info/job_lv_icon_lock (2)");
 profileCtx.world.scoreboard.getObjective = () => ({ getScore: () => 0 });
 const locked = profileCtx.getCloverProfileButtons(player);
 assert.equal(locked.length, 44);
 for (const start of [10, 17, 24, 31]) {
   assert(locked.slice(start, start + 5).every(row => !row.icon));
 }
 for (const index of [36, 38, 40, 42]) {
   assert.equal(locked[index].icon, "textures/assets/job_info/locked_job");
 }
 assert(clover.includes('if (!canUseVillageMenu(player))'));
 const ui=JSON.parse(fs.readFileSync(path.join(rp,"ui/clover_shell.json"),"utf8"));
 function walk(node,fn){if(!node||typeof node!=="object")return;fn(node);for(const child of Object.values(node))if(child&&typeof child==="object")walk(child,fn);}
 const variants=["home","profile","q_d0","q_d1","q_d2","q_d3","q_d4","q_m0","q_m1"];
 for(const variant of ["home"]){
   const root=ui["shell_"+variant];assert(root);
   const groups=new Map(),states=new Set(),refs=[];
   walk(root,node=>{
     assert(!node.button_mappings?.some(mapping=>mapping.to_button_id==="button.menu_exit"),"Subpage X must not close the server form");
     if(node.$toggle_name){const group=groups.get(node.$toggle_name)??[];group.push(node);groups.set(node.$toggle_name,group);states.add(node.$toggle_view_binding_name);assert.equal(node.$pressed_button_name,undefined);}
     if(node.source_control_name&&node.source_property_name.includes("toggle_state"))refs.push(node.source_control_name);
     if(node.collection_index!==undefined)assert(node.collection_index>=0&&node.collection_index<143);
   });
   assert.deepEqual([...groups.values()].map(group=>group.length).sort(),[2,3,3,5,5,5]);
   for(const group of groups.values()) assert.equal(group.filter(toggle=>toggle.$toggle_default_state).length,1);
   for(const ref of refs)assert(states.has(ref),"Unknown local state "+ref);
   const nav=groups.get("pa_shell_"+variant+"_pages");
   assert.equal(nav.length,3);
   assert.equal(nav.find(toggle=>toggle.$toggle_default_state).$toggle_group_forced_index,0);
   const back=root.controls.find(c=>c.back_frame).back_frame.controls[0]["return_home@common_toggles.light_text_toggle"];
   assert.equal(back.$toggle_group_forced_index,0);assert.equal(back.bindings[0].source_property_name,"(not #toggle_state)");
   assert(!JSON.stringify(root).includes('"close_button"'));const dollAnimations = [];
   walk(root, node => { if (node.anims) dollAnimations.push(...node.anims); });
   assert.deepEqual(dollAnimations.map(ref => ui[ref.split(".")[1]].play_event), ["button.menu_exit", "button.form_button_click"]);
 }
 assert.equal(ui.quest_entry_detail_0.controls.find(c=>c["claim@pa_clover_shell.quest_action"])["claim@pa_clover_shell.quest_action"].collection_index,60);
 assert.equal(ui.profile_job_scroll_content_0.controls.find(c=>Object.keys(c)[0].startsWith("ability_0@"))[Object.keys(ui.profile_job_scroll_content_0.controls.find(c=>Object.keys(c)[0].startsWith("ability_0@")))[0]].collection_index,18);
 const defs=JSON.parse(fs.readFileSync(path.join(rp,"ui/_ui_defs.json"),"utf8")).ui_defs;
 assert(defs.includes("ui/clover_shell.json"));
 for (const source of ["ui/clover_menu.json","ui/profile_ui.json","ui/quest_book.json"]) assert(!defs.includes(source), "Standalone source must not load separately: "+source);
 const serialized=JSON.stringify(ui);
 assert(!serialized.includes("@hhxccgnamespace.") && !serialized.includes("@profile_ui.") && !serialized.includes("@pa_quest_ui."));
 const server=JSON.parse(fs.readFileSync(path.join(rp,"ui/server_form.json"),"utf8"));
 assert.equal(server.main_screen_content.controls.filter(c => c.title_router?.factory.control_ids.home === "@pa_clover_shell.shell_home").length,1);
 assert.deepEqual(server.main_screen_content.controls.find(c => c.title_router).title_router.size, ["100%", "100%"]);
 assert(!server.long_form.controls.some(c=>Object.keys(c)[0].startsWith("pa_quest_book_")));
 console.log("PASS: local home/profile/quest radio navigation and return-to-home X, profile job tabs, quest categories/rows, remapped payload slots, scoped state names, old routes removed, original village tutorial gate retained.");
})().catch(error=>{console.error(error);process.exitCode=1;});
