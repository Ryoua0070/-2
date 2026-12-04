import {
  world,
  system,
  CommandPermissionLevel,
  CustomCommandParamType,
} from "@minecraft/server";

/* ============================================================
   설정값 (원하는 대로 자유롭게 수정하세요)
   ============================================================ */

// 엘리베이터로 사용할 블럭의 ID (기본값: 방해석)
// OP 태그를 가진 플레이어가 /ev block 또는 /elevator block으로 변경할 수 있습니다.
let ELEVATOR_BLOCK_ID = "minecraft:calcite";

// 월드에 저장된 값이 있으면 불러와서 적용
system.run(() => {
  try {
    const saved = world.getDynamicProperty("elevator_block_id");
    if (typeof saved === "string" && saved.length > 0) {
      ELEVATOR_BLOCK_ID = saved;
    }
  } catch (e) {
    console.warn(`[Elevator] block id load error: ${e}`);
  }
});

// 위/아래로 다음 엘리베이터 블럭을 찾는 최대 탐색 거리(블럭 수)
// 너무 크면 "다음 층이 없는" 방향(맨 위/아래층)에서 매번 이 거리만큼 전부
// 탐색해야 해서 연산 비용이 커집니다. 실제 건물 층 간격을 감안해 적당히 설정하세요.
const MAX_SEARCH_DISTANCE = 64;

// 텔레포트 후 재입력을 막는 쿨타임 (틱, 20틱 = 1초)
const COOLDOWN_TICKS = 16;

// 화면 표시(액션바)를 새로고침하는 주기 (틱)
const DISPLAY_REFRESH_TICKS = 2;

// 위/아래로 이동 가능한지 여부를 다시 계산하는 주기 (틱, 20틱 = 1초)
// 아래(또는 위)에 층이 없으면 매번 월드 끝까지 탐색해야 해서 비용이 크기 때문에,
// 매 프레임 계산하지 않고 이 주기마다만 다시 계산합니다.
const AVAILABILITY_REFRESH_TICKS = 20;

/* ============================================================
   내부 로직 (수정 불필요)
   ============================================================ */

const cooldowns = new Map(); // playerId -> 다음 입력 가능 틱
const lastJumpState = new Map(); // playerId -> 직전 프레임 점프 여부
const lastSneakState = new Map(); // playerId -> 직전 프레임 웅크리기 여부
const wasOnElevator = new Map(); // playerId -> 직전 프레임에 엘리베이터 블럭 위에 있었는지
const availabilityCache = new Map(); // "x_y_z" -> { up, down, tick }

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  cooldowns.delete(playerId);
  lastJumpState.delete(playerId);
  lastSneakState.delete(playerId);
  wasOnElevator.delete(playerId);
});

system.runInterval(() => {
  if (availabilityCache.size === 0) return;
  const now = system.currentTick;
  for (const [key, entry] of availabilityCache) {
    if (now - entry.tick > AVAILABILITY_REFRESH_TICKS * 5) {
      availabilityCache.delete(key);
    }
  }
  if (availabilityCache.size > 500) availabilityCache.clear();
}, 600);

function nameKey(x, z) {
  return `elevator_name_${x}_${z}`;
}
function floorKey(x, y, z) {
  return `elevator_floor_${x}_${y}_${z}`;
}

function getElevatorName(x, z) {
  const v = world.getDynamicProperty(nameKey(x, z));
  return typeof v === "string" && v.length > 0 ? v : "엘리베이터";
}
function setElevatorName(x, z, name) {
  world.setDynamicProperty(nameKey(x, z), name);
}
function getFloor(x, y, z) {
  const v = world.getDynamicProperty(floorKey(x, y, z));
  return typeof v === "number" ? v : null;
}
function setFloor(x, y, z, floorIndex) {
  world.setDynamicProperty(floorKey(x, y, z), floorIndex);
}

