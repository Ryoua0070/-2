import { world, system, CommandPermissionLevel, CustomCommandParamType, CustomCommandStatus } from '@minecraft/server';
import { ActionFormData } from '@minecraft/server-ui';
import { PersonalBagStore, BAG_TYPE, BAG_TYPES, BAG_MARKER, BAG_SIZE, OWNER, SLOT } from './personalBagStore.js';

const BUILD='B165-R4';
const forms=new Set(), opened=new Set(), tracks=new Map(), logTimes=new Map();
const leases=new Map();
const attackHintTimes=new Map();
let serial=0;
const waitTicks=ticks=>new Promise(resolve=>system.runTimeout(resolve,ticks));
const message=(player,text)=>{try {player.sendMessage(`§6[가방] §r${text}`);} catch {}};
const warn=error=>console.warn(`[PersonalBag ${BUILD}] ${error?.message ?? error}\n${error?.stack ?? ''}`);
const get=id=>{try {return world.getEntity(id);} catch {return undefined;}};
const location=entity=>{
  if(!entity?.isValid) throw Error('가방 이동 중 원본 엔티티가 사라졌습니다. 저장 기록을 유지했으니 다시 불러오기를 시도하세요.');
  try {return {dimension:entity.dimension.id,...entity.location};}
  catch(error) {
    if(!entity.isValid) throw Error('가방 이동 중 원본 엔티티가 사라졌습니다. 저장 기록을 유지했으니 다시 불러오기를 시도하세요.');
    throw error;
  }
};
const managed=entity=>BAG_TYPES.includes(entity.typeId) &&
  (entity.typeId.startsWith('custom:') || entity.getDynamicProperty(OWNER)!==undefined || entity.getDynamicProperty(SLOT)!==undefined);
const assertClosed=entity=>{if(opened.has(entity.id)) throw Error('가방 화면을 닫은 뒤 다시 시도하세요.');};

// Reference-count each temporary chunk lease so concurrent players do not use
// extra ticking-area capacity for the same vault chunk.
async function loadChunk(p) {
  const key=`${p.dimension}:${Math.floor(p.x/16)}:${Math.floor(p.z/16)}`;
  let lease=leases.get(key);
  if (!lease) {
    const manager=world.tickingAreaManager;
    if (!manager) throw Error('이 게임 버전에서 가방 보관 청크를 불러올 수 없습니다.');
    const vector={x:p.x,y:p.y,z:p.z};
    const options={dimension:world.getDimension(p.dimension),from:vector,to:vector};
    if (!manager.hasCapacity(options)) throw Error('가방을 불러오는 중입니다. 잠시 후 다시 시도하세요.');
    const id=`custom_bag_${system.currentTick}_${++serial}`;
    lease={refs:0,ready:undefined};
    lease.ready=(async()=>{
      try {
        await manager.createTickingArea(id,options);
        await waitTicks(2); // Allow loaded entities to become queryable.
      } catch(error) {
        try {if(manager.hasTickingArea(id)) manager.removeTickingArea(id);} catch(cleanup) {warn(cleanup);}
        throw error;
      }
    })();
    lease.release=()=>{if(manager.hasTickingArea(id)) manager.removeTickingArea(id);};
    leases.set(key,lease);
  }
  lease.refs++;
  try {await lease.ready;}
  catch(error) {if(--lease.refs===0) leases.delete(key);throw error;}
  let released=false;
  return ()=>{
    if(released) return;
    released=true;
    if(--lease.refs===0) {leases.delete(key);lease.release();}
  };
}

