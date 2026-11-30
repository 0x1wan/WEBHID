# HIDVIEW

공개 자료에서 장치와 프로토콜에 관한 근거를 수집해 브라우저 확장이 로컬에서 조회할 지식베이스를 만든다. 이 폴더를 독립 저장소의 루트로 사용할 수 있다.

## 실행

Python 3.10 이상과 최근 Git이 필요하다. 아래 명령은 이 폴더에서 실행한다.

~~~sh
python -m pip install -r kb/requirements.txt
python kb/pipeline.py list
python kb/pipeline.py collect
python kb/pipeline.py build
~~~

출처 이름을 지정하면 해당 출처만 처리한다. 예를 들어 'python kb/pipeline.py collect via --limit 10'은 파일명 순으로 VIA 정의 10개를 수집하고, 'python kb/pipeline.py build via'는 그 스냅샷만 빌드한다. 출처별 매니페스트에 전체 발견 수와 표본 여부가 기록된다. 표본 실행 후 전체 결과를 배포하려면 제한 없이 collect와 build를 실행한다.

Git 출처는 기존 스냅샷 또는 kb/revisions.json의 커밋에 고정한다. collect --refresh는 새 버전을 조회한다. HTTP 출처의 버전은 내려받은 바이트의 SHA-256으로 식별하므로 같은 HTTP 스냅샷을 재현할 때는 .cache/sources와 .cache/raw를 함께 보존한다. build는 네트워크 없이 실행할 수 있다.

## 산출물