// 같은 y에서 4방향(동서남북)으로 연결된 엘리베이터 블럭들을 모두 찾음
// (하나의 "층 바닥"을 이루는 여러 블럭을 하나의 그룹으로 취급하기 위함)
function floodFillPlane(dim, x, y, z) {
  const MAX_CELLS = 2048; // 너무 큰 바닥에 대한 안전장치
  const visited = new Set([`${x}_${z}`]);
  const queue = [[x, z]];
  const cells = [];

  while (queue.length > 0 && cells.length < MAX_CELLS) {
    const [cx, cz] = queue.shift();
    cells.push([cx, cz]);

    const neighbors = [
      [cx + 1, cz],
      [cx - 1, cz],
      [cx, cz + 1],
      [cx, cz - 1],
    ];
    for (const [nx, nz] of neighbors) {
      const key = `${nx}_${nz}`;
      if (visited.has(key)) continue;
      visited.add(key);
      const b = dim.getBlock({ x: nx, y, z: nz });
      if (b && b.typeId === ELEVATOR_BLOCK_ID) {
        queue.push([nx, nz]);
      }
    }
  }

  return cells;
}

// 층 인덱스(0 = 1F, 양수 = 위층, 음수 = 지하)를 "1F", "2F", "B1" 같은 표기로 변환
function formatFloorLabel(floorIndex) {
  if (floorIndex === null || floorIndex === undefined) return null;
  return floorIndex >= 0 ? `${floorIndex + 1}F` : `B${-floorIndex}`;
}

// 같은 x,z축(샤프트)에 있는 "모든 층"의 연결된 블럭들을 모두 모음 (이름 적용용)
function collectAllShaftCells(dim, x, z) {
  const range = dim.heightRange ?? { min: -64, max: 320 };
  const floorYs = [];

  for (let cy = range.min; cy <= range.max; cy++) {
    const b = dim.getBlock({ x, y: cy, z });
    if (b && b.typeId === ELEVATOR_BLOCK_ID) {
      floorYs.push(cy);
    }
  }

  const seen = new Set();
  const allCells = [];
  for (const fy of floorYs) {
    const cells = floodFillPlane(dim, x, fy, z);
    for (const [cx, cz] of cells) {
      const key = `${cx}_${cz}`;
      if (!seen.has(key)) {
        seen.add(key);
        allCells.push([cx, cz]);
      }
    }
  }

  return allCells;
}

// 같은 x, z축(하나의 엘리베이터 샤프트)에 있는 모든 엘리베이터 블럭을 찾아
// refY에 있는 블럭을 1F(인덱스 0)로 삼고 나머지 층 번호를 자동으로 다시 계산
function recalculateShaftFloors(dim, x, z, refY) {
  const range = dim.heightRange ?? { min: -64, max: 320 };
  const floorYs = [];

  for (let cy = range.min; cy <= range.max; cy++) {
    const b = dim.getBlock({ x, y: cy, z });
    if (b && b.typeId === ELEVATOR_BLOCK_ID) {
      floorYs.push(cy);
    }
  }

  const refIndex = floorYs.indexOf(refY);
  if (refIndex === -1) return 0; // 기준 블럭 자체가 엘리베이터 블럭이므로 이론상 발생하지 않음

  for (let i = 0; i < floorYs.length; i++) {
    const floorIndex = i - refIndex;
    const cells = floodFillPlane(dim, x, floorYs[i], z);
    for (const [cx, cz] of cells) {
      setFloor(cx, floorYs[i], cz, floorIndex);
    }
  }

  return floorYs.length;
}

// 플레이어가 밟고 서있는 블럭을 반환
function getStandingBlock(player) {
  const loc = player.location;
  const dim = player.dimension;
  // 착지해서 가만히 서있을 때 충돌 보정으로 y좌표가 정수보다 아주 살짝
  // 낮게(예: 63.99999988) 안착하는 경우가 있어, 그대로 floor()하면 한 칸
  // 아래 블럭을 잘못 가리키게 됩니다. 작은 보정값을 더해 이를 방지합니다.
  const feetY = Math.floor(loc.y + 0.05) - 1;

  // [버그 수정] 월드(차원) 최저 높이보다 아래로 조회하면 dim.getBlock()이
  // LocationOutOfWorldBoundariesError를 던짐. findNextFloor()와 동일하게
  // heightRange로 범위를 확인해, 범위 밖이면 "블럭 없음"과 동일하게 처리.
  const range = dim.heightRange ?? { min: -64, max: 320 };
  if (feetY < range.min || feetY > range.max) return undefined;

  return dim.getBlock({
    x: Math.floor(loc.x),
    y: feetY,
    z: Math.floor(loc.z),
  });
}

