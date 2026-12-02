import { world, system } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";

const HAS_LOGGED_IN_KEY = "login:hasLoggedInBefore";

function openLoginScreen(player) {
  const hasLoggedInBefore = player.getDynamicProperty(HAS_LOGGED_IN_KEY) === true;

  if (!hasLoggedInBefore) {
    player.sendMessage("§7[login] 첫 접속 감지 - login_intro 화면을 엽니다.");
    showIntroForm(player);
  } else {
    player.sendMessage("§7[login] 기존 접속자 - login_main(씬3) 화면을 바로 엽니다.");
    showMainForm(player);
  }
}

// 1단계: 씬 연출 전용, 버튼 눌러야만 다음으로 넘어감
function showIntroForm(player) {
  const form = new ActionFormData()
    .title("login_intro")
    .button("이름 입력하기"); // JSON UI의 confirm_button과 매칭되는 실제 버튼 슬롯

  form.show(player).then((response) => {
    if (response.canceled) {
      player.sendMessage(`§c[login] 취소됨 - ${response.cancelationReason}`);
      return;
    }
    // 버튼(selection 0)이 눌리면 진짜 이름 입력 모달을 연다
    showNameInputForm(player);
  });
}

// 이름 값을 실제로 받는 단계 (기본 스킨)
function showNameInputForm(player) {
  const form = new ModalFormData()
    .title("이름을 입력해 주세요")
    .textField("닉네임", "닉네임", { defaultValue: "" });

  form.show(player).then((response) => {
    if (response.canceled) return;

    const enteredName = response.formValues?.[0];
    player.sendMessage(`§a[login] 이름 입력 완료: ${enteredName}`);
    player.setDynamicProperty(HAS_LOGGED_IN_KEY, true);
    player.sendMessage("§a[login] hasLoggedInBefore = true 로 저장 완료");

    // 필요하면 여기서 login_main(씬3) 화면 이어서 표시
    showMainForm(player);
  });
}

function showMainForm(player) {
  const form = new ActionFormData()
    .title("login_main")
    .button("게임 시작");

  form.show(player).then((response) => {
    if (response.canceled) return;
    player.sendMessage("§a[login] login_main(게임 시작) 화면 확인 완료");
  });
}

world.afterEvents.playerSpawn.subscribe((event) => {
  const { player, initialSpawn } = event;
  if (!initialSpawn) return;
  system.run(() => openLoginScreen(player));
});

world.afterEvents.itemUse.subscribe((event) => {
  const { source: player, itemStack } = event;
  if (itemStack?.typeId !== "minecraft:copper_ingot") return;
  player.sendMessage("§7[login] 구리 주괴 사용 - 로그인 화면 수동 테스트 오픈");
  openLoginScreen(player);
});