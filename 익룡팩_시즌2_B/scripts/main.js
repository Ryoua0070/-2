import "./system/utils.js";
import "./system/shopTextMarquee.js";
import "./system/scriptEvent.js";
import "./system/scoreboardCleanup.js";
import "./system/onlineList.js";
import "./system/npcDialog.js";
import "./contents/floatingText.js";
import "./contents/damageIndicatorDebug.js";
import "./contents/mineOre.js";
import "./contents/mineTime.js";
import "./contents/personalBags.js";
import "./contents/trimSkins.js";
import "./system/debug.js";
import "./system/index.js"



//--콘텐츠
import "./contents/endopen.js";
import "./contents/demenssion.js";
import "./contents/wishgacha.js";
import "./contents/gachaShop.js";
import "./contents/exchange.js";
import "./contents/lily.js";
import "./contents/village.js";
import "./contents/quest.js"
import "./contents/ev.js"
import "./contents/shop.js"
import "./contents/item.js"
import "./contents/enhancedPotions.js";
import "./contents/elytraskin.js"




//--시스템
import "./contents/actionbarinfo.js";
import "./etc/etc.js";
import "./etc/shulker.js";
import "./contents/clover.js";
import "./system/namesystem.js"
import "./system/opening.js"
import "./system/system.js"
import "./system/currency.js"
import "./contents/artifact.js"
import "./system/trade.js"
// import "./system/testBot.js" // 정렉 방지: @minecraft/server-gametest 비활성화
//import "./system/login.js"



//--직업
import "./job/Miner.js";
import "./job/Farmer.js";
import "./job/Chef.js";
import "./job/Alchemist.js"
import "./job/Blacksmith.js";


//--reforge
import "./contents/combatSystem.js"
import "./contents/constants.js"
import "./system/utils.js"
import "./contents/statAggregator.js"
import "./contents/reforgeSystem.js"



import {
    world,
    system,
    CustomCommandStatus, 
    CommandPermissionLevel
} from "@minecraft/server";

import { ActionFormData } from "@minecraft/server-ui";




const CASINO_DIMENSION_ID = "custom:casino";
const CASINO_SPAWN = { x: 0.5, y: 100, z: 0.5 };

system.beforeEvents.startup.subscribe((event) => {
    event.customCommandRegistry.registerCommand(
        {
            name: "custom:casino", // 원하는 네임스페이스로 변경 가능
            description: "카지노 차원으로 이동합니다.",
            permissionLevel: CommandPermissionLevel.Any,
        },
        (origin) => {
            const player = origin.sourceEntity;
            if (!player) {
                return { status: CustomCommandStatus.Failure, message: "플레이어만 사용할 수 있습니다." };
            }

            system.run(() => {
                const dimension = world.getDimension(CASINO_DIMENSION_ID);
                player.teleport(CASINO_SPAWN, { dimension });
            });

            return { status: CustomCommandStatus.Success };
        }
    );

});






world.afterEvents.itemUse.subscribe((event) => {
    const { source: player, itemStack } = event;

    if (itemStack?.typeId !== "minecraft:a") return;


    const form = new ActionFormData()
        .title("daily_quest")

        // ==========================
        // 오른쪽 고정 버튼 0~3
        // ==========================

        .button("퀘스트 받기")
        .button("퀘스트 포기")
        .button("보상 받기")
        .button("닫기")

        // ==========================
        // 왼쪽 Factory 4~
        // ==========================

        .button("퀘스트 1")
        .button("퀘스트 2")
        .button("퀘스트 3")
        .button("퀘스트 4")
        .button("퀘스트 5");


    form.show(player)
        .then((response) => {

            if (response.canceled) return;


            switch (response.selection) {

                case 0:
                    console.warn("퀘스트 받기");
                    break;


                case 1:
                    console.warn("퀘스트 포기");
                    break;


                case 2:
                    console.warn("보상 받기");
                    break;


                case 3:
                    console.warn("닫기");
                    break;


                default:
                    // 4부터 퀘스트
                    const questIndex = response.selection - 4;

                    console.warn(
                        `퀘스트 ${questIndex + 1} 선택`
                    );

                    break;
            }

        })
        .catch((error) => {

            console.warn(
                `폼 표시 실패: ${error}`
            );

        });
});






