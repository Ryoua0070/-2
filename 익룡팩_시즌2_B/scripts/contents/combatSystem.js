/**
 * combatSystem.js
 * 자체 CR/CDM 크리티컬 시스템.
 * 바닐라 낙하 크리티컬을 타격 전 피해 이벤트에서 정규화한 뒤 자체 CR/CDM을 적용한다.
 *
 * ⚠ 주의 (프로토타입 caveat):
 * entityHurt 이벤트가 버전에 따라 damage 값을 어느 정도까지 수정 가능하게 노출하는지 다를 수 있음.
 * 낙하 크리티컬은 기본 근접 피해의 1.5배이므로, 낙하 중 entityAttack 피해를
 * 타격 전에 2/3로 보정한다. 이후 after 이벤트에서 일반 피해 기준으로 자체 CDM을 계산한다.
 */

import { world, system, EquipmentSlot, TextPrimitive } from "@minecraft/server";
import { BASE_WEAPON_DAMAGE } from "./constants.js";
import { getTotalCR, getTotalCDM, getArtifactCR, getArtifactCDM, getTierCR, getTierCDM, BASE_CDM } from "./statAggregator.js";
import { DP_WEAPON_CR, DP_WEAPON_CDM } from "./constants.js";

const lastThrownTridentStats = new Map();
world.afterEvents.itemReleaseUse.subscribe(({ source, itemStack }) => {
  if (!source || source.typeId !== "minecraft:player" || itemStack?.typeId !== "minecraft:trident") return;
  lastThrownTridentStats.set(source.id, {
    cr: itemStack.getDynamicProperty(DP_WEAPON_CR) ?? 0,
    cdm: itemStack.getDynamicProperty(DP_WEAPON_CDM) ?? 0,
  });
});
import { dispatchArtifactAttack } from "./artifact.js";
import { isApplyingAshDragonDamage } from "./artifactAbilities.js";

const indicators = new Map();
const INDICATOR_DURATION = 60; // 3 seconds at 20 ticks per second
const SPRING_DURATION = 10; // 0.5 seconds at 20 ticks per second
const SPRING_HEIGHT = 0.5;
const HEAD_PADDING = 0.5;

world.beforeEvents.entityHurt.subscribe((event) => {
  const { damageSource, hurtEntity } = event;
  const attacker = damageSource?.damagingEntity;
  if (damageSource?.cause !== "entityAttack" || attacker?.typeId !== "minecraft:player") return;

  // Vanilla Bedrock's falling melee critical is 1.5x. Normalize only while
  // the attacker has actual fall distance, before that damage reaches the target.
  try {
    if (attacker.isFalling && !attacker.isInWater && !attacker.isSwimming && !attacker.isClimbing) {
      event.damage *= 2 / 3;
    }
  } catch (error) {
    console.warn(`[CombatSystem] 바닐라 낙하 크리티컬 정규화 실패: ${error}`);
  }
});

function showDamageIndicator(entity, damage, isCritical) {
  if (!Number.isFinite(damage) || damage <= 0) return;

  const entityId = entity.id;
  const old = indicators.get(entityId);
  if (old) {
    if (old.animation !== undefined) system.clearRun(old.animation);
    try { system.clearRun(old.timeout); } catch { /* Timer may already have fired. */ }
    try { old.shape.remove(); } catch { /* Entity or dimension may have unloaded. */ }
    indicators.delete(entityId);
  }

  let shape;
  let origin;
  let animation;
  try {
    let location;
    try {
      const head = entity.getHeadLocation();
      location = { x: head.x, y: head.y + HEAD_PADDING, z: head.z };
    } catch {
      const feet = entity.location;
      location = { x: feet.x, y: feet.y + 1.5, z: feet.z };
    }
    origin = { ...location, dimension: entity.dimension };
    shape = new TextPrimitive(
      origin,
      `  ${isCritical ? "§e\uE1B6 " : "§c"}${damage.toFixed(1)}§r  `,
    );
    shape.useRotation = false;
    shape.depthTest = false;
    shape.scale = 2;
    shape.backgroundColorOverride = { red: 0, green: 0, blue: 0, alpha: 0 };
    world.primitiveShapesManager.addText(shape, entity.dimension);
  } catch (error) {
    try { shape?.remove(); } catch { /* Ignore cleanup errors. */ }
    console.warn(`[DamageIndicator] 표시 실패: ${error}`);
    return;
  }

  try {
    const startedAt = system.currentTick;
    animation = system.runInterval(() => {
      if (indicators.get(entityId)?.shape !== shape) {
        system.clearRun(animation);
        return;
      }
      const elapsed = system.currentTick - startedAt;
      const progress = Math.min(elapsed / SPRING_DURATION, 1);
      // One spring-like bump: rise to +0.5 blocks, then settle back to the spawn height.
      const offset = progress >= 1 ? 0 : SPRING_HEIGHT * Math.sin(Math.PI * progress);
      try {
        shape.setLocation({ ...origin, y: origin.y + offset });
        if (progress >= 1) system.clearRun(animation);
      } catch (error) {
        system.clearRun(animation);
        console.warn(`[DamageIndicator] 애니메이션 실패: ${error}`);
      }
    }, 1);
    const timeout = system.runTimeout(() => {
      if (indicators.get(entityId)?.shape !== shape) return;
      system.clearRun(animation);
      try { shape.remove(); } catch { /* Shape can be removed when its dimension unloads. */ }
      indicators.delete(entityId);
    }, INDICATOR_DURATION);
    indicators.set(entityId, { shape, timeout, animation });
  } catch (error) {
    if (animation !== undefined) system.clearRun(animation);
    try { shape.remove(); } catch { /* Ignore cleanup errors. */ }
    console.warn(`[DamageIndicator] 타이머 설정 실패: ${error}`);
  }
}

