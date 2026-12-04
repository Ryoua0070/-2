import {
    world,
    system,
    Player,
    CommandPermissionLevel,
    CustomCommandParamType,
    CustomCommandStatus,
} from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { villageManager } from "../contents/village";






export function getItemDisplayName(item) {

    if (item.nameTag) {
        return item.nameTag;
    }

    return item.typeId
        .replace("minecraft:", "")
        .split("_")
        .map(word => word[0].toUpperCase() + word.slice(1))
        .join(" ");
}




const NICKNAME_REGEX = /^[가-힣a-zA-Z0-9]{2,10}$/;

const BANNED_WORDS = [
    // 권한 관련
    "관리자",
    "운영자",
    "admin",
    "administrator",
    "op",
    "gm",
    "staff",
    "owner",

    // 욕설 (예시)
    "시발",
    "씨발",
    "ㅅㅂ",
    "병신",
    "븅신",
    "ㅂㅅ",
    "좆",
    "존나",
    "개새끼",
    "새끼",
    "지랄",
    "애미",
    "애비",
    "느금",
    "니애미",
    "니애비",
    "씹",
    "ㅄ"
];











export function getVillageName(player) {
    let village;
    try {
        if (!villageManager) return "무소속";
        village = villageManager.get(player);
    } catch {
        return "무소속"; // villageManager가 아직 초기화되지 않음 (TDZ)
    }

    if (!village) return "무소속";
    return village.name;
}



function getNicknameList() {
    return JSON.parse(
        world.getDynamicProperty("nicknames") ?? "{}"
    );
}

function saveNicknameList(list) {
    world.setDynamicProperty(
        "nicknames",
        JSON.stringify(list)
    );
}

function isNicknameTaken(nickname) {
    const list = getNicknameList();
    return list[nickname.toLowerCase()] === true;
}

export function getTierIcon(level) {
    switch (level) {
        case 1: return "";
        case 2: return "";
        case 3: return "";
        case 4: return "";
        case 5: return "";
        case 6: return "";
        case 7: return "";
        default: return "";
    }
}

const openingPlayers = new Set();


/* ===========================
   채팅 채널 (차원 기준)
=========================== */

// 차원 ID -> 채널 이름 매핑
// 오버월드/네더는 "야생"으로 묶고, 그 외는 각자 독립 채널
const CHANNEL_DIMENSIONS = {
    "custom:mainmap": "광장",
    "minecraft:overworld": "야생",
    "minecraft:nether": "야생",
    "minecraft:the_end": "엔드",
    "custom:village": "마을",
    "custom:casino": "카지노",
};

// 매핑되지 않은 차원(예: 로비 등)은 기본적으로 "광장" 채널로 취급합니다.
// 필요하면 위 CHANNEL_DIMENSIONS에 항목을 추가해서 동작을 바꿀 수 있습니다.
function getChannelName(dimensionId) {
    return CHANNEL_DIMENSIONS[dimensionId] ?? "광장";
}



/**
 * 플레이어의 NameTag를 갱신합니다.
 * @param {import("@minecraft/server").Player} player
 */
function updateNameTag(player) {
    // 임시 데이터
    const town = getVillageName(player);

    const objective = world.scoreboard.getObjective("Level");
    let level = 0; try { if (objective && player.scoreboardIdentity) level = objective.getScore(player.scoreboardIdentity) ?? 0; } catch { level = 0; }
    const tier = getTierIcon(level);

    const nextTag = `§b[${town}]
   ${tier} §f${getDisplayName(player)}  `;
    if (player.nameTag !== nextTag) {
        player.nameTag = nextTag;
    }


}

system.runInterval(() => {
    for (const player of world.getPlayers()) {
        updateNameTag(player);
    }
}, 20); // 20틱 = 1초


export function getDisplayName(player) {
    return player.getDynamicProperty("nickname") ?? player.name;
}


function escapePercent(str) {
    return String(str).replace(/%/g, "%%");
}





