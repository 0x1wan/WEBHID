# E2 P

VID·PID·Serial을 바꾼 뒤 기존 WebHID 승인이 적용되는지 확인합니다. 키보드 한 대로 5개 브라우저를 측정하고 S00으로 돌아옵니다.

Keychron C2 Pro V2 ANSI Non-Light와 Python 3.12 이상이 필요합니다. 최초 준비에서 브라우저별로 한 번씩 승인하며, 본 실행은 8조건을 한 번만 측정합니다.

Windows:
```powershell
.\lab.cmd setup
.\lab.cmd prepare -ConfirmBoard
.\lab.cmd run -ConfirmBoard
```

Linux:
```sh
sh lab.sh setup
.venv/bin/python -m automation prepare --confirm-board keychron/c2_pro_v2/ansi/non_light
.venv/bin/python -m automation run --confirm-board keychron/c2_pro_v2/ansi/non_light
```

가상머신 준비는 [vm](vm/)을 참고합니다.

MonsGeek M2 V5 US의 별도 기준 펌웨어와 준비 상태는 [기기 폴더](devices/monsgeek-m2-v5-us/)에 있습니다.

## Windows 결과

변경 후 기존 권한 적용 여부입니다. O: 적용, X: 미적용.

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

## Linux VM 결과 (Ubuntu 24.04 · VirtualBox)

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
