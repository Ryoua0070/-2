const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

// Exercise actual event handlers with a deterministic fake scheduler/world.
// This does not simulate Bedrock's native opening or damage implementation.
(async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../scripts/contents/personalBags.js'),'utf8');
  const storeSource=fs.readFileSync(path.join(__dirname,'../scripts/contents/personalBagStore.js'),'utf8');
  const exports=await import('data:text/javascript;base64,'+Buffer.from(storeSource).toString('base64'));
  const {BAG_TYPE,BAG_TYPES,OWNER,SLOT,BAG_MARKER}=exports;
  const body=source.replace(/^import .*;\r?\n/gm,'').replace(/^export (?=async function|function|const)/gm,'');
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  const signal=()=>({handlers:[],subscribe(fn){this.handlers.push(fn);},emit(e){for(const fn of this.handlers) fn(e);}});

  async function fixture(seed=()=>{}) {
    const records=new Map(),entities=new Map(),players=new Map(),areas=new Map(),messages=[],logs=[];
    const scheduled=[],intervals=[],commands=new Map();
    let entitySerial=0,selection=0,formCount=0,createdAreas=0,removedAreas=0;
    const system={currentTick:0,beforeEvents:{startup:signal()},
      run(fn){scheduled.push({at:this.currentTick+1,fn});},
      runTimeout(fn,ticks){scheduled.push({at:this.currentTick+ticks,fn});},
      runInterval(fn,ticks){intervals.push({fn,ticks});}};
    const dimensions=new Map();
    for(const name of ['overworld','nether','the_end']) {
      const dimension={id:'minecraft:'+name,
        spawnEntity(typeId,p){return entity(typeId,p,dimension);},
        getEntities(query){return [...entities.values()].filter(e=>e.dimension===dimension && e.typeId===query.type &&
          (!query.location || Math.hypot(e.location.x-query.location.x,e.location.y-query.location.y,e.location.z-query.location.z)<=query.maxDistance));}};
      dimensions.set(name,dimension);dimensions.set(dimension.id,dimension);
    }
    function entity(typeId=BAG_TYPE,p={x:0,y:70,z:0},dimension=dimensions.get('overworld')) {
      const props=new Map();
      const e={id:'entity-'+(++entitySerial),typeId,dimension,location:{...p},nameTag:'',
        getDynamicProperty:key=>props.get(key),setDynamicProperty:(key,value)=>props.set(key,value),
        getComponent:()=>({container:{size:165},private:false,restrictToOwner:false}),
        teleport(p,options){this.location={...p};this.dimension=options.dimension;}};
      entities.set(e.id,e);return e;
    }
    function player(id) {
      const p={id,name:id,typeId:'minecraft:player',dimension:dimensions.get('overworld'),location:{x:0,y:70,z:0},
        getDynamicProperty:()=>undefined,getViewDirection:()=>({x:0,y:0,z:1}),sendMessage:text=>messages.push(text)};
      players.set(id,p);return p;
    }
    const world={beforeEvents:{entityHurt:signal(),playerInteractWithEntity:signal()},
      afterEvents:{playerSwingStart:signal(),entityContainerOpened:signal(),entityContainerClosed:signal(),playerLeave:signal(),playerSpawn:signal()},
      getEntity:id=>entities.get(id),getDimension:id=>{assert.ok(dimensions.has(id));return dimensions.get(id);},
      getAllPlayers:()=>[...players.values()],getDynamicProperty:key=>records.get(key),
      setDynamicProperty:(key,value)=>records.set(key,value),getDynamicPropertyIds:()=>[...records.keys()],
      tickingAreaManager:{hasCapacity:()=>true,hasTickingArea:id=>areas.has(id),
        async createTickingArea(id,options){assert.ok(options.dimension);areas.set(id,options);createdAreas++;},
        removeTickingArea(id){assert.ok(areas.delete(id));removedAreas++;}}};
    class ActionFormData {
      title(){return this;} body(){return this;} button(){return this;}
      async show(){formCount++;return {canceled:false,selection};}
    }
    const h={world,system,records,entities,players,logs,messages,entity,player,
      key:(owner,slot)=>`custom:bag_v1_${encodeURIComponent(owner)}_${slot}`,
      seed(owner,slot,e,state='active') {
        e.setDynamicProperty(OWNER,owner);e.setDynamicProperty(SLOT,slot);
        records.set(h.key(owner,slot),JSON.stringify({v:1,owner,slot,id:e.id,state,at:{dimension:e.dimension.id,...e.location}}));
      },
      read:(owner,slot)=>JSON.parse(records.get(h.key(owner,slot))),
      async pump(ticks=35){for(let i=0;i<ticks;i++) {
        system.currentTick++;
        const due=scheduled.filter(t=>t.at<=system.currentTick);
        for(const t of due){scheduled.splice(scheduled.indexOf(t),1);t.fn();}
        for(const t of intervals) if(system.currentTick%t.ticks===0) t.fn();
        await new Promise(resolve=>setImmediate(resolve));
      }},
      async summon(p,slot){selection=slot-1;commands.get('custom:가방')({sourceEntity:p});await h.pump();},
      interact(p,target){const event={player:p,target,cancel:false};world.beforeEvents.playerInteractWithEntity.emit(event);return event;},
      checkLeases(){assert.equal(areas.size,0);assert.equal(createdAreas,removedAreas);},
      get formCount(){return formCount;}
    };
    seed(h);
    const args={world,system,CommandPermissionLevel:{Any:0},CustomCommandStatus:{Success:0,Failure:1},ActionFormData,
      ...exports,console:{warn:text=>logs.push(text)}};
    await new AsyncFunction(...Object.keys(args),body)(...Object.values(args));
    system.beforeEvents.startup.emit({customCommandRegistry:{registerCommand(def,fn){commands.set(def.name,fn);}}});
    return h;
  }

  const h=await fixture(),owner=h.player('owner'),stranger=h.player('stranger');
  await h.summon(owner,1);
  const bag=h.entities.get(h.read(owner.id,1).id);
  assert.equal(bag.nameTag,BAG_MARKER+'owner의 가방');
  assert.equal(h.interact(owner,bag).cancel,false);
  assert.equal(h.interact(stranger,bag).cancel,true);
  assert.equal(h.interact(stranger,h.entity('estex:virtual_bag_162')).cancel,false,'unowned test bag must remain usable');
  assert.equal(h.interact(stranger,h.entity()).cancel,true,'unowned production type must fail closed');
  const hint='가방을 보관상태로 전환하려면 해당 가방으로부터 3블록 이상 떨어지세요';
  const hints=()=>h.messages.filter(text=>text.includes(hint)).length;
  owner.getEntitiesFromViewDirection=options=>{
    assert.equal(options.ignoreBlockCollision,false);
    assert.equal(options.maxDistance,3);
    return [{entity:bag,distance:2}];
  };
  const swing=source=>h.world.afterEvents.playerSwingStart.emit({player:owner,swingSource:source});
  swing('Interact');swing('UseItem');swing('Mine');
  assert.equal(hints(),0,'opening/using/mining must not show the attack hint');
  swing('Attack');swing('Attack');
  assert.equal(hints(),1,'repeated attacks should be throttled');
  await h.pump(40);
  owner.getEntitiesFromViewDirection=()=>[{entity:bag,distance:2},{entity:{typeId:'minecraft:zombie'},distance:1}];
  swing('Attack');assert.equal(hints(),1,'an entity in front of a bag is not a bag attack');
  owner.getEntitiesFromViewDirection=()=>[];
  swing('None');assert.equal(hints(),1,'no visible target should not show a hint');
  owner.getEntitiesFromViewDirection=()=>[{entity:bag,distance:2}];
  swing('None');assert.equal(hints(),2,'blocked attack reported as an empty swing still shows a hint');
  for(const typeId of BAG_TYPES) {
    for(const cause of ['entityAttack','projectile','entityExplosion','fire']) {
      const event={hurtEntity:{typeId},damageSource:{cause},damage:100,cancel:false};
      h.world.beforeEvents.entityHurt.emit(event);assert.equal(event.cancel,true);
    }
  }
  const ordinary={hurtEntity:{typeId:'minecraft:zombie'},cancel:false};
  h.world.beforeEvents.entityHurt.emit(ordinary);assert.equal(ordinary.cancel,false);
  h.world.afterEvents.entityContainerOpened.emit({entity:bag});
  owner.location.x=10;await h.pump();
  assert.equal(h.read(owner.id,1).state,'active','never teleport an open container');
  h.world.afterEvents.entityContainerClosed.emit({entity:bag});await h.pump();
  assert.equal(h.read(owner.id,1).state,'parked');h.checkLeases();
  await h.summon(owner,1);
  h.world.afterEvents.entityContainerOpened.emit({entity:bag});
  h.players.delete(owner.id);h.world.afterEvents.playerLeave.emit({playerId:owner.id});await h.pump();
  assert.equal(h.read(owner.id,1).state,'parked','logout must clear stale open lock');h.checkLeases();

  const restart=await fixture(f=>f.seed('offline',2,f.entity()));
  await restart.pump();assert.equal(restart.read('offline',2).state,'parked');restart.checkLeases();
  const corrupt=await fixture(f=>f.records.set(f.key('owner',1),'corrupt'));
  await corrupt.summon(corrupt.player('owner'),2);
  assert.equal(corrupt.formCount,1);assert.equal(corrupt.read('owner',2).state,'active');
  assert.equal(corrupt.records.get(corrupt.key('owner',1)),'corrupt');corrupt.checkLeases();
  console.log('PASS: runtime owner gate, unowned baseline, damage cancellation, close/distance parking, logout, startup recovery, corrupt-bank isolation and temporary lease cleanup. Engine behavior remains unverified.');
})().catch(error=>{console.error(error);process.exitCode=1;});
