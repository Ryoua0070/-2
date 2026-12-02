import * as mc from "@minecraft/server";

const SAVE_KEY = "pa:floating_texts";
// Same transparent glyph as the place channel; keeps padding from being trimmed.
const PADDING_GLYPH = "\uE111";
const SIDE_PADDING = PADDING_GLYPH.repeat(3);
const records = new Map();
const shapes = new Map();
const profiles = new Map();
let ready = false;

function profile(key) {
    if (!profiles.has(key)) {
        const raw = mc.world.getDynamicProperty(key);
        try { profiles.set(key, typeof raw === "string" ? JSON.parse(raw) : null); }
        catch { profiles.set(key, null); }
    }
    return profiles.get(key);
}

function captureProfiles() {
    for (const player of mc.world.getPlayers()) {
        try {
            const nameKey = `pa:lb_name_${encodeURIComponent(player.name.toLowerCase())}`;
            const nickname = player.getDynamicProperty("nickname") || player.name;
            const value = { xbox: player.name, nickname };
            const keys = [nameKey];
            if (player.scoreboardIdentity) keys.push(`pa:lb_id_${player.scoreboardIdentity.id}`);
            for (const key of keys) {
                const old = profile(key);
                if (old?.xbox === value.xbox && old?.nickname === value.nickname) continue;
                mc.world.setDynamicProperty(key, JSON.stringify(value));
                profiles.set(key, value);
            }
        } catch (error) { console.warn(`[FloatingText] 이름 저장 실패: ${error}`); }
    }
}

function participantName(participant) {
    const raw = participant.displayName;
    const unknown = !raw || raw.includes("commands.scoreboard.players.offlinePlayerName");
    let saved = participant.type === mc.ScoreboardIdentityType.Player ? profile(`pa:lb_id_${participant.id}`) : null;
    if (!saved && !unknown) saved = profile(`pa:lb_name_${encodeURIComponent(raw.toLowerCase())}`);
    if (saved?.xbox) return `${saved.nickname || saved.xbox}§b(@${saved.xbox})§r`.replace(/[\r\n]/g, " ");
    return unknown ? `미확인 오프라인 #${participant.id}` : raw.replace(/[\r\n]/g, " ");
}

function displayText(record) {
    if (record.kind !== "leaderboard") return record.text;
    const objective = mc.world.scoreboard.getObjective(record.objective);
    if (!objective) return `§e${record.objective} 리더보드\n§7오브젝트가 없습니다.`;
    const scores = objective.getScores()
        .filter(entry => entry.participant.type !== mc.ScoreboardIdentityType.Entity)
        .sort((a, b) => b.score - a.score || a.participant.displayName.localeCompare(b.participant.displayName))
        .slice(0, record.limit);
    const lines = Array.from({ length: record.limit }, (_, index) => {
        const entry = scores[index];
        if (!entry) return `${SIDE_PADDING}§7${index + 1}위 -§r${SIDE_PADDING}`;
        const color = ["§6", "§f", "§c"][index] ?? "§7";
        const score = String(entry.score).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
        return `${SIDE_PADDING}${color}${index + 1}위 §r${participantName(entry.participant)} §r§e${score}§r${SIDE_PADDING}`;
    });
    const topPadding = [PADDING_GLYPH];
    const bottomPadding = Array(3).fill(PADDING_GLYPH);
    return [...topPadding, `${SIDE_PADDING}§e${objective.displayName} TOP ${record.limit}§r${SIDE_PADDING}`, PADDING_GLYPH, ...lines, ...bottomPadding].join("\n");
}

function save() {
    const json = JSON.stringify([...records.values()]);
    if (json.length > 10000) throw new Error("저장 가능한 텍스트 용량을 초과했습니다.");
    mc.world.setDynamicProperty(SAVE_KEY, json);
}

function render(record) {
    const dimension = mc.world.getDimension(record.dimension);
    const shape = new mc.TextPrimitive({ ...record.location, dimension }, displayText(record));
    shape.useRotation = false;
    shape.depthTest = true;
    shape.scale = 1;
    shape.backgroundColorOverride = { red: 0, green: 0, blue: 0, alpha: (record.background ?? 60) / 100 };
    mc.world.primitiveShapesManager.addText(shape, dimension);
    return shape;
}

function replace(record) {
    const old = records.get(record.id);
    const shape = render(record);
    records.set(record.id, record);
    try { save(); }
    catch (error) {
        shape.remove();
        if (old) records.set(record.id, old);
        else records.delete(record.id);
        throw error;
    }
    shapes.get(record.id)?.remove();
    shapes.set(record.id, shape);
}

function requireRecord(id) {
    const record = records.get(id);
    if (!record) throw new Error(`'${id}' 텍스트가 없습니다.`);
    return record;
}

function textValue(value) {
    // Accept both escaped newlines (\n) and a simple separator that survives chat command parsing.
    const text = value.replace(/\\n/gi, "\n").replace(/\|/g, "\n").replace(/<br\s*\/?\s*>/gi, "\n").replace(/\r\n?/g, "\n");
    if (!text.trim() || text.length > 500 || text.split("\n").length > 15) throw new Error("내용은 1~500자, 최대 15줄까지 입력하세요.");
    return text;
}

