> **폐기된 도구 (2026-11-18)**
> 현재 1차 정적 수집에는 동료가 초기에 전달한 `km_static`을 사용합니다. 이 v3.2.0은 사용하지 않습니다.
> 저장 자료의 분류·검사기는 별도 [pilot-checker v0.4.0](../pilot-checker)입니다. 아래 내용은 과거 이력으로 보존합니다.

# Static Analyzer

커머스 20개 사이트에서 키보드로 접근할 수 있는 액션 후보와 근거를 수집한다. 대상은 accesskey, Enter 제출, 키 핸들러, 단축키 선언이다. 로그인·클릭·키 입력·폼 제출은 수행하지 않는다.

## 코드 구조

| 경로 | 역할 |
| --- | --- |
| config/ | 코퍼스·화면 URL·사이트별 설정 |
| browser/ | 이벤트 등록 계측, DOM·React·Vue·jQuery 관찰 |
| lib/ | 키 조건 AST 분석, 화면 탐색, 자동 분류, 집계 |
| cli.cjs / run.ps1 | 수집 실행 |
| reanalyze.cjs / verify.cjs | 저장 자료 재분석·결과 검증 |
| labelsheet.py | 선택적 검토 시트 생성·반영·일치도 계산 |
| test/ | 로컬 테스트 |
| results/ | 수집 결과·성능 집계 |

## 실행

Node.js 20 이상과 Google Chrome이 필요하다. 이 폴더에서 실행한다.

```powershell
npm install
npm test
npm start
```

제공 런타임을 사용할 수 있는 PC에서는 다음으로 실행할 수 있다.

```powershell
powershell -ExecutionPolicy Bypass -File .\run.ps1 -Output .\data\my-run -Workers 3
powershell -ExecutionPolicy Bypass -File .\run.ps1 -Test
node .\verify.cjs .\data\my-run
```

출력 기본 경로는 data/실행시각이다. 기존 결과는 덮어쓰지 않는다.

## 수집 결과

| 항목 | 결과 |
| --- | ---: |
| 사이트 / 계획 화면 | 20개 / 60개 |
| 수집 가능 화면 | 20개 (33.3%) |
| 키·대상 경로 | 662개 |
| 관측 대상 그룹 | 343개 |
| 실행 시간 | 약 6분 14초 |

세부 분류와 수집 실패 원인은 [RESULTS.md](RESULTS.md)에 있다. 경로 수는 실제 실행 횟수가 아니며, 같은 버튼의 Enter·Space는 별도 경로다.

## 결과 파일

- coverage.csv: 화면별 수집 상태
- records.jsonl/csv: 출력 키·대상·포커스 전제·원본 근거
- classifications.jsonl/csv: 동작 유형·등급 제안·규칙·신뢰도
- diagnostics_summary.json: 세부 관측 상태·미확정 이유
- raw/, snapshots/, bundles/: 내부 원본 자료
- public/: 개별 매핑을 제외한 집계

자동 제안은 최종 C/V·위험 판정과 분리한다. 미확인은 C0·V0·안전을 뜻하지 않는다. 필드 설명은 [SCHEMA.md](SCHEMA.md)에 있다.

## 선택적 검토

수집과 자동 분류는 Python·엑셀 없이 완료된다.

```powershell
python -m pip install -r requirements.txt
python labelsheet.py export --data data/my-run
python labelsheet.py apply --data data/my-run --sheet data/my-run/labels/label_sheet.xlsx
python labelsheet.py agree --a reviewer-a.xlsx --b reviewer-b.xlsx
```

자동 제안으로 P/S 부정값을 채우지 않는다. 검토 상태·검토자·근거가 명시된 입력만 별도 결과로 반영하며, 자동 행은 사람 간 일치도에서 제외한다.

## 검증과 한계

로컬 검사와 실수집 근거 검증을 통과했다. [TESTING.md](TESTING.md)와 [FINAL_REVIEW.md](FINAL_REVIEW.md)에 범위를 정리했다.

로그인 이후 기능·실제 키 발동·서버 효과·확인 절차는 미검증이다. 분류 정확도는 별도 측정하지 않았다. 원본 매핑·스크린샷·인증 상태·검토 시트는 저장소에 포함하지 않는다.

---

## 파일별 설명

