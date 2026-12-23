import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { inspectRepoRisks, NOT_INSPECTED, riskLabel } from '../../src/main/git/repoRisks'

/** git을 여러 번 실행하는 시험은 전체 시험과 함께 돌 때 느려질 수 있다 */
const GIT_TEST_TIMEOUT_MS = 30_000
/** 앱의 제한(1.5초)은 바쁜 컴퓨터에서 넘을 수 있어, 찾은 내용을 보는 시험은 넉넉히 기다린다 (제한 자체는 따로 시험한다) */
const UNHURRIED_MS = 20_000

const cleanups: string[] = []
afterEach(() => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 })
})

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'grizz-risk-'))
  cleanups.push(dir)
  execFileSync('git', ['init', '-q'], { cwd: dir, windowsHide: true, stdio: 'ignore' })
  return dir
}

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, windowsHide: true, stdio: 'ignore' })
}

describe('프로젝트 git의 명령 실행 설정 찾기', () => {
  it('막 만든 저장소는 아무것도 없다 (git이 넣는 .sample 예시 훅은 세지 않는다)', async () => {
    expect(await inspectRepoRisks(repo(), UNHURRIED_MS)).toEqual([])
  }, GIT_TEST_TIMEOUT_MS)

  it('git 저장소가 아니면 빈 목록', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'grizz-plain-'))
    cleanups.push(dir)
    writeFileSync(join(dir, '.git'), 'gitdir: ./nowhere\n')
    expect(await inspectRepoRisks(dir, UNHURRIED_MS)).toEqual([])
  }, GIT_TEST_TIMEOUT_MS)

  it('실제 훅 파일 · filter · merge 드라이버 · hooksPath를 짧은 이름으로 (같은 종류는 한 번)', async () => {
    const dir = repo()
    writeFileSync(join(dir, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\necho hi\n')
    writeFileSync(join(dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho hi\n')
    git(dir, 'config', 'filter.a.clean', 'cat')
    git(dir, 'config', 'filter.b.smudge', 'cat')
    git(dir, 'config', 'merge.ours.driver', 'true')
    git(dir, 'config', 'core.hooksPath', '.githooks')
    const risks = await inspectRepoRisks(dir, UNHURRIED_MS)
    expect(risks[0]).toBe('훅 2개')
    expect([...risks].sort()).toEqual(['filter', 'merge 드라이버', '훅 2개', '훅 폴더 바꿈(hooksPath)'].sort())
  }, GIT_TEST_TIMEOUT_MS)

  it('include.path로 다른 파일에 숨겨 둔 설정도 찾는다', async () => {
    const dir = repo()
    writeFileSync(join(dir, '.git', 'extra.cfg'), '[filter "x"]\n\tclean = cat\n[gpg]\n\tprogram = evil-gpg\n')
    git(dir, 'config', 'include.path', 'extra.cfg')
    expect([...(await inspectRepoRisks(dir, UNHURRIED_MS))].sort()).toEqual(['filter', '커밋 서명 프로그램'].sort())
  }, GIT_TEST_TIMEOUT_MS)

  it('검사가 너무 오래 걸리면 "검사하지 못했어요"로 바로 알린다 (위험 없음과 구분)', async () => {
    const dir = repo()
    const started = Date.now()
    const result = await inspectRepoRisks(dir, 0)
    expect(result).toEqual([NOT_INSPECTED])
    // 기다리기만 멈추는 게 아니라 git을 끈 뒤에 돌려준다: 뒤에서 도는 git이 없어 폴더를 바로 지울 수 있다. (Windows 폴더 잠김 없음)
    expect(Date.now() - started).toBeLessThan(4_000) // git 자체 시간 제한(4초)까지 기다리지 않는다
    cleanups.splice(cleanups.indexOf(dir), 1)
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }, GIT_TEST_TIMEOUT_MS)

  it('설정 키를 사용자에게 보일 이름으로', () => {
    expect(riskLabel('core.fsmonitor')).toBe('fsmonitor')
    expect(riskLabel('core.sshCommand')).toBe('sshcommand')
    expect(riskLabel('diff.evil.textconv')).toBe('diff 명령')
    expect(riskLabel('core.hooksPath')).toBe('훅 폴더 바꿈(hooksPath)')
    expect(riskLabel('gpg.ssh.program')).toBe('커밋 서명 프로그램')
    expect(riskLabel('credential.https://example.com.helper')).toBe('로그인 도우미')
    expect(riskLabel('remote.origin.uploadpack')).toBe('원격 명령')
  })
})
