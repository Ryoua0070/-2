/**
 * ============================================================
 * 1:1 개인 거래
 * ------------------------------------------------------------
 * 명령어
 *   /거래 <플레이어>
 *
 * 레이아웃 - 54 슬롯
 *
 *   0  1  2  3 | 4 | 5  6  7  8
 *   9 10 11 12 |13 |14 15 16 17
 *  18 19 20 21 |22 |23 24 25 26
 *  27 28 29 30 |31 |32 33 34 35
 *  --------------------------------
 *  36 37 38 39 40 41 42 43 44
 *  --------------------------------
 *  45 46 47 48 49 50 51 52 53
 *
 * 4,13,22,31 = 세로 구분선
 * 36~44       = 가로 구분선
 * 45,47,51,53 = 빈칸
 * 46          = A 수락 상태
 * 52          = B 수락 상태
 * 48          = 물품 추가
 * 49          = 수락
 * 50          = 거절
 *
 * A = 왼쪽 물품
 * B = 오른쪽 물품
 *
 * 물품 최대 16개씩
 *
 * 기능
 *  ├ 거래 요청
 *  ├ 거래 수락/거절
 *  ├ 인벤토리 스캔 후 물품 추가
 *  ├ 물품 상세 정보
 *  │   ├ 이름
 *  │   ├ Lore
 *  │   ├ 인챈트
 *  │   └ 물약 효과
 *  ├ 수락 상태 표시
 *  ├ 물품 변경 시 양쪽 수락 초기화
 *  ├ 한 명이라도 거절 → 거래 취소
 *  ├ 양쪽 수락 → 실제 아이템 교환
 *  ├ 거래창 닫기 → 거래 취소
 *  └ 거래 중 로그아웃 → 아이템 복구
 * ============================================================
 */

import {
  world,
  system,
  ItemStack,
  ItemComponentTypes,
  EnchantmentType,
  Potions,
  CustomCommandStatus,
  CommandPermissionLevel,
  CustomCommandParamType,
} from "@minecraft/server";

import {
  ActionFormData,
  MessageFormData,
  ModalFormData,
  uiManager,
} from "@minecraft/server-ui";

import {
  custom_content,
  custom_content_keys,
  number_of_custom_items,
} from "../system/extensions/constants.js";
import {
  typeIdToDataId,
  typeIdToID,
  customBlockTypeIdToID,
} from "../system/extensions/typeIds.js";

function resolveTradeIconValue(typeId, enchanted = false) {
  const customBlockId = customBlockTypeIdToID.get(typeId);
  if (customBlockId !== undefined) {
    return String(customBlockId * 65536 + (enchanted ? 32768 : 0));
  }
  const targetTexture = custom_content_keys.has(typeId)
    ? custom_content[typeId]?.texture
    : typeId;
  const ID = typeIdToDataId.get(targetTexture) ?? typeIdToID.get(targetTexture);
  if (ID === undefined) {
    return typeof targetTexture === "string" ? targetTexture : "";
  }
  return String(
    (ID + (ID < 850 ? 0 : number_of_custom_items)) * 65536 +
      (enchanted ? 32768 : 0),
  );
}

function buildTradeHoverRawtext(itemName, lines) {
  const parts = [];
  if (typeof itemName === "string") parts.push({ text: itemName });
  else if (itemName?.rawtext) parts.push(...itemName.rawtext);
  else if (itemName) parts.push(itemName);
  if (lines.length > 0) parts.push({ text: "\n" + lines.join("\n") });
  return { rawtext: parts };
}

function hasTradeEnchant(stack) {
  try {
    const ench = stack.getComponent(ItemComponentTypes.Enchantable);
    return Boolean(ench && ench.getEnchantments().length > 0);
  } catch {
    return false;
  }
}

/*
 * 플레이어 표시 이름(닉네임) 가져오기.
 * Xbox 계정 이름(player.name) 대신 서버 내 닉네임 시스템의
 * 표시 이름을 쓰기 위해 사용한다.
 * (namesystem.js가 trade.js와 다른 위치에 있다면 이 경로만
 *  실제 위치에 맞게 수정하면 된다)
 */
import { getDisplayName } from "./namesystem.js";
import { isTestBot } from "./testBot.js";
import { CLOCK_SWORD_ORIGINALS } from "../contents/clockSwordTypes.js";
import { copySwordAs } from "../contents/clockSwordSwap.js";

/* ============================================================
 * 슬롯
 * ============================================================ */

const TRADE_EXIT_BTN = 0;
const TRADE_NICK_A = 1;
const TRADE_NICK_B = 2;
const TRADE_LEFT_START = 3;   // 3..14 (12 slots, 4x3)
const TRADE_RIGHT_START = 15; // 15..26 (12 slots, 4x3)
const TRADE_STATUS_A = 27;
const TRADE_STATUS_B = 28;
const TRADE_ADD_BTN = 29;
const TRADE_ACCEPT_BTN = 30;
const TRADE_REJECT_BTN = 31;

const MAX_TRADE_ITEMS = 12;

/* ============================================================
 * 활성 거래
 * ============================================================ */

const activeTrades = new Map();

/*
 * targetId →
 * {
 *   requesterId,
 *   expiresAt
 * }
 */

const pendingRequests = new Map();

/*
 * 플레이어별 showTradeForm 호출 세대(generation) 번호.
 * 새로 showTradeForm이 호출될 때마다 1씩 올라간다.
 * closeAllForms로 강제로 밀려난 옛 폼의 .then() 콜백이
 * 나중에 돌아왔을 때, 자신이 호출될 당시의 번호와 현재
 * 번호가 다르면 이미 낡은 콜백이므로 무시한다.
 */

const formGenerations = new Map();

/* ============================================================
 * 거래 종료 시 폼 강제로 닫기
 *
 * completeTrade/cancelTrade로 거래가 끝나는 순간, 클릭 등
 * 직접적인 액션을 하지 않아 폼이 열린 채로 대기 중이던 쪽
 * (예: 먼저 수락하고 상대를 기다리던 플레이어)의 화면은
 * 저절로 닫히지 않는다. generation을 올려 낡은 .then() 콜백을
 * 모두 무효화하고, closeAllForms로 실제 화면도 닫는다.
 * ============================================================ */

