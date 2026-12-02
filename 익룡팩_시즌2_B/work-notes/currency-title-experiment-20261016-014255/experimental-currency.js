import { world, system } from "@minecraft/server";

function addComma(numStr) {
  const [intPart, decPart] = String(numStr).split(".");
  const withComma = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decPart !== undefined ? `${withComma}.${decPart}` : withComma;
}

function formatCurrency(value) {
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

// These prefixes must match the receivers in RP/ui/hud_screen.json.
const CURRENCY_CHANNELS = [
  { objective: "Money", prefix: "hud:money:" },
  { objective: "Gem", prefix: "hud:gem:" }
];
const ENABLE_CURRENCY_TITLE_DISPLAY = true;
const UPDATE_INTERVAL = 4;
const REFRESH_INTERVAL = 200;
const titleStates = new Map();

function getTitleState(player) {
  let state = titleStates.get(player.id);
  if (!state) {
    state = {
      pausedUntil: 0,
      nextChannel: 0,
      lastSent: [undefined, undefined],
      lastSentAt: [-REFRESH_INTERVAL, -REFRESH_INTERVAL],
      warned: false
    };
    titleStates.set(player.id, state);
  }
  return state;
}

/**
 * Show an ordinary title without a currency update replacing it mid-animation.
 * Call from writable execution, e.g. system.run(() => showManagedTitle(player, text)).
 * In game: /scriptevent pa:hud_title 카지노에 오신 것을 환영합니다
 * Direct /title commands and other packs' setTitle calls cannot be intercepted;
 * cooperating scripts should import this function instead.
 */
export function showManagedTitle(player, title, options = {}) {
  if (typeof title !== "string") throw new TypeError("Title must be a string");
  if (CURRENCY_CHANNELS.some(channel => title.startsWith(channel.prefix))) {
    throw new Error("Currency prefixes are reserved for the HUD");
  }
  const durations = {
    fadeInDuration: options.fadeInDuration ?? 10,
    stayDuration: options.stayDuration ?? 70,
    fadeOutDuration: options.fadeOutDuration ?? 20
  };
  for (const value of Object.values(durations)) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError("Title durations must be non-negative integer ticks");
    }
  }
  player.onScreenDisplay.setTitle(title, {
    ...durations,
    subtitle: options.subtitle ?? ""
  });
  const state = getTitleState(player);
  const lifetime = durations.fadeInDuration + durations.stayDuration + durations.fadeOutDuration;
  state.pausedUntil = system.currentTick + (title ? lifetime + 1 : UPDATE_INTERVAL);
  // Resume with the latest scoreboard values, not a snapshot from before the title.
  state.lastSent = [undefined, undefined];
  state.warned = false;
}

if (ENABLE_CURRENCY_TITLE_DISPLAY) system.runInterval(() => {
  const objectives = CURRENCY_CHANNELS.map(channel => world.scoreboard.getObjective(channel.objective));
  const now = system.currentTick;
  for (const player of world.getAllPlayers()) {
    const state = getTitleState(player);
    if (now < state.pausedUntil) continue;
    try {
      for (let offset = 0; offset < CURRENCY_CHANNELS.length; offset++) {
        const index = (state.nextChannel + offset) % CURRENCY_CHANNELS.length;
        const channel = CURRENCY_CHANNELS[index];
        const objective = objectives[index];
        const value = objective?.hasParticipant(player) ? objective.getScore(player) : 0;
        const payload = channel.prefix + formatCurrency(value);
        if (payload === state.lastSent[index] && now - state.lastSentAt[index] < REFRESH_INTERVAL) continue;

        // One packet per player per interval: don't overwrite Money with Gem
        // before the client's bindings have a chance to observe Money.
        // Omit options so data updates don't change title times or the subtitle.
        player.onScreenDisplay.setTitle(payload);
        state.lastSent[index] = payload;
        state.lastSentAt[index] = now;
        state.nextChannel = (index + 1) % CURRENCY_CHANNELS.length;
        state.warned = false;
        break;
      }
    } catch (error) {
      // Keep the unsent value dirty for retry without flooding the content log.
      if (!state.warned) console.warn(`[CurrencyHUD] ${player.id}: ${error}`);
      state.warned = true;
    }
  }
}, UPDATE_INTERVAL);

world.afterEvents.playerSpawn.subscribe(({ player }) => {
  const state = getTitleState(player);
  state.lastSent = [undefined, undefined];
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  titleStates.delete(playerId);
});

system.afterEvents.scriptEventReceive.subscribe(event => {
  if (event.id !== "pa:hud_title" || event.sourceEntity?.typeId !== "minecraft:player") return;
  const player = event.sourceEntity;
  system.run(() => {
    try {
      showManagedTitle(player, event.message);
    } catch (error) {
      console.warn(`[CurrencyHUD] Managed title failed: ${error}`);
    }
  });
});
