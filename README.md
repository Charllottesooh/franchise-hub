# 가맹점통합관리 (franchise-hub)

둘둘치킨 가맹점 통합관리 시스템 — 점포 마스터 1차

- 데이터: Firebase `twotwo-franchise` / Firestore (서울, 시점복구·일일/주간 백업·삭제방지)
- 로그인: 이메일 (허용 UID만 접근, Firestore 보안 규칙)
- 저장 원칙: 문서 단위 저장 + 모든 변경을 `auditLog`에 기록 (전체 덮어쓰기 없음)

## 컬렉션
| 컬렉션 | 내용 |
|---|---|
| stores | 점포 (문서ID = 매장코드) |
| tenures | 운영차수 (문서ID = 매장코드-차수) |
| events | 변경이력 |
| suspensions | 휴점이력 |
| auditLog | 변경 기록 (추가만 가능) |