function isElevatorBlock(block) {
  return block !== undefined && block.typeId === ELEVATOR_BLOCK_ID;
}

function isPassable(block) {
  // isSolid는 아직 정식(stable) API가 아니라 항상 undefined로 나올 수 있어
  // 신뢰할 수 없습니다. 정식으로 보장되는 isAir만으로 판정합니다.
  if (!block) return true;
  try {
    return block.isAir;
  } catch (e) {
    return false;
  }
}

// 해당 블럭 바로 위 2칸이 모두 사람이 서있을 수 있는 공간(공기 등)인지 확인
function hasStandingSpace(dim, x, y, z, range) {
  // [버그 수정] 최고 높이 근처(y+1, y+2가 range.max를 넘는 경우)에도
  // getBlock()이 LocationOutOfWorldBoundariesError를 던질 수 있어 사전 체크.
  const r = range ?? dim.heightRange ?? { min: -64, max: 320 };
  if (y + 2 > r.max) return false;

  const b1 = dim.getBlock({ x, y: y + 1, z });
  const b2 = dim.getBlock({ x, y: y + 2, z });
  return isPassable(b1) && isPassable(b2);
}

// 같은 x, z 축을 따라 위/아래로 다음 엘리베이터 블럭 탐색 (위에 2칸 공간이 있는 경우만 인정)
function findNextFloor(dim, x, y, z, direction) {
  const range = dim.heightRange ?? { min: -64, max: 320 };
  let cy = y + direction;
  let steps = 0;

  while (steps < MAX_SEARCH_DISTANCE && cy >= range.min && cy <= range.max) {
    const block = dim.getBlock({ x, y: cy, z });
    if (block && block.typeId === ELEVATOR_BLOCK_ID && hasStandingSpace(dim, x, cy, z, range)) {
      return { x, y: cy, z };
    }
    cy += direction;
    steps++;
  }
  return null;
}

// 위/아래 이동 가능 여부를 캐시에서 가져오거나, 오래됐으면 다시 계산
function getAvailability(dim, x, y, z) {
  const key = `${x}_${y}_${z}`;
  const now = system.currentTick;
  const cached = availabilityCache.get(key);

  if (cached && now - cached.tick < AVAILABILITY_REFRESH_TICKS) {
    return cached;
  }

  const result = {
    up: findNextFloor(dim, x, y, z, 1) !== null,
    down: findNextFloor(dim, x, y, z, -1) !== null,
    tick: now,
  };
  availabilityCache.set(key, result);
  return result;
}

// 현재 서있는 층 정보를 바탕으로 액션바([UP] 이름: 층수 [DOWN])를 상시 갱신
export function getElevatorActionbar(player, dim, x, y, z) {
    const name = getElevatorName(x, z);
    const floorIndex = getFloor(x, y, z);
    const floorText = floorIndex !== null ? formatFloorLabel(floorIndex) : "미설정";

    const availability = getAvailability(dim, x, y, z);

    const upColor = availability.up ? "§a" : "§8";
    const downColor = availability.down ? "§a" : "§8";

    return ` ${upColor}[UP] §f${name}: ${floorText} ${downColor}[DOWN] `;
}

// 엘리베이터 블럭 위에 서있는 동안 점프/웅크리기 입력 감지 + 타이틀 상시 갱신
system.runInterval(() => {
  for (const player of world.getPlayers()) {
    try {
      const block = getStandingBlock(player);
      const onElevator = isElevatorBlock(block);

      if (!onElevator) {
        lastJumpState.set(player.id, false);
        lastSneakState.set(player.id, false);

        // 방금 전까지 엘리베이터 위에 있었다면 액션바를 지워줌
        if (wasOnElevator.get(player.id)) {
          player.onScreenDisplay.setActionBar("");
        }
        wasOnElevator.set(player.id, false);
        continue;
      }

      wasOnElevator.set(player.id, true);

      const x = block.location.x;
      const y = block.location.y;
      const z = block.location.z;

      // 상시 액션바 갱신
      

      const now = system.currentTick;
      const cooldownUntil = cooldowns.get(player.id) ?? 0;

      const jumping = player.isJumping;
      const sneaking = player.isSneaking;
      const wasJumping = lastJumpState.get(player.id) ?? false;
      const wasSneaking = lastSneakState.get(player.id) ?? false;

      if (now >= cooldownUntil) {
        if (jumping && !wasJumping) {
          const target = findNextFloor(player.dimension, x, y, z, 1);
          if (target) {
            player.teleport(
              { x: target.x + 0.5, y: target.y + 1, z: target.z + 0.5 },
              { dimension: player.dimension }
            );
           
            cooldowns.set(player.id, now + COOLDOWN_TICKS);
          }
        } else if (sneaking && !wasSneaking) {
          const target = findNextFloor(player.dimension, x, y, z, -1);
          if (target) {
            player.teleport(
              { x: target.x + 0.5, y: target.y + 1, z: target.z + 0.5 },
              { dimension: player.dimension }
            );
          
            cooldowns.set(player.id, now + COOLDOWN_TICKS);
          }
        }
      }

      lastJumpState.set(player.id, jumping);
      lastSneakState.set(player.id, sneaking);
    } catch (e) {
      console.warn(`[Elevator] interval loop error: ${e}`);
    }
  }
}, DISPLAY_REFRESH_TICKS);

