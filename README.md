# Manta Lab

Evaluation, observation and assistant tools from the [Manta](https://github.com/givememonkblanc/manta) family. They are kept in one repository because they read each other's fixtures: Arena verifies Fin's tool schemas and Core's benchmark inputs, and Coral versions the same data.

[한국어 안내](#한국어) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md)

| Directory | What it does |
|---|---|
| [`manta-coral/`](manta-coral/) | Version datasets and verify the exact inputs used in a run. |
| [`manta-arena/`](manta-arena/) | Compare the tools and arguments different models choose for Core and Fin tasks. |
| [`llmops/`](llmops/) | **Reef** — inspect traces, tool calls and verification results. |
| `fin/` | **Not included.** [Fin](https://github.com/givememonkblanc/fin) is released separately; clone it here (see below). |
| [`tide/`](tide/) | Monitor local services and development checks. |
| [`rustcode/eval/`](rustcode/eval/) | Benchmark inputs extracted from [Manta Core](https://github.com/givememonkblanc/manta). MIT. Not the agent itself. |

Related repositories (Full 6-Layer Manta AI Infrastructure Stack): [Manta Core](https://github.com/givememonkblanc/manta) · [Manta IDE](https://github.com/givememonkblanc/manta-ide) · [Remora](https://github.com/givememonkblanc/remora) · [Fin](https://github.com/givememonkblanc/fin) · [Manta Train](https://github.com/givememonkblanc/manta-train).

## One-Command Stack Status & Flywheel

Check all local Manta stack ports (`remora`, `reef`, `arena`, `tide`, `fin`, `manta-train`), launch the Lab daemons, or run a local curation + red-team safety flywheel check:

```sh
./scripts/manta-stack.sh status
./scripts/manta-stack.sh up
./scripts/manta-stack.sh flywheel
```

## Get Fin

Arena, Coral, Reef and Tide read Fin's tool schemas, evaluation manifest and scripts. Clone Fin into this repository's root before running them:

```sh
git clone https://github.com/givememonkblanc/fin fin
```

## Try Coral and Arena

With Rust (Coral and Arena) and [Bun](https://bun.sh) (fixture checks) installed, run each command in its own terminal from the repository root. Browsing sample tasks needs no model key. Starting an evaluation may send prompts to the provider you choose and incur charges.

```sh
(cd manta-coral && ./coral)      # Rust server; first run compiles it
```

```sh
(cd manta-arena && ./arena)      # Rust server; first run compiles it
```

Open Coral at <http://127.0.0.1:8345/>, select the Arena dataset and open it in Arena at <http://127.0.0.1:8344/>. Compare the version and SHA-256 before starting an evaluation. Verify the fixtures first:

```sh
(cd manta-coral && bun sources.js) && (cd manta-arena && ./arena verify)
```

Each project has its own README with setup and tests.

## Licenses

Apache-2.0 unless a directory says otherwise: `rustcode/` is MIT, and the separately cloned `fin/` is MIT. See [NOTICE](NOTICE). Derived fixtures keep the MIT notices of their source.

## 한국어

Manta 계열의 평가·관측·비서 도구 모음입니다. Arena가 Fin의 도구 스키마와 Core의 벤치마크 입력을 직접 검증하고 Coral이 같은 데이터를 버전으로 관리하므로 한 저장소에 두었습니다. 위 표의 각 폴더에 사용법이 있습니다. 모델 키 없이 샘플 과제를 둘러볼 수 있으며, 평가를 시작하면 선택한 제공자에게 프롬프트가 전송되어 비용이 발생할 수 있습니다.
