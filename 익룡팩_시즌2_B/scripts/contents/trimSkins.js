import { system, world, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import { previewTrimSkin, cancelTrimPreview } from "./trimPreview.js";

// Ordering is shared with work-notes/build-trim-skins.ps1. Keep saved indices stable.
export const TRIM_PATTERNS = [
    ["sentry", "보초"], ["dune", "사구"], ["coast", "해안"],
    ["wild", "야생"], ["ward", "파수"], ["eye", "눈"],
    ["vex", "벡스"], ["tide", "물결"], ["snout", "돼지 코"],
    ["rib", "갈비뼈"], ["spire", "첨탑"], ["silence", "침묵"],
    ["wayfinder", "길잡이"], ["raiser", "사육사"], ["shaper", "조형가"],
    ["host", "주인"], ["flow", "흐름"], ["bolt", "나사"]
];
export const TRIM_MINERALS = [
    ["iron", "철"], ["copper", "구리"], ["gold", "금"],
    ["lapis", "청금석"], ["emerald", "에메랄드"], ["diamond", "다이아몬드"],
    ["netherite", "네더라이트"], ["redstone", "레드스톤"],
    ["amethyst", "자수정"], ["quartz", "네더 석영"]
];
const PARTS = [["head", "투구"], ["chest", "흉갑"], ["legs", "레깅스"], ["feet", "부츠"]];
const TRIM_TICKET = "pa:armor_trim_ticket";
const openMenus = new Set();
const key = part => `pa:trim_${part}`;

function readSkin(player, part) {
    const value = player.getProperty(key(part));
    if (!Number.isInteger(value) || value < 0 || value > 180) {
        throw new Error("트림 플레이어 속성을 찾을 수 없습니다. 콘텐츠 행동팩을 적용하고 월드를 다시 열어 주세요.");
    }
    return value;
}

function skinLabel(value) {
    if (!value) return "해제됨";
    const index = value - 1;
    return `${TRIM_PATTERNS[Math.floor(index / 10)][1]} · ${TRIM_MINERALS[index % 10][1]}`;
}

function applySkin(player, parts, value) {
    // Entity properties persist with the player and synchronize to all clients.
    const previous = parts.map(part => [part, readSkin(player, part)]);
    try {
        for (const part of parts) player.setProperty(key(part), value);
    } catch (error) {
        for (const [part, old] of previous) player.setProperty(key(part), old);
        throw error;
    }
}

function consumeTrimTicket(player) {
    const container = player.getComponent("minecraft:inventory")?.container;
    if (!container) return undefined;
    for (let slot = 0; slot < container.size; slot++) {
        const stack = container.getItem(slot);
        if (stack?.typeId !== TRIM_TICKET) continue;
        const original = stack.clone();
        if (stack.amount === 1) container.setItem(slot, undefined);
        else {
            stack.amount -= 1;
            container.setItem(slot, stack);
        }
        return () => container.setItem(slot, original);
    }
    return undefined;
}

function applyWithTicket(player, parts, value) {
    const refund = consumeTrimTicket(player);
    if (!refund) {
        player.sendMessage("§c갑옷 장식 변경권이 필요합니다.");
        return false;
    }
    try {
        applySkin(player, parts, value);
        return true;
    } catch (error) {
        refund();
        throw error;
    }
}

export async function showTrimSkinMenu(player) {
    if (openMenus.has(player.id)) return;
    openMenus.add(player.id);
    try {
        while (player.isValid) {
            const values = PARTS.map(([part]) => readSkin(player, part));
            const form = new ActionFormData().title("트림 스킨")
                .body("§7설정을 적용할 때 갑옷 장식 변경권 1장을 사용합니다.\n갑옷 착용 시 표시되며, 선택은 플레이어에게 저장됩니다.");
            form.button("전체 부위 설정");
            PARTS.forEach(([, label], i) => form.button(`${label}\n§7${skinLabel(values[i])}`));
            form.button("전체 해제");
            form.button("닫기");
            const result = await form.show(player);
            if (result.canceled || result.selection === 6) return;
            if (result.selection === 5) {
                const confirmClear = await new ActionFormData().title("트림 스킨 전체 해제")
                    .body("갑옷 장식 변경권 1장을 사용해 모든 부위의 트림 스킨을 해제할까요?")
                    .button("적용")
                    .button("취소").show(player);
                if (confirmClear.canceled || confirmClear.selection !== 0) continue;
                if (!applyWithTicket(player, PARTS.map(([part]) => part), 0)) continue;
                player.sendMessage("§a모든 부위의 트림 스킨을 해제했습니다.");
                return;
            }
            const selected = result.selection === 0 ? PARTS : [PARTS[result.selection - 1]];
            if (!selected[0]) return;
            const current = values[result.selection === 0 ? 0 : result.selection - 1];
            const same = selected.every(([part]) => readSkin(player, part) === current);
            const edit = new ModalFormData().title(`${result.selection === 0 ? "전체" : selected[0][1]} 트림 설정`)
                .dropdown("문양 (해제 선택 가능)", ["해제", ...TRIM_PATTERNS.map(([, name]) => name)], {
                    defaultValueIndex: same && current ? Math.floor((current - 1) / 10) + 1 : 0
                })
                .dropdown("광물 색상", TRIM_MINERALS.map(([, name]) => name), {
                    defaultValueIndex: same && current ? (current - 1) % 10 : 0
                })
                .submitButton("다음");
            const response = await edit.show(player);
            if (response.canceled) continue;
            const [pattern, mineral] = response.formValues;
            if (!Number.isInteger(pattern) || pattern < 0 || pattern > TRIM_PATTERNS.length ||
                !Number.isInteger(mineral) || mineral < 0 || mineral >= TRIM_MINERALS.length) continue;
            const value = pattern === 0 ? 0 : (pattern - 1) * 10 + mineral + 1;
            let accepted = false;
            while (player.isValid) {
                const confirm = await new ActionFormData().title("트림 스킨 선택")
                    .body(`§b갑옷 장식 변경권 x1 §f을 사용하여 현재 갑옷 장식을 바꿉니다.\n\n미리보기에서는 현재 적용 상태가 바뀌지 않습니다.\n\n`)
                    .button("거치대 미리보기")
                    .button("적용")
                    .button("돌아가기").show(player);
                if (confirm.canceled || confirm.selection === 2) break;
                if (confirm.selection === 1) { accepted = true; break; }
                const draft = Object.fromEntries(PARTS.map(([part]) => [part, readSkin(player, part)]));
                for (const [part] of selected) draft[part] = value;
                const completed = await previewTrimSkin(player, draft);
                if (!completed) break;
                await new Promise(resolve => system.run(resolve));
            }
            if (!accepted || !player.isValid) continue;
            if (!applyWithTicket(player, selected.map(([part]) => part), value)) continue;
            player.sendMessage(`§a트림 스킨: ${skinLabel(value)}`);
            return;
        }
    } catch (error) {
        console.warn(`[TrimSkins] ${error}`);
        if (player.isValid) player.sendMessage(`§c트림 메뉴를 열거나 적용하지 못했습니다: ${error.message ?? error}`);
    } finally {
        openMenus.delete(player.id);
    }
}

world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
    if (source?.typeId !== "minecraft:player" || itemStack?.typeId !== TRIM_TICKET) return;
    system.run(() => { void showTrimSkinMenu(source); });
});

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
    customCommandRegistry.registerCommand({
        name: "custom:trim", description: "트림 스킨 설정을 엽니다.",
        permissionLevel: CommandPermissionLevel.Any
    }, origin => {
        const player = origin.sourceEntity;
        if (player?.typeId !== "minecraft:player") return { status: CustomCommandStatus.Failure, message: "플레이어만 사용할 수 있습니다." };
        system.run(() => {
            if (openMenus.has(player.id)) cancelTrimPreview(player);
            else showTrimSkinMenu(player);
        });
        return { status: CustomCommandStatus.Success };
    });
});
