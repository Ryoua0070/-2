import {
    world,
    system,
    ItemStack,
    EquipmentSlot,
    ItemTypes,
    CommandPermissionLevel,
    CustomCommandStatus,
} from "@minecraft/server";

import { ActionFormData, ModalFormData, MessageFormData } from "@minecraft/server-ui";

import { getDisplayName } from "./namesystem.js";
import { playNegativeNoticeSound } from "./utils.js";

import { villageManager } from "../contents/village.js";
import { showRaidTreatmentNotice } from "../contents/actionbarinfo.js";
import { END_DIMENSION_ID, MAINMAP_DIMENSION_ID, MAINMAP_SPAWN, MAINMAP_ROTATION } from "../contents/demenssion.js";
import { ARTIFACTS, getExpectedArtifactNameTag, getExpectedArtifactLore } from "../contents/artifact.js";

import "./gacha_system.js";






world.beforeEvents.chatSend.subscribe((ev) => {
    const { message, sender } = ev;

    if (message !== "!커스텀아이템") return;

    ev.cancel = true;

    system.run(() => {
        const allItems = ItemTypes.getAll();
        const customItems = allItems.filter(item => !item.id.startsWith("minecraft:"));

        console.warn(`=== 커스텀 아이템 목록 (총 ${customItems.length}개) ===`);
        customItems.forEach(item => {
            console.warn(item.id);
        });

        sender.sendMessage(`§a콘솔에 커스텀 아이템 ${customItems.length}개를 출력했습니다.`);
    });
});










const WARN_COOLDOWN = 60; // 3초 (20tick = 1초)
const cooldown = new Map();

/**
 * tellraw 쿨타임
 */
export function warn(player, message) {
    const id = player.id;

    if (cooldown.has(id)) return;

    cooldown.set(id, true);

    system.run(() => {
        player.runCommand(
            `tellraw @s {"rawtext":[{"text":"§c${message}"}]}`
        );
        playNegativeNoticeSound(player);
    });

    system.runTimeout(() => {
        cooldown.delete(id);
    }, WARN_COOLDOWN);
}

/**
 * 주민 거래 막기
 */
world.beforeEvents.playerInteractWithEntity.subscribe((event) => {
    const type = event.target.typeId;

    if (
        type === "minecraft:villager" ||
        type === "minecraft:villager_v2"
    ) {
        event.cancel = true;
        warn(event.player, "주민 거래는 사용할 수 없습니다.");
    }
});

/**
 * 블록 상호작용 막기
 * (일반 침대 + 밀짚 침대)
 */
const BLOCKED_BED_IDS = new Set([
    "minecraft:bed",
    "minecraft:straw_bed",
    "minecraft:white_bed",
    "minecraft:orange_bed",
    "minecraft:magenta_bed",
    "minecraft:light_blue_bed",
    "minecraft:yellow_bed",
    "minecraft:lime_bed",
    "minecraft:pink_bed",
    "minecraft:gray_bed",
    "minecraft:light_gray_bed",
    "minecraft:cyan_bed",
    "minecraft:purple_bed",
    "minecraft:blue_bed",
    "minecraft:brown_bed",
    "minecraft:green_bed",
    "minecraft:red_bed",
    "minecraft:black_bed",
]);

world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    const player = event.player;
    const block = event.block;

    if (BLOCKED_BED_IDS.has(block.typeId)) {
        event.cancel = true;
        warn(player, "침대는 사용할 수 없습니다.");
    }
});

/* ===========================
   병원 시스템
=========================== */

/* ===========================
   설정값 (필요하면 여기서 조정)
=========================== */

// 병원 위치 (마을이 없을 때 리스폰되는 메인맵 차원 병원 좌표)
const HOSPITAL_LOCATION = { x: 40, y: 83, z: 2 };
const HOSPITAL_DIMENSION_ID = MAINMAP_DIMENSION_ID;
const OVERWORLD_ID = "overworld";
const VILLAGE_DIMENSION_ID = "custom:village";

const HOSPITAL_FEE_PER_HP = 123;   // 병원비 = 최대 체력 * 이 값
const LEVEL_FEE_MULTIPLIER = 1.25; // 레벨당 병원비 증가 배율
const ADMISSION_FEE = 3000;        // 입원비 (마을이 없을 때만 청구, 마을 있으면 면제)

