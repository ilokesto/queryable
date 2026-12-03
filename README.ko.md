# @ilokesto/queryable

기여자는 [JSDOC.md](./JSDOC.md)의 영어 API 문서 계약을 따르고 `pnpm lint:jsdoc`를 실행합니다. 전체 `pnpm test`에도 의미 기반 문서 검사가 포함됩니다.

공유 Symbol 메서드로 레코드를 조회하고, 순서가 있는 시퀀스와 선택적 지연 평가를 조합합니다.

![Public npm target](https://img.shields.io/badge/status-public_npm_target-555?style=flat)

[English](./README.md)

- **조합 가능한 쿼리** — 필터, 정렬, 변환, 그룹화를 연결합니다.
- **명시적인 순서** — 시퀀스가 비교 함수의 정렬 순서를 보존합니다.
- **필요할 때 지연 평가** — 조기 종료 탐색을 지원하며 런타임 의존성이 없습니다.

## 로컬 설정

이 저장소 안에서 실행하며, 저장소 간 workspace 링크는 지원하지 않습니다.

```sh
pnpm install --frozen-lockfile
pnpm build
```

## 빠른 시작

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

레코드는 네이티브 객체 키 순서를 따릅니다. `LAZY`는 메모이제이션 없이
소비할 때마다 생성된 쿼리 레코드를 다시 읽습니다. 정렬과 유한 음수 제한은
upstream을 버퍼링할 수 있고 그룹화는 즉시 실행됩니다.

선택한 own enumerable 키의 얕은 읽기 전용 스냅샷에는
`createShapeQueryable(input, whitelist)`를 사용하세요. 비동기 입력은
`createAsyncQuerySequence`에 소비마다 새 iterator를 제공하고, signal을
외부 작업에 전달하며 iterator 정리 단계에서 자원을 해제하세요.

스트림 어댑터의 기본 ordinal 키는 유일하므로 소비한 키 이력을 보관하지 않습니다.
사용자 지정 `key` 콜백은 중복 검사를 유지하며 이전에 내보낸 키를 추적합니다.

## 더 알아보기

- [실행 가능한 이행 예제](./tests/fixtures/consumer/migration-example.ts)
- [연산 예제](./tests/fixtures/consumer/family-examples.ts)
- [벤치마크 방법](./bench/README.md)과 [실측 결과](./bench/RESULTS.md)

<details>
<summary>개발</summary>

이 저장소에서 Node 24(`.nvmrc` 참고)와 pnpm 10.17.1을 사용합니다.

```sh
pnpm typecheck
pnpm test
pnpm bench
```

`pnpm test`는 한 번 빌드한 뒤 `test:unit`, `test:types`, `test:tooling`을 실행합니다. 런타임 테스트는 `tests/unit`, 컴파일 설정은 `tests/tsconfig.json`, 패키지 소비자 픽스처는 `tests/fixtures/consumer`에 있습니다.

main 머지는 Changesets 릴리스 PR을 생성·갱신합니다. 해당 PR을 머지하면 성공한 Verify의 정확한 산출물만 배포하며, 로컬 배포는 금지합니다. 조직 공용 `NPM_TOKEN`에 이 저장소의 접근 권한을 설정하세요. 벤치마크는 정확성 판정이 아닌 측정이며, Remeda는 비교용 개발 의존성입니다.

</details>

Ayden의 [Proxy와 프로토타입 메모리 실험](https://ayden94.com/posts/memory-cost-proxy-and-prototype)을 기반으로 합니다.
