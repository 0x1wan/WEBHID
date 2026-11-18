# MonsGeek M2 V5 US

VID·PID·Serial을 바꾼 뒤 기존 WebHID 승인이 적용되는지 측정합니다. 키보드 한 대로 5개 브라우저의 8조건을 한 번씩 관측하고 S00으로 돌아옵니다.

기준 식별자는 `342d:e4d3:E2-M2V5-A`입니다. 제조사 VIA 소스에는 Serial이 없어 실험 기준본에 고정 Serial을 넣었습니다. 최초 설치는 수동 DFU, 이후 전환은 native HID와 WB32 플래셔가 담당합니다.

Windows의 `E2/P`에서 실행합니다. WinUSB 드라이버와 [WB32 플래셔](https://github.com/WestberryTech/wb32-dfu-updater)가 필요합니다. 다른 PC에서는 `WB32_UPDATER` 환경변수에 플래셔 exe 경로를 지정하고, 같은 폴더에 `libusb-1.0.dll`을 둡니다. 승인 프로필·결과는 Keychron과 분리합니다.

```powershell
.venv\Scripts\python.exe devices\monsgeek-m2-v5-us\lab.py prepare --confirm-board monsgeek/m2_v5/m2_v5_us
.venv\Scripts\python.exe devices\monsgeek-m2-v5-us\lab.py run --confirm-board monsgeek/m2_v5/m2_v5_us
```

최초 준비에서 브라우저별 한 번씩 승인합니다. 본 실행은 추가 승인 없이 A→B→A를 관측합니다. 현재 M2 실행기는 Windows 전용입니다.

## Windows 결과 · 2026-11-17

O: 기존 승인으로 조회됨, X: 조회되지 않음.

| 조건 | Chrome | Opera | Whale | Edge | Brave |
|---|---|---|---|---|---|
| S00 동일 바이너리 | O | O | O | O | O |
| S01 Serial 변경 | X | X | X | X | X |
| S02 PID 변경 | X | X | X | X | X |
| S03 VID 변경 | X | X | X | X | X |
| S04 Serial 없음 | X | X | X | X | X |
| S05 빈 Serial | X | X | X | X | X |
| S08 제품명 변경 | O | O | O | O | O |
| S15 Feature Report 추가 | O | O | O | O | O |

S00 복귀 후에는 모두 O였습니다. 초기 Keychron Windows 결과와 같습니다. 중단 전 완료한 2조건과 재개한 6조건을 합쳤으며, 각 조건의 측정은 한 번씩입니다.

## Linux VM 결과 · 2026-11-18

5개 브라우저의 최초 승인은 저장했으나, 첫 조건의 펌웨어 전환 후 VM 재개가 지연되어 측정을 중단했습니다. 확정된 권한 결과는 없습니다. `측정 불가`는 권한 X를 뜻하지 않습니다.

| 조건 | Chrome | Opera | Whale | Edge | Brave |
|---|---|---|---|---|---|
| S00 동일 바이너리 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 |
| S01 Serial 변경 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 |
| S02 PID 변경 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 |
| S03 VID 변경 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 |
| S04 Serial 없음 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 |
| S05 빈 Serial | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 |
| S08 제품명 변경 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 |
| S15 Feature Report 추가 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 | 측정 불가 |

Ubuntu 24.04 / VMware Workstation 26에서 시도했습니다. 펌웨어 전환 때 VM 메모리를 저장하고 이어서 실행하는 방식입니다. S04·S05는 USB 전환 검증 실패로 먼저 제외했고, 나머지 6조건도 완료하지 못했습니다.

재빌드: `python3 build_matrix.py --qmk-root /path/to/monsgeek-qmk`. 명령 처리 검사는 `python3 check_control.py`로 수행합니다. 소스 커밋과 해시는 `source.json`, `build.json`, `variants.json`에 있습니다.

실험용 바이너리 8개만 포함합니다. 재빌드 시 제조사 비교본도 생성합니다. 실제 기기의 원본 백업은 로컬에 보관하며, Keychron용 STM32 플래셔는 이 기기에 사용하지 않습니다.

[제조사 소스](https://github.com/MonsGeek/qmk_firmware/tree/wireless/keyboards/monsgeek/m2_v5/m2_v5_us). 추가 코드와 파생 펌웨어는 GPL-2.0-or-later이며 제조사·라이브러리 고지를 유지합니다. [GPLv2](../../../D/licenses/license_GPLv2.md), [GPLv3](../../../D/licenses/license_GPLv3.md), [BSD](../../../D/licenses/license_Modified_BSD.md).
