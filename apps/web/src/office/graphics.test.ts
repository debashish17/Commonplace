import { describe, expect, it } from 'vitest'
import { isSoftware } from './graphics'

describe('whether there is a graphics card', () => {
  it('knows the names of those who draw without one', () => {
    expect(isSoftware('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)')).toBe(true)
    expect(isSoftware('llvmpipe (LLVM 15.0.7, 256 bits)')).toBe(true)
    expect(isSoftware('ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe(true)
  })
  it('and leaves cards, small ones too, in full', () => {
    for (const card of ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)', 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Apple GPU', 'Mali-G78']) expect(isSoftware(card)).toBe(false)
  })
})
