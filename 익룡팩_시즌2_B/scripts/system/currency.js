import { world, system } from "@minecraft/server";
import { buildDurabilityHudFields } from "./durabilityHud.js";
import { isOpeningActive } from "./opening.js";

export function addComma(numStr) {
  const [intPart, decPart] = String(numStr).split(".");
  const withComma = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decPart !== undefined ? `${withComma}.${decPart}` : withComma;
}

export function formatCurrency(value) {
  if (value >= 100_000_000) {
    const eok = Math.floor((value / 100_000_000) * 10) / 10;
    return `${addComma(eok)}억`;
  }

  if (value >= 1_000_000) {
    const man = Math.floor((value / 10_000) * 10) / 10;
    return `${addComma(man)}만`;
  }

  return addComma(value);
}

// Each tagged title is retained by its own resource-pack HUD data control.
// Send one field at a time, without changing vanilla title timing or subtitle.
const CASINO_DIMENSION_ID = "custom:casino";
const MONEY_OBJECTIVE = "Money";
const GEM_OBJECTIVE = "Gem";
const CHIP_OBJECTIVE = "Chip";
const states = new Map();

function resetHud(player, waitForMovement = false) {
  states.set(player.id, {
    sent: [], sentTicks: [], next: 0, readyAt: system.currentTick + 20, waitForMovement,
    lastPose: undefined, lastActiveTick: system.currentTick, nextSendTick: 0,
    initialRetryTick: undefined
  });
}

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  resetHud(player, initialSpawn);
});
world.afterEvents.playerDimensionChange.subscribe(({ player }) => resetHud(player));
world.afterEvents.playerLeave.subscribe(({ playerId }) => states.delete(playerId));

system.runInterval(() => {
  const moneyObjective = world.scoreboard.getObjective(MONEY_OBJECTIVE);
  const gemObjective = world.scoreboard.getObjective(GEM_OBJECTIVE);
  const chipObjective = world.scoreboard.getObjective(CHIP_OBJECTIVE);
  for (const player of world.getAllPlayers()) {
    try {
      if (isOpeningActive(player)) continue;
      if (!states.has(player.id)) resetHud(player, true);
      const state = states.get(player.id);
      const now = system.currentTick;
      if (state.waitForMovement) {
        // Actual movement input avoids mistaking loading-time falls/teleports for readiness.
        const movement = player.inputInfo.getMovementVector();
        if (Math.abs(movement.x) <= 0.01 && Math.abs(movement.y) <= 0.01) continue;
        state.waitForMovement = false;
        state.readyAt = now + 5;
        continue;
      }
      if (now < state.readyAt) continue;
      // One startup recovery pass for clients whose HUD finishes loading late.
      if (state.initialRetryTick === undefined) state.initialRetryTick = now + 200;
      if (state.initialRetryTick > 0 && now >= state.initialRetryTick) {
        state.sent = [];
        state.sentTicks = [];
        state.next = 0;
        state.initialRetryTick = 0;
      }
      // Inventory screens can suspend HUD bindings: a successful setTitle is
      // not an acknowledgement from the UI. Replay only fields sent while idle.
      const rotation = player.getRotation();
      const location = player.location;
      const pose = [rotation.x, rotation.y, location.x, location.y, location.z]
        .map(value => value.toFixed(2)).join(",");
      if (pose !== state.lastPose) {
        if (state.lastPose !== undefined && now - state.lastActiveTick > 10) {
          if (state.sentTicks.some(tick => tick >= state.lastActiveTick)) {
            // Restore layout before child fields; hidden panels may miss updates.
            state.sent = [];
            state.sentTicks = [];
            state.next = 0;
          }
        }
        state.lastPose = pose;
        state.lastActiveTick = now;
      }
      // Leave each payload visible to the client for at least five ticks.
      if (now < state.nextSendTick) continue;
      const isCasino = player.dimension.id === CASINO_DIMENSION_ID;
      const secondaryObjective = isCasino ? chipObjective : gemObjective;
      const getScore = (objective) => (objective?.hasParticipant(player) ? objective.getScore(player) : 0);
      const fields = [
        ["ixhudM:", "§f" + formatCurrency(getScore(moneyObjective))],
        ["ixhudC:", isCasino ? "chip" : "gem"],
        ["ixhudG:", "§f" + formatCurrency(getScore(secondaryObjective))]
      ];
      fields.push(...buildDurabilityHudFields(player, state));
      // Currency and durability share one sender so titles cannot overwrite each other.
      for (let offset = 0; offset < fields.length; offset++) {
        const index = (state.next + offset) % fields.length;
        const [prefix, value] = fields[index];
        if (state.sent[index] === value) continue;
        player.onScreenDisplay.setTitle(prefix + value);
        state.sent[index] = value;
        state.sentTicks[index] = now;
        state.nextSendTick = now + 5;
        state.next = (index + 1) % fields.length;
        break;
      }
    } catch (error) {
      console.warn(`[CurrencyHUD] ${error}`);
    }
  }
}, 1);
