import { world, system, GameMode } from "@minecraft/server";
import { showNicknameForm, getDisplayName } from "./namesystem.js";
import {
    MAINMAP_DIMENSION_ID,
    MAINMAP_SPAWN,
    MAINMAP_ROTATION,
} from "../contents/demenssion.js";
import { isTestBot } from "./testBot.js";

const WAIT_INPUT = 0;
const INTRO = 1;
const FORM = 2;

// 스폰 직후 이 틱 수만큼은 이동 감지를 무시 (grace period, 안전장치)
const GRACE_TICKS = 5;

// 방향키/스틱 입력 크기가 이 값 이상이면 "실제 입력"으로 판단 (0~1 범위)
const INPUT_THRESHOLD = 0.1;

// 검정 페이드인(0.6s) + 암전 유지(3.0s) + 타이틀로 페이드아웃(0.65s) + 타이틀 5초 유지 = 9.25초 (185틱)
const TITLE_SPLASH_TICKS = 185;

// 오프닝 시작 대기 장소 (custom:lobby)
const LOBBY_DIMENSION_ID = "custom:lobby";
const LOBBY_WAIT_LOCATION = { x: 1000.5, y: 100, z: 1000.5 };

const openingPlayers = new Map();

export function isOpeningActive(player) {
    if (!player) return false;
    return openingPlayers.has(player.id);
}

function startOpening(player) {
    if (!player?.isValid || isTestBot(player)) return;

    try {
        player.runCommand("camera @s clear");
    } catch {}

    try {
        player.setGameMode(GameMode.Survival);
    } catch (e) {
        console.warn(e);
    }

    // 이동 입력 비활성화
    try {
        player.runCommand("inputpermission set @s movement disabled");
    } catch {}

    try {
        player.runCommand("hud @s hide all");
    } catch {}

    // 투명화 (오프닝 완료 시 명시적으로 해제)
    try {
        player.addEffect("invisibility", 999999, {
            amplifier: 1,
            showParticles: false,
        });
    } catch (e) {
        console.warn(e);
    }

    // 시작 대기 장소로 이동
    try {
        player.teleport(LOBBY_WAIT_LOCATION, {
            dimension: world.getDimension(LOBBY_DIMENSION_ID),
        });
    } catch (e) {
        console.warn("[Opening] 대기 장소 이동 실패:", e);
    }

    openingPlayers.set(player.id, {
        state: WAIT_INPUT,
        graceUntil: system.currentTick + GRACE_TICKS,
    });
}

function finishOpening(player) {
    if (!player?.isValid) return;

    player.addTag("player");

    // HUD 타이틀 오버레이 정리
    try {
        player.onScreenDisplay.setTitle("pa_open:clear", {
            fadeInDuration: 0,
            stayDuration: 1,
            fadeOutDuration: 0,
        });
    } catch {}

    try {
        player.runCommand("camera @s clear");
    } catch {}

    try {
        player.removeEffect("invisibility");
    } catch {}

    try {
        player.runCommand("hud @s reset all");
    } catch {}

    try {
        player.runCommand("inputpermission set @s movement enabled");
    } catch {}

    try {
        player.setGameMode(GameMode.Survival);
    } catch (e) {
        console.warn(e);
    }

    try {
        const mainmapDimension = world.getDimension(MAINMAP_DIMENSION_ID);
        player.setSpawnPoint({
            ...MAINMAP_SPAWN,
            dimension: mainmapDimension,
        });
        player.teleport(MAINMAP_SPAWN, {
            dimension: mainmapDimension,
            rotation: MAINMAP_ROTATION,
        });

        // 메인맵 이동 완료 후 블랙 페이드 인/아웃 + 전체 환영 메시지 출력
        system.runTimeout(() => {
            if (!player?.isValid) return;
            try {
                player.runCommand("camera @s fade time 0.3 0.6 0.8 color 0 0 0");
            } catch {}
            const nickname = getDisplayName(player);
            world.sendMessage(`§e환영합니다, 신규 플레이어 §f${nickname}§e님`);
        }, 2);
    } catch (e) {
        console.warn("[Opening] 메인맵 이동 실패:", e);
    }

    openingPlayers.delete(player.id);
}

world.afterEvents.playerSpawn.subscribe((ev) => {
    const player = ev.player;

    if (!player?.isValid || isTestBot(player)) return;

    if (player.hasTag("player")) return;

    // 이미 오프닝이 진행 중이면 중복 실행하지 않음
    if (openingPlayers.has(player.id)) return;

    startOpening(player);
});

world.afterEvents.playerLeave.subscribe((ev) => {
    openingPlayers.delete(ev.playerId);
});

system.runInterval(() => {
    for (const player of world.getPlayers()) {
        const data = openingPlayers.get(player.id);
        if (!data || data.state !== WAIT_INPUT) continue;

        player.onScreenDisplay.setActionBar("§e아무 방향키를 눌러 게임을 시작");

        // 유예 시간 동안에는 검사하지 않는다 (안전장치)
        if (system.currentTick < data.graceUntil) continue;

        let moveVec;
        try {
            moveVec = player.inputInfo.getMovementVector();
        } catch {
            continue;
        }

        const magSq = moveVec.x * moveVec.x + moveVec.y * moveVec.y;
        if (magSq < INPUT_THRESHOLD * INPUT_THRESHOLD) continue;

        data.state = INTRO;
        beginIntro(player);
    }
}, 1);

function beginIntro(player) {
    // 대기 액션바 정리
    try {
        player.onScreenDisplay.setActionBar("§r ");
    } catch {}

    // 검정 페이드인 -> 타이틀로 페이드아웃 후 닉네임 팝업까지 타이틀 화면 유지
    try {
        player.onScreenDisplay.setTitle("pa_open:title", {
            fadeInDuration: 0,
            stayDuration: 9999,
            fadeOutDuration: 0,
        });
    } catch (e) {
        console.warn("[Opening] 타이틀 표시 실패:", e);
    }

    // 타이틀 3초 감상 후 화면을 닫지 않고 그 위에 블랙 배경(80%) + 닉네임 팝업 표시
    system.runTimeout(async () => {
        if (!player?.isValid) return;

        const current = openingPlayers.get(player.id);
        if (!current || current.state !== INTRO) return;

        current.state = FORM;

        try {
            const completed = await showNicknameForm(player);

            if (!completed || !player.isValid) return;
            if (!openingPlayers.has(player.id)) return;

            finishOpening(player);
        } catch (e) {
            console.warn("[Opening] 닉네임 설정 오류:", e);
        }
    }, TITLE_SPLASH_TICKS);
}

world.beforeEvents.chatSend.subscribe((event) => {
    const { sender, message } = event;

    if (message !== "!오프닝초기화") return;

    event.cancel = true;

    system.run(() => {
        sender.removeTag("player");
        openingPlayers.delete(sender.id);
        startOpening(sender);
        sender.sendMessage("§a오프닝이 초기화되었습니다.");
    });
});