export async function showNicknameForm(player) {

    if (openingPlayers.has(player.id)) return false;

    openingPlayers.add(player.id);

    let errorNotice = "";
    let lastInput = "";

    try {

        while (true) {

            if (!player?.isValid) return false;

            const fieldLabel = errorNotice
                ? `${errorNotice}\n§82~6글자 · 한글/영문/숫자`
                : "§82~6글자 · 한글/영문/숫자";

            const form = new ModalFormData()
                .title("pa_opening_nickname")
                .textField(fieldLabel, "닉네임을 입력하세요", { defaultValue: lastInput })
                .submitButton("모험 시작");

            let result;

            try {
                result = await form.show(player);
            } catch (e) {

                // 다른 UI를 열고 있는 경우 잠시 후 다시 시도
                if (String(e).includes("UserBusy")) {
                    await new Promise(resolve => system.runTimeout(resolve, 20));
                    continue;
                }

                throw e;
            }

            if (result.canceled) {
                errorNotice = "§c닉네임을 설정해야 게임을 시작할 수 있습니다.";
                player.sendMessage(errorNotice);
                continue;
            }

            const nickname = String(result.formValues?.[0] ?? "").trim();
            lastInput = nickname;

            if (nickname.length < 2) {
                errorNotice = "§c닉네임은 2글자 이상이어야 합니다.";
                player.sendMessage(errorNotice);
                continue;
            }

            if (nickname.length > 6) {
                errorNotice = "§c닉네임은 최대 6글자입니다.";
                player.sendMessage(errorNotice);
                continue;
            }

            if (nickname.includes("§") || nickname.includes("\n") || nickname.includes("\r")) {
                errorNotice = "§c사용할 수 없는 문자가 포함되어 있습니다.";
                player.sendMessage(errorNotice);
                continue;
            }

            // 허용 문자 검사
            if (!NICKNAME_REGEX.test(nickname)) {
                errorNotice = "§c닉네임은 한글, 영문, 숫자만 사용할 수 있습니다.";
                player.sendMessage(errorNotice);
                continue;
            }

            // 금칙어 검사
            const lower = nickname.toLowerCase();

            if (
                BANNED_WORDS.some(word =>
                    lower.includes(word.toLowerCase())
                )
            ) {
                errorNotice = "§c사용할 수 없는 닉네임입니다.";
                player.sendMessage(errorNotice);
                continue;
            }

            if (isNicknameTaken(nickname)) {
                errorNotice = "§c이미 사용 중인 닉네임입니다.";
                player.sendMessage(errorNotice);
                continue;
            }

            const oldNickname = player.getDynamicProperty("nickname");

            if (oldNickname) {
                const list = getNicknameList();
                delete list[oldNickname.toLowerCase()];
                saveNicknameList(list);
            }

            const list = getNicknameList();
            list[nickname.toLowerCase()] = true;
            saveNicknameList(list);

            player.setDynamicProperty("nickname", nickname);

            updateNameTag(player);

            player.addTag("player");
            player.sendMessage("§a닉네임이 설정되었습니다.");

            return true;
        }

    } finally {

        openingPlayers.delete(player.id);

    }
}

export async function showChangeNicknameForm(player) {

    const objective = world.scoreboard.getObjective("Gem");

    if (!objective) {
        player.sendMessage("§cGem 스코어보드가 없습니다.");
        return;
    }

    const gem = objective.getScore(player) ?? 0;

    if (gem < 100) {
        player.sendMessage("§c닉네임 변경에는 Gem 100개가 필요합니다.");
        return;
    }

    while (true) {

        const form = new ModalFormData()
            .title("닉네임 변경")
            .textField(
                "\n\n §f새 닉네임을 입력하세요.\n\n §7( 비용 : 100 ) ( 2-6글자 / 한글·영문·숫자 ) \n\n\n\n\n",
                "예: 바보"
            );

        let result;

        try {
            result = await form.show(player);
        } catch (e) {

            if (String(e).includes("UserBusy")) {
                await new Promise(resolve => system.runTimeout(resolve, 20));
                continue;
            }

            throw e;
        }

        if (result.canceled)
            return;

        const nickname = result.formValues[0].trim();

        if (!NICKNAME_REGEX.test(nickname)) {
            player.sendMessage("§c닉네임은 한글, 영문, 숫자만 사용할 수 있습니다.");
            continue;
        }

        if (nickname.length < 2 || nickname.length > 6) {
            player.sendMessage("§c닉네임은 2~6글자여야 합니다.");
            continue;
        }

        const lower = nickname.toLowerCase();

        if (BANNED_WORDS.some(word =>
            lower.includes(word.toLowerCase())
        )) {
            player.sendMessage("§c사용할 수 없는 닉네임입니다.");
            continue;
        }

        if (
            nickname.includes("§") ||
            nickname.includes("\n") ||
            nickname.includes("\r")
        ) {
            player.sendMessage("§c사용할 수 없는 문자가 포함되어 있습니다.");
            continue;
        }

        if (isNicknameTaken(nickname)) {
            player.sendMessage("§c이미 사용 중인 닉네임입니다.");
            continue;
        }

        // Gem 차감
        objective.setScore(player, gem - 100);

        // 기존 닉네임 제거
        const oldNickname = player.getDynamicProperty("nickname");

        if (oldNickname) {
            const list = getNicknameList();
            delete list[oldNickname.toLowerCase()];
            saveNicknameList(list);
        }

        // 새 닉네임 등록
        const list = getNicknameList();
        list[nickname.toLowerCase()] = true;
        saveNicknameList(list);

        player.setDynamicProperty("nickname", nickname);

        updateNameTag(player);

        player.sendMessage(
            `§a닉네임이 '${nickname}'(으)로 변경되었습니다.\n§7Gem -100`
        );

        return;
    }
}