/* ============================================================
   커스텀 명령어: /custom:ev floor [층수] / /custom:ev name <이름>
   (네임스페이스 없이 /ev floor, /ev name 으로도 사용 가능. /elevator도 동일)
   ============================================================ */

function handleEvCommand(origin, action, value) {
  const player = origin.sourceEntity;
  if (!player) return;

  system.run(() => {
    try {
      if (action === "block") {
        if (!player.hasTag("OP")) {
          player.sendMessage("§c이 명령어는 OP 태그가 있는 플레이어만 사용할 수 있습니다.");
          return;
        }

        const inv = player.getComponent("minecraft:inventory")?.container;
        const heldItem = inv ? inv.getItem(player.selectedSlotIndex) : undefined;

        if (!heldItem) {
          player.sendMessage("§c엘리베이터로 지정할 블럭 아이템을 손에 들어주세요.");
          return;
        }

        ELEVATOR_BLOCK_ID = heldItem.typeId;
        world.setDynamicProperty("elevator_block_id", heldItem.typeId);
        player.sendMessage(`§a엘리베이터 블럭이 "${heldItem.typeId}"(으)로 설정되었습니다.`);
        return;
      }

      const block = getStandingBlock(player);
      if (!isElevatorBlock(block)) {
        player.sendMessage("§c엘리베이터 블럭 위에 서있어야 설정할 수 있습니다.");
        return;
      }

      const x = block.location.x;
      const y = block.location.y;
      const z = block.location.z;

      if (action === "floor") {
        if (value === undefined || value === "") {
          recalculateShaftFloors(player.dimension, x, z, y);
          player.sendMessage("§a이 층을 1F로 설정하고, 위/아래 층을 자동으로 계산했습니다.");
          return;
        }

        const n = Number(value);
        if (!Number.isInteger(n) || n === 0) {
          player.sendMessage("§c층수는 0이 아닌 정수로 입력해주세요. (양수: 지상(F)/음수: 지하(B))");
          return;
        }

        const floorIndex = n > 0 ? n - 1 : n;
        const cells = floodFillPlane(player.dimension, x, y, z);
        for (const [cx, cz] of cells) {
          setFloor(cx, y, cz, floorIndex);
        }
        const label = formatFloorLabel(floorIndex);
        player.sendMessage(`§a이 층을 ${label}(으)로 설정했습니다.`);
      } else if (action === "name") {
        if (!value) {
          player.sendMessage("§c변경할 이름을 입력해주세요. (예: /ev name [엘리베이터 이름])");
          return;
        }
        // 이 층만이 아니라 같은 축의 모든 층(각 층별 연결된 블럭 전체)에 적용
        const cells = collectAllShaftCells(player.dimension, x, z);
        for (const [cx, cz] of cells) {
          setElevatorName(cx, cz, value);
        }
        const saved = getElevatorName(x, z);
        if (saved === value) {
          player.sendMessage(`§a엘리베이터 이름이 "${value}"(으)로 변경되었습니다.`);
        } else {
          player.sendMessage("§c이름 저장에 실패했습니다. 다시 시도해주세요.");
        }
      }
    } catch (e) {
      player.sendMessage("§c명령어 처리 중 오류가 발생했습니다.");
      console.warn(`[Elevator] /ev command error: ${e}`);
    }
  });
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  customCommandRegistry.registerEnum("custom:evAction", ["floor", "name", "block"]);

  const commandDefinition = {
    permissionLevel: CommandPermissionLevel.Any,
    mandatoryParameters: [{ name: "custom:evAction", type: CustomCommandParamType.Enum }],
    optionalParameters: [{ name: "value", type: CustomCommandParamType.String }],
  };

  customCommandRegistry.registerCommand(
    {
      ...commandDefinition,
      name: "custom:ev",
      description: "floor: 엘리베이터의 층을 지정합니다. / name: 엘리베이터의 이름을 변경합니다. / block: (OP) 엘리베이터 블럭을 지정합니다.",
    },
    handleEvCommand
  );

  customCommandRegistry.registerCommand(
    {
      ...commandDefinition,
      name: "custom:elevator",
      description: "floor: 엘리베이터의 층을 지정합니다. / name: 엘리베이터의 이름을 변경합니다. / block: (OP) 엘리베이터 블럭을 지정합니다.",
    },
    handleEvCommand
  );
});

