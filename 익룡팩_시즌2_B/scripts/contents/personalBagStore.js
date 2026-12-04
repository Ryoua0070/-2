// DP stores identity/location journals. Item payloads remain native inventories.
export const BAG_TYPE = 'custom:personal_bag_162';
export const BAG_TYPES = [BAG_TYPE];
export const BAG_MARKER = '§0§1§6§2§r';
export const BAG_SIZE = 165;
const PREVIOUS_BAG_SIZE = 162;
export const OWNER = 'custom:bag_owner';
export const SLOT = 'custom:bag_slot';
const UPGRADE_FROM = 'custom:bag_upgrade_from';
const pointValid = p => p && typeof p.dimension === 'string' && ['x','y','z'].every(k => Number.isFinite(p[k]));
const unique = entities => [...new Map(entities.map(e => [e.id,e])).values()];

// Keep parked bags inside the mainmap glass vault (-978.. -956, y 54..62, z -1006..-979)
// spaced 2 blocks apart (11 x 13 x 4 = 572 non-overlapping slots) so bags never collide.
// Old recorded vault locations remain in each record until the bag is found and moved here.
const VAULT_X_SLOTS = 11; // -977, -975, ..., -957 (+0.5)
const VAULT_Z_SLOTS = 13; // -1005, -1003, ..., -981 (+0.5)
const VAULT_Y_LEVELS = [55, 57, 59, 61];
const VAULT_TOTAL_SLOTS = VAULT_X_SLOTS * VAULT_Z_SLOTS * VAULT_Y_LEVELS.length; // 572