- .cache/sources/*.json은 출처 주소, 리비전, 발견 수, 파일별 경로와 해시를 기록한다.
- `.cache/raw/<sha256>`는 원본 바이트다. PDF도 원형을 유지한다. Git 출처는 선택한 파일을 묶어서 받으며, 같은 내용은 한 번만 저장한다.
- build/current.json이 가리키는 버전 폴더의 kb.json에 devices, vendors, identifiers, features, commands, inputFormats, sources가 들어간다. 모든 추출 레코드에 출처·경로·원본 해시가 붙는다.
- 같은 VID/PID의 장치 행은 모두 보존한다. 행 수에는 출처 간 중복이 포함된다. 브라우저 컬렉션과 같은 규칙으로 계산한 해시가 확보될 때까지 collectionHash는 null이다. 원본 파일 해시는 컬렉션 해시로 사용할 수 없다.
- 같은 폴더의 candidates.jsonl은 후속 LLM 작업의 입력이다. 각 행의 rawFile은 프로젝트 루트 기준 경로다. 이미 구조화된 장치 정의는 건너뛰고 코드·문서·미해석 파일을 포함한다. parseIssue로 파싱 실패를 구분하며 extractionConfidence는 후속 모델 추출에 부여할 초기 등급이다. PDF 텍스트화, 모델 호출, 입력 포맷 및 명령 후보의 검수·승격은 후속 단계다.

버전 폴더의 `coverage.json`은 각 출처에서 발견한 파일 수, 수집한 파일 수, 추출한 레코드 수, LLM 후보 수, 파싱 오류 수를 집계한다.

## 출처별 처리

정확한 URL과 파일 선택 조건은 kb/sources.txt에 있다.

| 출처 | 자동 추출 및 후보 처리 |
| --- | --- |
| QMK 원본·QMK API | 키보드 정의에 명시된 USB ID와 모델, 부트로더 계열. API는 상속이 반영된 장치별 레코드를 제공한다. QMK 키코드 상수와 VIA 버전 조회 명령도 수집한다. |
| VIA·Vial | 정의에 명시된 USB ID와 이름. Vial 레이아웃에 ID가 없으면 같은 보드 디렉터리의 메타데이터도 수집한다. |
| AnalogSense·Wooting Analog/RGB | 필터와 열거 호출에서 명시적 ID 쌍을 추출한다. 벤더 전체 필터, 계산식, 입력 포맷 해석은 후보로 남긴다. |
| Solaar·SignalRGB·Sinowealth | Python 장치 선언, 플러그인의 리터럴 반환값, Rust 장치별 구조체를 읽는다. Solaar 무선 ID는 USB PID에 섞지 않는다. |
| OpenRazer·ckb-next·OpenRGB | 지원 장치 표, Corsair 위키의 지원 표시 행, HID 등록 매크로와 같은 파일의 상수를 읽는다. 외부 헤더나 계산식에 의존하는 등록은 후보로 남긴다. |
| fwupd·libratbag | USB 한정 quirk와 .device 항목에서 ID, 플래그, 드라이버를 읽는다. |
| Linux hid-ids.h·usb.ids | 상수와 벤더명 표를 만든다. 상수 이름만으로 VID와 PID를 짝짓지 않는다. |
| Logitech cpg-docs·Solaar features | HID++ 피처 ID와 이름을 수집한다. 피처 번호와 세션별 피처 인덱스는 별개의 값이다. |
| Logitech 문서 아카이브·cvuchener/hidpp | 명세 PDF·TXT, 인터페이스 헤더와 문서를 원본 후보로 보존한다. |
| input-db·hid-tools | 덤프 파일명에서 USB ID와 제품명을 추출한다. hid-tools는 디스크립터 처리용 도구 출처로 기록한다. |
| VCV 커뮤니티 목록 | 구현서에 언급된 게시글을 후보로 보존한다. 비공개 HID Probe 검증 자료는 공개 수집 목록에서 제외한다. |

## 명령층 재수집

빌드는 같은 리비전의 QMK 명령 선언과 처리 코드를 대조하고, Logitech 공식 문서에서 함수 표를 읽는다. 스키마 버전 2의 commands에서 VIA 규칙은 확인된 프로토콜 버전·채널과 바이트 패턴을 함께 사용한다. 조명 규칙은 해당 표준 QMK 조명 채널의 지원 여부도 요구한다. HID++ 규칙의 decodedMatch는 요청으로 해석된 프레임의 피처 ID·함수 번호에 적용한다. 세션의 피처 인덱스를 피처 ID로 해석할 근거가 없으면 해당 규칙은 적용을 보류한다.

버전 폴더의 command-candidates.jsonl에는 함수·열거형·문서의 작업 이름과 근거 파일의 줄 또는 PDF 페이지가 들어간다. 한 명령이 여러 위치에서 후보로 등장할 수 있다. coverage.json의 commandSourceFiles는 명령 조사용으로 선택한 원본 파일 수, commandCandidates는 후보 등장 건수, commands는 조건부 식별 규칙 수다. ckb-next는 기존 위키와 별도로 같은 프로젝트의 LED 드라이버를 수집한다.

## 근거 검수

`kb/reviews.json`은 검토한 후보의 출처·줄 범위·원본 해시와 판정을 보관한다. 빌드 시 원본이 바뀌거나 후보가 사라지면 해당 검수 결과를 보류한다. `kb.json`의 `commandMeanings`에는 확인된 동작 설명이, `commands`에는 적용 조건이 있는 식별 규칙이 들어간다. `command-candidates.jsonl`의 `reviewStatus`로 미검토·재검토·의미 확인·규칙 연결 상태를 확인할 수 있다. `followups.json`은 다음 수집에 필요한 근거를 기록한다. 첫 검수는 QMK/VIA, Logitech HID++, SignalRGB 표본을 대상으로 진행했다.

## 비조명 명령 배치

전체 빌드에서 Solaar의 조회 구현·피처 상수·공개 테스트를 대조한다. HID++ 센서 설정은 기능 선언과 구현 호출을 연결하며, 모든 HID++ 규칙은 피처가 해석된 요청에만 적용한다. QMK는 해당 버전의 명령 분기와 응답 값이 확인된 경우 진단·버전·레이아웃 조회 규칙을 생성한다. OpenRazer의 전원·보고 주기·DPI 함수는 선언과 구현이 함께 확인되면 동작 설명에 추가한다. 원본 캐시와 같은 리비전으로 전체 빌드를 다시 실행할 수 있다.

## 기존 원본 오프라인 분석

빌드가 원본 캐시에 있는 공개 디스크립터, SDK, 드라이버와 명세를 대조한다. inputFormats에는 장치 및 디스크립터가 일치할 때 적용하는 조이스틱 축 정보, 해석된 HID++ 배터리 이벤트 및 K750의 조도·배터리 이벤트 매개변수, Wooting V2의 레코드 경계 정보가 들어간다. Wooting 항목의 completeness 값은 framing-only이며 키별 필드 해석을 제공하지 않는다. inputSourceAgreements는 두 SDK의 장치 목록 일치를 기록한다.

로컬 색 변환 함수는 not-a-command, 색상 조회와 장치 전송을 함께 호출하는 구현은 implementation-only로 기록한다. pluginBehaviors로 분리된 구현 관측은 명령 식별 규칙 수에서 제외된다. pending-groups.json은 미검토 항목을 출처와 기호별로 묶고 각 원본 위치를 보존한다. 같은 기호가 여러 제품에서 같은 명령을 뜻한다고 가정하지 않는다.

pending-groups.json의 otherCachedFiles는 다른 로컬 원본에서 같은 기호를 발견한 위치다. 코드 줄과 PDF 페이지를 포함한다. 이름 일치는 검토 단서이며 자동 승격 조건에 포함하지 않는다.

## 외부 수집 1차 배포

`releases/wave-01/kb.json.gz`는 확장에 동봉할 수 있는 전체 KB 스냅샷이다. 압축을 풀면 UTF-8 JSON이 나온다. 같은 폴더의 `summary.json`은 비교 기준, Git 리비전, 출처별 파일 수, 압축 해제 후 SHA-256을 기록한다.

Keychron 키보드 정의는 제조사 저장소에 있는 QMK·VIA 계열 자료로 관리한다. 상속된 USB 식별 정보에는 필드별 출처가 붙는다. systemd의 마우스 DPI 설정은 USB 매칭 조건을 보존한다. rivalcfg 규칙은 해당 모델·드라이버 프로필이 확인될 때 적용한다. Battery Hub는 G-Helper를 참조하므로 두 프로젝트의 일치를 독립된 실험으로 집계하지 않는다. ASUS 배터리 포맷은 응답을 해당 드라이버와 같은 프레임 형태로 정규화한 뒤에 적용한다.
