import { world, system, TextPrimitive, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";

// Opt-in visual probe: logs API readback, which cannot prove client visibility.
const sessions = new Map();
const PREFIX = "[DamageIndicator FadeProbe-v1]";

function removeSession(id) {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  for (const timer of session.timers) system.clearRun(timer);
  for (const row of session.rows) {
    try { row.shape.remove(); } catch { /* Already removed. */ }
  }
}

function logColor(row, phase, requested) {
  try {
    console.warn(`${PREFIX} row=${row.label} phase=${phase} requested=${requested} readback=${JSON.stringify(row.shape.color)}`);
  } catch (error) {
    console.warn(`${PREFIX} row=${row.label} phase=${phase} readback failed: ${error}`);
  }
}

function setAlpha(row, phase, alpha) {
  try {
    // White RGB preserves the existing section-code text color.
    row.shape.color = { red: 1, green: 1, blue: 1, alpha };
    logColor(row, phase, alpha);
  } catch (error) {
    console.warn(`${PREFIX} row=${row.label} phase=${phase} setter failed: ${error}`);
  }
}

function startProbe(player) {
  const id = player.id;
  removeSession(id);
  const head = player.getHeadLocation();
  const direction = player.getViewDirection();
  const horizontalLength = Math.hypot(direction.x, direction.z);
  const forward = horizontalLength > 0.01
    ? { x: direction.x / horizontalLength, z: direction.z / horizontalLength }
    : { x: 0, z: 1 };
  const session = { rows: [], timers: [] };
  sessions.set(id, session);
  try {
    for (let index = 0; index < 4; index++) {
      const label = ["A", "B", "C", "D"][index];
      const shape = new TextPrimitive({
        x: head.x + forward.x * 4,
        y: head.y + 1.2 - index * 0.8,
        z: head.z + forward.z * 4,
        dimension: player.dimension,
      }, `${label}  §c123.4§r`);
      const row = { label, shape };
      session.rows.push(row);
      shape.useRotation = false;
      shape.depthTest = false;
      shape.scale = 2;
      shape.backgroundColorOverride = { red: 0, green: 0, blue: 0, alpha: 0 };
      shape.visibleTo = [player];
      world.primitiveShapesManager.addText(shape, player.dimension);
      logColor(row, "default", "unset");
      if (label !== "A") setAlpha(row, "initial", label === "D" ? 0 : 1);
    }
    for (const [tick, alpha] of [[40, 0.5], [80, 1]]) {
      session.timers.push(system.runTimeout(() => {
        if (sessions.get(id) !== session) return;
        for (const row of session.rows) {
          if (row.label === "C" || row.label === "D") setAlpha(row, `tick-${tick}`, alpha);
          else logColor(row, `tick-${tick}`, row.label === "A" ? "unset" : 1);
        }
      }, tick));
    }
    session.timers.push(system.runTimeout(() => {
      if (sessions.get(id) !== session) return;
      console.warn(`${PREFIX} completed`);
      removeSession(id);
    }, 160));
    player.sendMessage("§e[페이드 진단] 앞쪽에 8초간 A~D를 표시합니다.\n§fA: 기본 / B: 불투명 고정\nC: 불투명→2초에 반투명→4초에 불투명\nD: 투명→2초에 반투명→4초에 불투명\n§7어느 글자가 보이고 밝기가 변하는지 확인해 주세요.");
  } catch (error) {
    removeSession(id);
    console.warn(`${PREFIX} setup failed: ${error}`);
    player.sendMessage(`§c[페이드 진단] 생성 실패: ${error}`);
  }
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  customCommandRegistry.registerCommand({
    name: "custom:damage_fade_test",
    description: "데미지 텍스트 투명도 비교 및 로그 기록 (8초)",
    permissionLevel: CommandPermissionLevel.GameDirectors,
    cheatsRequired: true,
  }, origin => {
    const player = origin.sourceEntity;
    if (player?.typeId !== "minecraft:player") {
      return { status: CustomCommandStatus.Failure, message: "플레이어가 직접 실행하세요." };
    }
    system.run(() => {
      try { startProbe(player); }
      catch (error) { console.warn(`${PREFIX} start failed: ${error}`); }
    });
    return { status: CustomCommandStatus.Success };
  });
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => removeSession(playerId));
