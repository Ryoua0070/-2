// build_catalog.mjs
// 사용법: node build_catalog.mjs <BP_경로[,BP_경로2,...]> <RP_경로[,RP_경로2,...]> <출력_js_경로>
// 예시(단일)  : node build_catalog.mjs ./behavior_packs/my_pack ./resource_packs/my_pack ./scripts/item_catalog.js
// 예시(다중)  : node build_catalog.mjs "./bp/PackA,./bp/PackB" "./rp/PackA,./rp/PackB" ./scripts/item_catalog.js
// 콘텐츠 팩이 여러 개로 나뉘어 있으면 콤마로 이어 붙여서 한 번에 스캔할 수 있습니다.
//
// 하는 일:
// 1) BP/items/**/*.json 을 훑어서 "minecraft:item" 의 identifier 와 아이콘 텍스처 키(minecraft:icon)를 찾음
// 2) RP/textures/item_texture.json 에서 그 텍스처 키가 가리키는 실제 png 경로를 찾음
// 3) RP/texts/en_US.lang (필요시 ko_KR.lang도) 에서 "item.<identifier>.name=" 표시 이름을 찾음
// 4) 위 정보를 하나의 JS 모듈(export default {...})로 저장 -> 스크립트(@minecraft/server-ui)에서 바로 import

import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const [, , bpArg, rpArg, outPath] = process.argv;
if (!bpArg || !rpArg || !outPath) {
  console.error("사용법: node build_catalog.mjs <BP경로[,BP경로2,...]> <RP경로[,RP경로2,...]> <출력.js경로>");
  process.exit(1);
}

// 콘텐츠 팩이 여러 개로 나뉘어 있어도 콤마로 이어 붙이면 전부 스캔합니다.
// 예: node build_catalog.mjs "C:\...\PackA,C:\...\PackB" "C:\...\RP_A,C:\...\RP_B" item_catalog.js
const bpPaths = bpArg.split(",").map((p) => p.trim()).filter(Boolean);
const rpPaths = rpArg.split(",").map((p) => p.trim()).filter(Boolean);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (extname(full) === ".json") out.push(full);
  }
  return out;
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    console.warn(`[경고] JSON 파싱 실패: ${path} (${e.message})`);
    return null;
  }
}

function parseLangFile(path) {
  const map = {};
  try {
    const lines = readFileSync(path, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      map[key] = value;
    }
  } catch {
    console.warn(`[경고] lang 파일을 찾지 못함: ${path}`);
  }
  return map;
}

// 1) BP 아이템 정의 스캔 (여러 BP 폴더 모두)
const items = []; // { identifier, iconKey }

for (const bpPath of bpPaths) {
  let itemFiles;
  try {
    itemFiles = walk(join(bpPath, "items"));
  } catch {
    console.warn(`[경고] items 폴더를 찾지 못함, 건너뜀: ${bpPath}`);
    continue;
  }

  let foundInThisPack = 0;
  for (const file of itemFiles) {
    const data = readJson(file);
    const def = data?.["minecraft:item"];
    if (!def?.description?.identifier) continue;

    const identifier = def.description.identifier;
    const components = def.components ?? {};

    // 버전에 따라 minecraft:icon 이 문자열이거나 { texture: "..." } 형태일 수 있음
    let iconKey = null;
    const iconComp = components["minecraft:icon"];
    if (typeof iconComp === "string") iconKey = iconComp;
    else if (iconComp?.texture) iconKey = iconComp.texture;

    items.push({ identifier, iconKey: iconKey ?? identifier.split(":").pop() });
    foundInThisPack++;
  }
  console.log(`[정보] ${bpPath} 에서 아이템 ${foundInThisPack}개 발견`);
}

console.log(`[정보] 전체 아이템 ${items.length}개 발견 (BP ${bpPaths.length}개 스캔)`);

// 같은 identifier가 여러 팩에 중복 정의되어 있으면 마지막에 발견된 것으로 덮어씀
{
  const dedup = new Map();
  for (const item of items) dedup.set(item.identifier, item);
  items.length = 0;
  items.push(...dedup.values());
}

// 2) item_texture.json 에서 실제 png 경로 매핑 (여러 RP 폴더 모두 병합)
let textureData = {};
for (const rpPath of rpPaths) {
  const itemTexture = readJson(join(rpPath, "textures", "item_texture.json"));
  if (itemTexture?.texture_data) {
    textureData = { ...textureData, ...itemTexture.texture_data };
  } else {
    console.warn(`[경고] item_texture.json을 찾지 못함: ${rpPath}`);
  }
}

// 3) lang 파일 (여러 RP 폴더 모두, 영어를 먼저 깔고 한국어로 덮어씀)
let langMap = {};
for (const rpPath of rpPaths) {
  langMap = { ...langMap, ...parseLangFile(join(rpPath, "texts", "en_US.lang")) };
}
for (const rpPath of rpPaths) {
  langMap = { ...langMap, ...parseLangFile(join(rpPath, "texts", "ko_KR.lang")) };
}

// 4) 카탈로그 조립
const catalog = {};
let missingTexture = 0;
let missingName = 0;

for (const { identifier, iconKey } of items) {
  const texEntry = textureData[iconKey];
  const texturePath = Array.isArray(texEntry?.textures)
    ? texEntry.textures[0]
    : texEntry?.textures ?? texEntry ?? null;

  if (!texturePath) missingTexture++;

  // 네임스페이스 있는 형태(item.mypack:my_item.name)와 없는 형태(item.my_item.name) 둘 다 시도
  const shortId = identifier.split(":").pop();
  const displayName =
    langMap[`item.${identifier}.name`] ??
    langMap[`item.${shortId}.name`] ??
    null;

  if (!displayName) missingName++;

  catalog[identifier] = {
    icon: texturePath ?? "textures/items/missing_icon", // 폴백 아이콘, 필요시 경로 수정
    name: displayName ?? shortId,
  };
}

const header = `// 자동 생성됨: build_catalog.mjs
// 이 파일을 직접 수정하지 말고, 아이템을 추가/변경했으면 스크립트를 다시 실행하세요.
// 생성 시각: ${new Date().toISOString()}
`;

const body = `export const ITEM_CATALOG = ${JSON.stringify(catalog, null, 2)};\n`;

writeFileSync(outPath, header + body, "utf8");

console.log(`[완료] ${Object.keys(catalog).length}개 아이템 카탈로그 생성 -> ${outPath}`);
if (missingTexture) console.warn(`[경고] 텍스처를 못 찾은 아이템 ${missingTexture}개 (missing_icon으로 대체됨)`);
if (missingName) console.warn(`[경고] 표시 이름을 못 찾은 아이템 ${missingName}개 (identifier로 대체됨)`);
