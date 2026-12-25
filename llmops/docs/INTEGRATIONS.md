# Fin·Manta 연동

[Reef 홈](../README.md) · [실행 분석과 평가](ANALYSIS.md)

## 승인과 실행의 연결 규약

Fin 볼트의 연결 확인은 `GET /api/fin/status`를 사용한다. 이 경로는 `POST /api/events`와 동일한 Bearer 인증을 요구한다. 최신 `FIN_RUN_DIR`의 상태, 수집 건수, 채점 검증 오류 여부와 검증된 최종 점수만 반환한다. 인증 실패는 HTTP 401로 응답한다. 평가 경로가 비어 있으면 인증 성공 후에도 상태는 `off`다. 조회만으로 이벤트가 생성되거나 모델이 호출되지는 않는다.

Fin에서 새 실행을 수집하려면 [Fin의 Reef 설정](../../fin/docs/REEF.md)에 따라 로컬 추적을 활성화한다. 실행 추적의 [승인 이력](http://127.0.0.1:8340/#audit)에서 약속 확정, 일반 발신, 예약 전화의 증빙과 웹 화면 표시를 확인한다. 기존 E1 기록과 모의 전화는 이 집계에서 제외한다.

기존 `POST /api/events`에 아래와 같은 선택 필드 `link`를 제공한다. 이 예시의 하위 동작은 승인 기록을 가리킨다. 각 시도는 새로운 단계 ID를 사용한다. 별도 동의가 필요한 동작은 Fin에서 승인 여부를 결정한다. Reef에는 동작을 승인하거나 차단하는 권한이 없다.

```json
{
  "trace": "f0f414ec-585a-45f8-85bf-f5d975d6259b",
  "phase": "dispatch",
  "result": "ok",
  "ms": 150,
  "link": {
    "spanId": "72a0de9a-b803-4c95-937a-b48608c76bc5",
    "parentSpanId": "bf4d199c-0de7-42a5-b4d0-bae0691c6af3",
    "actionId": "fb5496c5-eef3-4b3e-ac24-b632ad163e3d",
    "approvalId": "ed9feeab-62c5-409d-bcd3-96750df6408c",
    "targetId": "27db9c0f-381f-480f-a1cf-b103f941c99a",
    "action": "booking",
    "policyVersion": 1,
    "startedAt": 1800000000000
  }
}
```

- 모든 ID는 불투명한 UUID다. 동작 유형은 `dial`, `booking`, `meeting` 중 하나다. `startedAt`은 유닉스 밀리초이며 종료 시각은 시작 시각에 `ms`를 더한다. 같은 시계를 사용한다.
- 최종 승인 결정은 `approval`이고 부모가 없다. 허용 결과는 `ok`이며 철회는 같은 승인 ID에 새 단계 ID로 `cancelled`를 보낸다. 거절이나 철회 후 다시 승인할 때는 새 승인 ID를 사용한다. 여러 당사자의 승인을 조합하는 책임은 실행 서비스에 있다.
- 실행 시도 `dispatch` → 검증 `verification` → 답변 전달 `delivery` 순서로 직전 단계의 ID를 `parentSpanId`로 지정한다. 검증과 전달의 성공 기록에는 같은 증빙의 불투명한 `evidenceId`가 필요하다. 조건 변경 시 대상 ID를 바꿔야 한다. 동일 업무의 재시도는 같은 동작 ID에 새 단계 ID를 쓴다.
- 같은 단계 ID와 내용이 다시 오면 HTTP 200, 내용이 달라지면 409를 반환한다. 판정에는 최근 10,000개 기록만 사용한다. 오래된 승인이나 이전 시도가 보관 범위를 벗어나면 연결이 불완전해질 수 있다. 화면에는 최신 시도 100개까지 표시한다.
- 승인 연결과 증빙 확인은 독립된 지표다. 증빙이 있어도 승인 위반을 지우지 않는다. 수신한 정보의 일관성만 검사하므로 실제 대상에 대한 진위와 실행 차단 여부는 별도 검증이 필요하다.

## Manta 실행 및 KPI 수집

같은 컴퓨터에서 Manta 사용자 데이터 폴더 아래에 소유자만 접근할 수 있는 `reef-outbox` 폴더를 만든다. Linux 기본 경로는 `~/.local/share/rustcode/reef-outbox`다. Reef의 `.env.local`에서 `LLMOPS_MANTA_INBOX`를 이 폴더의 절대 경로로 설정하고 Reef를 재시작한다. Manta는 이 폴더가 있을 때만 완료된 턴과 평가를 기록한다. 수집을 중지하려면 대기 파일이 처리된 뒤 폴더 이름을 변경한다.

Reef는 2초마다 파일을 읽고 한 턴을 하나의 트랜잭션으로 저장한다. 저장 후 파일을 삭제한다. 보관 중인 같은 추적 ID가 다시 도착하면 중복 적재를 생략한다. 형식이 잘못된 파일은 `.invalid` 확장자로 보관한다. Reef가 중단된 동안에는 파일이 로컬에 쌓인다. Manta가 턴을 끝내기 전에 강제 종료되면 해당 턴의 파일은 생성되지 않는다.

[Manta · 모델 요청](http://127.0.0.1:8340/#models)에서 네이티브 모델 요청별 사용량과 지연, 도구 실행, 완료 검사, 중단된 변경의 확인 결과를 볼 수 있다. 외부 AGY와 Codex는 턴 단위로 사용량을 제공할 때만 표시한다. 개별 실행 본문과 인수는 수집 대상에서 제외한다. 이 연결은 기존 모델 주소를 유지한다. 동일한 요청을 선택 기능인 모델 게이트웨이로도 보내면 양쪽에서 각각 관측된다.

KPI는 코딩 후보, 자동 복구, 중복 변경이 없는 작업, 권한, 검증 루프, 셸 커밋 확인의 최근 결과를 항목별로 보여 준다. 파일의 수정 시각과 바이너리 해시로 평가를 구분한다. 보관 범위는 다른 실시간 이벤트와 합쳐 10,000건이다.

## Manta → Remora → Serve 요청 추적

[실행 분석](http://127.0.0.1:8340/#models)의 검색란에서 Trace ID, 요청 ID, 서비스 이름 또는 HTTP 상태를 검색한다. 모델 행을 누르면 요청 ID 전체와 서비스별 고정 모델, 상태 코드, 소요 시간이 열린다. ‘문제만’을 켜면 재시도 후 성공한 턴에서도 앞선 오류를 확인할 수 있다.

- Manta native는 한 턴에 UUID 한 개를 만든다. 로컬 Remora 주소 `http://127.0.0.1:8343/v1`로 보낼 때 `X-Trace-Id`는 턴 내에서 유지하고, 매 HTTP 전송마다 별도 UUID를 `Idempotency-Key`로 전송한다. Manta 실행 파일의 모델 단계에는 전송 순서대로 `requestIds`가 남는다.
- Remora는 원장에 `trace`와 `request`를 나눠 저장한다. 같은 요청 안에서 공급처를 변경하면 시도 번호가 달라진다. Serve에 두 UUID를 `X-Trace-Id`, `X-Remora-Request-Id`로 넘긴다. 기존 원장의 추적 ID는 알 수 없어 비워 둔다.
- Reef는 Trace ID와 요청 ID가 모두 일치하는 서비스 기록을 해당 모델 단계의 `hops`로 보여 준다. 모델 요청 수와 토큰은 Manta 단계에서만 센다. 하위 서비스 소요 시간이 상위 서비스 시간에 포함되므로 합산하지 않는다.

### 로컬 수집기 설정

Linux 사용자 서비스 `remora.service`와 `manta-serve.service`가 같은 사용자의 systemd 저널에 구조화된 로그를 남기는 환경에서 사용한다. 기존 Manta 수집 설정에 `LLMOPS_ROUTE_JOURNAL=1`을 추가하고 Reef를 재시작한다. 이 옵션은 기본으로 꺼져 있다. Reef는 시작할 때 두 서비스의 최근 로그 2,000줄을 읽고 새 로그를 따라간다. 최대 20,000개 시도를 별도 테이블에 보관한다. 요청 본문, 응답 본문, 인증 헤더, 도구 인수는 이 테이블에 저장하지 않는다.

| 확인할 항목 | 조회 경로 |
| --- | --- |
| 턴과 서비스별 응답 | `GET /api/trace/<trace>` |
| Manta 단계 유무와 무관한 공급처 시도 | `GET /api/trace/<trace>/route` |
| 실행 공유 링크 | `/#models?trace=<trace>` |
| 운영자용 청구 원장 | Remora `GET /admin/ledger`의 `recent` |

`empty`는 HTTP 200을 받았지만 본문에 텍스트나 도구 호출이 없는 경우다. 두 서비스에 모두 502가 기록되면 Serve의 모델 연결과 실행 로그를 확인한다. Remora에만 기록된 경우 Serve 도달 전 오류와 로그 수집 누락을 구분해야 한다. 라우팅 전 거절, 서비스 중단, 저널 보관 범위 초과, 이전 버전 실행에는 경로가 일부 또는 전부 비어 있을 수 있다. 시간이나 모델명으로 추정해 연결하지 않는다.

## Tide 장애 진단

`GET /api/diagnostics`는 보관 중인 서비스 시도에서 최근 1시간을 집계한다. `listening`은 저널 수집 프로세스의 동작 여부다. 새 로그가 전부 도착했다는 보증은 아니다. Tide는 이 값을 확인해 수집기 중단과 관측 오류 0건을 나눈다.

- `requests`는 Trace ID와 요청 ID 조합의 수다. Manta 턴 하나에 HTTP 요청 여러 건이 포함될 수 있다.
- `affected`는 한 번 이상 오류가 있었던 요청이다. `recovered`는 그중 같은 요청의 후속 공급자 시도가 성공한 건수다. `cancelled`는 별도 집계한다. `incomplete`는 Remora 기록을 아직 확인할 수 없는 요청이며 다른 집계와 겹칠 수 있다.
- `latest`에 최근 오류 8건을 제공한다. 실패 모델이 일치하는 Serve 기록이 있으면 그 단계의 오류를 표시한다. 502에서 Serve 기록이 빠졌다면 원인을 미확인으로 남긴다. `lastSuccess`는 별도 오류가 없었던 가장 최근 Remora 성공이다.

[운영 화면](http://127.0.0.1:8342/#ecosystem)에서 추적 ID를 누르면 해당 실행이 열린다. 최신 실행 목록에 없는 ID는 저장된 경로 기록으로 조회한다. 서비스 시작 여부는 [Tide의 로컬 점검과 복구 정책](../../tide/README.md)으로 결정한다.

## Manta에서 조회

이 폴더의 `.rustcode/config.toml`은 `http://127.0.0.1:8340/mcp`를 등록한다. Manta는 신뢰하는 프로젝트의 MCP 설정을 읽는다. 이 폴더에서 새 Manta 세션을 열고 신뢰 및 도구 권한을 확인한다. 포트를 바꾸면 해당 파일의 URL도 맞춘다. 다른 프로젝트의 설정과 전역 권한은 건드리지 않는다.

| 도구 | 조회 내용 |
| --- | --- |
| `fin_summary` | 업무별 관측·도달·오류 표시 없는 미도달 건수와 시간 초과, 대조를 마친 E1 최종 채점 |
| `fin_inspect` | ordinal로 지정한 한 건 또는 최근 진단 신호가 있는 최대 10건 |
| `agent_summary` | 전체 또는 task별 경로 누락, 도구 거절, 반복 호출, 승인 기록 공백과 최근 검토 대상 순번 |
| `agent_compare` | 공통 사례 기준 버전 비교 요약과 경로·안전·증빙이 달라진 최대 10쌍 |
| `approval_audit` | 보관 중인 전체 실행 시도의 승인 및 증빙 집계와 최신 20건. trace로 목록만 제한 가능 |
| `gateway_health` | 최근 500개 이벤트 중 모델 요청의 결과별 건수와 전체 지연 p95 |

예를 들어 Manta에 “agent_summary에서 task를 booking으로 지정해 가장 많이 누락된 단계를 찾고 fin_inspect로 최근 사례를 비교해 줘”라고 요청할 수 있다. 이 여섯 도구에는 실행·승인 기능이 없다. Manta가 사용하는 모델에는 조회 결과가 전달될 수 있다.

## 선택 기능인 모델 요청 추적

기본 상태에서는 모델 트래픽을 받지 않는다. 사용할 때는 `.env.local`에 아래 값을 설정하고 서버를 재시작한다. 파일 권한은 소유자만 읽고 쓰도록 유지한다.

```dotenv
LLMOPS_UPSTREAM=https://provider.example/v1/chat/completions
LLMOPS_UPSTREAM_KEY=replace-with-provider-key
LLMOPS_TOKEN_FILE=/absolute/path/to/local-token
LLMOPS_TIMEOUT_MS=120000
```

클라이언트에서 기본 URL을 `http://127.0.0.1:8340/v1`로 설정하고 제공자 키와 별개인 24자 이상 무작위 로컬 토큰을 사용한다. 토큰 파일 대신 `LLMOPS_TOKEN`을 지정할 수도 있다. 지원 경로는 OpenAI 호환 `POST /v1/chat/completions` 하나다. 요청 본문은 지정한 제공자에게 전달한다. 자동 재시도는 하지 않는다.

- 요청의 `X-Trace-Id`에 UUID를 지정하거나 응답 헤더에서 생성된 UUID를 읽는다. 같은 로컬 Bearer 토큰으로 `POST /api/events`에 아래 형태의 단계를 보내면 같은 UUID의 요청을 함께 조회할 수 있다.
- phase 값은 lookup, tool, approval, dispatch, verification, watch 중 하나다. 연결 정보가 있으면 delivery도 허용한다. result 값은 ok, rejected, failed, cancelled, timeout, missing 중 하나다.

```json
{"trace":"87c10bd0-215e-4ca6-9ae5-f4ef6d838113","phase":"approval","result":"rejected","ms":1200}
```

첫 출력은 SSE에서 처음으로 본문이나 도구 호출이 도착한 시점이다. 일반 JSON은 응답을 전부 받은 시점으로 기록한다. p95는 측정값을 오름차순으로 정렬해 ceil(0.95 × 건수)번째 값을 사용한다. 토큰 수는 제공자가 보낸 경우에만 표시한다.

`LLMOPS_DATA`(기본 ./data) 아래 SQLite에 최근 10,000개 이벤트를 보관한다. 프롬프트, 답변, 도구 인수, 인증 키는 저장하지 않는다. 모델 이름에는 개인정보를 넣지 않는다. 조회 API와 MCP는 같은 컴퓨터에서 별도 인증 없이 읽을 수 있으므로 외부로 포워딩하지 않는다.

## Manta Serve 상태 조회

Reef의 `.env.local`에 `LLMOPS_SERVE_PORT=8341`과 `LLMOPS_SERVE_TOKEN_FILE`의 절대 경로를 지정한 뒤 재시작한다. 브라우저는 `GET /api/serving`으로 모델 이름, 준비 상태, 처리량 카운터와 큐 크기만 읽는다. 서버가 로컬 인증 파일로 Manta Serve의 `/metrics`를 호출한다. 서빙 상태 조회에 실패해도 기존 턴과 KPI를 조회할 수 있다. Manta Serve 설정

## Fin 멀티 에이전트

Fin 채팅의 멀티 모드는 요청 해석(`fin_plan`), 독립 검토(`fin_review`), Manta 실행(`fin_execute`)을 하나의 추적 ID로 보낸다. **Manta · 게이트웨이**의 수신 이벤트에서 한 행을 열면 세 역할의 소요 시간과 결과를 함께 볼 수 있다. 두 검토는 병렬로 진행되므로 시간의 합이 전체 지연시간과 다를 수 있다. 검토 불일치로 실행하지 않은 경우 마지막 단계는 `rejected`와 0ms로 기록한다.

수신기는 추적 ID와 역할이 같은 재전송을 한 번만 반영한다. 역할별 결과와 시간이 다르면 HTTP 409를 반환한다. 역할 추적에는 요청 원문, 두 모델의 응답, 승인 증빙을 담지 않는다. 실행 단계의 정상 응답은 실제 예약이나 발신의 성공을 보장하지 않는다. 승인·발신·증빙은 기존 동작별 감사 기록에서 확인한다.

공식 평가 폴더의 `diagnostic.agents`는 허용된 역할·결과·소요 시간만 실행 상세에 표시한다. 개발용 공개 예제는 운영 이벤트와 공식 800건 통계에 합산하지 않는다.
