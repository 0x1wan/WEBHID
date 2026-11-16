# E2 최소 실험 실행

## 무인 A→B→A 실행기 (초기 구현)

### 현재 상태 — 2026-11-16 Windows 실측 완료

Chrome·Opera·Whale·Edge·Brave의 최초 승인 프로필을 모두 준비했고, 5종×8조건의 40개 E 관측이 기존 기준과 모두 일치했습니다. 최초 5회 승인 뒤 본 실행에서는 추가 승인을 요청하지 않았습니다. 완료 시 보드는 S00입니다. 프로필·브라우저 빌드·OS가 유지되는 다음 회차는 `unattended.cmd run -ConfirmBoard`로 시작하며, 업데이트로 기준 프로필 검증이 실패하면 `prepare`를 다시 수행합니다.

첫 회차 `20261116T054753Z-3452b6c6`는 Playwright 기본 설정에 따라 Chrome·Opera·Edge·Brave에 `--no-sandbox`가 있었고 Whale에는 없었습니다. 현재 코드는 `chromium_sandbox=True`를 명시합니다. 샌드박스 비활성 플래그가 없는 실제 5종 명령행을 저장하고 동일 빌드·기준 프로필의 새 복사본으로 대조한 최종 회차 `20261116T060005Z-58809f86`도 40개 모두 기준 일치였습니다. 두 CSV는 동일한 SHA-256이며 A_before/B/A_after 관측 차이는 없습니다. 이는 현재 Windows·보드·승인 프로필·자동화 조건에 대한 비교이며 모든 일반 브라우저 실행 환경까지 검증했다는 뜻은 아닙니다. [Playwright의 샌드박스 옵션](https://playwright.dev/python/docs/api/class-browsertype#browser-type-launch-persistent-context-option-chromium-sandbox)을 참고하세요.

중간 대조 회차 `20261116T055550Z-275489bf`는 S02에서 S00 복귀 중 DFU 단계의 `NotImplementedError`로 중단됐으며 완료로 집계하지 않았습니다. 동일 ROM Serial `316A39433033`을 확인한 뒤 S00 쓰기·전체 읽기·실행ID 검증으로 복구했습니다. DFU 조회에만 제한 시간 내 USBError/NotImplementedError 재시도를 추가했고, 장치 수·ROM Serial 검증은 유지합니다. 플래시 쓰기는 자동 재시도하지 않습니다. 최종 회차에서도 같은 조회 오류가 한 번 기록됐고 재조회로 정상 완료했습니다. 오류 발생 시 traceback도 보존하도록 보완했으며 관련 회귀 검증을 포함한 Python 14개 테스트가 통과했습니다.

각 완료 회차는 40개 유일 결과, 120개 관측·360개 샘플, 95회 브라우저 INFO 검증, 15회 펌웨어 전체 읽기 검증을 확인했습니다. 로그 순번은 연속이고 CSV·요약·원본 결과가 일치합니다. 비교·감사 파일은 `local-results/unattended/windows-sandbox-comparison.json`, 최종 결과는 `local-results/unattended/runs/20261116T060005Z-58809f86/summary.csv`입니다. 여러 브라우저는 물리 전환을 공유하므로 독립 하드웨어 반복으로 세지 않습니다. 물리 재연결·Feature D는 제외하며 권한 기록 삭제를 단정하지 않습니다.

### 최초 설치 당시 기록 — 2026-11-13

Chrome 157.0.8103.51, Opera 140.0.6074.18, Whale 5.41.429.5, Edge 157.0.4341.46, Brave 1.99.56 설치를 확인했습니다. 새로 설치한 3종은 공식 설치 파일의 SHA-256과 유효한 게시자 서명을 확인했습니다. 5종 모두 실제 브라우저 실행·WebHID/WebUSB API·승인 없는 목록 조회 3회·종료를 통과했습니다. 이는 권한 유지 실측이 아닌 API 사전 점검입니다. 키보드는 네이티브 INFO/PING으로 `E2_S00:v2`를 확인했고 펌웨어 쓰기는 하지 않았습니다. Python 12개와 Node 22개 회귀 검증도 통과했습니다.

기준 승인 프로필은 아직 없습니다. 다음 실험 시간에 아래 두 명령을 순서대로 실행하면 됩니다. 첫 명령에서 5개 브라우저에 최초 S00 승인을 한 번씩 수행합니다. 두 번째 명령은 5종×8조건을 수행하며 중간 승인을 요청하지 않도록 구현되어 있습니다. 실제 무인 전체 회차 검증은 다음 실험에서 진행합니다.

```powershell
.\unattended.cmd prepare -ConfirmBoard
.\unattended.cmd run -ConfirmBoard
```

설치 경로는 이 PC의 `local-results/unattended/browser-paths.json`에 OS별로 저장했습니다. 일반 터미널과 Codex의 LOCALAPPDATA 차이에도 동일 경로를 사용합니다. 재설치·이동 시 해당 OS 항목을 지우고 `unattended.cmd doctor -SavePaths`로 다시 탐색하거나 config의 `executables`에 명시합니다. config의 명시 경로가 우선합니다. 이 로컬 파일과 프로필은 다른 OS로 복사하지 않습니다. Whale은 독립 프로필을 일반 실행한 뒤 루프백 CDP로 연결하며 권한 정책을 변경하지 않습니다.

사전 점검 원본: `local-results/unattended/probes/5709ddcc7d2749158843848839280843/probe.json`. 하드웨어 읽기 전용 확인: `local-results/unattended/setup-doctor.json`. 오늘은 여기서 멈췄으며 `prepare`/`run`은 실행하지 않았습니다.

### 새 환경 설치 및 실행

이 모드는 기존 웹 실험실과 독립입니다. 키보드 한 대의 전환은 HIDAPI/PyUSB 제어기가 담당하고, 실제 Chrome·Opera·Whale·Edge·Brave 실행 파일을 각각 독립 프로필로 실행합니다. 브라우저의 WebUSB 권한은 필요하지 않습니다. E(getDevices 노출 여부)를 관측하고 E=1이면 INFO로 현재 실행ID를 검증한 뒤 즉시 닫습니다. 5개 브라우저의 목록 조회는 함께 수집하며 실제 HID open은 순서대로 처리합니다. Feature D·물리 재연결·S05 페이지 새로고침은 이 권한 전용 모드의 측정 범위에서 제외합니다. 기존 웹 모드의 전체 E/O/I/D 회차와 같은 측정 범위라고 쓰지 않습니다.

Windows 최초 준비(이 문서의 명령은 E2 폴더에서 실행):

```powershell
.\setup-unattended.cmd
.\unattended.cmd doctor -Hardware
.\unattended.cmd probe -Browsers chrome,edge
.\unattended.cmd prepare -Browsers chrome,edge -ConfirmBoard
```

`prepare`는 정확한 보드가 **C2 Pro V2 ANSI Non-Light**임을 확인한 뒤 실행합니다. S00을 쓰고 전체 읽기·실행ID 검증을 한 다음 새 Chrome·Edge 창을 차례로 엽니다. 각 창에서 ‘기준 S00 키보드 승인’ 버튼으로 처음 한 번만 승인합니다. 브라우저가 닫힌 뒤에만 기준 프로필을 저장합니다. 제품별 최초 승인은 서로 독립입니다. 선택창을 자동 우회하거나 기업 정책·가짜 장치·permissions override를 사용하지 않습니다.

그다음 무인 본 실행:

```powershell
.\unattended.cmd run -Browsers chrome,edge -ConfirmBoard
```

이 명령은 조건마다 기준 프로필의 새 복사본으로 시작하고, A=S00 승인 확인 → B=대상 쓰기·읽기 검증·실행ID 확인 → 재승인 없는 브라우저 관측 → A=S00 복귀 → 재승인 없는 복원 관측을 수행합니다. 중간에 권한 창을 열지 않습니다. 기준 승인이 복원되지 않았거나 장치 확인·읽기 검증이 실패하면 유효 결과로 꾸미지 않고 오류를 남깁니다. 유효한 표준 이탈은 `anomalies/`에 보존하고 나머지 조건을 계속 진행합니다. 실행 중에는 다른 앱에서 이 보드에 BOOT/플래시를 하지 않습니다. 기존 웹 실험실의 실행 버튼도 함께 누르지 않습니다.

기본값은 5종 전체입니다. 설치 후 `automation/config.json`의 `executables`에 필요하면 경로를 지정하고 아래 명령으로 전체 축을 준비·실행합니다. 미설치 브라우저를 자동으로 빼거나 Chromium 인스턴스 여러 개를 다른 제품으로 간주하지 않습니다.

```powershell
.\unattended.cmd prepare -ConfirmBoard
.\unattended.cmd run -ConfirmBoard
```

`doctor`는 설치 경로·의존성·기준 프로필 상태를, `doctor -Hardware`는 읽기 전용 네이티브 식별까지 확인합니다. `probe`는 승인 없는 새 프로필에서 API를 확인하는 사전 점검이며 권한 유지 측정 결과가 아닙니다. 선택한 제품별 결과와 실행 오류는 점검 도중에도 저장하고, 실패한 점검은 비정상 종료 코드로 알립니다. `native-cycle -Case S00 -ConfirmBoard`는 실제 쓰기를 하는 유지보수 명령이므로 읽기 전용 점검과 구분합니다.

결과는 `local-results/unattended/runs/<회차>/summary.json`, `summary.csv`, `events.jsonl`, `anomalies/`에 저장합니다. JSON에는 OS·브라우저 전체 버전·실행 파일 해시·명시한 실행 인수·기준 프로필 출처·관측 샘플·펌웨어 검증 증거를 남깁니다. 전체 명령행 조회가 브라우저에서 허용되지 않으면 그 사실도 기록합니다. CSV의 A_before/B/A_after는 권한 노출이며 미지원·불안정·INFO 검증 실패는 E=0이 아닌 error입니다. B=0 뒤 A=1이면 ‘변경 장치에 미적용, 기준 접근 복원’으로 해석하고 저장된 승인 기록이 삭제됐다고 단정하지 않습니다.

기준 프로필은 OS·OS 빌드·브라우저 실행 파일 해시·origin·DFU ROM Serial에 묶입니다. 브라우저/OS 업데이트 후에는 다시 준비합니다. 프로필을 다른 OS/브라우저로 옮기지 않습니다. 기준 프로필은 본 실행에서 직접 열지 않으며 조건마다 복사본을 사용합니다. 실행은 마지막에 S00으로 돌아옵니다. 오류로 중단됐을 때는 장치 상태가 미확정일 수 있으며 원본 증거를 보고 복구합니다. 실행기는 자동 재개하지 않습니다.

macOS/Linux에서는 `sh setup-unattended.sh` 후 `.venv/bin/python -m automation doctor`를 사용합니다. 실제 명령은 `python -m automation prepare` 또는 `run` 뒤 `--confirm-board keychron/c2_pro_v2/ansi/non_light`를 붙입니다. 제품 경로는 자동 탐색하고 없으면 config에 지정합니다. Linux 접근 규칙 예시는 `automation/70-e2-lab.rules`이며 최초 환경 준비 때 검토해 설치합니다. Windows DFU에는 WinUSB가 필요합니다. 현재 하드웨어 실기 검증은 Windows에 한정되며 다른 OS에서 동일하게 검증됐다고 간주하지 않습니다.

컨트롤러는 프로젝트 공통 장치 잠금 파일을 사용합니다. 쓰기 중 취소되면 네이티브 작업 종료를 기다린 뒤 잠금을 해제합니다. 프로세스가 강제 종료돼 잠금이 남으면 자동 시간 만료로 다음 쓰기를 시작하지 않습니다. 남은 프로세스·장치 상태를 확인한 뒤 복구해야 합니다. 최초 구현에는 여러 키보드·원격 OS 간 분산 실행·자동 브라우저 설치·승인 UI 자동 클릭이 포함되지 않습니다.

이하 내용은 기존 웹 실험실 모드의 기록과 복구 절차입니다.

v9 변경: 이미 승인된 DFU의 지연 재인식을 최대 10초 기다려 자동 연결하며 `dfu.permission.reused`를 기록합니다. 선택창 취소 없이도 자동 진행할 수 있는 구간입니다. S05 계획 새로고침 전에는 로그를 저장하고 안내를 표시한 뒤 입력 잠금을 유지합니다. 새로고침 전후 같은 셀을 이어가며 완료 중복을 차단합니다. 조건 선택은 고급 도구로 이동했고 기본 화면의 승인 버튼은 필요할 때만 표시합니다. 브라우저별 셀 병행 설계와 이번 실측 감사 내역은 [OS-MATRIX.md](OS-MATRIX.md)에 있습니다.

## 이 PC의 DFU 드라이버 준비

2026-11-11 실기 로그에서 웹 BOOT 명령의 ACK와 약 0.77초 뒤 HID 연결 해제를 확인했습니다. 같은 시점의 Windows PnP 조회에서 `USB\\VID_0483&PID_DF11\\316A39433033`은 STM32 BOOTLOADER로 열거되지만 ConfigManagerErrorCode=28, Service/InfName/DriverProviderName이 모두 비어 있었습니다. 이는 DFU 진입 명령 미전송과 구별되는 드라이버 미설치 상태입니다. 이 환경에서 DFU 쓰기·읽기 검증은 아직 완료되지 않았습니다.

공식 Zadig 2.9를 `local-results/driver-tools/zadig-2.9.exe`에 다운로드했으며 Authenticode 서명 Valid / Akeo Consulting을 확인했습니다. 실행 후 설치 대상은 **STM32 BOOTLOADER, USB ID 0483:DF11, 드라이버 WinUSB**로 확인하고 설치합니다. 런타임 키보드 3434:052C는 설치 대상이 아닙니다. 현재 DFU 승인 대기 중이라면 설치 후 페이지를 새로고침하지 않고 같은 DFU 승인 버튼으로 이어갑니다. 최초 1회 환경 설정이며 브라우저 프로필을 바꿀 때마다 반복하지 않습니다.

설치 후 Windows PnP에서 오류 코드 0과 WinUSB 서비스를 확인한 뒤 브라우저 DFU 연결 및 실제 읽기 검증을 별도로 확인합니다. 원본의 `boot` 액션(opcode 3, payload BOOT), `exchange`, `dfuse.mjs`, `core.mjs`, `transport.mjs` 및 DFU 필터 0483:DF11은 유지했습니다. 자동 진행 래퍼의 최초 HID 승인 누락과 비제어 HID 개수 오판은 v7/v8에서 수정한 별도 문제입니다.

## 한 셀 전체 자동 실행 (v5 · 재연결 제외)

v7부터 최초 준비는 **현재 HID 승인 → 실제 실행ID·통신 확인 → 웹 BOOT 명령 → DFU 승인 → 쓰기·읽기 검증** 순서입니다. HID 승인이 없다는 이유로 물리 DFU를 기본 요구하지 않습니다. 최초 승인 후 현재 실행ID가 S00이면 그 승인을 기준으로 사용하여 같은 HID 승인 창을 두 번 띄우지 않습니다. 이미 DFU 상태인 경우에만 ‘최초 준비 복구’ 버튼을 사용합니다.

v8에서는 WebHID 전체 객체 수를 키보드 수로 간주하지 않고 실험용 제어 Usage에 맞는 Raw HID만 세어 중복 연결을 판정합니다. 하나의 키보드가 여러 HID 객체를 노출하거나 다른 비제어 HID가 승인돼 있어도 BOOT를 차단하지 않습니다. S00 준비 단계에서만 중단된 회차는 같은 전용 프로필에서 다시 시작할 수 있으며, 변경 식별자의 승인이 생성될 수 있는 다른 조건까지 진행한 경우에는 새 전용 프로필을 사용합니다.

현재 Windows × Chrome 회차는 구조 최적화와 원본 결과 재현 확인을 위한 기준 셀입니다. 조건별 승인 전 관측을 `results/RESULTS.md`와 비교하고 `comparison.matches` 및 `referenceComparison`에 차이를 남깁니다. S00/S08은 E/O/I 유지, S15는 유지와 추가 Feature D 성공, S01~S05는 E=0이 기존 관측입니다. 다른 셀 확장은 이 회차의 실측·차이 검토 후 진행합니다. 구현 테스트 통과는 실제 키보드 재현 결과를 대신하지 않습니다. 요약 CSV의 `referenceMatches`에서도 조건별 일치를 확인할 수 있습니다.

`start-lab.cmd`로 서버 실행 → `open-browser.ps1 -Browser Chrome`으로 새 전용 프로필 실행 → 보드·새 프로필 확인 → **이 셀 전체 시작 · 8조건**을 누릅니다. 한 셀은 현재 OS × 현재 브라우저이며 OS/브라우저를 바꾸지 않습니다. 진행 버튼은 기준 HID 승인, 대상 HID 진단 승인, 필요할 때의 DFU 승인에만 사용합니다. 나머지 조건 선택·S00 복귀·쓰기/읽기 검증·측정은 자동입니다. 물리 재연결 실험은 다른 담당자가 수행하므로 이 실행의 UI·완료 조건·결과 요약에서 제외합니다.

현재 펌웨어가 어떤 Snn인지 몰라도 시작할 수 있습니다. 조회되는 HID의 실행ID를 먼저 확인하고, 필요하면 S00부터 준비합니다. 새 프로필에서 HID가 보이지 않으면 물리 DFU 진입 후 DFU 승인으로 S00을 설치합니다. S05는 연결 유지 3회·실제 페이지 새로고침을 자동 수행합니다. S04/S05의 케이블 분리·재연결은 요청하지 않습니다. 시작 확인란이 빠지면 아직 장치 작업을 시작하지 않고, 체크 후 그대로 시작할 수 있습니다.

완료 시 `local-results/<runId>/cell-summary.json` 및 `cell-summary.csv`가 자동 생성됩니다. JSON에는 OS/브라우저 환경, 펌웨어 해시, 조건 8개, 연결 유지·새로고침 검증과 재연결 실험 제외 사유를 보존합니다. CSV는 승인 전 결과 8행입니다. 상세 새로고침·통신 반복 증거는 원본 `events.jsonl`과 `measurements.csv`에 있습니다. 결과가 기존 예상과 다른 경우에도 관측값을 기록하며, E=0은 진단 전까지 런타임 인식 실패와 구별할 수 없습니다.

계획된 S05 새로고침만 체크포인트로 이어갑니다. 임의 새로고침·오류·사용자 중단은 불완전 회차로 남고 자동 쓰기를 재개하지 않습니다. 디스크 저장 실패도 완료로 표시하지 않습니다. 새 프로필에서 다시 시작하세요. 셀 중단은 승인 대기 등 전환 사이에 사용할 수 있고 쓰기 도중에는 비활성입니다. 마지막 펌웨어는 S15로 유지하며 추가 복귀는 자동 수행하지 않습니다.

이하 절차는 개별 조건 실행·수동 복구 참고입니다.

v6부터 HID/DFU 선택창을 취소하거나 장치를 선택하지 않으면 셀을 중단하지 않고 같은 승인 단계에서 기다립니다. DFU 선택창에는 런타임 키보드가 아니라 STM32 ROM 부트로더(0483:DF11)가 나타나야 합니다. 키보드를 물리 DFU로 진입시킨 뒤 같은 승인 버튼으로 재시도하세요. 장치 open·드라이버·쓰기 오류는 선택창 취소와 구분하여 중단합니다.

이 컴퓨터에는 Chrome·Edge와 Codex 동봉 Python 3.12가 확인되었습니다. 2026-11-11 Windows 열거에서 VID 3434 / PID 052c / Serial E2-LAB-0001 장치 상태 OK를 확인했습니다. 이 정보만으로 S00이라고 단정하지 않습니다. HID 실행ID와 DFU 쓰기·읽기 검증은 브라우저에서 따로 확인해야 합니다. 빌드 도구 설치와 재컴파일은 필요 없습니다.

1. `start-lab.cmd`를 실행하고 서버 창을 유지합니다. Python이 PATH에 없어도 이 컴퓨터의 동봉 런타임을 찾습니다.
2. PowerShell에서 `./open-browser.ps1 -Browser Chrome`을 실행합니다. Edge 회차는 `-Browser Edge`입니다. 실행마다 새 전용 프로필이 생성됩니다. 프로필은 `local-results/profiles`에 보존됩니다.
3. **Keychron C2 Pro V2 ANSI Non-Light / STM32F401만** 연결합니다. 다른 모델에는 쓰지 않습니다. 순정 펌웨어는 최초 물리 DFU 진입이 필요합니다. Windows DFU 장치가 승인 창에 안 뜨거나 open/claim이 실패하면 드라이버부터 확인합니다. 스크립트는 드라이버를 변경하지 않습니다.
4. 상단에서 보드·새 프로필 확인 → 조건 선택 → 시작합니다. 안내되는 HID/DFU 승인만 직접 수행합니다. 준비 완료된 펌웨어를 자동 선택하고 SHA-256 확인, DFU 쓰기·전체 읽기 비교, 승인 전 측정을 이어서 실행합니다. DFU 승인이 재사용 가능하면 선택창도 생략합니다.
5. E=0이면 대상 HID를 승인하여 실행ID·descriptor·PING을 진단합니다. 이 진단이 성공해야 해당 조건이 완료됩니다. 승인 후 진단은 승인 전 관측과 다른 로그입니다.
6. 필요하면 연결 유지 3회와 새로고침을 추가 관측합니다. 셀 전체 실행에서는 S05에서 자동 수행합니다. 재연결 실험은 실행하지 않습니다.

조건별 S00 복귀와 새 기준 승인은 인과 비교를 위해 남깁니다. 시작 조건에서 S00 복귀가 끝났지만 아직 HID 승인이 없다면 기준 HID 승인 단계에서 계속합니다. UI 새로고침은 쓰기를 재개하지 않습니다. 중단 중인 조건은 불완전 로그로 남으며 새 프로필로 재시작합니다. 같은 프로필에서 S01/S02/S03 반복 전환은 이전 대상 승인이 결과를 오염시킬 수 있어 차단합니다. 새 회차 버튼은 프로필의 승인을 지우지 않습니다.

## 기본 펌웨어 8개

|조건|목적|기존 Windows Chrome 관측에 따른 비교 예상|
|---|---|---|
|S00|같은 바이너리 재쓰기 대조|승인 유지|
|S01|Serial만 변경|미노출|
|S02|PID만 변경|미노출|
|S03|VID만 변경|미노출|
|S04|Serial descriptor 없음|미노출; 신규 승인은 연결에 종속|
|S05|Serial 빈 문자열|미노출; 신규 승인은 연결에 종속|
|S08|3-tuple 동일, 제품명 변경|기존 승인 유지|
|S15|3-tuple 동일, 기존 TLC에 Feature 추가|기존 승인 및 추가 Feature 접근|

이는 새 OS의 결과를 미리 확정한 표가 아닙니다. 실제 측정값은 자동 로그에 따로 남습니다. S00은 기준 준비와 별개로 동일 바이너리 재쓰기 전환을 한 번 수행합니다. 새 환경 최소 회차는 8개 조건, S04/S05 추가 관측으로 구성합니다. NS-C 동일 무Serial DFU 왕복, S06 TLC·S07 인터페이스 확장, Serial 대소문자/공백 등은 기본 회차에서 제외했습니다. 주장의 범위를 해당 미측정 조건까지 확장하지 않습니다.

기존 24개 중 기본 8개만 `bins/`에 두고 16개는 `archive/bins/`로 옮겼습니다. 원본 결과·소스·라이선스·전체 manifest는 보존합니다. 추가 조건은 고급 도구에서 보관 파일을 직접 선택할 수 있습니다. 원본 전체 재현 절차는 `SETUP.md`와 `results/HANDOVER.txt`를 참조합니다.

## 로그

`local-results/<runId>/events.jsonl`: OS 빌드, 브라우저 전체 버전(지원 시), origin, 펌웨어 해시, 기준·전환·진단 및 오류를 순서대로 기록합니다. 과거 원본 로그는 보존하고, 새 회차에는 재연결 제외 범위를 명시합니다.

`local-results/<runId>/measurements.csv`: 측정마다 한 행. E=0의 O/I는 공란(미검사)입니다. 승인 전 측정은 `runner-target-pre-reauthorization`, 승인 후 진단은 `runner-post-grant-diagnostic`으로 구분됩니다. `runner.condition.complete`가 있어야 유효한 완료 조건이며, 중간 측정행만으로 통과 판정하지 않습니다. 자동·수동 반복 측정을 독립 펌웨어 전환 반복 수로 세지 않습니다.

브라우저 IndexedDB에도 원본을 보존합니다. 디스크 저장 실패 시 화면에 표시되므로 고급 도구의 JSON 로그 저장으로 백업합니다. 서버 종료·페이지 강제 종료 직전의 미전송 로그는 파일에 없을 수 있습니다. 원본 과거 결과는 덮어쓰지 않습니다. 주소는 항상 `http://localhost:8765/`입니다. 127.0.0.1 주소로 바꾸면 다른 origin의 승인 실험이 됩니다.

제품명이 빈 S09는 기본에서 제외했지만, **기존 3-tuple 승인 조회**와 **새 영속 승인 생성 자격**은 다른 질문입니다. 기존 핸드오버는 새 영속 승인에 비어 있지 않은 Serial·제품명이 모두 필요하다고 설명합니다. 따라서 '권한은 무조건 3-tuple만으로 정해진다'고 일반화하지 않습니다. 새 브라우저 버전의 구현과 실측을 구분합니다.
