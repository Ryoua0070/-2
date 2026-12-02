import { world, system, TextPrimitive } from "@minecraft/server";

const active = new Map();
const farmerQueues = new Map();
const minerQueues = new Map();
const alchemistIndicators = new Map();
const DURATION = 60;
const SPRING_TICKS = 10;
const SPRING_HEIGHT = 0.5;
let nextFarmerId = 0;

function removeIndicator(record) {
  if (active.get(record.id) !== record) return;
  active.delete(record.id);
  if (record.animation !== undefined) system.clearRun(record.animation);
  if (record.timeout !== undefined) system.clearRun(record.timeout);
  try { record.shape.remove(); } catch { /* It may already have been removed. */ }

  if (record.queue) {
    const index = record.queue.indexOf(record);
    if (index !== -1) record.queue.splice(index, 1);
    if (record.queue.length === 0) record.queueMap.delete(record.queueKey);
  }
  if (record.stationKey && alchemistIndicators.get(record.stationKey) === record) {
    alchemistIndicators.delete(record.stationKey);
  }
}

function addIndicator(id, dimension, blockLocation, amount, options = {}) {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const previous = active.get(id);
  if (previous) removeIndicator(previous);

  let shape;
  const record = { id, shape: undefined, animation: undefined, timeout: undefined, ...options };
  try {
    const origin = {
      x: blockLocation.x + 0.5,
      y: blockLocation.y + 1,
      z: blockLocation.z + 0.5,
      dimension,
    };
    shape = new TextPrimitive(origin, `§a+ ${amount} EXP`);
    record.shape = shape;
    active.set(id, record);
    shape.useRotation = false;
    shape.depthTest = false;
    shape.scale = 1;
    shape.backgroundColorOverride = { red: 0, green: 0, blue: 0, alpha: 0 };
    world.primitiveShapesManager.addText(shape, dimension);

    const startedAt = system.currentTick;
    record.animation = system.runInterval(() => {
      if (active.get(id) !== record) {
        system.clearRun(record.animation);
        return;
      }
      const progress = Math.min((system.currentTick - startedAt) / SPRING_TICKS, 1);
      const offset = progress >= 1 ? 0 : SPRING_HEIGHT * Math.sin(Math.PI * progress);
      try { shape.setLocation({ ...origin, y: origin.y + offset }); }
      catch (error) {
        system.clearRun(record.animation);
        console.warn(`[ExperienceIndicator] 애니메이션 실패: ${error}`);
      }
      if (progress >= 1) system.clearRun(record.animation);
    }, 1);

    record.timeout = system.runTimeout(() => removeIndicator(record), DURATION);
    return record;
  } catch (error) {
    if (record.animation !== undefined) system.clearRun(record.animation);
    try { shape?.remove(); } catch { /* Ignore cleanup errors. */ }
    if (active.get(id) === record) active.delete(id);
    console.warn(`[ExperienceIndicator] 표시 실패: ${error}`);
    return null;
  }
}

export function showFarmerExperienceIndicator(player, dimension, blockLocation, amount) {
  const queueKey = player.id;
  let queue = farmerQueues.get(queueKey);
  if (!queue) farmerQueues.set(queueKey, queue = []);
  while (queue.length >= 2) removeIndicator(queue[0]);

  const record = addIndicator(
    `farmer:${queueKey}:${nextFarmerId++}`,
    dimension,
    blockLocation,
    amount,
    { queue, queueKey, queueMap: farmerQueues },
  );
  if (record) queue.push(record);
}

export function showMinerExperienceIndicator(player, dimension, blockLocation, amount) {
  const queueKey = player.id;
  let queue = minerQueues.get(queueKey);
  if (!queue) minerQueues.set(queueKey, queue = []);
  while (queue.length >= 2) removeIndicator(queue[0]);

  const record = addIndicator(
    `miner:${queueKey}:${nextFarmerId++}`,
    dimension,
    blockLocation,
    amount,
    { queue, queueKey, queueMap: minerQueues },
  );
  if (record) queue.push(record);
}

export function showAlchemistExperienceIndicator(stationKey, dimension, blockLocation, amount) {
  const key = `alchemist:${stationKey}`;
  const record = addIndicator(key, dimension, blockLocation, amount, { stationKey: key });
  if (record) alchemistIndicators.set(key, record);
}
