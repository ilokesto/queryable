# @ilokesto/queryable

기여자는 [JSDOC.md](./JSDOC.md)의 영어 API 문서 계약을 따르고 `pnpm lint:jsdoc`를 실행합니다. 전체 `pnpm test`에도 의미 기반 문서 검사가 포함됩니다.

공유 Symbol 메서드로 레코드를 조회하고, 순서가 있는 시퀀스와 선택적 지연 평가를 조합합니다.

![Public npm target](https://img.shields.io/badge/status-public_npm_target-555?style=flat)

[English](./README.md)

- **조합 가능한 쿼리** — 필터, 정렬, 변환, 그룹화를 연결합니다.
- **명시적인 순서** — 시퀀스가 비교 함수의 정렬 순서를 보존합니다.
- **필요할 때 지연 평가** — 조기 종료 탐색을 지원하며 런타임 의존성이 없습니다.

## Queryable을 선택할 때

원래 문자열 키를 보존해야 하거나, 명시적으로 순서를 관리하는 시퀀스,
공유 Symbol 연산자를 통한 반복 가능한 지연 쿼리가 필요한 경우에 적합합니다.
키가 중요하지 않은 일반 배열 변환이나 단일 필터에서는 네이티브 배열이나
반복문부터 고려하세요. 배열 중심의 함수형 조합에는 Remeda와 Lodash도
좋은 선택입니다. Queryable은 배열 성능을 무조건 높여주는 대체재가 아닙니다.

## 설치

```sh
pnpm add @ilokesto/queryable
```

패키지 manifest가 지원하는 Node 버전(현재 >=24.22.1)을 사용하세요.
이 README는 저장소의 main을 기준으로 하므로 설치된 공개 버전에는
`whereQuery`, `mapQuery` 같은 신규 API가 아직 포함되지 않을 수 있습니다.

## 로컬 설정

이 저장소 안에서 실행하며, 저장소 간 workspace 링크는 지원하지 않습니다.

```sh
pnpm install --frozen-lockfile
pnpm build
```

## 빠른 시작

처음에는 Symbol DSL을 권장합니다. 수신 객체가 콜백 타입을 제공하며,
조인과 비동기 쿼리를 포함한 모든 연산자 계열을 사용할 수 있습니다.

```ts
import { createQueryable, WHERE, SORT, LIMIT, MAP, VALUES } from "@ilokesto/queryable";

const users = createQueryable({
  alice: { name: "Alice", age: 25 },
  bob: { name: "Bob", age: 30 },
  charlie: { name: "Charlie", age: 20 },
});

const names = users
  [WHERE](user => user.age >= 25)
  [SORT]((a, b) => b.age - a.age)
  [LIMIT](2)
  [MAP](user => user.name)
  [VALUES](); // ["Bob", "Alice"]
```

`PICK`은 값 내부 필드가 아닌 레코드 키를 선택합니다. `SORT` 이후에는 `VALUES`나 `ENTRIES`로 순서를 보존하세요. 지연 뷰는 소비할 때마다 다시 실행하며, 값은 얕은 참조를 공유합니다.

숫자 집계에는 전용 Symbol을 사용하세요.

```ts
import { SUM } from "@ilokesto/queryable";

const totalAge = users[SUM](user => user.age); // 75
```

### 함수형 연산자

파이프라인 안에서도 수신 객체로부터 콜백 타입을 추론하려면
`@ilokesto/queryable/operators`의 `whereQuery(query, predicate)`와
`mapQuery(query, mapper)`를 사용하세요.

```ts
import { createQueryable } from "@ilokesto/queryable";
import { mapQuery, pipe, values, whereQuery } from "@ilokesto/queryable/operators";

const mixed = createQueryable<string | number>({ a: "hello", b: 42 });
const lengths = pipe(
  mixed,
  query => whereQuery(query, value => typeof value === "string"),
  query => mapQuery(query, value => value.length),
  values,
); // number[]: [5]
```

두 연산자는 원래 키와 레코드·시퀀스 모드를 유지합니다. 지연 입력은
소비 시점까지 실행을 미루며, 콜백은 `(value, originalKey)`를 받습니다.
`whereQuery`는 동기 boolean 조건식과 타입 가드, `Boolean`을 지원하고,
`mapQuery`는 반환된 Promise를 기다리지 않고 값으로 유지합니다.
기존 data-last `where(predicate)`와 `map(mapper)`는 재사용 가능한
단계에 계속 사용할 수 있으며, 중첩된 generic 팩토리에는 콜백 타입
주석이 필요할 수 있습니다.

예를 들어 입력이 없을 때도 재사용 가능한 data-last 연산자를 만들 수 있습니다.

```ts
import { pipe, reduce, where } from "@ilokesto/queryable/operators";

const positive = where((value: number) => value > 0);
const total = pipe(
  createQueryable({ a: 2, b: -1, c: 3 }),
  positive,
  reduce((sum: number, value: number) => sum + value, 0),
); // 5
```

| 필요할 때 | 권장 방식 |
| --- | --- |
| 첫 쿼리, 정확한 수신 객체 타입, 전체 연산 지원 | Symbol DSL |
| 필터·변환 콜백을 추론하는 함수형 조합 | `whereQuery` / `mapQuery`와 `pipe` |
| 입력이 정해지기 전에 단항 연산을 정의하고 재사용 | Data-last `where` / `map` |
| 조인, 탐색, 고급 집계, 비동기 작업 | Symbol 연산자; 필요하면 `pipe` 안에 Symbol 단계 사용 |

`pipe`와 `compose`는 호출당 1~4개의 단항 단계를 지원합니다.
더 긴 체인에는 파이프라인을 중첩하거나 별도의 터미널을 호출하세요.
함수형 어댑터는 동기 연산용이며 모든 Symbol에 어댑터가 있는 것은
아닙니다. `LEFT_JOIN`, `MAP_CONCURRENT`, 비동기 `[VALUES]()`는
함수형 대응 이름을 찾는 대신 Symbol로 직접 사용하세요.

## 평가 방식, 순서, 소유권

작은 전체 결과 변환이나 직접 키 접근에는 eager 레코드를 사용하세요.
접두사나 조기 종료 터미널로 작업을 줄일 수 있다면 비용이 큰 변환
앞에 `LAZY`를 사용하세요. `LAZY`는 캐시가 아닙니다.

```ts
import { LAZY, ENTRIES } from "@ilokesto/queryable";

let visits = 0;
const live = users[LAZY]()
  [WHERE](user => { visits++; return user.age >= 25; })
  [MAP](user => user.name)
  [LIMIT](1);

// visits === 0
const first = live[ENTRIES](); // [["alice", "Alice"]]
users.alice = { name: "Alicia", age: 26 };
const second = live[ENTRIES](); // [["alice", "Alicia"]]; visits === 2
```

- `createQueryable`은 own enumerable 문자열 키 데이터를 얕게 복사합니다.
  원래 입력 객체의 이후 변경이 쿼리에 복사되지는 않습니다. 중첩 값은
  참조를 공유하며 지연 뷰는 만들어진 쿼리 자체를 다시 읽습니다.
- 레코드는 정수형 키를 포함한 네이티브 객체 키 순서를 따릅니다.
  `SORT`는 순서가 있는 시퀀스를 반환합니다. `ENTRIES`와 `VALUES`는
  시퀀스 순서를 유지하며 객체로 변환하면 다시 네이티브 순서를 따릅니다.
- `PICK`은 원래 레코드 키를 선택하며 없는 키와 중복 요청을 무시하고
  저장된 `undefined`를 유지합니다. 시퀀스 PICK은 전체 upstream을
  버퍼링한 뒤 요청 순서로 존재하는 키를 한 번씩 내보냅니다.
  첫 요청 키를 찾았다고 조기 종료할 수 없습니다.
- `SORT`, 유한 음수 `LIMIT`, 시퀀스 `PICK`은 입력을 버퍼링하며
  그룹화는 eager로 물질화합니다. 뒤의 양수 `LIMIT`이 이전 단계의
  비용을 없애지는 않습니다.
- 외부 키 입력을 반복 소비하려면 소비마다 새 iterator 또는 반복
  가능한 iterable을 제공하는 `createQuerySequence`를 사용하세요.
  중복 키는 기본적으로 오류이며 명시적 first/last 정책은 첫 키 순서를
  유지합니다. last-wins는 입력을 버퍼링합니다.

선택한 own enumerable 키의 얕은 읽기 전용 스냅샷에는
`createShapeQueryable(input, whitelist)`를 사용하세요.

## 비동기 쿼리와 스트림

비동기 또는 Promise 값 입력에는 async 생성자를 사용하고 비동기
Symbol 터미널로 소비하세요.

```ts
import { createAsyncQuerySequence, MAP, VALUES } from "@ilokesto/queryable";

const controller = new AbortController();
const query = createAsyncQuerySequence(async function* (signal) {
  signal?.throwIfAborted();
  yield ["a", 2] as const;
}, { signal: controller.signal });

const result = await query[MAP](async (value, _key, signal) => {
  signal?.throwIfAborted();
  return value * 2;
})[VALUES](); // [4]
```

소비마다 새 cursor를 생성하세요. 실제 I/O에서는 설정된 signal을 원본
작업에 전달하고 콜백에 제공된 signal도 외부 작업에 전달하며, iterator의
`finally`에서 소유한 자원을 해제하세요. `controller.abort(reason)`으로
취소할 수 있으며 원본과 콜백이 취소에 협조해야 합니다. 일반 async
`MAP`은 순차 실행하며 동시 실행이 필요한 경우 명시적인 범위를 설정한
`MAP_CONCURRENT`를 사용하세요.
[취소 예제](./tests/fixtures/consumer/migration-example.ts)와
[동시성·스트림 예제](./tests/fixtures/consumer/family-examples.ts)를 참고하세요.

스트림 어댑터의 기본 ordinal 키는 유일하므로 소비한 키 이력을 보관하지 않습니다.
사용자 지정 `key` 콜백은 중복 검사를 유지하며 이전에 내보낸 키를 추적합니다.

## 성능 가이드

성능은 소스, 연산, 변환 비용 포함 여부, 콜백 비용에 따라 달라집니다.
[최종 라이브러리 비교](./bench/comparison-final-results.md)는
2026년 12월 3일 main `a71130d`(manifest 0.1.3), Node 24.22.1,
Remeda 2.51.0, Lodash 4.18.1, Apple M4 Pro 환경에서 측정했습니다.
준비된 10,000개 레코드의 필터·변환·첫 5개 소비 작업에서 Queryable
lazy의 콜백 호출은 10/5회, eager는 10,000/5,000회였습니다.
순서를 뒤집은 두 패스의 시간 중앙값은 lazy 503.2/397.5 μs,
eager 1,886.9/1,886.9 μs였습니다. 같은 콜백 순서의 네이티브
반복문은 478.5/425.3 μs였고, 경쟁 라이브러리의 준비된 배열 경로는
레코드 정규화 비용을 제외합니다. 해당 비교에서 Queryable의 중앙값이
가장 빠른 그룹은 없었습니다. 구현을 고를 때 링크의 end-to-end 결과도
확인하세요. per-entry 콜백 순서와 eager의 단계별 순서는 다르므로
순수 콜백 결과 비교가 부수 효과가 있는 경우의 동등성을 증명하지 않습니다.

개별 최적화 근거:

- [짧은 fusion](./bench/fusion-short-results.md),
  [시퀀스 PICK](./bench/pick-wide-results.md),
  [엔트리 수집](./bench/execution-cost-results.md)은 특정 실행 경로의
  전후를 측정하며 라이브러리 전체 속도 향상을 의미하지 않습니다.
- [타입 비용](./bench/type-cost/RESULTS.md)은 컴파일러 카운터와 검사
  시간을 구분하며, [receiver-first 설계](./bench/type-cost/SAFE-INFERENCE-DESIGN.md)는
  추론과 호환성 실험을 기록합니다.
- [실제 packed 소비자 번들](./bench/consumer-bundle-results.md):
  esbuild 0.28.2, 브라우저 ES2023 ESM에서는 async-only root 소비자가
  minified 25,358 bytes에서 6,627 bytes로 감소했습니다. 동기 생성자는
  전체 공유 메서드를 유지합니다(해당 픽스처에서 약 19 KB).
  독립 어댑터의 작은 import 크기는 실제 query provider를 제외하므로
  전체 앱 번들 크기로 해석하지 마세요. `/operators`와 `/symbols`의
  가벼운 네이티브 ESM 경계도 유지됩니다.

측정값은 로컬 배치 관측치이며 지연 시간 보장이 아닙니다. retained heap,
샘플링 할당량, peak memory는 서로 다른 지표입니다. 사용 방법의 권장
근거에는 [#79 과제 평가](./bench/assessment/RESULTS.md)가 포함됩니다.
두 AI 평가자와 사람 참가자 0명의 관찰이며 실제 사용자 연구가 아닙니다.

## 더 알아보기

- [실행 가능한 가이드 예제](./tests/fixtures/consumer/guide-examples.ts)
- [실행 가능한 이행 예제](./tests/fixtures/consumer/migration-example.ts)
- [연산 예제](./tests/fixtures/consumer/family-examples.ts)
- [벤치마크 방법](./bench/README.md)과 [실측 결과](./bench/RESULTS.md)

<details>
<summary>개발</summary>

이 저장소에서 Node 24(`.nvmrc` 참고)와 `package.json`에 고정된 pnpm 버전을 사용합니다.

```sh
pnpm typecheck
pnpm test
pnpm bench
```

`pnpm test`는 한 번 빌드한 뒤 `test:unit`, `test:types`, `test:tooling`을 실행합니다. 런타임 테스트는 `tests/unit`, 컴파일 설정은 `tests/tsconfig.json`, 패키지 소비자 픽스처는 `tests/fixtures/consumer`에 있습니다.

main 머지는 Changesets 릴리스 PR을 생성·갱신합니다. 해당 PR을 머지하면 성공한 Verify의 정확한 산출물만 배포하며, 로컬 배포는 금지합니다. 조직 공용 `NPM_TOKEN`에 이 저장소의 접근 권한을 설정하세요. 벤치마크는 정확성 판정이 아닌 측정이며, Remeda는 비교용 개발 의존성입니다.

</details>

Ayden의 [Proxy와 프로토타입 메모리 실험](https://ayden94.com/posts/memory-cost-proxy-and-prototype)을 기반으로 합니다.
