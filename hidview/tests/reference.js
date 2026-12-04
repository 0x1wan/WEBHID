import { append } from "./db.js";

const start = document.querySelector("#start"), end = document.querySelector("#end");
const status = document.querySelector("[role=status]");
let trial, timeout;
function finish() {
  clearTimeout(timeout);
  const session = trial;
  trial = null;
  start.disabled = false;
  end.disabled = true;
  return session;
}
function cancel() {
  if (!trial) return;
  finish();
  status.textContent = "실험 중단 · 기록을 폐기했습니다.";
}
start.onclick = () => {
  trial = { start: Date.now(), marks: [] };
  start.disabled = true;
  end.disabled = false;
  status.textContent = "실험 중 · 스페이스를 누르세요.";
  timeout = setTimeout(cancel, 90000);
};
window.addEventListener("blur", cancel);
window.addEventListener("keydown", event => {
  if (!trial || !event.isTrusted || event.code !== "Space") return;
  event.preventDefault();
  if (event.repeat || trial.marks.length >= 256) return;
  trial.marks.push(Date.now());
  status.textContent = `입력 ${trial.marks.length}회`;
});
end.onclick = async () => {
  const session = finish();
  session.end = Date.now();
  if (session.end - session.start < 10000 || session.end - session.start > 90000 || session.marks.length < 32) {
    status.textContent = "표본 부족 · 10~90초 동안 32회 이상 입력해야 합니다.";
    return;
  }
  try {
    await append({ ...session, origin:location.origin, method: "referenceSession", wallTime: session.end });
    status.textContent = "저장했습니다. 팝업을 열어 사이트별 상관 결과를 확인하세요.";
  } catch (error) {
    status.textContent = `저장 실패 · ${error.message}`;
  }
};
