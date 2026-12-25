# Reef 구조와 성능 측정

[실행 방법과 디렉터리 구성](../README.md)

## 데이터 흐름

- **Fin 평가 기록**은 [source.ts](../src/fin/source.ts)가 파일 변경을 감지하면 [observations.ts](../src/fin/observations.ts)가 읽는다. 이 과정에서 민감 정보를 제외하고 채점표를 대조한다. [agent.ts](../src/fin/agent.ts)는 실행 경로를, [outcomes.ts](../src/fin/outcomes.ts)는 결과 근거를 판정한다.
- **실시간 요청**은 [http.ts](../src/api/http.ts)가 인증한다. [events.ts](../src/telemetry/events.ts)는 수신 이벤트를 검증하고 [store.ts](../src/telemetry/store.ts)는 SQLite에 기록한다. 모델 요청의 경우 [gateway.ts](../src/api/gateway.ts)가 요청을 중계하고 [meter.ts](../src/telemetry/meter.ts)가 응답을 측정한다.
- **조회**는 [reports.ts](../src/reports.ts)가 두 입력을 집계한다. 브라우저와 [MCP 도구](../src/api/mcp.ts)가 집계 결과를 공유한다. [compare.ts](../src/fin/compare.ts)는 버전 간 공통 사례를 비교하고 [audit.ts](../src/telemetry/audit.ts)는 승인과 실행의 연결을 확인한다.

## 브라우저 모듈

[public/js](../public/js/)의 `app.js`는 화면 전환과 갱신을 맡고 `ui.js`는 공통 표시 형식을 제공한다. `summary.js`는 요약과 연결 설정, `agents.js`와 `outcomes.js`는 실행 분석과 결과 검증, `records.js`와 `detail.js`는 기록 검색과 상세 재생을 담당한다.

새 ES 모듈을 추가할 때는 [http.ts](../src/api/http.ts)의 `assets`에 공개할 URL과 파일 경로를 등록한다. 예를 들어 `/app.js`는 `public/js/app.js`를 제공한다. `bun test tests/api/dashboard.test.ts`로 모듈 빌드, 파일 제공, 데이터 변경과 장애 복구를 확인한다.

## 집계 갱신

Fin 입력이 바뀌면 새 관측 배열을 만든다. 읽기 전용으로 공유하는 배열을 직접 수정하면 기존 집계가 남을 수 있다. 버전 비교는 현재 실행과 기준 실행이 모두 같을 때만 재사용한다. SQLite는 같은 연결의 변경 수와 다른 연결의 커밋 버전을 확인한다. 변경이 없으면 직전 응답을 재사용하며, 브라우저가 같은 `ETag`를 보낼 때는 HTTP 304로 응답해 본문 전송과 화면 재구성을 생략한다.

### 반복 조회 성능 측정

`bun run bench`는 설정된 Fin 평가 폴더를 읽고 임시 SQLite에 추적 이벤트 0개와 10,000개를 각각 구성한다. 모델 호출이나 운영 DB 쓰기 없이 로컬 HTTP 응답 본문을 모두 읽는 시간을 측정한다. 조건마다 5회 준비 후 40회 측정한다. 출력은 중앙값과 p95 밀리초, 응답 본문 바이트 수다.

2026년 12월 20일, 같은 장비의 E1 800건과 모의 이벤트 10,000개에서 측정한 결과다.

| 조회 조건 | 변경 전 중앙값 | 변경 후 중앙값 | 변경 후 p95 | 변경 후 본문 |
|---|---:|---:|---:|---:|
| 전체 응답 요청 | 58.578 ms | 1.083 ms | 2.044 ms | 610,639 B |
| 직전 응답과 같은지 확인 | 58.205 ms | 0.287 ms | 0.455 ms | 0 B |

변경 전 서버는 조건부 요청도 매번 전체로 응답했다. 수치는 데이터가 바뀌지 않은 반복 조회에 한정된다. 최초 로드와 새 이벤트 삽입 직후에는 재집계 비용이 발생한다.
