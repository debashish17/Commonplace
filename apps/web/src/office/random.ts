const M = 2147483647   // 2^31 - 1

/**
 * Random numbers from 0 to 1 that come out the same every time, so everyone sees the same floor and
 * the same city. This is `seed = seed * 16807 % M`, with the remainder taken by folding the number
 * at 2^31 (M is one less): painting the floor asks for 2.5 million of them, and it is twice as fast.
 */
export function seeded(seed: number): () => number {
  return () => {
    const product = seed * 16807
    const high = Math.floor(product / (M + 1))
    seed = product - high * (M + 1) + high
    if (seed >= M) seed -= M
    return seed / M
  }
}
