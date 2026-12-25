# Reef

Manta가 작업을 계획하고 Fin이 승인과 실행을 담당한다. Reef는 그 과정에서 어디까지 진행됐는지, 무엇이 실패했는지를 로컬에서 확인하는 도구다. Fin 코드나 Manta의 전역 설정을 바꾸지 않고 사용할 수 있다.

첫 화면에서 한 실행의 모델 요청, 도구 호출과 검증 결과를 수집 순서대로 살핀다. 최근 500개 이벤트 안에서만 묶으므로 긴 실행의 앞부분이 빠질 수 있다. 같은 도구가 나중에 성공해도 처음 실패한 요청이 해결됐는지는 별도 확인한다. Fin 평가를 지정한 `?run=` 링크는 Fin 개요로 열린다.

## 실행

기본 서버는 Rust와 Axum으로 구현했다. Rust 1.89 이상과 Cargo, C 빌드 도구가 필요하다. 필요한 경우 개인 환경의 경로를 로컬 `.env.local`에 지정한다. 이 파일은 커밋하지 않는다.

```sh
cargo test --locked
cargo run --release --locked --bin reef
```

이 저장소 위치에서 빌드해야 한다. 바이너리는 빌드 시점의 프로젝트 경로에서 웹 파일과 설정을 읽는다. 사용자 서비스로 설치할 때는 아래 명령을 사용한다. 기존 인스턴스가 실행 중이면 먼저 진행 중인 작업을 확인하고 같은 포트의 서버를 종료한다.

```sh
cargo build --release --locked
install -Dm755 "${CARGO_TARGET_DIR:-target}/release/reef" "$HOME/.local/bin/reef"
install -Dm644 deploy/reef.service "$HOME/.config/systemd/user/reef.service"
systemctl --user daemon-reload
systemctl --user enable --now reef.service
```

`GET /api/health`에서 `runtime`이 `rust`인지 확인한다. 기존 SQLite 파일을 그대로 열며, 전환 전에는 SQLite 백업 API로 사본을 만든다. 이전 구현은 비교 테스트와 복구를 위해 남겨 두었다. 복구 시 사용자 서비스를 중지하고 `bun run start:legacy`로 실행한다. 웹 화면과 기존 검증 스크립트는 유지한다.

