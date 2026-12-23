import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // git·셸을 실제로 실행하는 시험이 많아, 전부 함께 돌면 컴퓨터가 바빠 5초(기본)를 넘길 때가 있다.
    // (혼자 돌리면 1~2초) 시험 내용이 아니라 바쁜 정도 때문에 실패하지 않게 넉넉히 둔다.
    testTimeout: 20_000
  }
})