world.afterEvents.entityHurt.subscribe((event) => {
  const { damageSource, hurtEntity, damage } = event;
  const attacker = damageSource?.damagingEntity;

  // Show damage from any player-caused hurt, including projectiles (bow,
  // trident, snowball, etc.). Critical bonus remains melee-only.
  if (!attacker || attacker.typeId !== "minecraft:player") return;
  if (!Number.isFinite(damage) || damage <= 0) return;
  const isThrownTrident = damageSource.cause === "projectile"
    && damageSource.damagingProjectile?.typeId === "minecraft:thrown_trident";

  if (damageSource.cause !== "entityAttack" && !isThrownTrident) {
    showDamageIndicator(hurtEntity, damage, false);
    if (damageSource.cause === "projectile" && !isApplyingAshDragonDamage(attacker.id)) {
      dispatchArtifactAttack(attacker, hurtEntity, damage);
    }
    return;
  }

  if (isThrownTrident) {
    const tStats = lastThrownTridentStats.get(attacker.id) ?? { cr: 0, cdm: 0 };
    const cr = tStats.cr + getArtifactCR(attacker) + getTierCR(attacker);
    const cdm = BASE_CDM + tStats.cdm + getArtifactCDM(attacker) + getTierCDM(attacker);
    const isCrit = Math.random() * 100 < cr;
    let indicatorDamage = damage;
    if (isCrit) {
      const healthComponent = hurtEntity.getComponent("minecraft:health");
      if (healthComponent) {
        const bonus = damage * (cdm / 100);
        healthComponent.setCurrentValue(Math.max(healthComponent.currentValue - bonus, 0));
        indicatorDamage += bonus;
      }
    }
    showDamageIndicator(hurtEntity, indicatorDamage, isCrit);
    if (!isApplyingAshDragonDamage(attacker.id)) {
      dispatchArtifactAttack(attacker, hurtEntity, indicatorDamage);
    }
    return;
  }

  // Non-player victims also get a red indicator. Critical damage is added below
  // and the indicator is refreshed with the combined amount after that branch.
  let indicatorDamage = damage;
  let isCrit = false;

  const equippable = attacker.getComponent("minecraft:equippable");
  const weapon = equippable?.getEquipment(EquipmentSlot.Mainhand);
  if (!weapon) {
    showDamageIndicator(hurtEntity, indicatorDamage, false);
    if (!isApplyingAshDragonDamage(attacker.id)) {
      dispatchArtifactAttack(attacker, hurtEntity, indicatorDamage);
    }
    return;
  }

  // 우리 CR% 판정 → 성공하면 바닐라 데미지(damage) 기준으로 CDM% 추가 보너스만 적용
  const cr = getTotalCR(attacker); // %
  const cdm = getTotalCDM(attacker); // %
  isCrit = Math.random() * 100 < cr;

  let bonus = 0;
  if (isCrit) {
    const healthComponent = hurtEntity.getComponent("minecraft:health");
    if (!healthComponent) {
      showDamageIndicator(hurtEntity, indicatorDamage, false);
      return;
    }

    bonus = damage * (cdm / 100); // 바닐라 원본 데미지(인챈트/방어구 반영됨) 기준 추가 데미지
    const newHealth = Math.max(healthComponent.currentValue - bonus, 0);
    healthComponent.setCurrentValue(newHealth);
    indicatorDamage += bonus;

  }
  showDamageIndicator(hurtEntity, indicatorDamage, isCrit);
  dispatchArtifactAttack(attacker, hurtEntity, indicatorDamage);
});