// Temporary diagnostics: distinguish this edited pack from duplicate UUID copies.
system.run(() => console.log("[ChatRouting channel-glyphs-v6] loaded DetectionA(2)/DetectionA(2)"));

const MEGAPHONE_CHANNEL_TAG = "chat:megaphone";
const WHISPER_CHANNEL_TAG = "chat:whisper";
const WHISPER_TARGET_PROPERTY = "chat:whisperTargetId";
// glyph_E1.png, second row, columns 2-4 (all fully transparent).
const CHANNEL_GLYPHS = Object.freeze({ place: "\uE111", megaphone: "\uE112", whisper: "\uE113" });
const WHISPER_SELECTION_PREFIX = "(@";
const WHISPER_SELECTION_SUFFIX = ")";
const LEGACY_WHISPER_SELECTION_SUFFIX = ") 님과 대화를 시작하려면 저장 버튼을 눌러주세요.";

function parseChatChannelSelection(message) {
    const text = message.startsWith('"') && message.endsWith('"')
        ? message.slice(1, -1).trim() : message;
    const markers = Object.entries(CHANNEL_GLYPHS).filter(([, glyph]) => text.includes(glyph));
    if (markers.length === 0) return undefined;
    // Do not broadcast control text left inside an existing draft or mixed selections.
    if (markers.length !== 1 || !text.startsWith(markers[0][1])) return { invalid: true };
    const [kind, glyph] = markers[0];
    if (text.indexOf(glyph, glyph.length) !== -1) return { invalid: true };
    if (kind !== "whisper") return { kind };
    // Ignore the UI notice's highlight/reset codes when extracting the Xbox ID.
    const notice = text.slice(glyph.length).replace(/§[br]/gi, "").trim();
    const suffix = notice.endsWith(LEGACY_WHISPER_SELECTION_SUFFIX) ? LEGACY_WHISPER_SELECTION_SUFFIX : notice.endsWith(WHISPER_SELECTION_SUFFIX) ? WHISPER_SELECTION_SUFFIX : "";
    if (!notice.startsWith(WHISPER_SELECTION_PREFIX) || !suffix) {
        return { invalid: true };
    }
    const targetName = notice.slice(WHISPER_SELECTION_PREFIX.length, -suffix.length);
    return targetName ? { kind, targetName } : { invalid: true };
}

function setChatChannel(player, megaphone) {
    if (megaphone) player.addTag(MEGAPHONE_CHANNEL_TAG);
    else player.removeTag(MEGAPHONE_CHANNEL_TAG);
    player.removeTag(WHISPER_CHANNEL_TAG);
    player.setDynamicProperty(WHISPER_TARGET_PROPERTY, undefined);
    const saved = player.hasTag(MEGAPHONE_CHANNEL_TAG);
    if (saved !== megaphone) throw new Error("Chat channel tag was not saved");
    console.warn(`[ChatRouting channel-glyphs-v6] saved=${saved ? "megaphone" : "place"}`);
}

function sendSavedWhisper(sender, message) {
    const targetId = sender.getDynamicProperty(WHISPER_TARGET_PROPERTY);
    const target = world.getPlayers().find(player => player.id === targetId);
    if (!target) {
        sender.sendMessage("§c귓속말 상대가 접속 중이 아닙니다. 채널 메뉴에서 상대를 다시 선택하거나 현재 장소로 변경해 주세요.");
        return;
    }
    sendWhisper(sender, [target], message);
}

