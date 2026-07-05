/** Compile-time assertion helpers for type tests. */
export type Expect<T extends true> = T
export type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

/** A hand-rolled Standard Schema — proves Ma needs no schema library at all. */
import type { StandardSchemaV1 } from "@standard-schema/spec"

export function standard<Input, Output = Input>(
  validate: (value: unknown) => StandardSchemaV1.Result<Output>,
): StandardSchemaV1<Input, Output> {
  return { "~standard": { version: 1, vendor: "hand-rolled", validate } }
}