브라우저에서 [Manta 실행 추적](http://127.0.0.1:8340/)을 연다. 기본 바인딩은 127.0.0.1이고 포트는 `LLMOPS_PORT`로 바꾼다. 서버가 이미 실행 중이면 다시 시작할 필요가 없다.

## 화면 찾기

| 작업 순서 | 화면과 기능 |
|---|---|
| Fin 개요 | [Fin 개요](http://127.0.0.1:8340/#fin)에서 E1 지표와 검토할 실행을 확인한다. 업무와 검토 항목을 선택하면 조건에 맞는 기록이 열린다. |
| 실행 추적 | [실행 기록](http://127.0.0.1:8340/#runs)에서 ID를 검색한다. [Manta 실행 추적](http://127.0.0.1:8340/#models)에서 추적 ID별로 도구 실패·평가 미달·후속 응답을 확인한다. [전체 이벤트](http://127.0.0.1:8340/#models?tab=events)와 [승인 이력](http://127.0.0.1:8340/#audit)도 따로 조회할 수 있다. |
| 진단 | [실패 진단](http://127.0.0.1:8340/#causes)에서 신호를 고르고 [실행 경로](http://127.0.0.1:8340/#agents)에서 누락 단계와 도구 거절을 확인한다. |
| Fin 실행 결과 | [결과 검증](http://127.0.0.1:8340/#outcomes), [버전 비교](http://127.0.0.1:8340/#compare), [모의 검증](http://127.0.0.1:8340/#simulate)을 각각 연다. |
| 설정 | [연결 설정](http://127.0.0.1:8340/#connect)에서 Manta, Fin, 모델 게이트웨이의 연결 방법을 확인한다. |

## 코드 찾기

```text
native/
  main.rs          HTTP, 설정, 웹 파일, 실행 요약
  fin.rs           Fin E1 판정과 버전 비교
  ingest.rs        Manta 인박스, Fin 이벤트, systemd 저널 수집
  store.rs         SQLite 이력과 중복 처리
  audit.rs         승인 감사와 경로 진단
  simulation.rs    승인 시나리오 검증
  gateway.rs       모델 요청과 스트리밍 계측
  rpc.rs           MCP 도구
server.ts          이전 Bun 서버 진입점
src/               기존 검증 스크립트 및 호환 구현
  api/             HTTP, 모델 요청 중계, Manta MCP
  fin/             Fin E1 파일 읽기, 진단, 결과 검증과 비교
  telemetry/       실시간 이벤트, SQLite, 승인 감사와 모의 검증
  reports.ts       대시보드와 MCP가 공유하는 집계
public/
  index.html       화면 구조
  style.css        색상, 간격, 반응형 레이아웃
  js/              화면 전환과 탭별 표시
scripts/           성능 측정, 모의 검증, 검토 자료 추출과 채점
tests/             api, fin, telemetry별 테스트
docs/              구조, 사용법, 연동 규약과 설계 근거
```

| 작업 | 코드 | 관련 테스트 |
|---|---|---|
| 서버 경로, 인증, 모델 중계, Manta 도구 변경 | [api](src/api/) | [tests/api](tests/api/) |
| Fin 로그 해석, 진단 규칙, 버전 비교 수정 | [fin](src/fin/) | [tests/fin](tests/fin/) |
| 이벤트 저장, 승인 연결, 스트리밍 처리 수정 | [telemetry](src/telemetry/) | [tests/telemetry](tests/telemetry/), [gateway](tests/api/gateway.test.ts) |
| 화면과 집계 변경 | [브라우저 모듈](public/js/), [reports.ts](src/reports.ts) | [dashboard](tests/api/dashboard.test.ts) |

## 문서

- [구조와 성능 측정](docs/ARCHITECTURE.md)에서 데이터 흐름, 화면 모듈 등록과 캐시 갱신 방식을 확인한다.
- [실행 분석과 평가](docs/ANALYSIS.md)에서 Fin E1 결과를 해석하고 진단 정확도를 측정한다.
- [Fin·Manta 연동](docs/INTEGRATIONS.md)에서 승인 추적, MCP 조회와 모델 요청 중계를 설정한다.
- 화면 작업은 [디자인 기준](docs/DESIGN.md), 설계 배경과 측정 기준은 [참고 자료](docs/REFERENCES.md)를 참고한다.

## 검증 범위

`bun test`는 로그 파싱, 오류 복구, 민감 정보 제외, 요청 인증과 추적, 스트리밍, 타임아웃을 검사한다. Manta CLI가 있으면 임시 프로필과 로컬 모의 모델로 도구 발견부터 Fin 요약 결과를 다음 요청에 포함하는 단계까지 검증한다. 실제 제공자의 모델 품질은 이 테스트에서 평가하지 않는다.

## Manta MLOps 연동

[Manta MLOps](http://127.0.0.1:29541/#models)는 학습 실험, 모델 버전과 배포 전 평가를 비교한다. Reef는 실행 중인 에이전트와 모델 요청을 추적하고 가져온 학습 지표를 요약한다.

`#models?tab=monitor` 화면과 `GET /api/training`은 `$LLMOPS_DATA/training/*.jsonl`의 최신 학습 지표를 표시한다. 학습 서버의 명령 출력을 Manta Train 디렉터리에서 `python3 -m manta_train.reef 실험ID --dir "$LLMOPS_DATA"`로 전달한다. 실험 ID에는 영문, 숫자, 밑줄, 하이픈, 마침표를 사용할 수 있다. 이미 있는 ID를 덮어쓰지 않는다. 프롬프트, 정답, 원본 로그는 대시보드에 반환하지 않는다. [재현 방법](../manta-train/ADAPTERS.md)
