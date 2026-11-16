# E2

**2026-11-16 Windows 실측 완료:** 최초 5종 승인 후 무인 5브라우저×8조건 40개가 E 관측 기준과 모두 일치했습니다. 자동 실행 기본 `--no-sandbox` 경고를 확인해 `chromium_sandbox=True`로 바꾸고 같은 기준 프로필의 새 복사본으로 40개를 대조했으며 차이는 없었습니다. 대조 도중 중단된 회차는 별도 보존했고 S00 복구 후 전체를 재실행했습니다. 최종 완료 회차는 `local-results/unattended/runs/20261116T060005Z-58809f86/`, 비교·감사는 `local-results/unattended/windows-sandbox-comparison.json`입니다. 물리 재연결과 Feature D는 이번 측정 범위에 포함하지 않습니다.

**2026-11-13 설치·사전 점검 완료:** 이 PC의 Chrome·Opera·Whale·Edge·Brave 5종에서 새 프로필 실행, WebHID/WebUSB API, 승인 없는 `getDevices()` 3회 관측을 확인했습니다. 키보드는 읽기 전용 INFO/PING으로 S00을 확인했습니다. 본 실험과 기준 승인은 진행하지 않았습니다. 다음 작업은 `unattended.cmd prepare -ConfirmBoard`에서 제품별 최초 1회 승인 후 `unattended.cmd run -ConfirmBoard`입니다. 상세 상태는 [MINIMAL.md](MINIMAL.md)를 참고하세요.

**무인 실행 초기 구현:** `automation/`의 외부 HID/DFU 제어기와 브라우저별 권한 관측기로 A→B→A를 수행합니다. 최초 S00 승인 프로필을 준비한 뒤 본 실행에서는 HID/WebUSB 승인을 요청하지 않습니다. Windows는 `setup-unattended.cmd` → `unattended.cmd doctor` → `unattended.cmd prepare -ConfirmBoard` → `unattended.cmd run -ConfirmBoard` 순서입니다. 브라우저 5종 모두가 기본 대상이며 미설치 제품은 명시적으로 오류 처리합니다. Chrome·Edge만 선택하려면 `-Browsers chrome,edge`를 사용합니다. 자세한 실행법과 검증 범위는 [MINIMAL.md](MINIMAL.md)의 무인 실행 항목에 있습니다.

새 환경에서는 [최소 실험 실행](MINIMAL.md)부터 시작합니다. 기본 펌웨어는 8개이며 승인 외의 파일 선택·쓰기 검증·측정·로컬 로그 저장을 자동으로 진행합니다. [OS 확장 계획](OS-MATRIX.md)을 함께 확인하세요. 기존 전체 절차의 추가 펌웨어는 `archive/bins/`에 있습니다.

USB 식별자와 HID descriptor를 바꿨을 때 브라우저 승인이 유지되는지 확인하는 실험입니다.

Keychron C2 Pro V2 Non-Light를 사용해 19개 변경 조건과 Serial 없는 장치의 5개 연결 조건을 관찰했습니다. Windows Chrome에서 확인한 결과이며, 다른 환경은 별도 검증이 필요합니다.

[실행 방법](SETUP.md) · [결과 표](results/RESULTS.md) · [실험 절차와 인계](results/HANDOVER.txt)