// 병원 좌표(메인맵 차원) 주변을 상시 로드시켜 이동 시 미로드 청크 문제를 방지한다.
system.run(() => {
    try { world.getDimension(OVERWORLD_ID).runCommand("tickingarea remove hospital_spawn"); } catch {}
    try {
        const hospitalDim = world.getDimension(HOSPITAL_DIMENSION_ID);
        try { hospitalDim.runCommand("tickingarea remove hospital_spawn"); } catch {}
        hospitalDim.runCommand(
            `tickingarea add ${Math.floor(HOSPITAL_LOCATION.x) - 8} ${Math.floor(HOSPITAL_LOCATION.y) - 8} ${Math.floor(HOSPITAL_LOCATION.z) - 8} ${Math.floor(HOSPITAL_LOCATION.x) + 8} ${Math.floor(HOSPITAL_LOCATION.y) + 8} ${Math.floor(HOSPITAL_LOCATION.z) + 8} hospital_spawn`
        );
        console.log("[Hospital] 메인맵 tickingarea 등록 완료");
    } catch (e) {
        // 이미 등록되어 있거나 차원 준비 전이면 무시
    }
});

const COIN_ITEM_ID = "pa:coin";
const COIN_VALUE = 1000;           // pa:coin 1개 = 1000원

const MONEY_OBJECTIVE = "Money";
const DEBT_OBJECTIVE = "Debt";     // 빚(외상) 전용 스코어보드

/* ===========================
   폼 표시 (UserBusy 재시도 포함)
=========================== */

export function showForm(player, form) {

    return new Promise((resolve) => {

        const open = () => {

            form.show(player).then((result) => {

                if (result.cancelationReason === "UserBusy") {
                    system.run(open);
                    return;
                }

                resolve(result);

            }).catch(() => {
                system.run(open);
            });

        };

        system.run(open);

    });

}

/* ===========================
   스코어보드 헬퍼
=========================== */

export function getScore(objectiveId, player) {

    try {

        const objective = world.scoreboard.getObjective(objectiveId);
        if (!objective) return 0;

        return objective.getScore(player.scoreboardIdentity ?? player) ?? 0;

    } catch {
        return 0;
    }

}

export function setScore(objectiveId, player, value) {

    let objective = world.scoreboard.getObjective(objectiveId);

    if (!objective) {
        objective = world.scoreboard.addObjective(objectiveId, objectiveId);
    }

    objective.setScore(player.scoreboardIdentity ?? player, Math.max(0, Math.floor(value)));

}

function getHospitalLevelMultiplier(player) {
    const level = Math.max(1, getScore("Level", player));
    return Math.pow(LEVEL_FEE_MULTIPLIER, level - 1);
}


export function getDebt(player) {
    return getScore(DEBT_OBJECTIVE, player);
}

export function setDebt(player, value) {
    setScore(DEBT_OBJECTIVE, player, value);
}

// 돈을 얻을 때는 반드시 이 함수를 통해 지급할 것.
// 빚이 있으면 지급되는 돈이 먼저 빚을 갚는데 쓰이고, 남은 만큼만 Money로 들어감.
export function depositMoney(player, amount) {

    if (amount <= 0) return;

    let debt = getDebt(player);

    if (debt > 0) {

        const paid = Math.min(debt, amount);
        debt -= paid;
        amount -= paid;

        setDebt(player, debt);

    }

    if (amount > 0) {
        setMoney(player, getMoney(player) + amount);
    }

}

