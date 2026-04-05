/**
 * Type-level test utilities.
 */

export type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false

export type Expect<T extends true> = T

export type Simplify<T> = { [K in keyof T]: T[K] } & {}