- [.gitattributes](.gitattributes): 파일의 줄바꿈과 바이트를 유지해 소스 해시 검증이 달라지지 않도록 합니다.
- [.gitignore](.gitignore): 원본 수집 자료, 인증 정보, 검토 시트, 설치 파일 등이 저장소에 올라가지 않도록 제외합니다.
- [agreement.cjs](agreement.cjs): CSV 라벨 결과를 비교해 일치율과 Cohen’s kappa를 계산하는 보조 도구입니다.
- [analyze-run.cjs](analyze-run.cjs): 저장된 수집 결과에서 콜백 연결 상태와 해석이 어려운 핸들러 패턴을 분석합니다.
- [browser/base-snapshot.cjs](browser/base-snapshot.cjs): 페이지의 기본 DOM 구조, 폼, 컨트롤과 이벤트 핸들러를 읽습니다.
- [browser/cdp.cjs](browser/cdp.cjs): Chrome DevTools Protocol로 일부 요소의 등록 리스너를 추가 확인합니다.
- [browser/instrument.js](browser/instrument.js): 페이지 실행 전에 이벤트 등록·제거를 계측해 핸들러 소스와 호출 위치를 기록합니다.
- [browser/snapshot.cjs](browser/snapshot.cjs): 기본 관측에 React·Vue·jQuery 핸들러, 화면 상태와 추가 DOM 정보를 결합합니다.
- [classify-existing.cjs](classify-existing.cjs): 저장된 레코드와 원본 관측에 자동 분류기를 적용합니다.
- [cli.cjs](cli.cjs): 사이트 탐색, 관측, 재시도, 저장과 집계를 순서대로 실행하는 수집 진입점입니다.
- [config/profiles.csv](config/profiles.csv): 사이트별 언어, 시간대, 검색 주소와 검색어를 설정합니다.
- [config/seed-pages.csv](config/seed-pages.csv): 화면 탐색의 출발점으로 사용할 기존 관측 URL을 보관합니다.
- [config/sites.csv](config/sites.csv): 수집 대상 사이트의 도메인, 순위, 카테고리와 진입 주소를 정의합니다.
- [FINAL_REVIEW.md](FINAL_REVIEW.md): 제출 범위에 대한 최종 검토 결과와 남아 있는 한계를 정리합니다.
- [labelsheet.py](labelsheet.py): 선택적 검토용 엑셀을 생성하고, 명시적 검토 입력의 반영과 일치도 계산을 수행합니다.
- [lib/ast.cjs](lib/ast.cjs): JavaScript AST에서 키 비교, 수정키, 키 목록과 일부 단축키 등록 구문을 추출합니다.
- [lib/classification-report.cjs](lib/classification-report.cjs): 자동 분류를 경로·대상 그룹별로 집계하고 CSV·JSON·HTML 보고서를 만듭니다.
- [lib/classifier.cjs](lib/classifier.cjs): 요소 구조와 연결된 코드 근거로 동작 유형 및 C/V 등급 제안을 생성합니다.
- [lib/core-base.cjs](lib/core-base.cjs): DOM·핸들러 분석 결과를 키 경로 레코드와 관측 대상 그룹으로 변환합니다.
- [lib/core-v22.cjs](lib/core-v22.cjs): 키 이벤트를 인벤토리로 선별하고 레코드에 세부 진단 정보를 추가합니다.
- [lib/core-v3.cjs](lib/core-v3.cjs): 사용자 정의 단축키 속성을 정규화하고 화면 품질 판정을 연결합니다.
- [lib/core.cjs](lib/core.cjs): 기본 화면 판정과 레코드 생성 규칙을 제공하는 호환 모듈입니다.
- [lib/diagnostic-report.cjs](lib/diagnostic-report.cjs): 미확정 이유와 관측 단계별 상태를 집계해 진단 보고서를 만듭니다.
- [lib/diagnostics.cjs](lib/diagnostics.cjs): 레코드의 키 조건·대상·효과·확인 절차 근거를 연결하고 부족한 정보를 기록합니다.
- [lib/discovery.cjs](lib/discovery.cjs): URL 범위, 화면 유형, 링크와 사이트맵을 검사해 다음 관측 후보를 찾습니다.
- [lib/explain.cjs](lib/explain.cjs): 핸들러 소스의 호출·효과 신호와 키 조건을 해석하지 못한 이유를 정리합니다.
- [lib/legacy.cjs](lib/legacy.cjs): 해시, CSV 입출력, URL 검사와 기본 후보 생성 등의 공통 함수를 제공합니다.
- [lib/prelabel.cjs](lib/prelabel.cjs): 부수효과 가능성이 있는 URL과 강한 실행 문구를 자동 C1 제안에서 걸러냅니다.
- [lib/quality.cjs](lib/quality.cjs): 로딩 표시, 가격·상품 정보 등으로 화면의 수집 가능 상태를 판정합니다.
- [lib/report.cjs](lib/report.cjs): 수집 현황, 경로 수, 대상 그룹과 최종 판정 상태를 집계합니다.
- [lib/semantic-evidence.cjs](lib/semantic-evidence.cjs): 연결된 함수나 선택한 키 분기에서 이동·요청·DOM 조작·확인문 등의 문법 근거를 읽습니다.
- [lib/sessions.cjs](lib/sessions.cjs): 사이트별 브라우저 세션과 표시 모드 재시도 세션을 관리합니다.
- [package.json](package.json): Node 실행 명령, 테스트 명령과 필수 의존성을 정의합니다.
- [README.md](README.md): 프로젝트 목적, 코드 구조, 실행 방법과 결과 해석을 안내합니다.
- [reanalyze.cjs](reanalyze.cjs): 기존 관측을 보존한 채 복사해 키 인벤토리와 분류 결과를 다시 생성합니다.
- [requirements.txt](requirements.txt): 선택적 엑셀 검토 도구에 필요한 Python 의존성을 명시합니다.
- [results/aggregate.json](results/aggregate.json): 사이트·화면·키 경로·대상 그룹 단위의 전체 수집 집계입니다.
- [results/classification.html](results/classification.html): 자동 분류 상태와 동작 유형을 표로 보여주는 보고서입니다.
- [results/classification_summary.json](results/classification_summary.json): 자동 등급 제안, 분류 진행 상태, 적용 규칙과 신뢰도 집계입니다.
- [results/diagnostics.html](results/diagnostics.html): 관측 단계별 상태와 미확정 이유를 보여주는 진단 보고서입니다.
- [results/diagnostics_summary.json](results/diagnostics_summary.json): 키 조건·대상·효과·확인 절차 및 위험 상태의 세부 집계입니다.
- [results/manifest.json](results/manifest.json): 실행 시각, 설정·코드·레코드 해시와 실행 환경 정보를 보관합니다.
- [results/reach_paths.svg](results/reach_paths.svg): 도달 경로별 레코드 수를 나타내는 막대그래프입니다.
- [results/report.html](results/report.html): 전체 수집 현황과 최종 판정 상태를 보여주는 집계 보고서입니다.
- [RESULTS.md](RESULTS.md): 수집 성공률, 실행 시간, 경로 수와 분류 결과를 요약합니다.
- [run.ps1](run.ps1): Windows에서 사용 가능한 Node 런타임을 찾아 수집 또는 테스트를 실행합니다.
- [SCHEMA.md](SCHEMA.md): 레코드 필드와 자동 제안·최종 판정·진단 상태의 차이를 설명합니다.
- [test/browser.test.cjs](test/browser.test.cjs): 로컬 사이트에서 수집·저장·재개·재분석 파이프라인을 검증합니다.
- [test/classifier.test.cjs](test/classifier.test.cjs): 동작 분류, 확인문 해석과 잘못된 효과 연결을 막는 반례를 검사합니다.
- [test/diagnostics.test.cjs](test/diagnostics.test.cjs): 핸들러 해석 실패 이유와 단계별 진단·근거 연결을 검사합니다.
- [test/logic.test.cjs](test/logic.test.cjs): 키 조건, 화면·URL 판정, 레코드 생성과 보조 계산 규칙을 검사합니다.
- [test/peer-fixture.test.cjs](test/peer-fixture.test.cjs): 외부의 실제 jQuery·React 예제로 핸들러 관찰을 검사하며 자료가 없으면 건너뜁니다.
- [test/quality.test.cjs](test/quality.test.cjs): 가격 표기와 로딩 신호를 이용한 화면 품질 판정을 검사합니다.
- [test/static-patterns.test.cjs](test/static-patterns.test.cjs): 고정 템플릿, 키 배열, 삼항식과 선택 분기의 해석을 검사합니다.
- [test/submission.test.cjs](test/submission.test.cjs): 위험 URL·불투명 콜백의 과도한 분류와 자동 제안의 최종 판정 오염을 검사합니다.
- [test/test_review.py](test/test_review.py): 검토 입력의 근거 요구, 자동 행 제외, 원본 보존과 시트 적용을 검사합니다.
- [TESTING.md](TESTING.md): 검사 항목, 실행 방법과 검증 결과의 해석 범위를 정리합니다.
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): 참고한 구현과 외부 라이브러리의 출처를 명시합니다.
- [vendor/acorn/acorn.cjs](vendor/acorn/acorn.cjs): JavaScript 소스를 AST로 변환하는 Acorn 파서입니다.
- [vendor/acorn/LICENSE](vendor/acorn/LICENSE): Acorn의 이용·배포 조건을 담은 라이선스입니다.
- [vendor/acorn/package.json](vendor/acorn/package.json): 포함된 Acorn 패키지의 이름, 의존성 등 메타데이터입니다.
- [vendor/acorn/PROVENANCE.json](vendor/acorn/PROVENANCE.json): Acorn 소스의 배포 출처와 무결성 정보를 기록합니다.
- [verify.cjs](verify.cjs): 실행 완료, 식별자·근거·집계·소스 해시와 공개 출력 구분을 검사합니다.