world.beforeEvents.chatSend.subscribe((event) => {

    const player = event.sender;
    const message = event.message.trim();
    const channelSelection = parseChatChannelSelection(message);

    // 오프닝이 끝나지 않은 플레이어는 채팅 차단
    if (!player.hasTag("player")) {
        event.cancel = true;
        return;
    }

    if (channelSelection) {
        event.cancel = true;
        system.run(() => {
            if (channelSelection.invalid) {
                player.sendMessage("§c채널 선택 내용이 올바르지 않습니다. 채널을 다시 선택한 뒤 저장해 주세요.");
                return;
            }
            if (channelSelection.kind !== "whisper") {
                const megaphone = channelSelection.kind === "megaphone";
                setChatChannel(player, megaphone);
                player.sendMessage(`§7[채널] §b${megaphone ? "확성기" : "현재 장소"}§f 채팅으로 전환했습니다.`);
                return;
            }
            const target = world.getPlayers().find(candidate =>
                candidate.name.toLowerCase() === channelSelection.targetName.toLowerCase());
            if (!target) {
                player.sendMessage("§c선택한 플레이어가 접속 중이 아닙니다. 채널은 변경되지 않았습니다.");
                return;
            }
            player.setDynamicProperty(WHISPER_TARGET_PROPERTY, target.id);
            player.addTag(WHISPER_CHANNEL_TAG);
            player.removeTag(MEGAPHONE_CHANNEL_TAG);
            player.sendMessage(`§7[채널] §b${getDisplayName(target)}(@${target.name})§f 님과의 귓속말로 전환했습니다.`);
        });
        return;
    }

    // Chat-based megaphone alias: allows an unquoted multi-word message.
    if (/^!확성기(?:\s|$)/.test(message)) {
        event.cancel = true;
        const broadcastMessage = message.replace(/^!확성기\s*/, "").trim();
        if (!broadcastMessage) {
            player.sendMessage("§c사용법: !확성기 안녕 하세요");
            return;
        }
        system.run(() => broadcastMegaphone(player, broadcastMessage));
        return;
    }

    // !명령어인 경우
    if (message.startsWith("!")) {

        // NameSystem 명령이면 취소
        if (handleCommand(player, message)) {
            event.cancel = true;
        }

        return;
    }

    // Read the saved channel in the scheduled callback so a preceding switch
    // is applied before a following message, even within the same tick.
    event.cancel = true;
    system.run(() => {
        if (player.hasTag(WHISPER_CHANNEL_TAG)) {
            sendSavedWhisper(player, message);
            return;
        }
        const megaphone = player.hasTag(MEGAPHONE_CHANNEL_TAG);
        console.warn(`[ChatRouting channel-glyphs-v6] route=${megaphone ? "megaphone" : "place"} selection=false`);
        if (megaphone) broadcastMegaphone(player, message);
        else sendChat(player, message);
    });

});

function sendChat(player, message) {

    const objective = world.scoreboard.getObjective("Level");
    const level = objective?.getScore(player) ?? 0;

    const tier = getTierIcon(level);
    const name = getDisplayName(player);

    const dimensionId = player.dimension.id;
    const channelName = getChannelName(dimensionId);

    const formatted =
        ` §b[${channelName}]§r ${tier} §f${name} : §7${escapePercent(message)}`;

    // ===== 예외: 마을 채널은 같은 마을원끼리만 =====
    if (dimensionId === "custom:village") {

        const senderVillage = villageManager?.get(player);

        if (!senderVillage) {
            // 마을 소속이 아니면(방문자 등) 마을 채팅을 사용할 수 없음
            player.sendMessage("§c마을에 소속되어야 마을 채팅을 사용할 수 있습니다.");
            return;
        }

        for (const target of world.getPlayers()) {

            if (target.dimension.id !== "custom:village") continue;

            const targetVillage = villageManager.get(target);

            // 같은 마을(id 동일)인 플레이어에게만 전송
            if (!targetVillage || targetVillage.id !== senderVillage.id) continue;

            target.sendMessage(formatted);

        }

        return;

    }

    // ===== 일반 채널: 같은 채널(차원 그룹)에 있는 플레이어끼리만 =====
    for (const target of world.getPlayers()) {

        if (getChannelName(target.dimension.id) !== channelName) continue;

        target.sendMessage(formatted);

    }

}