export function formatMoney(value) {
    return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/* ===========================
   pa:coin 헬퍼
=========================== */

function countCoins(player) {

    const inv = player.getComponent("minecraft:inventory")?.container;
    if (!inv) return 0;

    let count = 0;

    for (let i = 0; i < inv.size; i++) {

        const item = inv.getItem(i);

        if (item && item.typeId === COIN_ITEM_ID) {
            count += item.amount;
        }

    }

    return count;

}

// coinsToRemove 개수만큼 pa:coin 제거 시도, 실제로 제거된 개수 반환
function removeCoins(player, coinsToRemove) {

    const inv = player.getComponent("minecraft:inventory")?.container;
    if (!inv) return 0;

    let remaining = coinsToRemove;

    for (let i = 0; i < inv.size && remaining > 0; i++) {

        const item = inv.getItem(i);

        if (!item || item.typeId !== COIN_ITEM_ID) continue;

        const take = Math.min(item.amount, remaining);
        remaining -= take;

        if (take >= item.amount) {
            inv.setItem(i, undefined);
        } else {
            item.amount -= take;
            inv.setItem(i, item);
        }

    }

    return coinsToRemove - remaining;

}

/* ===========================
   최대 체력
=========================== */

function getMaxHealth(player) {

    try {

        const health = player.getComponent("minecraft:health");
        return health?.effectiveMax ?? 20;

    } catch {
        return 20;
    }

}

/* ===========================
   금액 청구 (Money → pa:coin → 빚 순서)
=========================== */

// amount 원을 청구. Money로 우선 충당하고, 모자란 만큼은
// pa:coin으로 "정확히" 충당 가능할 때만 사용(현금화 방지),
// 그래도 남으면 빚(Debt)으로 남긴다.
function chargeAmount(player, amount) {

    let remaining = amount;

    // 1) Money
    const money = getMoney(player);
    const fromMoney = Math.min(money, remaining);

    if (fromMoney > 0) {
        setMoney(player, money - fromMoney);
        remaining -= fromMoney;
    }

    // 2) pa:coin (부족하면 아예 사용하지 않음)
    if (remaining > 0) {

        const coinCount = countCoins(player);
        const coinsNeeded = Math.ceil(remaining / COIN_VALUE);

        if (coinCount >= coinsNeeded) {

            removeCoins(player, coinsNeeded);

            const overpaid = coinsNeeded * COIN_VALUE - remaining;
            remaining = 0;

            // 코인 단위 절사로 남는 잔돈은 환급
            if (overpaid > 0) {
                depositMoney(player, overpaid);
            }

        }

    }

    // 3) 빚
    if (remaining > 0) {
        setDebt(player, getDebt(player) + remaining);
    }

    return {
        paid: amount - remaining,
        debt: remaining
    };

}

/* ===========================
   사망 → 리스폰 위치만 가볍게 강제 지정
   (침대 리스폰 무시하고 병원/마을로 고정)

   ※ entityDie 시점은 엔티티가 "죽는 중"인 불안정한 상태라
      인벤토리 조작·스코어보드 계산 같은 무거운 작업은 절대 하지 않는다.
      다만 최대체력 값은 "읽기"만 하는 가벼운 작업이라 여기서 미리
      캡처해둔다 (사망하면 헬스 부스트 같은 이펙트가 사라지므로,
      부활 이후에 읽으면 이미 원래 체력값으로 되돌아가 있음).
      나머지 청구/텔레포트 재확정은 전부 playerSpawn(부활 완료 후)에서 처리한다.
=========================== */

const pendingMaxHealth = new Map();
const END_RESPAWN_LOCK = "mainmap";

world.afterEvents.entityDie.subscribe((event) => {

    const player = event.deadEntity;

    if (!player || player.typeId !== "minecraft:player") return;

    if (player.dimension.id === END_DIMENSION_ID) {
        pendingMaxHealth.delete(player.id);
        player.setDynamicProperty("RespawnLock", END_RESPAWN_LOCK);
        return;
    }

    

    // 이펙트가 사라지기 전, 죽는 순간의 최대체력을 미리 기록
    pendingMaxHealth.set(player.id, getMaxHealth(player));

   

    // 사망~리스폰 처리 중임을 다른 스크립트(village.js)가 알 수 있게 표시
    try {
        player.setDynamicProperty("RespawnLock", true);
       
    } catch (e) {
        
    }

    // 마을 여부와 상관없이 사망 시 스폰은 항상 병원(오버월드, 상시 로드된
    // 좌표)로만 고정한다. 마을(커스텀 디멘션)로의 이동은 리스폰이 완전히
    // 끝난 뒤 playerSpawn에서 살아있는 상태로 villageManager.teleport()를
    // 통해 처리한다 (죽음→자동 리스폰으로 커스텀 디멘션에 진입시키는 경로가
    // 강종의 원인으로 의심되어 제거함).
    try {

        player.setSpawnPoint({
            x: Math.floor(HOSPITAL_LOCATION.x),
            y: Math.floor(HOSPITAL_LOCATION.y),
            z: Math.floor(HOSPITAL_LOCATION.z),
            dimension: world.getDimension(HOSPITAL_DIMENSION_ID)
        });

        
    } catch (e) {
        console.warn("[Hospital] setSpawnPoint 실패: " + e);
    }

   

});

/* ===========================
   리스폰 완료 → 위치 재확인 + 청구서 처리
   (인벤토리/스코어보드를 다루는 무거운 작업은 전부 여기서)
=========================== */

world.afterEvents.playerSpawn.subscribe((event) => {

    const player = event.player;

    if (player.getDynamicProperty("RespawnLock") === END_RESPAWN_LOCK) {
        system.run(() => {
            if (!player.isValid || player.getDynamicProperty("RespawnLock") !== END_RESPAWN_LOCK) return;
            try {
                player.teleport(MAINMAP_SPAWN, {
                    dimension: world.getDimension(MAINMAP_DIMENSION_ID),
                    rotation: MAINMAP_ROTATION,
                });
                player.setDynamicProperty("RespawnLock", undefined);
                showRaidTreatmentNotice(player);
            } catch (error) {
                console.warn("[EndRespawn] 메인맵 이동 실패: " + error);
            }
        });
        return;
    }

    if (event.initialSpawn) return;

    // 리스폰 직후 화면 암전
    system.run(() => {
        player.runCommand(
            "camera @s fade time 0.2 1.5 0.5 color 0 0 0"
        );
    });
   

    // 리스폰(병원 스폰)이 완전히 끝나고 몇 틱 지난 뒤에 처리.
    // 병원비 청구 등 무거운 작업을 여기서 처리하고, 마을이 있는 경우엔
    // 조금 더 뒤(아래 20틱 딜레이)에 살아있는 상태로 마을 teleport를 시도한다.
    system.runTimeout(() => {

       

        if (!player.isValid) {
            return;
        }

        const village = villageManager?.get(player) ?? null;
        const hasVillage = village != null;


        // 사망 직전(이펙트가 사라지기 전)에 기록해둔 최대체력 사용
        const maxHealth = pendingMaxHealth.get(player.id) ?? getMaxHealth(player);
        pendingMaxHealth.delete(player.id);

        // ---- 병원비 계산 및 청구 (병원비는 항상 청구, 마을 있으면 입원비만 면제) ----
       const hospitalFee = Math.floor(
            maxHealth *
            HOSPITAL_FEE_PER_HP *
            getHospitalLevelMultiplier(player)
        );
        const admissionFee = hasVillage ? 0 : ADMISSION_FEE;
        const totalFee = hospitalFee + admissionFee;


        const result = chargeAmount(player, totalFee);


        // 처리가 끝났으니 RespawnLock 해제
        try {
            player.setDynamicProperty("RespawnLock", undefined);
        
        } catch (e) {
          
        }

        const bill = {
            hospitalFee,
            admissionFee,
            paid: result.paid,
            debt: result.debt
        };

        // 마을이 없으면 메인맵 병원에 바로 리스폰된 상태이므로 바로 청구서를 띄운다.
        if (!hasVillage) {
            system.runTimeout(() => {
                if (!player.isValid) return;
                showHospitalBill(player, bill);
            }, 40);
            return;
        }

        // 마을이 있으면, 병원에서 완전히 리스폰이 끝나 안정된 상태를
        // 확인한 뒤에만 "살아있는 상태의 teleport"로 마을로 옮기고,
        // 그 teleport가 끝난 뒤에 청구서를 띄운다.
        // (죽음→자동 리스폰으로 커스텀 디멘션에 진입하는 경로가
        // 강종의 원인으로 의심되어, 검증된 teleport 경로만 사용)
        system.runTimeout(() => {

    

            if (!player.isValid) {
            
                return;
            }

            try {
                villageManager.teleport(player);
           
            } catch (e) {
              
            }

            showHospitalBill(player, bill);
          

        }, 60);

    }, 10);

});

async function showHospitalBill(player, bill) {

    const admissionNotice =
    bill.admissionFee === 0
        ? "§7규정에 따라 모험가 협회의 의료실에서 휴식을 취해야하나, 귀하께선 마을에 소속되어있는 것으로 확인되어 소속 마을로 이송, §e입원비를 면제§7하였습니다.\n"
        : "";

    const form = new ActionFormData()
        .title("병원비 청구서")
        .body(
            `§7안녕하십니까. 귀하가 야생에서 의식을 잃은 상태로 발견되어, 모험가 협회 산하 의료보건소에서 긴급 구조 및 치료를 진행하였습니다.\n` +

            `현재 귀하의 체력은 모두 회복되었으며, 치료 과정에서 발생한 비용은 아래 청구 내역을 확인해 주시기 바랍니다.\n\n` +

            `§f병원비 §7: §e${formatMoney(bill.hospitalFee)}원\n` +
            `§f입원비 §7: §e${formatMoney(bill.admissionFee)}원\n\n` +

            `§a지불 §7: §a${formatMoney(bill.paid)}원\n` +
            `§c외상 §7: §c${formatMoney(bill.debt)}원\n` +
            `§7(누적 외상 : ${formatMoney(getDebt(player))}원)\n\n` +
            admissionNotice +
            `\n§7또한 §e최대 체력이 증가한 상태§7에서 쓰러질 경우, 치료에 사용되는 약품의 용량이 증가하여 §e치료 비용 역시 함께 증가§7할 수 있음을 안내드립니다.\n\n` +

            `감사합니다.\n\n` +
            `모험가 협회 의료보건소 드림`
        )
        .button("확인");

    await showForm(player, form);

}

/* ===========================
   빚 자동 상환 (돈/코인을 얻어도 빚부터 차감)
=========================== */

system.runInterval(() => {

    for (const player of world.getAllPlayers()) {

        let debt = getDebt(player);
        if (debt <= 0) continue;

        let totalPaid = 0;

        // 1) 소지금(Money)으로 우선 상환
        const money = getMoney(player);

        if (money > 0) {

            const pay = Math.min(money, debt);
            setMoney(player, money - pay);

            debt -= pay;
            totalPaid += pay;

            setDebt(player, debt);
        }

        // 2) pa:coin으로 상환
        if (debt > 0) {

            const coinCount = countCoins(player);

            if (coinCount > 0) {

                const coinsToUse = Math.min(
                    coinCount,
                    Math.ceil(debt / COIN_VALUE)
                );

                if (coinsToUse > 0) {

                    removeCoins(player, coinsToUse);

                    const coinValue = coinsToUse * COIN_VALUE;
                    const paid = Math.min(coinValue, debt);
                    const change = coinValue - paid; // 거스름돈

                    debt -= paid;
                    totalPaid += paid;

                    setDebt(player, debt);

                    // 거스름돈 환급
                    if (change > 0) {
                        depositMoney(player, change);
                    }
                }
            }
        }

        // 상환 안내
        if (totalPaid > 0) {
            player.runCommand(
                `tellraw @s {"rawtext":[{"text":"§a[병원] §f빚 §e${formatMoney(totalPaid)}원§f이 자동 상환되었습니다. \n§7( 남은 빚: ${formatMoney(debt)}원 )"}]}`
            );
        }

    }

}, 50);

console.log("[Hospital] File Loaded");








/* ------------------------- 화폐(돈) 유틸 ------------------------- */

function getMoney(player) {
  return getScore(MONEY_OBJECTIVE, player);
}

function setMoney(player, amount) {
  setScore(MONEY_OBJECTIVE, player, amount);
}

function addMoney(player, amount) {
  setMoney(player, getMoney(player) + amount);
}






/* ===========================
   출석 시스템
=========================== */

system.beforeEvents.startup.subscribe((event) => {

    event.customCommandRegistry.registerCommand({
    name: "custom:출석넘기기",
    description: "출석 날짜를 강제로 다음 날로 넘깁니다. (테스트용)",
    permissionLevel: CommandPermissionLevel.Any, // 필요하면 GameDirectors 등으로 변경
    mandatoryParameters: [],
    optionalParameters: []
}, (origin) => {

    const player = origin.sourceEntity;

    if (!player || player.typeId !== "minecraft:player") {
        return {
            status: CustomCommandStatus.Failure,
            message: "플레이어만 사용할 수 있습니다."
        };
    }

    system.run(() => {
        // 날짜 변경 감지 강제
        serverDate = "";

        player.sendMessage("§e[테스트] 다음 날로 강제 변경되었습니다.");
    });

    return {
        status: CustomCommandStatus.Success
    };
});

    event.customCommandRegistry.registerCommand({
        name: "custom:출석일차초기화",
        description: "내 출석 기록을 초기화해서 1일차 출석 받기 전 상태로 되돌립니다. (테스트용)",
        permissionLevel: CommandPermissionLevel.Any, // 필요하면 GameDirectors 등으로 변경
        mandatoryParameters: [],
        optionalParameters: []
    }, (origin) => {

        const player = origin.sourceEntity;

        if (!player || player.typeId !== "minecraft:player") {
            return {
                status: CustomCommandStatus.Failure,
                message: "플레이어만 사용할 수 있습니다."
            };
        }

        system.run(() => {

            player.setDynamicProperty("lastClaimDate", undefined);
            player.setDynamicProperty("attendanceDay", undefined);

            pendingAttendance.set(player.name, {
                player,
                isOpening: false
            });

            player.sendMessage("§e[테스트] 출석 기록이 초기화되었습니다. §a1일차부터 §e다시 받을 수 있습니다.");
        });

        return {
            status: CustomCommandStatus.Success
        };
    });

    event.customCommandRegistry.registerCommand({
        name: "custom:출석",
        description: "출석부를 엽니다.",
        permissionLevel: CommandPermissionLevel.Any,
        mandatoryParameters: [],
        optionalParameters: []
    }, (origin) => {

        const player = origin.sourceEntity;

        if (!player || player.typeId !== "minecraft:player") {
            return {
                status: CustomCommandStatus.Failure,
                message: "플레이어만 사용할 수 있습니다."
            };
        }

        system.run(() => {

            let data = pendingAttendance.get(player.name);

            // 오늘 이미 출석을 완료했어도 UI는 계속 띄워준다 (조회용)
            if (!data) {
                data = { player, isOpening: false };
            }

            openAttendanceUIWithRetry(player, data);

        });

        return {
            status: CustomCommandStatus.Success
        };
    });

});


// 플레이어별 대기 상태를 관리하는 맵
const pendingAttendance = new Map();
let serverDate = new Date().toDateString();

system.runInterval(() => {
    const today = new Date().toDateString();

    if (today === serverDate) return;

    serverDate = today;

    for (const player of world.getAllPlayers()) {

        pendingAttendance.set(player.name, {
            player,
            isOpening: false
        });

        player.sendMessage("§a[출석] §e출석이 초기화되었습니다.");
        player.sendMessage("§7/출석 을 사용하여 오늘의 보상을 받아보세요!");
    }

}, 10); // 1분마다 날짜 확인

// 1. 플레이어 접속 시 플래그 설정
world.afterEvents.playerSpawn.subscribe((event) => {
    if (!event.initialSpawn) return;

    const player = event.player;
    const today = new Date().toDateString();

    if (player.getDynamicProperty("lastClaimDate") === today) return;

    pendingAttendance.set(player.name, {
        player,
        isOpening: false
    });

    player.sendMessage("§a[출석] §e오늘의 출석 보상을 받을 수 있습니다!");
    player.sendMessage("§7/출석 을 사용하여 오늘의 보상을 받아보세요!");
});


// 출석부 폼을 띄우는 함수
function openAttendanceUIWithRetry(player, data) {
    data.isOpening = true;

    const today = new Date().toDateString();
    const alreadyClaimedToday = player.getDynamicProperty("lastClaimDate") === today;

    let currentDay = player.getDynamicProperty("attendanceDay") ?? 0;
    if (currentDay >= 7) currentDay = 0;

    const nextDay = currentDay + 1;

    // TODO: 1~7일차 보상 아이콘 경로로 각각 교체 (index 0 = DAY 1 ... index 6 = DAY 7)
    const DAY_ICONS = [
        "textures/formicon/dailyreward01.png",
        "textures/formicon/dailyreward02.png",
        "textures/formicon/dailyreward03.png",
        "textures/formicon/dailyreward04.png",
        "textures/items/pamobile/gacha_capsule01.png",
        "textures/items/pamobile/gacha_capsule01.png",
        "textures/items/pamobile/gacha_capsule01.png",
    ];

    // TODO: 완료된 출석일 전용 아이콘 경로로 각각 교체 (필요 없으면 DAY_ICONS와 동일하게 둬도 됨)
    const DAY_ICONS_DONE = [
        "textures/formicon/dailyreward_done.png",
        "textures/formicon/dailyreward_done.png",
        "textures/formicon/dailyreward_done.png",
        "textures/formicon/dailyreward_done.png",
        "textures/formicon/dailyreward_done.png",
        "textures/formicon/dailyreward_done.png",
        "textures/formicon/dailyreward_done.png"
    ];

    // "default_title"이 포함돼 있어야 커스텀 출석부 UI(b6m1frnamespace)가 표시됨
    const form = new ActionFormData()
        .title("default_title");

    for (let i = 0; i < 7; i++) {

        const day = i + 1;
        let label;
        let icon;

        // 오늘 이미 출석을 완료했다면, 방금 받은 날짜까지가 "완료" 상태
        const isDone = alreadyClaimedToday ? day <= currentDay : day < nextDay;

        if (isDone) {
            // 이미 받은 보상
            label = `§l§7DAY ${day}`;
            icon = DAY_ICONS_DONE[i];
        }
        else if (!alreadyClaimedToday && day === nextDay) {
            // 오늘 받을 보상 (7일차만 색상 다르게 강조)
            label = (day === 6) ? `§l§bDAY ${day}` : `§l§bDAY ${day}`;
            icon = DAY_ICONS[i];
        }
        else {
            // 아직 못 받는 보상
            label = `§l§eDAY ${day}`;
            icon = DAY_ICONS[i];
        }

        // 버튼 순서는 JSON UI(b6m1frnamespace)의 collection_index 0~6과 1:1 매칭됨
        form.button(label, icon);
    }

    form.show(player).then((response) => {

        data.isOpening = false;

        if (response.canceled) return;

        if (response.selection === undefined) return;

        if (alreadyClaimedToday) {
            player.sendMessage("§c오늘은 이미 출석을 완료했습니다.");
            return;
        }

        const selectedDay = response.selection + 1;

        if (selectedDay !== nextDay) {
            player.sendMessage(`§c오늘은 ${nextDay}일차 보상만 받을 수 있습니다!`);
            return;
        }

        pendingAttendance.delete(player.name);

        const claimDate = new Date().toDateString();

        giveReward(player, selectedDay);

        player.setDynamicProperty("lastClaimDate", claimDate);
        player.setDynamicProperty("attendanceDay", selectedDay);

        player.sendMessage(`§a[출석 완료] §f${selectedDay}일차 보상이 지급되었습니다!`);

    }).catch(() => {
        data.isOpening = false;
    });
}

// 수동 오픈 및 초기화 커맨드
system.afterEvents.scriptEventReceive.subscribe((event) => {
    const player = event.sourceEntity;
    if (!player || player.typeId !== "minecraft:player") return;

    if (event.id === "attendance:open") {
        pendingAttendance.set(player.name, { player: player, isOpening: false });
        player.sendMessage("§a[출석 시스템] §e출석부를 불러오는 중입니다...");
    }

    if (event.id === "custom:attendance_reset") {

        player.setDynamicProperty("lastClaimDate", undefined);
        player.setDynamicProperty("attendanceDay", undefined);

        pendingAttendance.set(player.name, {
            player,
            isOpening: false
        });

        serverDate = "";

        player.sendMessage("§a출석 데이터가 초기화되었습니다.");
    }
});

// 보상 지급 로직 (system.run 안전 처리)
function giveReward(player, day) {
    system.run(() => {
        switch (day) {
            case 1: player.runCommand("scoreboard players add @s Money 2000"); break;
            case 2: player.runCommand("scoreboard players add @s Gem 50"); break;
            case 3: player.runCommand("scoreboard players add @s Money 3000"); break;
            case 4: player.runCommand("scoreboard players add @s Gem 100"); break;
            case 5: player.runCommand("give @s gold_ingot 1"); break;
            case 6: player.runCommand("give @s diamond 1"); break;
            case 7: player.runCommand("give @s netherite_ingot 1"); break;
        }
    });
}










/**
 * ============================================================
 * 커스텀 아이템 리네임 방지
 * ------------------------------------------------------------
 * item 정의로 추가한 특정 커스텀 아이템은 모루 등으로
 * 이름을 바꿀 수 없다. 바닐라 모루 UI는 스크립트로 직접
 * 가로챌 수 없으므로, 주기적으로 인벤토리를 스캔해
 * 보호 대상 아이템에 nameTag가 붙어있으면 즉시 제거하고
 * (원래 이름으로 되돌리고) 플레이어에게 알린다.
 * ============================================================ */



/* ============================================================
 * 보호 대상 아이템
 *
 * 리네임을 막고 싶은 커스텀 아이템의 typeId를 여기에 추가한다.
 * (예: "yourns:special_sword")
 * ============================================================ */

const PROTECTED_ITEM_TYPE_IDS = new Set([
  "pa:elytra_skin_01",
  "pa:elytra_skin_02",
  "pa:elytra_skin_03",
  "pa:elytra_skin_04",
  "pa:elytra_skin_05",
  "pa:elytra_skin_06",
  "pa:elytra_skin_07",
  "pa:elytra_skin_08",
  "pa:elytra_skin_09",
  "pa:elytra_skin_10",
  "pa:elytra_skin_11",
  "pa:elytra_skin_12",
  ...Object.keys(ARTIFACTS),
]);

/*
 * 몇 틱마다 스캔할지.
 * 너무 짧으면 성능 부담, 너무 길면 리네임 상태로
 * 잠깐이나마 노출/거래되는 시간이 늘어난다.
 */
const SCAN_INTERVAL_TICKS = 20;

/*
 * 같은 플레이어에게 메시지를 너무 자주 보내지 않기 위한
 * 최소 간격(틱).
 */
const MESSAGE_COOLDOWN_TICKS = 100;

const lastWarnedTick = new Map();

/* ============================================================
 * 인벤토리 스캔 대상 컨테이너
 * ============================================================ */

function getScanContainers(player) {
  const containers = [];
  const inv = player.getComponent("minecraft:inventory")?.container;
  if (inv) {
    containers.push(inv);
  }
  return containers;
}

/* ============================================================
 * 아이템 하나 검사 후 필요 시 되돌리기
 * ============================================================ */

function enforceItem(player, container, slot, stack) {
  if (!stack) {
    return;
  }
  if (!PROTECTED_ITEM_TYPE_IDS.has(stack.typeId)) {
    return;
  }

  // 아티팩트 아이템은 [+N] 각인 이름과 별 글리프 lore를 유지하며 모루 리네임만 차단
  if (ARTIFACTS[stack.typeId]) {
    const expectedNameTag = getExpectedArtifactNameTag(stack);
    const expectedLore = getExpectedArtifactLore(stack);
    const currentNameTag = stack.nameTag || undefined;
    const currentLore = stack.getLore();

    const nameMismatch = currentNameTag !== expectedNameTag;
    const wasRenamed = Boolean(currentNameTag) && nameMismatch;
    const loreMismatch =
      currentLore.length !== expectedLore.length ||
      currentLore.some((line, idx) => line !== expectedLore[idx]);

    if (!nameMismatch && !loreMismatch) {
      return;
    }

    try {
      const restored = stack.clone();
      restored.nameTag = expectedNameTag;
      restored.setLore(expectedLore);
      container.setItem(slot, restored);
    } catch (error) {
      console.warn(`[ItemRenameGuard] 아티팩트 복원 실패: ${error}`);
      return;
    }

    if (wasRenamed) {
      const now = system.currentTick;
      const last = lastWarnedTick.get(player.id) ?? -Infinity;
      if (now - last >= MESSAGE_COOLDOWN_TICKS) {
        lastWarnedTick.set(player.id, now);
        player.sendMessage("§c해당 아이템은 이름을 변경할 수 없습니다.");
      }
    }
    return;
  }

  if (!stack.nameTag) {
    return;
  }
  /*
   * 리네임된 보호 대상 아이템 발견 → 이름 제거
   */
  try {
    const restored = stack.clone();
    restored.nameTag = undefined;
    container.setItem(slot, restored);
  } catch (error) {
    console.warn(`[ItemRenameGuard] 아이템 복원 실패: ${error}`);
    return;
  }
  const now = system.currentTick;
  const last = lastWarnedTick.get(player.id) ?? -Infinity;
  if (now - last >= MESSAGE_COOLDOWN_TICKS) {
    lastWarnedTick.set(player.id, now);
    player.sendMessage("§c해당 아이템은 이름을 변경할 수 없습니다.");
  }
}

/* ============================================================
 * 전체 스캔
 * ============================================================ */

function scanAllPlayers() {
  if (PROTECTED_ITEM_TYPE_IDS.size === 0) {
    return;
  }
  for (const player of world.getPlayers()) {
    if (!player.isValid) {
      continue;
    }
    for (const container of getScanContainers(player)) {
      for (let slot = 0; slot < container.size; slot++) {
        const stack = container.getItem(slot);
        enforceItem(player, container, slot, stack);
      }
    }
  }
}

system.runInterval(() => {
  scanAllPlayers();
}, SCAN_INTERVAL_TICKS);