const store=new PersonalBagStore({
  read:key=>world.getDynamicProperty(key),
  write:(key,value)=>world.setDynamicProperty(key,value),
  clear:key=>world.setDynamicProperty(key,undefined),
  get, location, assertClosed, load:loadChunk, settle:()=>waitTicks(2), warn,
  spawn:p=>world.getDimension(p.dimension).spawnEntity(BAG_TYPE,{x:p.x,y:p.y,z:p.z}),
  find:p=>BAG_TYPES.flatMap(type=>world.getDimension(p.dimension).getEntities({type,location:p,maxDistance:8})),
  findOwned:(owner,slot)=>{
    const found=[];
    for(const dimension of ['overworld','nether','the_end','custom:mainmap']) for(const type of BAG_TYPES) {
      for(const entity of world.getDimension(dimension).getEntities({type})) {
        if(entity.getDynamicProperty(OWNER)===owner && entity.getDynamicProperty(SLOT)===slot) found.push(entity);
      }
    }
    return found;
  },
  prepare:(entity,player)=>{
    assertClosed(entity);
    if(entity.typeId!==BAG_TYPE || entity.getComponent('minecraft:inventory')?.container?.size!==BAG_SIZE) {
      throw Error('가방의 165칸 인벤토리를 확인할 수 없습니다.');
    }
    const nick=String(player.getDynamicProperty('nickname') ?? player.name).replace(/§./g,'').replace(/[\r\n]/g,'');
    entity.nameTag=`${BAG_MARKER}${nick}의 가방`;
  },
  onRecreated:(player,slot)=>message(player,`§e가방 ${slot}의 엔티티가 사라져 빈 가방을 새로 만들었습니다. 기존 가방의 아이템은 복구할 수 없습니다.`),
  move:(entity,p)=>entity.teleport({x:p.x,y:p.y,z:p.z},{dimension:world.getDimension(p.dimension)})
});

const trackKey=(owner,slot)=>`${owner}:${slot}`;
function track(owner,slot) {
  const key=trackKey(owner,slot);
  if(!tracks.has(key)) tracks.set(key,{owner,slot,nextTry:0,pending:false,lastError:''});
}
function hydrate(owner) {
  for(let slot=1;slot<=6;slot++) {
    try {
      const r=store.read(owner,slot);
      if(r && (r.state!=='parked' || r.pending || r.migration || r.at.dimension!=='custom:mainmap' ||
          r.at.x!==-999.40 || r.at.y!==71.00 || r.at.z!==-1002.65)) track(owner,slot);
    } catch(error) {warn(error);}
  }
}
export async function showBags(player, directSlot) {
  if(forms.has(player.id) || store.busy.has(player.id)) return;
  forms.add(player.id);
  try {
    hydrate(player.id);
    let slot=directSlot;
    if(slot===undefined) {
      const form=new ActionFormData().title('가방 선택').body('§7버튼을 선택하여 원하는 가방을 여세요. 선택한 가방은 3블록 이상 멀어지면 자동으로 보관 상태로 전환합니다.\n\n클로버를 들고 웅크리기 + 우클릭(홀드) 하면 빠르게 가방 선택 탭으로 이동합니다.');
      for(let i=1;i<=6;i++) form.button(`가방 ${i}`);
      let response;
      for(let attempt=0;attempt<5;attempt++) {
        response=await form.show(player);
        if(response.cancelationReason!=='UserBusy') break;
        await waitTicks(10);
      }
      if(response.canceled || response.selection===undefined) return;
      slot=response.selection+1;
    }
    message(player,'가방을 불러오는 중 입니다.');
    // Park every previously active bank, including those from an earlier session.
    for(let i=1;i<=6;i++) {
      if(i===slot) continue;
      // A manually deleted old bank must not prevent the other five from opening.
      try {
        const r=store.read(player.id,i);
        if(!r || (r.state==='parked' && !r.pending && !r.migration)) continue;
        await store.park(player.id,i);
        tracks.delete(trackKey(player.id,i));
      }
      catch(error) {warn(error);}
    }
    const dir=player.getViewDirection(), length=Math.hypot(dir.x,dir.z);
    const p=player.location;
    const destination={dimension:player.dimension.id,x:p.x+(length>0.01?dir.x/length:0)*2,
      y:p.y,z:p.z+(length>0.01?dir.z/length:1)*2};
    const entity=await store.summon(player,slot,destination);
    track(player.id,slot);
    const inv=entity.getComponent('minecraft:inventory');
    console.warn(`[PersonalBag ${BUILD}] summoned slot=${slot} type=${entity.typeId} id=${entity.id} size=${inv.container.size} private=${inv.private} restrict=${inv.restrictToOwner}`);
    player.runCommand('playsound notification @s');
    message(player,`가방 ${slot}을 성공적으로 불러왔습니다. 앞쪽에 소환된 가방을 우클릭(홀드)하여 열 수 있습니다. \n§7가방에서 3블록 이상 멀어지면 자동으로 보관 상태로 전환됩니다.`);
  } catch(error) {warn(error);message(player,`§c${error.message ?? error}`);}
  finally {forms.delete(player.id);}
}

