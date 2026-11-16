# 소스와 라이선스

동봉 아카이브는 QMK 고정 커밋과 그 커밋이 참조하는 8개 submodule의 Git 추적 소스입니다. 빌드 폴더, 개인 파일, Git 이력과 인증 정보는 포함하지 않습니다. 각 저장소의 원래 저작권·라이선스 파일은 아카이브 안에 보존되어 있습니다. 커밋·출처·SHA-256은 `archives.json`에 있습니다.

QMK 기준: https://github.com/KNU-NGWS-URP/qmk_firmware_keychron/tree/39482cf9bc84ba6bb0392447610be2223b2b70bc

수정 소스는 `../batch/`와 `../s06-numbered/batch/`에 있습니다. QMK descriptor header overlay, 실험별 VID/PID/문자열·HID descriptor, INFO/PING/DFU 명령, 번호 있는 TLC의 프레이밍과 검수 도구를 포함합니다. 빌더가 이 소스를 원본에 적용합니다. 수정본 보관일은 2026-11-06입니다.

QMK의 GPLv2 원문 및 관련 라이선스 사본은 `../licenses/`에도 보관합니다. 포함 라이브러리는 각 원래 라이선스를 따릅니다. 이 저장소는 제3자 소스와 바이너리의 권리를 별도로 변경하지 않습니다.

`restore.py`는 아카이브 해시를 확인한 뒤 새 `../qmk-source/` 디렉터리에만 복원합니다. 기존 소스를 덮어쓰지 않습니다. 이어서 SETUP.md의 빌드 명령을 사용합니다. 바이너리와 실제 사용한 수정 소스의 대응은 `../web/variants.json` 및 각 batch의 variants.json에서 확인합니다.
