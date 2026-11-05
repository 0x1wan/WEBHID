# E1

WebHID의 컬렉션 판정과 키보드 입력 보호를 관찰하는 실험용 코드입니다.

| 코드 | 구성 |
|---|---|
| [X1](X/X1) | Vendor → Keyboard TLC, 공유 ID 1, 9바이트 전송 |
| [X2](X/X2) | Keyboard → Vendor TLC, 공유 ID 1, 9바이트 전송 |
| [X3](X/X3) | Vendor → Keyboard TLC, 17바이트 합산 전송, ID 2 입력 16바이트 |
| [W](W) | Vendor TLC 내부 중첩 Keyboard, 별도 표준 키보드 인터페이스 유지 |

대상은 Keychron C2 Pro V2 ANSI Non-Light / STM32F401입니다. 각 폴더의 `firmware-overlay/`에는 QMK에 적용할 파일, `probe.html`에는 관찰용 페이지가 있습니다.

기준 QMK 커밋은 `39482cf9bc84ba6bb0392447610be2223b2b70bc`입니다. 원본과 라이브러리는 [E2/source](../E2/source)에 함께 보관합니다. 새 QMK 소스에 실험 하나의 overlay를 같은 경로로 복사한 뒤 빌드합니다. 다른 조건으로 바꿀 때도 새 소스에서 시작합니다.

```sh
qmk compile -kb keychron/c2_pro_v2/ansi/non_light -km default
```

X는 `KEYBOARD_SHARED_EP`, `RAW_ENABLE = yes`, `NKRO_ENABLE = no`를 사용합니다. W는 표준 Keyboard 경로를 유지하며, `VIA_ENABLE = yes`를 제거했습니다. W의 기존 WPM·동적 매크로 코드도 함께 보관합니다.

probe 페이지는 로컬 서버에서 열고 장치를 선택해 관찰합니다. X3은 키보드 데이터를 offset 8에서 해석합니다. 소스별 설정은 `cases.json`, 라이선스는 [QMK 라이선스](../E2/licenses/LICENSE)를 참고합니다.
