import { Player, system, world } from "@minecraft/server";

/**
 * utils.js
 * 공용 유틸 함수
 */

/**
 * 가중치 테이블 기반 랜덤 뽑기
 * @param {{value:number, weight:number}[]} table
 * @returns {number} 뽑힌 value
 */
export function weightedRandom(table) {
  const totalWeight = table.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = Math.random() * totalWeight;

  for (const entry of table) {
    if (roll < entry.weight) {
      return entry.value;
    }
    roll -= entry.weight;
  }
  // 부동소수점 오차 대비 fallback
  return table[table.length - 1].value;
}

/**
 * 3~7 사이 정수 랜덤 (치명타 확률 강화 횟수 결정용)
 */
export function randomCritChanceCount() {
  return Math.floor(Math.random() * 5) + 3; // 3~7
}

/**
 * 무기에 표시할 Lore 배열 생성
 * @param {number} crTotal 최종 CR 합 (%)
 * @param {number} cdmTotal 최종 CDM 합 (%)
 */
export function buildReforgeLore(crTotal, cdmTotal) {
  return [
    "§7────────────",
    `§b치명타 확률 §f+${crTotal}%`,
    `§e치명타 피해 §f+${cdmTotal}%`,
    "§7────────────",
  ];
}

/**
 * 기존 Lore에서 재조정 관련 라인만 제거하고 나머지는 보존
 * (다른 시스템이 Lore를 사용 중일 경우를 대비한 안전 장치)
 */
export function stripReforgeLore(lore) {
  return lore.filter(
    (line) =>
      !line.includes("치명타 확률") &&
      !line.includes("치명타 피해") &&
      line !== "§7────────────"
  );
}

/* =========================================================
 * 부정적 안내 메시지 공통 경고음 (note.bass)
 * ========================================================= */
const NEGATIVE_SOUND_ID = "note.bass";
const NEGATIVE_SOUND_PITCH = 0.8;
const NEGATIVE_SOUND_VOLUME = 0.7;
const SOUND_COOLDOWN_TICKS = 3;
const lastNegativeSoundTick = new Map();

function extractNoticeText(message) {
  if (typeof message === "string") return message;
  if (!message || typeof message !== "object") return "";
  if (typeof message.text === "string") return message.text;
  if (Array.isArray(message.rawtext)) return message.rawtext.map(extractNoticeText).join("");
  return "";
}

function isNegativeNotice(message) {
  const raw = extractNoticeText(message).trimStart();
  if (!raw) return false;
  if (/^(?:§[rlmno])*§[c4]/i.test(raw)) return true;
  if (/^(?:§.)*\[[^\]]{1,20}\]\s*(?:§[rlmno])*§[c4]/i.test(raw)) return true;
  return false;
}

export function playNegativeNoticeSound(player) {
  if (!player?.isValid) return;
  const now = system.currentTick;
  if (now - (lastNegativeSoundTick.get(player.id) ?? -999) < SOUND_COOLDOWN_TICKS) return;
  lastNegativeSoundTick.set(player.id, now);
  system.run(() => {
    if (!player.isValid) return;
    try {
      player.playSound(NEGATIVE_SOUND_ID, {
        location: player.location,
        pitch: NEGATIVE_SOUND_PITCH,
        volume: NEGATIVE_SOUND_VOLUME,
      });
    } catch {}
  });
}

try {
  const originalSendMessage = Player.prototype.sendMessage;
  if (typeof originalSendMessage === "function" && !originalSendMessage.__paNegativeSoundWrapped) {
    const wrapped = function sendMessageWithNegativeSound(message) {
      const result = originalSendMessage.call(this, message);
      try {
        if (isNegativeNotice(message)) playNegativeNoticeSound(this);
      } catch {}
      return result;
    };
    wrapped.__paNegativeSoundWrapped = true;
    Player.prototype.sendMessage = wrapped;
  }
} catch (error) {
  console.warn(`[NegativeFeedbackSound] Player.prototype.sendMessage 래핑 실패: ${error}`);
}

world.afterEvents.playerLeave.subscribe(({ playerId }) => lastNegativeSoundTick.delete(playerId));
