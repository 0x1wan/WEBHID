# 레코드와 판정 구분

기존 정의서를 변경하지 않고 자동 수집·추정용 보조 필드를 사용한다.

| 층 | 주요 필드 | 의미 |
| --- | --- | --- |
| 수집 원본 | evidence_ref, page_type, snapshot_date, focus_premise | 관측 위치와 조건 |
| 키 후보 | output_sequence, binding_basis, key_property, modifier_constraints | 출력 키·조합·선언·조건. physical_trigger_key는 이 단계에서 null |
| 최종 판정 | consequence_tier, confirmation_tier, reachability, danger_status | 실수집에서는 unknown/unknown/unknown/unresolved. is_danger_cell=null |
| 자동 제안 | proposed_consequence_tier, proposed_confirmation_tier, decision_rule, confidence | 정적 근거의 제안. 원래 최종 필드를 덮어쓰지 않음 |
| 분류 진행 | classification_state, action_family | 등급 제안 / 유형·의도 식별 / 미분류 |
| 동작 문법 | operation_evidence | DOM·이동·요청·이벤트 취소 등. method_signal은 메서드 이름 수준 |
| 진단 | binding_state, target_state, effect_state, confirmation_state, evidence_gaps | 무엇을 관측했고 무엇이 부족한지 |

evidence_ref는 raw 파일과 JSON 포인터다. 부정 근거가 없다는 이유로 C0/V0를 만들지 않는다. 같은 대상에서 알려진 제안 등급이 충돌하면 그룹 등급은 unknown으로 남긴다. 부모 화면·전제는 기록하며 여러 화면의 검토값을 일괄 복사하지 않는다.

자동 C1은 위험 없음으로 확정되지 않는다. labelsheet.py는 P1~P4/S/R1~R3/E를 선택 입력받고 명시적 검토 상태와 근거가 있을 때만 별도 최종 판정 파일을 만든다. 검토 행이 없으면 위험 비율도 산출하지 않는다.
