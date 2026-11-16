# E2 실행과 재현

현재 기본 실행은 [MINIMAL.md](MINIMAL.md)의 자동 절차입니다. 아래는 원본 전체 재현 절차이며, 기본 8개를 제외한 펌웨어는 `archive/bins/`에서 선택합니다. Python이 PATH에 없는 이 Windows PC에서는 `start-lab.cmd`가 동봉 런타임을 찾습니다.

## 바로 실행

장치는 **Keychron C2 Pro V2 ANSI Non-Light / STM32F401** 전용입니다. 다른 보드에 이 바이너리를 쓰지 않습니다.

1. Python 3.12 이상과 WebHID·WebUSB를 지원하는 데스크톱 Chrome을 준비합니다.
2. `E2`에서 `python serve.py`를 실행합니다. Windows는 `start-lab.cmd`, macOS/Linux는 `sh start-lab.sh`도 가능합니다.
3. `http://localhost:8765/`로 접속합니다. 서버가 이미 실행 중이면 중복 실행하지 않습니다.
4. `bins/`에서 해당 펌웨어를 선택합니다. 웹 도구가 파일 해시와 예상 실행ID를 검사합니다.
5. [HANDOVER.txt](results/HANDOVER.txt)의 기준 준비 → 대상 전환 → 재승인 전 측정 순서를 따릅니다.

WebHID 승인과 DFU용 WebUSB 승인은 별개입니다. 다른 컴퓨터·OS·프로필로 기존 승인은 옮겨지지 않습니다. 새 환경에서 기준 승인을 새로 준비합니다.

Windows에서는 현재 실험에 사용한 실행 HID/DFU 드라이버 구성을 확인합니다. macOS/Linux의 드라이버·장치 접근 권한은 별도 확인해야 합니다. 이 저장소에서 다른 OS의 실기 동작까지 검증한 것은 아닙니다.

## 파일 선택

`web/variants.json`에 24개 파일의 SHA-256·식별자·구성이 있습니다. S19~S21은 빌드만 되어 있으며 **조건부 추가 실험**입니다.

S06은 `E2_S06_REF_NUMBERED.bin` → `E2_S06_TLC_NUMBERED.bin`, S07은 `E2_S07_REF_SHARED.bin` → `E2_S07_ADD_INTERFACE.bin` 쌍을 사용합니다. Windows에서 인식 실패한 구형 S06은 포함하지 않습니다.

S04 이후 NS-E, S05 이후 NS-A~D를 실행합니다. NS는 기존 S04/S05 바이너리를 그대로 재사용합니다.

## 필요할 때만 재빌드

배포된 bin은 재컴파일 없이 사용할 수 있습니다. 빌드 스크립트는 장치에 플래시하지 않습니다.

QMK의 빌드 도구(`make`, `qmk`, `arm-none-eabi-gcc`, `arm-none-eabi-nm`)를 PATH에 준비합니다. 원본 빌드의 GCC 버전은 `web/variants.json`에 기록되어 있습니다. 다른 도구 버전에서는 해시가 달라질 수 있습니다.

`python source/restore.py`로 동봉된 고정 커밋 소스를 `E2/qmk-source`에 복원합니다. 이 경로는 Git에서 제외됩니다. 아카이브에 모든 원본 submodule이 포함되어 있어 소스 복원에는 네트워크가 필요 없습니다. Python·컴파일러·QMK CLI 등의 실행 도구는 별도로 설치해야 합니다.

QMK MSYS 또는 QMK 도구가 준비된 셸에서 E2 기준으로 실행합니다.

```sh
python batch/build_all.py --qmk-root ./qmk-source --only S00 --resume
python s06-numbered/batch/build_all.py --qmk-root ./qmk-source --only S06_REF,S06_TLC --resume
```

`--only`를 생략하면 해당 묶음 전체를 빌드합니다. 일반 묶음에는 S06이 없으며, 번호 있는 S06은 전용 스크립트를 사용합니다. 빌더는 고정 소스를 확인한 뒤 descriptor overlay와 전용 e2 키맵을 설치합니다. 사용자 default 키맵을 수정하지 않습니다. 처음 빌드는 변경된 빌드 스크립트의 지문 때문에 기존 bin을 재사용하지 않을 수 있습니다.

## 보관 범위

`results/`에는 핵심 측정값과 최종 결론만 있습니다. 반복 통신 로그, 개인 경로, 계정 인증 정보, 원본 첨부파일은 포함하지 않습니다. 새 회차는 기존 결과를 덮어쓰지 말고 OS·브라우저 버전을 구분해 보관합니다.

QMK와 포함된 라이브러리는 원래 라이선스를 따릅니다. 출처·수정 내용·동봉 소스는 [SOURCE.md](source/SOURCE.md)에 있습니다.