function hashKey(text) {
  let h = 2166136261;
  const str = String(text ?? "");
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function privateVault(owner, slot) {
  const index = hashKey(`${owner}:${slot}`) % VAULT_TOTAL_SLOTS;
  const perLayer = VAULT_X_SLOTS * VAULT_Z_SLOTS;
  const layer = Math.floor(index / perLayer);
  const rem = index % perLayer;
  const ix = rem % VAULT_X_SLOTS;
  const iz = Math.floor(rem / VAULT_X_SLOTS);
  return {
    dimension: 'custom:mainmap',
    x: -977 + ix * 2 + 0.5,
    y: VAULT_Y_LEVELS[layer],
    z: -1005 + iz * 2 + 0.5,
  };
}

export class PersonalBagStore {
  constructor(io) { this.io=io; this.busy=new Set(); }
  key(owner,slot) {
    if (typeof owner !== 'string' || !owner || !Number.isInteger(slot) || slot<1 || slot>6) throw Error('잘못된 가방 번호입니다.');
    return `custom:bag_v1_${encodeURIComponent(owner)}_${slot}`;
  }
  read(owner,slot) {
    const raw=this.io.read(this.key(owner,slot));
    if (raw===undefined) return undefined;
    let r;
    try { r=JSON.parse(raw); } catch { throw Error('가방 저장 기록이 손상되었습니다. 관리자 확인이 필요합니다.'); }
    if (r?.v!==1 || r.owner!==owner || r.slot!==slot || !pointValid(r.at) ||
        (r.id!==null && typeof r.id!=='string') ||
        (r.state!==undefined && !['active','parked'].includes(r.state)) ||
        (r.pending!==undefined && !pointValid(r.pending)) ||
        (r.migration && (typeof r.migration.from!=='string' ||
          (r.migration.to!==null && typeof r.migration.to!=='string') ||
          (r.migration.at!==undefined && !pointValid(r.migration.at)) ||
          (r.migration.complete!==undefined && typeof r.migration.complete!=='boolean')))) {
      throw Error('가방 저장 기록이 올바르지 않습니다. 새 가방으로 덮어쓰지 않습니다.');
    }
    return r;
  }
  write(r) { this.io.write(this.key(r.owner,r.slot),JSON.stringify(r)); }
  matches(entity,owner,slot) {
    return BAG_TYPES.includes(entity?.typeId) && entity.getDynamicProperty(OWNER)===owner && entity.getDynamicProperty(SLOT)===slot;
  }
  canAccess(entity,owner) {
    try {
      const r=this.read(owner,entity.getDynamicProperty(SLOT));
      return !this.busy.has(owner) && entity.typeId===BAG_TYPE && this.matches(entity,owner,r?.slot) &&
        r?.id===entity.id && r.state!=='parked' && !r.pending && !r.migration;
    } catch { return false; }
  }
  async locked(owner,task) {
    if (this.busy.has(owner)) throw Error('가방을 처리하는 중입니다. 잠시 후 다시 시도하세요.');
    this.busy.add(owner);
    const leases=new Map();
    const context={load:async p=>{
      const key=`${p.dimension}:${Math.floor(p.x/16)}:${Math.floor(p.z/16)}`;
      if (!leases.has(key)) leases.set(key,await this.io.load(p));
    }};
    try { return await task(context); }
    finally {
      for (const release of [...leases.values()].reverse()) {
        try { release(); } catch (error) { this.io.warn(error); }
      }
      this.busy.delete(owner);
    }
  }
  points(r) { return [r.migration?.at,r.pending,r.at].filter(pointValid); }
  candidates(r,p) {
    return unique([...(p ? this.io.find(p) : []),...(this.io.findOwned?.(r.owner,r.slot) ?? [])])
      .filter(e=>e?.isValid && this.matches(e,r.owner,r.slot));
  }
  async resolveId(r,id,context) {
    const check=entity=>{
      if (entity && !entity.isValid) return undefined;
      if (entity && !this.matches(entity,r.owner,r.slot)) throw Error('가방 소유권 기록이 일치하지 않습니다.');
      return entity;
    };
    let entity=check(this.io.get(id));
    if (entity) return entity;
    entity=this.candidates(r).find(e=>e.id===id);
    if (entity) return entity;
    // A cross-dimension teleport can invalidate the JS handle and, on some
    // game builds, make the old runtime ID unavailable. The owner+slot pair
    // is the durable identity for ordinary bags, so adopt a unique match.
    if (id===r.id) {
      const owned=this.candidates(r);
      if (owned.length===1) {
        r.id=owned[0].id;
        this.write(r);
        return owned[0];
      }
      if (owned.length>1) throw Error('같은 소유자와 번호를 가진 가방이 여러 개 발견되어 안전을 위해 중단했습니다.');
    }
    for (const p of this.points(r)) {
      await context.load(p);
      entity=check(this.io.get(id)) ?? this.candidates(r,p).find(e=>e.id===id);
      if (entity) return entity;
      if (id===r.id) {
        const owned=this.candidates(r,p);
        if (owned.length===1) {
          r.id=owned[0].id;
          this.write(r);
          return owned[0];
        }
        if (owned.length>1) throw Error('같은 소유자와 번호를 가진 가방이 여러 개 발견되어 안전을 위해 중단했습니다.');
      }
    }
    return undefined;
  }
  missing(r) { return Error(`가방 ${r.slot}의 원본 엔티티를 찾지 못했습니다. 삭제된 가방은 빈 가방으로 자동 교체하지 않습니다.`); }
  async replaceMissing(r,context) {
    if (r.migration) throw this.missing(r);
    const points=this.points(r);
    for (const p of points) await context.load(p);
    const candidates=unique(points.flatMap(p=>this.candidates(r,p)));
    if (candidates.length===1) {
      r.id=candidates[0].id;
      this.write(r);
      return candidates[0];
    }
    if (candidates.length>1) throw Error('같은 소유자와 번호를 가진 가방이 여러 개 발견되어 안전을 위해 중단했습니다.');

    // All journaled locations were loaded and searched. Only now create an
    // empty replacement; never overwrite a bag that can still be recovered.
    const spawnAt=r.pending ?? r.at;
    await context.load(spawnAt);
    const entity=this.io.spawn(spawnAt);
    entity.setDynamicProperty(OWNER,r.owner);
    entity.setDynamicProperty(SLOT,r.slot);
    r.id=entity.id;
    r.at=this.io.location(entity);
    r.state=r.targetState ?? r.state ?? 'parked';
    delete r.pending;
    delete r.targetState;
    r._recreated=true;
    this.write(r);
    this.io.warn(Error(`가방 ${r.slot} 엔티티를 모든 저장 위치에서 찾지 못해 빈 가방으로 재생성했습니다. 기존 아이템은 복구할 수 없습니다.`));
    return entity;
  }
  async resolveRecord(r,context,recreateMissing=false) {
    if (r.id) {
      const entity=await this.resolveId(r,r.id,context);
      if (!entity) {
        if (recreateMissing) return this.replaceMissing(r,context);
        throw this.missing(r);
      }
      return entity;
    }
    // Only interrupted first creation has no canonical ID. Saved entity IDs are
    // stable: never silently adopt another container because one was not found.
    let candidates=this.candidates(r);
    for (const p of this.points(r)) {
      await context.load(p);
      candidates=unique([...candidates,...this.candidates(r,p)]);
    }
    if (candidates.length!==1) {
      if (candidates.length) throw Error('중복 가방이 발견되었습니다. 관리자 확인이 필요합니다.');
      if (recreateMissing) return this.replaceMissing(r,context);
      throw this.missing(r);
    }
    r.id=candidates[0].id;
    this.write(r);
    return candidates[0];
  }
  async migrate(r,source,context) {
    if (!r.migration) {
      this.io.assertClosed?.(source);
      r.at=this.io.location(source);
      r.migration={from:source.id,to:null,at:r.at,complete:false};
      this.write(r);
    }
    const m=r.migration;
    source=await this.resolveId(r,m.from,context);
    let target;
    if (m.to) {
      target=await this.resolveId(r,m.to,context);
      if (!target) throw this.missing(r);
    } else {
      if (!source) throw this.missing(r);
      await context.load(m.at ?? r.at);
      const candidates=this.candidates(r,m.at ?? r.at)
        .filter(e=>e.getDynamicProperty(UPGRADE_FROM)===m.from && e.typeId===BAG_TYPE);
      if (candidates.length>1) throw Error('중복된 이전 대상 가방이 있습니다.');
      target=candidates[0] ?? this.io.spawn(this.io.location(source));
      target.setDynamicProperty(OWNER,r.owner);
      target.setDynamicProperty(SLOT,r.slot);
      target.setDynamicProperty(UPGRADE_FROM,m.from);
      m.to=target.id;
      this.write(r); // Journal both IDs before moving the first native stack.
    }
    if (m.from===m.to || !this.matches(target,r.owner,r.slot)) throw Error('가방 이전 대상이 올바르지 않습니다.');
    this.io.assertClosed?.(target);
    if (!source && !m.complete) throw this.missing(r);
    if (source) {
      this.io.assertClosed?.(source);
      const from=source.getComponent('minecraft:inventory')?.container;
      const to=target.getComponent('minecraft:inventory')?.container;
      if (![PREVIOUS_BAG_SIZE,BAG_SIZE].includes(from?.size) || to?.size!==BAG_SIZE) throw Error('가방 이전 중 인벤토리 크기가 달라 중단했습니다.');
      for (let i=0;i<from.size;i++) {
        const sourceItem=from.getItem(i),targetItem=to.getItem(i);
        if (sourceItem && targetItem) throw Error(`가방 ${i+1}번 칸에 아이템이 겹쳐 이전을 중단했습니다.`);
        // If interrupted after a successful move, an empty source and occupied
        // target means that slot was already migrated; safely continue.
        if (!sourceItem) continue;
        from.moveItem(i,i,to);
        if (from.getItem(i) || !to.getItem(i)) throw Error(`가방 ${i+1}번 칸 이동을 확인하지 못했습니다.`);
      }
      m.complete=true;
      this.write(r);
    }
    r.id=target.id;
    r.at=this.io.location(target);
    delete r.migration;
    this.write(r); // Commit destination before removing the empty source.
    if (source) {
      try { source.remove(); } catch (error) { this.io.warn(error); }
    }
    return target;
  }
  async ready(r,context,recreateMissing=false) {
    let entity=r.migration ? await this.migrate(r,undefined,context) : await this.resolveRecord(r,context,recreateMissing);
    const size=entity.getComponent('minecraft:inventory')?.container?.size;
    if (size!==BAG_SIZE) entity=await this.migrate(r,entity,context);
    return entity;
  }
  async move(r,entity,destination,state,context) {
    await context.load(destination);
    // Loading the destination chunk can invalidate an entity handle that was
    // returned before the await. Reacquire it by its journaled ID/location.
    if (!entity?.isValid) {
      entity=await this.resolveId(r,r.id,context);
      if (!entity?.isValid) throw Error(`가방 ${r.slot}의 엔티티 참조가 이동 중 만료됐고 저장 위치에서 다시 찾지 못했습니다. 저장 기록은 유지했습니다.`);
    }
    this.io.assertClosed?.(entity);
    r.at=this.io.location(entity);
    r.pending=destination;
    r.targetState=state;
    this.write(r);
    this.io.move(entity,destination);
    await this.io.settle?.();
    if (!entity?.isValid) {
      entity=await this.resolveId(r,r.id,context);
      if (!entity?.isValid) throw Error(`가방 ${r.slot}을 이동한 뒤 확인하지 못했습니다. 이동 기록은 복구할 수 있도록 보존했습니다.`);
    }
    r.at=this.io.location(entity);
    r.state=state;
    delete r.pending;
    delete r.targetState;
    this.write(r);
  }
  async summon(player,slot,destination) {
    return this.locked(player.id,async context=>{
      let r=this.read(player.id,slot);
      let entity;
      if (!r) {
        r={v:1,owner:player.id,slot,id:null,at:destination,state:'active',pending:destination};
        this.write(r);
        entity=this.io.spawn(destination);
        entity.setDynamicProperty(OWNER,player.id);
        entity.setDynamicProperty(SLOT,slot);
        r.id=entity.id;
        this.write(r);
      } else entity=await this.ready(r,context,true);
      const recreated=r._recreated===true;
      delete r._recreated;
      this.io.prepare(entity,player);
      await this.move(r,entity,destination,'active',context);
      if(recreated) this.io.onRecreated?.(player,slot);
      return entity;
    });
  }
  async park(owner,slot) {
    return this.locked(owner,async context=>{
      const r=this.read(owner,slot);
      if (!r) return false;
      const destination=privateVault(owner,slot);
      if (r.state==='parked' && !r.pending && !r.migration && r.at.dimension===destination.dimension &&
          r.at.x===destination.x && r.at.y===destination.y && r.at.z===destination.z) return true;
      const entity=await this.ready(r,context);
      await this.move(r,entity,destination,'parked',context);
      return true;
    });
  }
  async reset(owner,slot) {
    return this.locked(owner,async context=>{
      let r;
      try { r=this.read(owner,slot); } catch { /* Reset is also the recovery path for damaged journals. */ }
      const searchRecord=r ?? {owner,slot,at:privateVault(owner,slot)};
      const points=[...new Set([privateVault(owner,slot),...this.points(searchRecord)].map(p=>JSON.stringify(p)))]
        .map(p=>JSON.parse(p));
      for (const p of points) await context.load(p);
      const entities=unique(points.flatMap(p=>this.candidates(searchRecord,p)));
      for (const entity of entities) this.io.assertClosed?.(entity);
      for (const entity of entities) if(entity.isValid) entity.remove();
      this.io.clear(this.key(owner,slot));
      return entities.length;
    });
  }
}
