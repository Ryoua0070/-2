import { world, system, ItemStack } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { addComma, formatCurrency } from "../system/currency.js";

// 단독 환전 NPC 연결은 비활성화하고 릴리 NPC를 통해 호출한다.
const NPC_CONNECTION_ENABLED = false;
const NPC_TAG = "npc_exchange";
const COIN_ID = "pa:coin";
const GOLD_PER_UNIT = 1000;
const GEMS_PER_UNIT = 10;
const MAX_SCORE = 2147483647;
const activePlayers = new Set();

const EXCHANGES = [
    { key: "m0|", name: "코인 → 골드", unit: "코인 개수", description: "코인 1개 → 1,000골드" },
    { key: "m1|", name: "골드 → 코인", unit: "코인 개수", description: "1,000골드 → 코인 1개" },
    { key: "m2|", name: "젬 → 골드", unit: "환전 횟수", description: "젬 10개 → 1,000골드 (1회)" },
];

const QTY_OPTIONS = [
    "q001|§r1회 환전",
    "q010|§r10회 환전",
    "qmax|§r전부 환전",
    "qcus|§r직접 입력",
];

function getBalance(player, name) {
    return world.scoreboard.getObjective(name)?.getScore(player) ?? 0;
}

function countCoins(container) {
    let count = 0;
    for (let slot = 0; slot < container.size; slot++) {
        const item = container.getItem(slot);
        if (item?.typeId === COIN_ID) count += item.amount;
    }
    return count;
}

function getMaxCount(selection, coins, gold, gems) {
    if (selection === 0) return Math.max(0, coins);
    if (selection === 1) return Math.max(0, Math.floor(gold / GOLD_PER_UNIT));
    if (selection === 2) return Math.max(0, Math.floor(gems / GEMS_PER_UNIT));
    return 0;
}

function exchange(player, selection, quantity) {
    if (!EXCHANGES[selection] || !Number.isSafeInteger(quantity) || quantity <= 0
        || quantity > Math.floor(MAX_SCORE / GOLD_PER_UNIT)) {
        player.sendMessage("§c[환전소] 수량은 양의 정수로 입력해 주세요.");
        return false;
    }
    const container = player.getComponent("minecraft:inventory")?.container;
    if (!container) return false;
    const gold = getBalance(player, "Money");
    const gems = getBalance(player, "Gem");
    const value = quantity * GOLD_PER_UNIT;
    if ((selection === 0 && countCoins(container) < quantity)
        || (selection === 1 && gold < value)
        || (selection === 2 && gems < quantity * GEMS_PER_UNIT)) {
        player.sendMessage("§c[환전소] 환전에 필요한 코인, 골드 또는 젬이 부족합니다.");
        return false;
    }
    const nextGold = gold + (selection === 1 ? -value : value);
    if (nextGold > MAX_SCORE) {
        player.sendMessage("§c[환전소] 보유 골드 한도를 초과합니다. 수량을 줄여 주세요.");
        return false;
    }

    // 모든 슬롯 변경을 먼저 계산한다. 공간이 부족하면 잔액과 아이템을 건드리지 않는다.
    const changes = [];
    if (selection !== 2) {
        let remaining = quantity;
        const sample = new ItemStack(COIN_ID, 1);
        for (let slot = 0; slot < container.size && remaining > 0; slot++) {
            const original = container.getItem(slot);
            if (selection === 0) {
                if (original?.typeId !== COIN_ID) continue;
                const removed = Math.min(remaining, original.amount);
                const next = original.clone();
                if (removed < next.amount) next.amount -= removed;
                changes.push({ slot, original, next: removed === original.amount ? undefined : next });
                remaining -= removed;
            } else {
                if (original && !original.isStackableWith(sample)) continue;
                const added = Math.min(remaining, sample.maxAmount - (original?.amount ?? 0));
                if (added <= 0) continue;
                const next = original?.clone() ?? sample.clone();
                next.amount = (original?.amount ?? 0) + added;
                changes.push({ slot, original, next });
                remaining -= added;
            }
        }
        if (remaining > 0) {
            player.sendMessage("§c[환전소] 코인을 받을 인벤토리 공간이 부족합니다.");
            return false;
        }
    }

    const moneyObjective = world.scoreboard.getObjective("Money")
        ?? world.scoreboard.addObjective("Money", "Money");
    const gemObjective = selection === 2 ? world.scoreboard.getObjective("Gem") : undefined;
    const applied = [];
    let goldChanged = false;
    let gemsChanged = false;
    try {
        // 지급 전 결제하고, 실패하면 실제 적용된 변경만 되돌린다.
        if (selection === 1) {
            moneyObjective.setScore(player, nextGold);
            goldChanged = true;
        }
        if (selection === 2) {
            gemObjective.setScore(player, gems - quantity * GEMS_PER_UNIT);
            gemsChanged = true;
        }
        for (const change of changes) {
            container.setItem(change.slot, change.next);
            applied.push(change);
        }
        if (selection !== 1) {
            moneyObjective.setScore(player, nextGold);
            goldChanged = true;
        }
    } catch (error) {
        for (const change of applied.reverse()) {
            try { container.setItem(change.slot, change.original); }
            catch (restoreError) { console.warn(`[Exchange] 슬롯 복원 실패: ${restoreError}`); }
        }
        try {
            if (goldChanged) moneyObjective.setScore(player, gold);
            if (gemsChanged) gemObjective.setScore(player, gems);
        } catch (restoreError) { console.warn(`[Exchange] 잔액 복원 실패: ${restoreError}`); }
        console.warn(`[Exchange] 환전 실패: ${error}`);
        player.sendMessage("§c[환전소] 환전에 실패했습니다. 다시 시도해 주세요.");
        return false;
    }
    const detail = selection === 0
        ? `코인 ${addComma(quantity)}개 → ${addComma(value)}골드`
        : selection === 1
            ? `${addComma(value)}골드 → 코인 ${addComma(quantity)}개`
            : `젬 ${addComma(quantity * GEMS_PER_UNIT)}개 → ${addComma(value)}골드`;
    player.sendMessage(`§a[환전소] §f${detail} 환전 완료!`);
    return true;
}