mc.system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
    const integer = name => ({ name, type: mc.CustomCommandParamType.Integer });
    function command(name, description, parameters, action) {
        customCommandRegistry.registerCommand({
            name: `custom:${name}`, description,
            permissionLevel: mc.CommandPermissionLevel.GameDirectors,
            cheatsRequired: true,
            mandatoryParameters: parameters.map(param => typeof param === "string" ? { name: param, type: mc.CustomCommandParamType.String } : param),
        }, (origin, ...args) => {
            const player = origin.sourceEntity;
            if (player?.typeId !== "minecraft:player") return { status: mc.CustomCommandStatus.Failure, message: "플레이어가 직접 실행하세요." };
            mc.system.run(() => {
                try {
                    if (!ready) throw new Error("플로팅 텍스트가 준비되지 않았거나 API를 지원하지 않습니다.");
                    action(player, ...args);
                } catch (error) { player.sendMessage(`§c[플로팅 텍스트] ${error.message}`); }
            });
            return { status: mc.CustomCommandStatus.Success };
        });
    }
    const position = player => ({ dimension: player.dimension.id, location: player.getHeadLocation() });
    const done = (player, id) => player.sendMessage(`§a[플로팅 텍스트] '${id}' 적용 완료`);
    command("text_add", "현재 눈높이에 텍스트 생성 (줄바꿈: | 또는 \\n)", ["id", "text"], (player, id, text) => {
        if (!/^[a-zA-Z0-9_-]{1,32}$/.test(id)) throw new Error("ID는 영문·숫자·밑줄·하이픈으로 1~32자여야 합니다.");
        if (records.has(id)) throw new Error("이미 존재하는 ID입니다.");
        if (records.size >= 50) throw new Error("최대 50개까지 생성할 수 있습니다.");
        replace({ id, text: textValue(text), ...position(player) });
        done(player, id);
    });
    command("text_edit", "텍스트 내용 수정 (줄바꿈: | 또는 \\n)", ["id", "text"], (player, id, text) => {
        const record = requireRecord(id);
        if (record.kind === "leaderboard") throw new Error("리더보드 내용은 자동 갱신됩니다.");
        replace({ ...record, text: textValue(text) });
        done(player, id);
    });
    command("text_move", "현재 차원·눈높이로 이동", ["id"], (player, id) => {
        replace({ ...requireRecord(id), ...position(player) });
        done(player, id);
    });
    command("text_background", "배경 불투명도 (0~100)", ["id", integer("opacity")], (player, id, opacity) => {
        if (!Number.isInteger(opacity) || opacity < 0 || opacity > 100) throw new Error("불투명도는 0~100 사이의 정수여야 합니다.");
        replace({ ...requireRecord(id), background: opacity });
        done(player, id);
    });
    command("text_remove", "텍스트 삭제", ["id"], (player, id) => {
        const record = requireRecord(id);
        records.delete(id);
        try { save(); } catch (error) { records.set(id, record); throw error; }
        shapes.get(id)?.remove();
        shapes.delete(id);
        done(player, id);
    });
    command("text_list", "저장된 텍스트 목록", [], player => {
        const lines = [...records.values()].map(r => `${r.id}${r.kind === "leaderboard" ? ` [${r.objective} TOP ${r.limit}]` : ""} §7(${r.dimension}, ${r.location.x.toFixed(1)}, ${r.location.y.toFixed(1)}, ${r.location.z.toFixed(1)})§r`);
        player.sendMessage(`§e[플로팅 텍스트]\n§r${lines.join("\n") || "저장된 텍스트가 없습니다."}`);
    });
    command("리더보드", "현재 눈높이에 리더보드 생성", ["objective", integer("limit")], (player, objective, limit) => {
        if (!Number.isInteger(limit) || limit < 1 || limit > 30) throw new Error("최대 순위는 1~30 사이의 정수여야 합니다.");
        if (!mc.world.scoreboard.getObjective(objective)) throw new Error(`'${objective}' 오브젝트가 없습니다.`);
        if (records.size >= 50) throw new Error("최대 50개까지 생성할 수 있습니다.");
        let index = 1;
        while (records.has(`lb_${index}`)) index++;
        const id = `lb_${index}`;
        replace({ id, kind: "leaderboard", objective, limit, ...position(player) });
        player.sendMessage(`§a[리더보드] '${id}' 생성 완료\n§7이동: /custom:text_move ${id}\n삭제: /custom:text_remove ${id}`);
    });
});

mc.system.runInterval(() => {
    if (!ready) return;
    captureProfiles();
    for (const record of records.values()) {
        if (record.kind !== "leaderboard") continue;
        const shape = shapes.get(record.id);
        if (!shape) continue;
        try {
            const text = displayText(record);
            if (shape.text !== text) shape.setText(text);
        } catch { /* Retry next cycle if the objective changed during the update. */ }
    }
}, 100);

mc.system.runTimeout(() => {
    try {
        if (typeof mc.TextPrimitive !== "function" || !mc.world.primitiveShapesManager) throw new Error("TextPrimitive API를 지원하지 않습니다.");
        const raw = mc.world.getDynamicProperty(SAVE_KEY);
        const saved = raw === undefined ? [] : JSON.parse(raw);
        if (!Array.isArray(saved)) throw new Error("저장 데이터 형식이 올바르지 않습니다.");
        for (const record of saved) records.set(record.id, record);
        captureProfiles();
        ready = true;
        let attempts = 0;
        const restore = () => {
            attempts++;
            for (const record of records.values()) {
                if (shapes.has(record.id)) continue;
                try { shapes.set(record.id, render(record)); }
                catch (error) { if (attempts === 5) console.warn(`[FloatingText] ${record.id}: ${error}`); }
            }
            if (shapes.size < records.size && attempts < 5) mc.system.runTimeout(restore, 100);
        };
        restore();
    } catch (error) { console.warn(`[FloatingText] 초기화 실패: ${error}`); }
}, 20);