system.beforeEvents.startup.subscribe(({customCommandRegistry})=>{
  customCommandRegistry.registerCommand({name:'custom:가방',description:'가방 선택 창을 엽니다. 번호 1~6을 입력하면 바로 불러옵니다.',
    permissionLevel:CommandPermissionLevel.Any,cheatsRequired:false,
    optionalParameters:[{name:'slot',type:CustomCommandParamType.Integer}]},(origin,slot)=>{
    const player=origin.sourceEntity;
    if(player?.typeId!=='minecraft:player') return {status:CustomCommandStatus.Failure,message:'플레이어만 사용할 수 있습니다.'};
    if(slot!==undefined && (!Number.isInteger(slot) || slot<1 || slot>6)) {
      return {status:CustomCommandStatus.Failure,message:'가방 번호는 1부터 6까지 입력하세요.'};
    }
    system.run(()=>{void showBags(player,slot);});
    return {status:CustomCommandStatus.Success};
  });
  customCommandRegistry.registerCommand({name:'custom:가방초기화',description:'지정한 가방의 엔티티와 저장 기록을 초기화합니다. 내용물이 삭제됩니다.',
    permissionLevel:CommandPermissionLevel.GameDirectors,cheatsRequired:true,
    mandatoryParameters:[{name:'slot',type:CustomCommandParamType.Integer}]},(origin,slot)=>{
    const player=origin.sourceEntity;
    if(player?.typeId!=='minecraft:player') return {status:CustomCommandStatus.Failure,message:'관리자가 게임 내에서 실행하세요.'};
    if(!Number.isInteger(slot) || slot<1 || slot>6) return {status:CustomCommandStatus.Failure,message:'가방 번호는 1부터 6까지 입력하세요.'};
    system.run(async()=>{
      try {
        const removed=await store.reset(player.id,slot);
        tracks.delete(trackKey(player.id,slot));
        message(player,`§e가방 ${slot} 초기화 완료. 엔티티 ${removed}개와 저장 기록을 삭제했습니다. 다음 /가방 ${slot} 실행 시 새 가방이 만들어집니다.`);
      } catch(error) {warn(error);message(player,`§c초기화 실패: ${error.message ?? error}`);}
    });
    return {status:CustomCommandStatus.Success};
  });
});

function queuePark(t) {
  if(t.pending || store.busy.has(t.owner) || forms.has(t.owner) || system.currentTick<t.nextTry) return;
  t.pending=true;
  store.park(t.owner,t.slot).then(()=>tracks.delete(trackKey(t.owner,t.slot))).catch(error=>{
    if(t.lastError!==error.message) {warn(error);t.lastError=error.message;}
    t.nextTry=system.currentTick+200;
  }).finally(()=>{t.pending=false;});
}
system.runInterval(()=>{
  const players=new Map(world.getAllPlayers().map(p=>[p.id,p]));
  for(const t of tracks.values()) {
    if(t.pending || store.busy.has(t.owner) || forms.has(t.owner)) continue;
    try {
      const r=store.read(t.owner,t.slot);
      if(!r || (r.state==='parked' && !r.pending && !r.migration)) {tracks.delete(trackKey(t.owner,t.slot));continue;}
      const player=players.get(t.owner), entity=get(r.id);
      if(!player) {opened.delete(r.id);queuePark(t);continue;}
      if(opened.has(r.id)) continue;
      if(!entity || entity.dimension.id!==player.dimension.id || r.pending || r.migration) {queuePark(t);continue;}
      const p=entity.location,q=player.location;
      if(Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z)>3) queuePark(t);
    } catch(error) {
      if(t.lastError!==error.message) {warn(error);t.lastError=error.message;}
    }
  }
},5);