function handleCommand(player, message) {

    switch (message.toLowerCase()) {

        case "!닉네임초기화": {

            world.setDynamicProperty("nicknames", "{}");

            for (const target of world.getPlayers()) {
                target.setDynamicProperty("nickname", "");
                target.sendMessage("§e닉네임이 초기화되었습니다.");
            }

            player.sendMessage("§a모든 플레이어의 닉네임을 초기화했습니다.");
            return true;
        }

        case "!닉목록": {

            console.warn(JSON.stringify(getNicknameList()));
            player.sendMessage("§a콘솔을 확인하세요.");
            return true;
        }

        case "!닉초기화전체": {

            world.setDynamicProperty("nicknames", "{}");
            player.sendMessage("§a닉네임 목록 초기화 완료");
            return true;
        }

        default:
            return false; // NameSystem이 처리하지 않는 명령
    }

}


/* ===========================
   커스텀 명령어 : 귓속말 / 확성기
   (채널 분기 무시, custom: 네임스페이스)

   - 명령어 이름은 엔진 제약상 소문자 영문만 허용되어
     /custom:whisper, /custom:w, /custom:shout 로 등록합니다.
   - 네임스페이스 없는 축약형(/whisper, /w, /shout)도 자동으로
     같이 등록되어 채팅에서 바로 사용할 수 있습니다.
   - /확성기는 최대 8개 단어를 받아 따옴표 없이 방송합니다.
   - 귓속말 message 파라미터는 String 타입이라, 공백이 포함된 문장은
     따옴표로 감싸야 합니다. 예) /whisper Steve "안녕 잘 지내?"
=========================== */

function sendWhisper(sender, targets, message) {
    const senderName = getDisplayName(sender);
    const safeMessage = escapePercent(message);
    for (const target of targets) {
        const targetName = getDisplayName(target);
        const line = `§d[귓속말] §f${senderName} §7▶ §f${targetName} §7: §f${safeMessage}`;
        target.sendMessage(line);
        if (target.id !== sender.id) sender.sendMessage(line);
    }
}

function whisperCommand(origin, targets, message) {

    const sender = origin.sourceEntity;

    if (!(sender instanceof Player)) {
        return {
            status: CustomCommandStatus.Failure,
            message: "플레이어만 사용할 수 있는 명령어입니다.",
        };
    }

    if (!targets || targets.length === 0) {
        return {
            status: CustomCommandStatus.Failure,
            message: "대상을 찾을 수 없습니다.",
        };
    }

    system.run(() => sendWhisper(sender, targets, message));

    return { status: CustomCommandStatus.Success };

}

function megaphoneCommand(origin, ...messageParts) {
    const sender = origin.sourceEntity;

    if (!(sender instanceof Player)) {
        return {
            status: CustomCommandStatus.Failure,
            message: "플레이어만 사용할 수 있는 명령어입니다.",
        };
    }

    const message = messageParts.filter(part => typeof part === "string").join(" ");
    system.run(() => broadcastMegaphone(sender, message));

    return { status: CustomCommandStatus.Success };

}

function broadcastMegaphone(sender, message) {
    const objective = world.scoreboard.getObjective("Level");
    const level = objective?.getScore(sender) ?? 0;
    const tier = getTierIcon(level);
    const name = getDisplayName(sender);
    world.sendMessage(
        `§6[확성기] ${tier} §f${name} §7: §e${escapePercent(message)}`
    );
}

system.beforeEvents.startup.subscribe((event) => {

    const registry = event.customCommandRegistry;

    const whisperParams = {
        permissionLevel: CommandPermissionLevel.Any,
        cheatsRequired: false,
        mandatoryParameters: [
            { name: "target", type: CustomCommandParamType.PlayerSelector },
            { name: "message", type: CustomCommandParamType.String },
        ],
    };

    registry.registerCommand(
        {
            name: "custom:귓속말",
            description: "채널과 상관없이 특정 플레이어에게 귓속말을 보냅니다.",
            ...whisperParams,
        },
        whisperCommand
    );

    // 짧은 별칭 (/custom:w, /w)
    registry.registerCommand(
        {
            name: "custom:귓",
            description: "채널과 상관없이 특정 플레이어에게 귓속말을 보냅니다.",
            ...whisperParams,
        },
        whisperCommand
    );

    registry.registerCommand(
        {
            name: "custom:확성기",
            description: "채널과 상관없이 서버 전체에 메시지를 방송합니다.",
            permissionLevel: CommandPermissionLevel.Any,
            cheatsRequired: false,
            mandatoryParameters: [
                { name: "message", type: CustomCommandParamType.String },
            ],
            // Accept up to 8 words without requiring quotes.
            optionalParameters: Array.from({ length: 7 }, (_, index) => ({
                name: `message${index + 2}`,
                type: CustomCommandParamType.String,
            })),
        },
        megaphoneCommand
    );

});
