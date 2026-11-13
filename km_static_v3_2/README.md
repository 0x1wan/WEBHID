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