function closePlayerTradeForm(player) {
  if (!player || !player.isValid) {
    return;
  }
  const myGen = (formGenerations.get(player.id) ?? 0) + 1;
  formGenerations.set(player.id, myGen);
  try {
    uiManager.closeAllForms(player);
  } catch (error) {
    console.warn(`[UserTrade] 폼 닫기 실패: ${error}`);
  }
}

/* ============================================================
 * 아이템 보관 데이터
 * ============================================================ */

const ESCROW_PREFIX = "userTrade:escrow:";

/* ============================================================
 * 플레이어
 * ============================================================ */

function getPlayerById(playerId) {
  return world.getPlayers().find((player) => player.id === playerId);
}

/* ============================================================
 * 거래 찾기
 * ============================================================ */

function getTradeForPlayer(playerId) {
  for (const trade of activeTrades.values()) {
    if (trade.playerA.id === playerId || trade.playerB.id === playerId) {
      return trade;
    }
  }
  return undefined;
}

/* ============================================================
 * 거래 ID
 * ============================================================ */

function createTradeId() {
  return `${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

/* ============================================================
 * 거래 요청
 * ============================================================ */

 export function requestTrade(requester, target) {
  if (!requester || !target) {
    return;
  }
  if (requester.id === target.id) {
    requester.sendMessage("§c자기 자신에게 거래 요청을 보낼 수 없습니다.");
    return;
  }
  if (!target.isValid) {
    requester.sendMessage("§c대상 플레이어를 찾을 수 없습니다.");
    return;
  }
  if (getTradeForPlayer(requester.id)) {
    requester.sendMessage("§c이미 거래 중입니다.");
    return;
  }
  if (getTradeForPlayer(target.id)) {
    requester.sendMessage("§c상대방이 이미 다른 거래를 진행 중입니다.");
    return;
  }
  if (pendingRequests.has(target.id)) {
    requester.sendMessage("§c상대방에게 이미 다른 거래 요청이 있습니다.");
    return;
  }
  if (
    [...pendingRequests.values()].some(
      (request) => request.requesterId === requester.id,
    )
  ) {
    requester.sendMessage("§c이미 거래 요청을 보낸 상태입니다.");
    return;
  }
  const expiresAt = Date.now() + 30000;
  pendingRequests.set(target.id, {
    requesterId: requester.id,
    expiresAt: expiresAt,
  });
  requester.sendMessage([
    "§a",
    getDisplayName(target),
    "§f님에게 거래 요청을 보냈습니다.",
  ]);
  target.sendMessage([
    "§e",
    getDisplayName(requester),
    "§f님이 거래를 요청했습니다.",
  ]);
  showTradeRequest(target, requester);
  system.runTimeout(() => {
    const request = pendingRequests.get(target.id);
    if (!request || request.requesterId !== requester.id) {
      return;
    }
    pendingRequests.delete(target.id);
    if (requester.isValid) {
      requester.sendMessage("§7거래 요청이 만료되었습니다.");
    }
  }, 600);
}

/* ============================================================
 * 거래 요청 폼
 * ============================================================ */

function showTradeRequest(target, requester) {
  if (isTestBot(target)) {
    system.runTimeout(() => {
      const request = pendingRequests.get(target.id);
      if (!request || request.requesterId !== requester.id) {
        return;
      }
      pendingRequests.delete(target.id);
      if (!requester.isValid || !target.isValid) {
        return;
      }
      if (getTradeForPlayer(target.id) || getTradeForPlayer(requester.id)) {
        return;
      }
      createTrade(requester, target);
    }, 10);
    return;
  }
  const form = new MessageFormData()
    .title("거래 요청")
    .body(
      `§f${getDisplayName(requester)}§f님이 거래를 요청했습니다.\n\n거래를 수락하시겠습니까?`,
    )
    .button1("수락")
    .button2("거절");
  form
    .show(target)
    .then((res) => {
      const request = pendingRequests.get(target.id);
      if (!request || request.requesterId !== requester.id) {
        return;
      }
      pendingRequests.delete(target.id);
      if (res.canceled || res.selection === undefined) {
        return;
      }
      if (res.selection === 0) {
        if (!requester.isValid) {
          target.sendMessage("§c상대방이 게임을 나갔습니다.");
          return;
        }
        if (getTradeForPlayer(target.id) || getTradeForPlayer(requester.id)) {
          target.sendMessage("§c거래를 시작할 수 없습니다.");
          return;
        }
        createTrade(requester, target);
      } else {
        requester.sendMessage([
          "§c",
          getDisplayName(target),
          "§f님이 거래 요청을 거절했습니다.",
        ]);
      }
    })
    .catch((error) => {
      console.warn(`[UserTrade] 거래 요청 폼 오류: ${error}`);
    });
}

/* ============================================================
 * 거래 생성
 * ============================================================ */

function createTrade(playerA, playerB) {
  const trade = {
    id: createTradeId(),
    playerA: playerA,
    playerB: playerB,
    itemsA: [],
    itemsB: [],
    acceptedA: false,
    acceptedB: false,
    status: "active",
    /*
     * 각 플레이어가 현재 보고 있는 화면.
     * "main"일 때만 refreshTradeForms가 강제로 다시 그린다.
     */
    screenA: "main",
    screenB: "main",
  };
  activeTrades.set(trade.id, trade);
  playerA.sendMessage("§a거래를 시작했습니다.");
  playerB.sendMessage("§a거래를 시작했습니다.");
  system.run(() => {
    if (playerA.isValid) {
      showTradeForm(playerA, trade);
    }
    if (playerB.isValid) {
      showTradeForm(playerB, trade);
    }
  });
  if (isTestBot(playerB)) {
    scheduleBotOffer(trade, playerB);
  }
}

function scheduleBotOffer(trade, bot) {
  system.runTimeout(() => {
    if (trade.status !== "active" || !bot.isValid) {
      return;
    }
    const inv = bot.getComponent("minecraft:inventory")?.container;
    if (!inv) {
      return;
    }
    let added = 0;
    for (let i = 0; i < inv.size && added < 3; i++) {
      const stack = inv.getItem(i);
      if (!stack) continue;
      if (trade.itemsB.length >= MAX_TRADE_ITEMS) break;
      const takeAmount = Math.min(stack.amount, stack.maxAmount > 1 ? Math.ceil(stack.amount / 2) : 1);
      const copy = stack.clone();
      copy.amount = takeAmount;
      if (stack.amount === takeAmount) {
        inv.setItem(i, undefined);
      } else {
        stack.amount -= takeAmount;
        inv.setItem(i, stack);
      }
      trade.itemsB.push(serializeItem(copy));
      added++;
    }
    if (added > 0) {
      trade.acceptedA = false;
      trade.acceptedB = false;
      saveEscrow(bot.id, trade.itemsB);
      refreshTradeForms(trade);
    }
  }, 30);
}

/* ============================================================
 * 화면 상태 기록
 * ============================================================ */

function setPlayerScreen(trade, player, screen) {
  if (player.id === trade.playerA.id) {
    trade.screenA = screen;
  } else if (player.id === trade.playerB.id) {
    trade.screenB = screen;
  }
}

/* ============================================================
 * 거래 폼
 * ============================================================ */

function showTradeForm(player, trade) {
  if (trade.status !== "active") {
    return;
  }
  if (!player.isValid || isTestBot(player)) {
    return;
  }
  setPlayerScreen(trade, player, "main");
  const isA = player.id === trade.playerA.id;
  const other = isA ? trade.playerB : trade.playerA;
  if (!other.isValid) {
    cancelTrade(trade, "상대방이 거래를 종료했습니다.");
    return;
  }
  /*
   * 이미 열려있는 폼(이전 showTradeForm 호출분)을 강제로 닫는다.
   * 그래야 뒤이어 여는 show()가 UserBusy로 실패하지 않는다.
   */
  const myGen = (formGenerations.get(player.id) ?? 0) + 1;
  formGenerations.set(player.id, myGen);
  uiManager.closeAllForms(player);
  const form = new ActionFormData().title("pa_trade");
  const nameA = getDisplayName(trade.playerA);
  const nameB = getDisplayName(trade.playerB);

  // 0: 좌상단 X 닫기 버튼
  form.button("닫기");
  // 1: 좌측 닉네임 A
  form.button(nameA);
  // 2: 우측 닉네임 B
  form.button(nameB);

  // 3..14: 좌측 A 물품 (4x3 = 12칸)
  for (let i = 0; i < MAX_TRADE_ITEMS; i++) {
    const item = trade.itemsA[i];
    if (item) {
      addTradeItemButton(form, item);
    } else {
      form.button("");
    }
  }

  // 15..26: 우측 B 물품 (4x3 = 12칸)
  for (let i = 0; i < MAX_TRADE_ITEMS; i++) {
    const item = trade.itemsB[i];
    if (item) {
      addTradeItemButton(form, item);
    } else {
      form.button("");
    }
  }

  // 27: 좌측 A 수락 상태등
  form.button(
    trade.acceptedA
      ? `§a수락 완료\n§7${nameA}\n§a거래를 수락했습니다.`
      : `§c미수락\n§7${nameA}\n§7아직 수락하지 않았습니다.`,
    trade.acceptedA
      ? "textures/ui/pa_trade/status_ready"
      : "textures/ui/pa_trade/status_waiting",
  );

  // 28: 우측 B 수락 상태등
  form.button(
    trade.acceptedB
      ? `§a수락 완료\n§7${nameB}\n§a거래를 수락했습니다.`
      : `§c미수락\n§7${nameB}\n§7아직 수락하지 않았습니다.`,
    trade.acceptedB
      ? "textures/ui/pa_trade/status_ready"
      : "textures/ui/pa_trade/status_waiting",
  );

  // 29: 물품 추가 (+)
  form.button("§b물품 추가\n§7인벤토리에서 거래할 물품을 선택합니다.");

  // 30: 수락 (✓)
  const myAccepted = playerAccepted(trade, player);
  form.button(
    myAccepted
      ? "§e수락 취소\n§7클릭하여 수락 상태를 해제합니다."
      : "§a수락\n§7거래 내용을 확인한 후 수락을 눌러주세요.\n§e두 사람 모두 수락해야 거래가 완료됩니다.",
  );

  // 31: 거절 (✕)
  form.button("§c거절\n§7거래를 취소합니다.");

  /*
   * closeAllForms() 직후 같은 틱에 바로 show()를 부르면,
   * 클라이언트가 이전 폼을 실제로 닫기 전에 새 show() 요청이
   * 도착해 씹히는 경우가 잦다(거의 매번 처음 한 번은 실패하던
   * 원인). 1틱만 늦춰서 클라이언트가 이전 폼을 정리할 시간을 준다.
   */
  system.runTimeout(() => {
    if (!player.isValid) {
      return;
    }
    if (trade.status !== "active") {
      return;
    }
    if (formGenerations.get(player.id) !== myGen) {
      return;
    }
    form
      .show(player)
      .then((res) => {
        if (formGenerations.get(player.id) !== myGen) {
          return;
        }
        if (trade.status !== "active") {
          return;
        }
        if (
          res.canceled ||
          res.selection === undefined ||
          res.selection === TRADE_EXIT_BTN
        ) {
          cancelTrade(trade, "거래창을 닫았습니다.");
          return;
        }
        const selection = res.selection;
        if (selection === TRADE_REJECT_BTN) {
          cancelTrade(
            trade,
            `${getDisplayName(player)}님이 거래를 거절했습니다.`,
          );
          return;
        }
        if (selection === TRADE_ACCEPT_BTN) {
          toggleAccept(trade, player);
          return;
        }
        if (selection === TRADE_ADD_BTN) {
          openInventorySelector(player, trade);
          return;
        }
        if (
          selection >= TRADE_LEFT_START &&
          selection < TRADE_LEFT_START + MAX_TRADE_ITEMS
        ) {
          const item = trade.itemsA[selection - TRADE_LEFT_START];
          if (item) {
            showTradeItemInfo(player, trade, item);
            return;
          }
        }
        if (
          selection >= TRADE_RIGHT_START &&
          selection < TRADE_RIGHT_START + MAX_TRADE_ITEMS
        ) {
          const item = trade.itemsB[selection - TRADE_RIGHT_START];
          if (item) {
            showTradeItemInfo(player, trade, item);
            return;
          }
        }
        system.run(() => {
          showTradeForm(player, trade);
        });
      })
      .catch((error) => {
        if (formGenerations.get(player.id) !== myGen) {
          return;
        }
        console.warn(`[UserTrade] 거래창 오류: ${error}`);
        if (trade.status === "active") {
          cancelTrade(trade, "거래창 오류로 거래가 취소되었습니다.");
        }
      });
  }, 1);
}

/* ============================================================
 * 거래 아이템 버튼
 * ============================================================ */

function addTradeItemButton(form, data) {
  const stack = createItemStack(data, data.amount);
  const displayName = getItemDisplayName(stack);
  const lore = getItemInfoLore(stack);
  const hoverText = buildTradeHoverRawtext(displayName, [
    ...lore,
    ...(lore.length > 0 ? [""] : []),
    `§7수량: §f${data.amount}개`,
    "",
    "§e클릭하여 상세 정보",
  ]);
  form.button(hoverText, resolveTradeIconValue(data.typeId, hasTradeEnchant(stack)));
}

/* ============================================================
 * 물품 상세 정보
 * ============================================================ */

function showTradeItemInfo(player, trade, data) {
  if (trade.status !== "active") {
    return;
  }
  setPlayerScreen(trade, player, "item");
  const stack = createItemStack(data, data.amount);
  const lore = getItemInfoLore(stack);
  const form = new ModalFormData()
    .title("pa_user_shop_detail")
    .label(resolveTradeIconValue(data.typeId, hasTradeEnchant(stack)))
    .label(getItemDisplayName(stack))
    .label(lore.length > 0 ? lore.join("\n") : "§7추가 정보가 없습니다.")
    .label("물품 정보")
    .header(`§f수량: §e${data.amount}개`)
    .submitButton("닫기");
  form
    .show(player)
    .then(() => {
      if (trade.status !== "active") {
        return;
      }
      system.run(() => {
        showTradeForm(player, trade);
      });
    })
    .catch(() => {
      if (trade.status === "active") {
        showTradeForm(player, trade);
      }
    });
}

/* ============================================================
 * 인벤토리에서 물품 선택
 * ============================================================ */

function openInventorySelector(player, trade) {
  if (trade.status !== "active") {
    return;
  }
  if (playerAccepted(trade, player)) {
    player.sendMessage("§c수락 상태에서는 물품을 변경할 수 없습니다.");
    showTradeForm(player, trade);
    return;
  }
  const myItems = getMyItems(trade, player);
  if (myItems.length >= MAX_TRADE_ITEMS) {
    player.sendMessage(
      `§c거래 물품은 최대 ${MAX_TRADE_ITEMS}개까지 올릴 수 있습니다.`,
    );
    showTradeForm(player, trade);
    return;
  }
  const inv = player.getComponent("minecraft:inventory")?.container;
  if (!inv) {
    return;
  }
  setPlayerScreen(trade, player, "select");
  const form = new ActionFormData().title("pa_user_shop_grid");
  form.button("닫기");
  form.button("거래할 물품 선택");

  const slotMap = [];
  for (let i = 0; i < inv.size; i++) {
    const stack = inv.getItem(i);
    if (!stack) {
      continue;
    }
    if (slotMap.length >= 54) {
      break;
    }
    const lore = getItemInfoLore(stack);
    const hoverText = buildTradeHoverRawtext(getItemDisplayName(stack), [
      ...lore,
      ...(lore.length > 0 ? [""] : []),
      `§7보유 수량: §f${stack.amount}개`,
      "",
      "§a클릭하여 선택",
    ]);
    form.button(hoverText, resolveTradeIconValue(stack.typeId, hasTradeEnchant(stack)));
    slotMap.push(i);
  }
  for (let pad = slotMap.length; pad < 54; pad++) {
    form.button("");
  }

  form.show(player).then((res) => {
    if (trade.status !== "active") {
      return;
    }
    if (res.canceled || res.selection === undefined || res.selection < 2) {
      showTradeForm(player, trade);
      return;
    }
    const inventorySlot = slotMap[res.selection - 2];
    if (inventorySlot === undefined) {
      showTradeForm(player, trade);
      return;
    }
    const stack = inv.getItem(inventorySlot);
    if (!stack) {
      player.sendMessage("§c선택한 아이템이 사라졌습니다.");
      showTradeForm(player, trade);
      return;
    }
    openTradeAmountForm(player, trade, inventorySlot, stack);
  });
}

/* ============================================================
 * 거래 수량
 * ============================================================ */

function openTradeAmountForm(player, trade, inventorySlot, stack) {
  setPlayerScreen(trade, player, "amount");
  const maxAmount = stack.amount;
  const lore = getItemInfoLore(stack);
  const form = new ModalFormData()
    .title("pa_user_shop_detail")
    .label(resolveTradeIconValue(stack.typeId, hasTradeEnchant(stack)))
    .label(getItemDisplayName(stack))
    .label(lore.length > 0 ? lore.join("\n") : "§7추가 정보가 없습니다.")
    .label("거래 수량")
    .slider(`거래 수량 (보유 ${maxAmount}개)`, 1, maxAmount, {
      valueStep: 1,
      defaultValue: maxAmount,
    })
    .submitButton("추가");
  form.show(player).then((res) => {
    if (trade.status !== "active") {
      return;
    }
    if (res.canceled || !res.formValues) {
      showTradeForm(player, trade);
      return;
    }
    const amount = res.formValues.at(-1);
    if (typeof amount !== "number" || amount < 1) {
      showTradeForm(player, trade);
      return;
    }
    addInventoryItemToTrade(player, trade, inventorySlot, amount);
  });
}

/* ============================================================
 * 실제 거래 물품 추가
 * ============================================================ */

function addInventoryItemToTrade(player, trade, inventorySlot, amount) {
  if (trade.status !== "active") {
    return;
  }
  if (playerAccepted(trade, player)) {
    player.sendMessage("§c수락 상태에서는 물품을 변경할 수 없습니다.");
    showTradeForm(player, trade);
    return;
  }
  const myItems = getMyItems(trade, player);
  if (myItems.length >= MAX_TRADE_ITEMS) {
    player.sendMessage(
      `§c거래 물품은 최대 ${MAX_TRADE_ITEMS}개까지 올릴 수 있습니다.`,
    );
    showTradeForm(player, trade);
    return;
  }
  const inv = player.getComponent("minecraft:inventory")?.container;
  if (!inv) {
    return;
  }
  const current = inv.getItem(inventorySlot);
  if (!current || current.amount < amount) {
    player.sendMessage("§c아이템 수량이 변경되어 추가할 수 없습니다.");
    showTradeForm(player, trade);
    return;
  }
  /*
   * 먼저 정확한 복사본을 만든다.
   */
  const copy = current.clone();
  copy.amount = amount;
  const originalType = CLOCK_SWORD_ORIGINALS.get(copy.typeId);
  const tradeItem = originalType ? copySwordAs(copy, originalType) : copy;
  /*
   * 인벤토리에서 제거
   */
  if (current.amount === amount) {
    inv.setItem(inventorySlot, undefined);
  } else {
    current.amount -= amount;
    inv.setItem(inventorySlot, current);
  }
  /*
   * 거래 데이터 저장
   */
  const data = serializeItem(tradeItem);
  myItems.push(data);
  /*
   * 수락 초기화
   */
  trade.acceptedA = false;
  trade.acceptedB = false;
  saveEscrow(player.id, myItems);
  /*
   * 물품을 추가한 본인은 이제 서브 화면(수량 입력)을 벗어났으므로
   * 화면 상태를 먼저 메인으로 되돌려야 refreshTradeForms가
   * 본인 화면도 갱신해준다.
   */
  setPlayerScreen(trade, player, "main");
  /*
   * 양쪽 화면 갱신
   */
  refreshTradeForms(trade);
}

/* ============================================================
 * 내 아이템 배열
 * ============================================================ */

function getMyItems(trade, player) {
  return player.id === trade.playerA.id ? trade.itemsA : trade.itemsB;
}

/* ============================================================
 * 수락 상태
 * ============================================================ */

function playerAccepted(trade, player) {
  return player.id === trade.playerA.id ? trade.acceptedA : trade.acceptedB;
}

/* ============================================================
 * 수락 토글
 * ============================================================ */

function toggleAccept(trade, player) {
  if (trade.status !== "active") {
    return;
  }
  if (player.id === trade.playerA.id) {
    trade.acceptedA = !trade.acceptedA;
  } else if (player.id === trade.playerB.id) {
    trade.acceptedB = !trade.acceptedB;
  } else {
    return;
  }
  /*
   * 양쪽 모두 수락
   */
  if (trade.acceptedA && trade.acceptedB) {
    completeTrade(trade);
    return;
  }
  refreshTradeForms(trade);
  if (
    player.id === trade.playerA.id &&
    trade.acceptedA &&
    !trade.acceptedB &&
    isTestBot(trade.playerB)
  ) {
    system.runTimeout(() => {
      if (trade.status !== "active" || !trade.acceptedA || trade.acceptedB) {
        return;
      }
      toggleAccept(trade, trade.playerB);
    }, 16);
  }
}

/* ============================================================
 * 거래 화면 갱신
 * ============================================================ */

function refreshTradeForms(trade) {
  if (trade.status !== "active") {
    return;
  }
  /*
   * 같은 틱 안에서(또는 다음 system.run 실행 전에) 여러 번
   * refreshTradeForms가 연달아 호출되면, 같은 플레이어에게
   * showTradeForm이 거의 동시에 여러 번 불려서
   * closeAllForms/show()끼리 경합해 폼이 아예 안 뜨는 문제가 있었다.
   * trade마다 "이미 갱신이 예약됨" 플래그를 둬서 중복 호출을 하나로 합친다.
   */
  if (trade.refreshScheduled) {
    return;
  }
  trade.refreshScheduled = true;
  system.run(() => {
    trade.refreshScheduled = false;
    if (trade.status !== "active") {
      return;
    }
    if (trade.playerA.isValid && trade.screenA === "main") {
      showTradeForm(trade.playerA, trade);
    }
    if (trade.playerB.isValid && trade.screenB === "main") {
      showTradeForm(trade.playerB, trade);
    }
  });
}

/* ============================================================
 * 거래 완료
 * ============================================================ */

function completeTrade(trade) {
  if (trade.status !== "active") {
    return;
  }
  const playerA = trade.playerA;
  const playerB = trade.playerB;
  if (!playerA.isValid || !playerB.isValid) {
    cancelTrade(trade, "플레이어가 거래 중 나가 거래가 취소되었습니다.");
    return;
  }
  /*
   * 서로 받을 물품이 들어갈 공간 확인
   */
  const canA = canFitItems(playerA, trade.itemsB);
  const canB = canFitItems(playerB, trade.itemsA);
  if (!canA || !canB) {
    trade.acceptedA = false;
    trade.acceptedB = false;
    playerA.sendMessage("§c거래를 완료할 인벤토리 공간이 부족합니다.");
    playerB.sendMessage("§c거래를 완료할 인벤토리 공간이 부족합니다.");
    refreshTradeForms(trade);
    return;
  }
  /*
   * 거래 상태를 먼저 잠금
   */
  trade.status = "completing";
  const snapshotA = snapshotInventory(playerA);
  const snapshotB = snapshotInventory(playerB);
  try {
    /*
     * A ← B 물품
     */
    addTradeItems(playerA, trade.itemsB);
    /*
     * B ← A 물품
     */
    addTradeItems(playerB, trade.itemsA);
    /*
     * 성공
     */
    trade.status = "completed";
    activeTrades.delete(trade.id);
    clearEscrow(playerA.id);
    clearEscrow(playerB.id);
    playerA.sendMessage("§a거래가 완료되었습니다.");
    playerB.sendMessage("§a거래가 완료되었습니다.");
    closePlayerTradeForm(playerA);
    closePlayerTradeForm(playerB);
  } catch (error) {
    /*
     * 예외가 발생하면 양쪽 인벤토리를
     * 거래 직전 상태로 되돌린다.
     */
    restoreInventory(playerA, snapshotA);
    restoreInventory(playerB, snapshotB);
    trade.status = "active";
    trade.acceptedA = false;
    trade.acceptedB = false;
    playerA.sendMessage(
      "§c거래 처리 중 오류가 발생하여 거래가 취소되었습니다.",
    );
    playerB.sendMessage(
      "§c거래 처리 중 오류가 발생하여 거래가 취소되었습니다.",
    );
    cancelTrade(trade, undefined, true);
    console.warn(`[UserTrade] completeTrade error: ${error}`);
  }
}

/* ============================================================
 * 거래 아이템 추가
 * ============================================================ */

function addTradeItems(player, items) {
  const inv = player.getComponent("minecraft:inventory")?.container;
  if (!inv) {
    throw new Error("Inventory unavailable");
  }
  for (const data of items) {
    const stacks = createItemStacks(data);
    for (const stack of stacks) {
      const leftover = inv.addItem(stack);
      if (leftover) {
        throw new Error("Inventory became full");
      }
    }
  }
}

/* ============================================================
 * 인벤토리 공간 계산
 * ============================================================ */

function canFitItems(player, items) {
  const inv = player.getComponent("minecraft:inventory")?.container;
  if (!inv) {
    return false;
  }
  const simulated = [];
  for (let i = 0; i < inv.size; i++) {
    const stack = inv.getItem(i);
    simulated.push(stack ? stack.clone() : undefined);
  }
  for (const data of items) {
    const stacks = createItemStacks(data);
    for (const incoming of stacks) {
      let remaining = incoming.amount;
      /*
       * 기존 스택에 넣기
       */
      for (let i = 0; i < simulated.length && remaining > 0; i++) {
        const existing = simulated[i];
        if (!existing) {
          continue;
        }
        try {
          if (!existing.isStackableWith(incoming)) {
            continue;
          }
        } catch {
          continue;
        }
        const free = Math.max(0, existing.maxAmount - existing.amount);
        if (free <= 0) {
          continue;
        }
        const move = Math.min(free, remaining);
        existing.amount += move;
        remaining -= move;
      }
      /*
       * 빈 슬롯 사용
       */
      while (remaining > 0) {
        const emptyIndex = simulated.findIndex((stack) => !stack);
        if (emptyIndex === -1) {
          return false;
        }
        const placed = Math.min(remaining, incoming.maxAmount);
        const newStack = incoming.clone();
        newStack.amount = placed;
        simulated[emptyIndex] = newStack;
        remaining -= placed;
      }
    }
  }
  return true;
}

/* ============================================================
 * 인벤토리 스냅샷
 * ============================================================ */

function snapshotInventory(player) {
  const inv = player.getComponent("minecraft:inventory")?.container;
  if (!inv) {
    return [];
  }
  const snapshot = [];
  for (let i = 0; i < inv.size; i++) {
    const stack = inv.getItem(i);
    snapshot.push(stack ? stack.clone() : undefined);
  }
  return snapshot;
}

/* ============================================================
 * 인벤토리 복원
 * ============================================================ */

function restoreInventory(player, snapshot) {
  const inv = player.getComponent("minecraft:inventory")?.container;
  if (!inv) {
    return;
  }
  for (let i = 0; i < snapshot.length; i++) {
    inv.setItem(i, snapshot[i]);
  }
}

/* ============================================================
 * 거래 취소
 * ============================================================ */

function cancelTrade(trade, reason, alreadyRestored = false) {
  if (trade.status === "cancelled" || trade.status === "completed") {
    return;
  }
  trade.status = "cancelled";
  activeTrades.delete(trade.id);
  /*
   * 아이템 반환
   */
  if (!alreadyRestored) {
    returnTradeItems(trade.playerA, trade.itemsA);
    returnTradeItems(trade.playerB, trade.itemsB);
  }
  clearEscrow(trade.playerA.id);
  clearEscrow(trade.playerB.id);
  if (reason) {
    if (trade.playerA.isValid) {
      trade.playerA.sendMessage(`§c${reason}`);
    }
    if (trade.playerB.isValid) {
      trade.playerB.sendMessage(`§c${reason}`);
    }
  }
  closePlayerTradeForm(trade.playerA);
  closePlayerTradeForm(trade.playerB);
}

/* ============================================================
 * 거래 물품 반환
 * ============================================================ */

function returnTradeItems(player, items) {
  if (!player || !player.isValid) {
    return;
  }
  const inv = player.getComponent("minecraft:inventory")?.container;
  if (!inv) {
    return;
  }
  for (const data of items) {
    const stacks = createItemStacks(data);
    for (const stack of stacks) {
      const leftover = inv.addItem(stack);
      if (leftover) {
        /*
         * 인벤토리가 꽉 찬 극단적인 경우
         * 바닥에 드랍
         */
        try {
          player.dimension.spawnItem(leftover, player.location);
        } catch {
          console.warn(`[UserTrade] 물품 반환 실패: ${data.typeId}`);
        }
      }
    }
  }
}

/* ============================================================
 * 거래 중 아이템을 안전하게 보관
 *
 * 서버 재시작/재접속 상황에서 거래 중이던 물품이
 * 사라지지 않도록 플레이어별 escrow를 Dynamic Property에
 * 저장한다.
 * ============================================================ */

function saveEscrow(playerId, items) {
  try {
    world.setDynamicProperty(
      `${ESCROW_PREFIX}${playerId}`,
      JSON.stringify(items),
    );
  } catch (error) {
    console.warn(`[UserTrade] escrow 저장 실패: ${error}`);
  }
}

function getEscrow(playerId) {
  const raw = world.getDynamicProperty(`${ESCROW_PREFIX}${playerId}`);
  if (typeof raw !== "string" || raw.length === 0) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function clearEscrow(playerId) {
  world.setDynamicProperty(`${ESCROW_PREFIX}${playerId}`, undefined);
}

/* ============================================================
 * 접속 시 미복구 물품 반환
 * ============================================================ */

world.afterEvents.playerSpawn.subscribe((event) => {
  if (!event.initialSpawn) {
    return;
  }
  const player = event.player;
  system.runTimeout(() => {
    if (!player.isValid) {
      return;
    }
    const items = getEscrow(player.id);
    if (items.length === 0) {
      return;
    }
    const inv = player.getComponent("minecraft:inventory")?.container;
    if (!inv) {
      return;
    }
    const remaining = [];
    for (const data of items) {
      const stacks = createItemStacks(data);
      for (const stack of stacks) {
        const leftover = inv.addItem(stack);
        if (leftover) {
          const leftoverData = serializeItem(leftover);
          remaining.push(leftoverData);
        }
      }
    }
    if (remaining.length > 0) {
      saveEscrow(player.id, remaining);
      player.sendMessage(
        "§e거래 중 보관된 물품 중 일부를 인벤토리에 넣지 못했습니다. 공간을 확보하면 다시 접속해주세요.",
      );
    } else {
      clearEscrow(player.id);
      player.sendMessage("§a이전 거래에서 보관된 물품을 복구했습니다.");
    }
  }, 20);
});

/* ============================================================
 * 플레이어 로그아웃
 * ============================================================ */

world.beforeEvents.playerLeave.subscribe((event) => {
  const player = event.player;
  const trade = getTradeForPlayer(player.id);
  if (!trade) {
    return;
  }
  /*
   * before 이벤트에서는 상태 변경을 직접 하지 않고
   * system.run으로 넘긴다.
   */
  system.run(() => {
    /*
     * 플레이어가 아직 유효하다면
     * 거래 물품을 정상 반환한다.
     */
    if (player.isValid) {
      cancelTrade(trade, "거래가 종료되었습니다.");
      return;
    }
    /*
     * 플레이어가 이미 나갔다면
     * 해당 플레이어의 물품은 escrow에 이미 저장되어
     * 있으므로 거래만 종료한다.
     */
    trade.status = "cancelled";
    activeTrades.delete(trade.id);
    clearEscrow(trade.playerB.id);
    if (trade.playerB.isValid) {
      trade.playerB.sendMessage(
        "§c상대방이 게임을 나가 거래가 취소되었습니다.",
      );
    }
  });
});

/* ============================================================
 * 아이템 직렬화
 * ============================================================ */

function serializeItem(stack) {
  const dynamicProps = {};
  for (const id of stack.getDynamicPropertyIds()) {
    dynamicProps[id] = stack.getDynamicProperty(id);
  }
  let localizationKey = "";
  try {
    localizationKey = stack.localizationKey ?? "";
  } catch {
    localizationKey = "";
  }
  let potion = null;
  try {
    const potion = stack.getComponent(ItemComponentTypes.Potion);
    if (potion) {
      potion = potion;
    }
  } catch {
    // ignore
  }
  /*
   * 위의 let potion을 실제 데이터로 다시 구성
   */
  let potionData = null;
  try {
    const potionComponent = stack.getComponent(ItemComponentTypes.Potion);
    if (potionComponent) {
      potionData = {
        effectId: potionComponent.potionEffectType?.id ?? "",
        deliveryId: potionComponent.potionDeliveryType?.id ?? "",
      };
    }
  } catch {
    potionData = null;
  }
  let enchantments = [];
  try {
    const enchantable = stack.getComponent(ItemComponentTypes.Enchantable);
    if (enchantable) {
      enchantments = enchantable.getEnchantments().map((enchantment) => ({
        id: enchantment.type.id,
        level: enchantment.level,
      }));
    }
  } catch {
    enchantments = [];
  }
  let canDestroy = [];
  let canPlaceOn = [];
  try {
    canDestroy = stack.getCanDestroy();
  } catch {
    canDestroy = [];
  }
  try {
    canPlaceOn = stack.getCanPlaceOn();
  } catch {
    canPlaceOn = [];
  }
  return {
    typeId: stack.typeId,
    amount: stack.amount,
    nameTag: stack.nameTag ?? "",
    localizationKey,
    lore: stack.getLore(),
    dynamicProps,
    potion: potionData,
    enchantments,
    canDestroy,
    canPlaceOn,
  };
}

/* ============================================================
 * ItemStack 생성
 * ============================================================ */

function createItemStack(data, amount) {
  let stack;
  /*
   * 물약
   */
  if (data.potion?.effectId && data.potion?.deliveryId) {
    try {
      stack = Potions.resolve(data.potion.effectId, data.potion.deliveryId);
    } catch {
      stack = new ItemStack(data.typeId, Math.max(1, amount));
    }
  } else {
    stack = new ItemStack(data.typeId, Math.max(1, amount));
  }
  /*
   * 이름
   */
  if (data.nameTag) {
    stack.nameTag = data.nameTag;
  }
  /*
   * Lore
   */
  if (Array.isArray(data.lore)) {
    try {
      stack.setLore(data.lore);
    } catch {
      // ignore
    }
  }
  /*
   * Dynamic Property
   */
  if (data.dynamicProps) {
    for (const [key, value] of Object.entries(data.dynamicProps)) {
      try {
        stack.setDynamicProperty(key, value);
      } catch {
        // ignore
      }
    }
  }
  /*
   * 인챈트
   */
  if (Array.isArray(data.enchantments)) {
    try {
      const enchantable = stack.getComponent(ItemComponentTypes.Enchantable);
      if (enchantable) {
        for (const enchantment of data.enchantments) {
          try {
            enchantable.addEnchantment({
              type: new EnchantmentType(enchantment.id),
              level: Number(enchantment.level),
            });
          } catch {
            // 해당 인챈트 적용 불가
          }
        }
      }
    } catch {
      // ignore
    }
  }
  /*
   * Can Destroy
   */
  if (Array.isArray(data.canDestroy) && data.canDestroy.length > 0) {
    try {
      stack.setCanDestroy(data.canDestroy);
    } catch {
      // ignore
    }
  }
  /*
   * Can Place On
   */
  if (Array.isArray(data.canPlaceOn) && data.canPlaceOn.length > 0) {
    try {
      stack.setCanPlaceOn(data.canPlaceOn);
    } catch {
      // ignore
    }
  }
  return stack;
}

/* ============================================================
 * 큰 수량을 여러 스택으로 분리
 * ============================================================ */

function createItemStacks(data) {
  const result = [];
  let remaining = Number(data.amount ?? 0);
  if (remaining <= 0) {
    return result;
  }
  /*
   * 1개짜리 prototype으로 maxAmount 확인
   */
  const prototype = createItemStack(data, 1);
  const maxAmount = Math.max(1, prototype.maxAmount);
  while (remaining > 0) {
    const amount = Math.min(remaining, maxAmount);
    const stack = createItemStack(data, amount);
    result.push(stack);
    remaining -= amount;
  }
  return result;
}

/* ============================================================
 * 아이템 표시 이름
 * ============================================================ */

function getItemDisplayName(stack) {
  if (stack.nameTag) {
    return stack.nameTag;
  }
  try {
    if (stack.localizationKey) {
      return {
        rawtext: [
          {
            translate: stack.localizationKey,
          },
        ],
      };
    }
  } catch {
    // fallback
  }
  return {
    rawtext: [
      {
        translate: `item.${stack.typeId.replace(/^minecraft:/, "")}.name`,
      },
    ],
  };
}

/* ============================================================
 * 아이템 정보 Lore
 * ============================================================ */

function getItemInfoLore(stack) {
  const lines = [];
  /*
   * 기존 Lore
   */
  for (const line of stack.getLore()) {
    if (line.startsWith("§")) {
      lines.push(line);
    } else {
      lines.push(`§5§o${line}`);
    }
  }
  /*
   * 포션
   */
  try {
    const potion = stack.getComponent(ItemComponentTypes.Potion);
    if (potion) {
      if (lines.length > 0) {
        lines.push("");
      }
      const effectId = potion.potionEffectType?.id ?? "";
      const deliveryId = potion.potionDeliveryType?.id ?? "";
      lines.push(`§7물약 효과: §f${getPotionName(effectId)}`);
      if (deliveryId.includes("splash")) {
        lines.push("§7사용 방식: §f투척");
      } else if (deliveryId.includes("lingering")) {
        lines.push("§7사용 방식: §f잔류");
      } else {
        lines.push("§7사용 방식: §f음용");
      }
    }
  } catch {
    // 물약 아님
  }
  /*
   * 인챈트
   */
  try {
    const enchantable = stack.getComponent(ItemComponentTypes.Enchantable);
    if (enchantable) {
      const enchantments = enchantable.getEnchantments();
      if (enchantments.length > 0) {
        if (lines.length > 0) {
          lines.push("");
        }
        lines.push("§7마법 부여:");
        for (const enchantment of enchantments) {
          const id = String(enchantment?.type?.id ?? "").replace(
            /^minecraft:/,
            "",
          );
          lines.push(
            `§d${getEnchantmentName(id)} ${toRoman(Number(enchantment.level))}`,
          );
        }
      }
    }
  } catch {
    // 인챈트 없음
  }
  return lines;
}

/* ============================================================
 * 인챈트 이름
 * ============================================================ */

const ENCHANTMENT_NAMES = {
  protection: "보호",
  fire_protection: "화염 보호",
  feather_falling: "가벼운 착지",
  blast_protection: "폭발 보호",
  projectile_protection: "발사체 보호",
  respiration: "호흡",
  aqua_affinity: "친수성",
  thorns: "가시",
  depth_strider: "물갈퀴",
  frost_walker: "차가운 걸음",
  soul_speed: "영혼 가속",
  swift_sneak: "신속한 잠행",
  binding: "귀속 저주",
  vanishing: "소실 저주",
  sharpness: "날카로움",
  smite: "강타",
  bane_of_arthropods: "살충",
  knockback: "밀치기",
  fire_aspect: "발화",
  looting: "약탈",
  sweeping: "휩쓸기",
  efficiency: "효율",
  silk_touch: "섬세한 손길",
  unbreaking: "내구성",
  fortune: "행운",
  power: "힘",
  punch: "밀어내기",
  flame: "화염",
  infinity: "무한",
  luck_of_the_sea: "바다의 행운",
  lure: "미끼",
  loyalty: "충성",
  impaling: "찌르기",
  riptide: "급류",
  channeling: "집전",
  multishot: "다중 발사",
  quick_charge: "빠른 장전",
  piercing: "관통",
  density: "밀도",
  breach: "격파",
  wind_burst: "돌풍",
  mending: "수선",
};

/* ============================================================
 * 포션 이름
 * ============================================================ */

const POTION_NAMES = {
  water: "물",
  awkward: "어색한",
  mundane: "평범한",
  thick: "진한",
  fire_resistance: "화염 저항",
  harming: "즉시 피해",
  healing: "치유",
  infested: "감염",
  invisibility: "투명화",
  leaping: "도약",
  night_vision: "야간 투시",
  oozing: "점액화",
  poison: "독",
  regeneration: "재생",
  slow_falling: "느린 낙하",
  slowness: "구속",
  strength: "힘",
  swiftness: "신속",
  turtle_master: "거북 도사",
  water_breathing: "수중 호흡",
  weakness: "나약함",
  weaving: "방적",
  wind_charged: "돌풍",
  wither: "시듦",
  absorption: "흡수",
  blindness: "실명",
  conduit_power: "전달체의 힘",
  darkness: "어둠",
  dolphins_grace: "돌고래의 우아함",
  haste: "성급함",
  health_boost: "생명력 강화",
  hunger: "허기",
  jump_boost: "점프 강화",
  levitation: "부유",
  mining_fatigue: "채굴 피로",
  nausea: "멀미",
  saturation: "포화",
  speed: "신속",
  resistance: "저항",
};

/* ============================================================
 * 이름 변환
 * ============================================================ */

function getEnchantmentName(id) {
  return ENCHANTMENT_NAMES[id] ?? id;
}

function getPotionName(id) {
  let normalized = String(id ?? "")
    .toLowerCase()
    .replace(/^minecraft:/, "");
  let suffix = "";
  if (normalized.startsWith("long_")) {
    normalized = normalized.slice(5);
    suffix = " (연장)";
  }
  if (normalized.startsWith("strong_")) {
    normalized = normalized.slice(7);
    suffix = " II";
  }
  return (
    (POTION_NAMES[normalized] ?? (normalized || "알 수 없는 효과")) + suffix
  );
}

/* ============================================================
 * 로마 숫자
 * ============================================================ */

function toRoman(level) {
  const romans = [
    "",
    "I",
    "II",
    "III",
    "IV",
    "V",
    "VI",
    "VII",
    "VIII",
    "IX",
    "X",
  ];
  return romans[level] ?? String(level);
}

/* ============================================================
 * 거래 escrow 저장
 *
 * 아이템을 거래창에 올리는 즉시 저장한다.
 * ============================================================ */

function updateEscrowForTrade(trade) {
  saveEscrow(trade.playerA.id, trade.itemsA);
  saveEscrow(trade.playerB.id, trade.itemsB);
}

/* ============================================================
 * 명령어
 * ============================================================ */

system.beforeEvents.startup.subscribe((ev) => {
  ev.customCommandRegistry.registerCommand(
    {
      name: "custom:거래",
      description: "다른 플레이어에게 1대1 거래를 요청합니다.",
      permissionLevel: CommandPermissionLevel.Any,
      mandatoryParameters: [
        {
          name: "플레이어",
          type: CustomCommandParamType.PlayerSelector,
        },
      ],
    },
    (origin, targets) => {
      const player = origin.sourceEntity;
      if (!player) {
        return {
          status: CustomCommandStatus.Failure,
        };
      }
      const target = Array.isArray(targets) ? targets[0] : undefined;
      if (!target) {
        return {
          status: CustomCommandStatus.Failure,
        };
      }
      system.run(() => {
        requestTrade(player, target);
      });
      return {
        status: CustomCommandStatus.Success,
      };
    },
  );
});