// Cancel before damage is applied, in addition to the entity damage_sensor.
// Native right-click opening stays on its separate interaction event.
// Invulnerable bags may never emit a damage/hit event. Detect the attempted
// swing against the nearest visible entity without relaxing attack protection.
world.afterEvents.playerSwingStart.subscribe(({player,swingSource})=>{
  if(swingSource!=='Attack' && swingSource!=='None') return;
  if(system.currentTick-(attackHintTimes.get(player.id) ?? -40)<40) return;
  try {
    const hit=player.getEntitiesFromViewDirection({maxDistance:3,ignoreBlockCollision:false})
      .sort((a,b)=>a.distance-b.distance)[0];
    if(!hit || !BAG_TYPES.includes(hit.entity.typeId)) return;
    attackHintTimes.set(player.id,system.currentTick);
    message(player,'가방을 보관상태로 전환하려면 해당 가방으로부터 3블록 이상 떨어지세요');
  } catch(error) {warn(error);}
});
world.beforeEvents.entityHurt.subscribe(event=>{
  if(BAG_TYPES.includes(event.hurtEntity.typeId)) event.cancel=true;
});
world.beforeEvents.playerInteractWithEntity.subscribe(event=>{
  if(!managed(event.target)) return; // Existing unowned test bags keep their native behavior.
  const allowed=store.canAccess(event.target,event.player.id);
  const owner=event.target.getDynamicProperty(OWNER), slot=event.target.getDynamicProperty(SLOT);
  const id=event.target.id, playerId=event.player.id;
  if(system.currentTick-(logTimes.get(playerId) ?? -100)>=40) {
    logTimes.set(playerId,system.currentTick);
    system.run(()=>console.warn(`[PersonalBag ${BUILD}] interact id=${id} slot=${slot} ownerMatch=${owner===playerId} allowed=${allowed}`));
  }
  if(!allowed || event.itemStack?.typeId==='minecraft:name_tag') {
    event.cancel=true;
    const player=event.player;
    system.run(()=>message(player,owner!==playerId ? '다른 플레이어의 가방은 열 수 없습니다.' : '가방이 보관 또는 이전 중입니다. /가방에서 다시 불러와 주세요.'));
  }
});
world.afterEvents.entityContainerOpened.subscribe(({entity})=>{
  if(!managed(entity)) return;
  opened.add(entity.id);
  console.warn(`[PersonalBag ${BUILD}] opened id=${entity.id}`);
});
world.afterEvents.entityContainerClosed.subscribe(({entity})=>{
  if(managed(entity)) opened.delete(entity.id);
});
world.afterEvents.playerLeave.subscribe(({playerId})=>{
  forms.delete(playerId);logTimes.delete(playerId);attackHintTimes.delete(playerId);
  for(const t of tracks.values()) if(t.owner===playerId) {
    try {const r=store.read(t.owner,t.slot);if(r?.id) opened.delete(r.id);} catch(error) {warn(error);}
    t.nextTry=0;
  }
});
world.afterEvents.playerSpawn.subscribe(({player})=>{
  try {hydrate(player.id);} catch(error) {warn(error);}
});
system.run(()=>{
  console.log(`[PersonalBag ${BUILD}] ready native=${BAG_TYPE}`);
  // Include offline owners so a restart cannot leave their summoned bag behind.
  for(const key of world.getDynamicPropertyIds()) {
    if(!key.startsWith('custom:bag_v1_')) continue;
    try {
      const raw=JSON.parse(world.getDynamicProperty(key));
      const r=store.read(raw.owner,raw.slot);
      if(r && (r.state!=='parked' || r.pending || r.migration || r.at.dimension!=='custom:mainmap' ||
          r.at.x!==-999.40 || r.at.y!==71.00 || r.at.z!==-1002.65)) track(r.owner,r.slot);
    } catch(error) {warn(error);}
  }
});