/* ============================================================
   블럭 설치/파괴 시 데이터 처리
   ============================================================ */

// 새로 설치된 엘리베이터 블럭이 기존에 이름/층수가 설정된 블럭과 수평으로
// 붙어있으면(같은 y, 4방향 인접) 그 값을 그대로 이어받습니다.
world.afterEvents.playerPlaceBlock.subscribe((event) => {
  try {
    const { block } = event;
    if (!block || block.typeId !== ELEVATOR_BLOCK_ID) return;

    const dim = block.dimension;
    const x = block.location.x;
    const y = block.location.y;
    const z = block.location.z;

    const neighbors = [
      { x: x + 1, y, z },
      { x: x - 1, y, z },
      { x, y, z: z + 1 },
      { x, y, z: z - 1 },
    ];

    for (const n of neighbors) {
      const nb = dim.getBlock(n);
      if (!nb || nb.typeId !== ELEVATOR_BLOCK_ID) continue;

      const nName = world.getDynamicProperty(nameKey(n.x, n.z));
      if (typeof nName === "string" && nName.length > 0) {
        setElevatorName(x, z, nName);
      }

      const nFloor = getFloor(n.x, n.y, n.z);
      if (nFloor !== null) {
        setFloor(x, y, z, nFloor);
      }

      if (typeof nName === "string" || nFloor !== null) {
        break; // 하나라도 이어받았으면 충분
      }
    }
  } catch (e) {
    console.warn(`[Elevator] playerPlaceBlock error: ${e}`);
  }
});

// 엘리베이터 블럭을 파괴하면 그 블럭의 층수 정보를 제거합니다.
// 같은 x,z축에 다른 엘리베이터 블럭이 더 이상 남아있지 않다면 이름/초기화 상태도 함께 제거합니다.
world.afterEvents.playerBreakBlock.subscribe((event) => {
  try {
    const { brokenBlockPermutation, block } = event;
    if (!brokenBlockPermutation || brokenBlockPermutation.type.id !== ELEVATOR_BLOCK_ID) return;

    const dim = block.dimension;
    const x = block.location.x;
    const y = block.location.y;
    const z = block.location.z;

    world.setDynamicProperty(floorKey(x, y, z), undefined);

    const range = dim.heightRange ?? { min: -64, max: 320 };
    let hasOtherFloorOnAxis = false;
    for (let cy = range.min; cy <= range.max; cy++) {
      if (cy === y) continue;
      const b = dim.getBlock({ x, y: cy, z });
      if (b && b.typeId === ELEVATOR_BLOCK_ID) {
        hasOtherFloorOnAxis = true;
        break;
      }
    }

    if (!hasOtherFloorOnAxis) {
      world.setDynamicProperty(nameKey(x, z), undefined);
    }
  } catch (e) {
    console.warn(`[Elevator] playerBreakBlock error: ${e}`);
  }
});


export function getElevatorUI(player) {
    const block = getStandingBlock(player);

    if (!isElevatorBlock(block))
        return null;

    return getElevatorActionbar(
        player,
        player.dimension,
        block.location.x,
        block.location.y,
        block.location.z
    );
}