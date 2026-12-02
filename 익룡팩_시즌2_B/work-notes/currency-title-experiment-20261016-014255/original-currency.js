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

// HUD receives Money through the title and Gem through the subtitle.
const ENABLE_CURRENCY_TITLE_DISPLAY = true;

if (ENABLE_CURRENCY_TITLE_DISPLAY) system.runInterval(() => {
  const moneyObj = world.scoreboard.getObjective("Money");
  const gemObj = world.scoreboard.getObjective("Gem");

  for (const player of world.getAllPlayers()) {
    const money = moneyObj?.hasParticipant(player)
      ? moneyObj.getScore(player)
      : 0;

    const gem = gemObj?.hasParticipant(player)
      ? gemObj.getScore(player)
      : 0;

    player.onScreenDisplay.setTitle(formatCurrency(money), {
      subtitle: formatCurrency(gem),
      stayDuration: 5,
      fadeInDuration: 0,
      fadeOutDuration: 0
    });
  }
}, 4);
