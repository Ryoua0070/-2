/**
 * ============================================================
 * AI 테스트 플레이어 (SimulatedPlayer) 비활성화 스텁
 * ------------------------------------------------------------
 * @minecraft/server-gametest 의존성 제거(정렉 방지)에 따라
 * opening.js / trade.js 호환용 함수만 안전하게 유지합니다.
 * ============================================================
 */

export function isTestBot(_player) {
  return false;
}

export function getTestBot(_playerId) {
  return undefined;
}
