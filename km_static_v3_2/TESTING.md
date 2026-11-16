# 검증

- Node 검사 76개 통과: AST 키 조건, 프레임워크 관찰, 화면 판정, 로컬 CLI 수집·저장·재개·재분석, 분류 반례.
- Python 검사 5개 통과: 자동 행 제외, 검토 근거 요구, 미확인 값 처리, 원본 보존, 오래된 시트 적용 거부.
- 실수집 및 저장 자료 재분석의 ID·근거 포인터·집계·코드 해시 검사 통과.
- 실제 769개 경로로 검토 시트 생성·반영을 시험했다. 사람 입력이 없는 자동 제안은 최종 판정으로 반영되지 않았고, 일치도 표본도 0개로 처리됐다.

```powershell
powershell -ExecutionPolicy Bypass -File .\run.ps1 -Test
python -m unittest discover -s test -p test_review.py
node verify.cjs data/my-run
```

Node 검사 중 실제 라이브러리용 외부 fixture 1개는 해당 자료가 없으면 skip된다. KM_PEER_FIXTURE로 경로를 지정할 수 있다. 나머지는 로컬 fixture만 사용한다.

테스트 통과는 실제 사이트의 분류 정확도·수집 완전성·위험도 검증을 뜻하지 않는다.