export async function showExchange(player) {
    if (!player.isValid || activePlayers.has(player.id)) return;
    activePlayers.add(player.id);
    let activeMode = 0;
    let activeQty = 0;
    try {
        while (player.isValid) {
            const container = player.getComponent("minecraft:inventory")?.container;
            if (!container) return;
            const coins = countCoins(container);
            const gold = getBalance(player, "Money");
            const gems = getBalance(player, "Gem");

            const form = new ModalFormData()
                .title("pa_exchange")
                .dropdown(
                    `__bal__|§r${formatCurrency(coins)}    ${formatCurrency(gold)}    ${formatCurrency(gems)}`,
                    EXCHANGES.map(option => `${option.key}${option.name}`),
                    { defaultValueIndex: activeMode }
                )
                .dropdown("__qty__|", QTY_OPTIONS, { defaultValueIndex: activeQty })
                .textField("§f환전 횟수 직접 입력", "숫자를 입력하세요.", { defaultValue: "" })
                .submitButton("환전하기");

            const result = await form.show(player);
            if (result.canceled || !result.formValues) return;

            // label 슬롯 포함 여부에 관계없이 실제 입력 컨트롤 값만 순서대로 추출한다.
            const values = result.formValues.filter(v => v !== undefined && v !== null);
            const modeIndex = Number(values[0]);
            const qtyPreset = Number(values[1]);
            const customText = String(values[2] ?? "").trim();

            if (!EXCHANGES[modeIndex]) continue;
            activeMode = modeIndex;
            activeQty = Number.isInteger(qtyPreset) && qtyPreset >= 0 && qtyPreset < QTY_OPTIONS.length ? qtyPreset : 0;

            let quantity = NaN;
            if (activeQty === 0) {
                quantity = 1;
            } else if (activeQty === 1) {
                quantity = 10;
            } else if (activeQty === 2) {
                quantity = getMaxCount(modeIndex, coins, gold, gems);
                if (quantity <= 0) {
                    player.sendMessage("§c[환전소] 환전 가능한 수량이 없습니다.");
                    continue;
                }
            } else {
                quantity = /^\d+$/.test(customText) ? Number(customText) : NaN;
            }

            exchange(player, modeIndex, quantity);
        }
    } catch (error) {
        console.warn(`[Exchange] 화면 표시 실패: ${error}`);
    } finally {
        activePlayers.delete(player.id);
    }
}

world.beforeEvents.playerInteractWithEntity.subscribe(event => {
    if (!NPC_CONNECTION_ENABLED || event.target.typeId !== "minecraft:npc" || !event.target.hasTag(NPC_TAG)) return;
    event.cancel = true;
    system.run(() => showExchange(event.player));
});

system.afterEvents.scriptEventReceive.subscribe(event => {
    if (event.id !== "pa:exchange" || event.sourceEntity?.typeId !== "minecraft:player") return;
    system.run(() => showExchange(event.sourceEntity));
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => activePlayers.delete(playerId));
