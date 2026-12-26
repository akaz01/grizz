// 속에 비밀이 든 파일을 이름으로 알아보고 폴더 아래에서 찾는다.
import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { foldName } from '../hostPath'

/** 화면(과 AI)에 나올 수 있는 비밀 파일. key: 전체 경로 ("이 대화 동안 허용"이 다른 폴더의 같은 이름까지 허용하지 않게) */
export interface SecretReach {
  name: string
  key: string
  /** 다 확인하지 못해서 묻는 것인지. 이때 name은 명령이나 폴더 */
  isUnsure?: true
}

/**
 * 자동 수락이 지키는 이름(GUARDED_NAME)보다 좁다:
 * 견본(.env.example)과, 이름에 token이 들었을 뿐인 파일(design-tokens.json)까지 물으면 늘 묻게 된다.
 */
const SECRET_FILE =
  /^(?:\.env(?:\..+)?|\.npmrc|\.netrc|.*\.(?:pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx|tfvars|env)|id_(?:rsa|dsa|ecdsa|ed25519)|(?:secret|credential)s?|.*(?:credential|secret|service[-_ ]?account).*\.(?:json|ya?ml|toml|ini|txt|conf|cfg|properties|xml|csv))$/i
const SAMPLE_FILE = /\.(?:example|sample|template|dist|defaults?)$/i
/** 이름부터 비밀을 넣는 폴더. 그 속의 코드 파일(src/secrets/page.tsx)은 보통 화면이나 기능이다 */
const SECRET_FOLDER = /^(?:(?:secret|credential)s?|\.ssh|\.aws|\.gnupg)$/i
/** 비밀을 담지 않는 코드와 글의 확장자. (sh·sql·py에는 값이 바로 적혀 있을 때가 많아 뺀다) */
export const CODE = /^(?:[cm]?[jt]sx?|vue|svelte|go|rs|java|kt|swift|cs|c|h|cc|cpp|hpp|rb|php|css|scss|less|html?|mdx?)$/i
const MAX_FOLDERS = 3_000
/** 한꺼번에 여는 폴더 수 */
const BATCH = 64
const MAX_READ_BYTES = 256 * 1024

export const isSecretFile = (name: string): boolean => SECRET_FILE.test(foldName(name)) && !SAMPLE_FILE.test(name)
export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
/** 이름이 비밀 파일이거나, 비밀 폴더에 든 파일인지 */
export function isSecretPath(path: string): boolean {
  const name = baseName(path)
  if (isSecretFile(name)) return true
  const isKept = path.split('/').slice(0, -1).some((part) => SECRET_FOLDER.test(foldName(part)))
  return isKept && !SAMPLE_FILE.test(name) && !(name.includes('.') && CODE.test(name.slice(name.lastIndexOf('.') + 1)))
}
export const isFolder = (path: string): Promise<boolean> => stat(path).then((info) => info.isDirectory(), () => false)

/** rg가 .gitignore보다 먼저 따르는 파일: 무시하던 것을 다시 찾게 할 수 있다 */
export const RG_IGNORE_FILES: readonly string[] = ['.ignore', '.rgignore']

/** 폴더 아래의 비밀 파일(폴더 기준 경로). 너무 많아 다 볼 수 없으면 null. isSkipped: 들어가 보지 않을 폴더 */
export async function secretsUnder(folder: string, isSkipped: (name: string, path: string) => boolean): Promise<{ secrets: string[]; hasIgnoreFile: boolean } | null> {
  const folders = ['']
  const found: string[] = []
  let hasIgnoreFile = false
  for (let at = 0; at < folders.length; ) {
    if (folders.length > MAX_FOLDERS) return null
    const batch = folders.slice(at, at + BATCH)
    at += batch.length
    const lists = await Promise.all(batch.map((path) => readdir(join(folder, path), { withFileTypes: true }).catch(() => [])))
    lists.forEach((entries, index) => {
      for (const entry of entries) {
        const path = batch[index] ? `${batch[index]}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          if (!isSkipped(entry.name, path)) folders.push(path)
        } else if (isSecretPath(path)) found.push(path)
        else if (RG_IGNORE_FILES.includes(entry.name)) hasIgnoreFile = true
      }
    })
  }
  return { secrets: found, hasIgnoreFile }
}

/** 어느 찾기 도구나 똑같이 읽는 글: 글자와 점(아무 글자), |(또는) */
const SIMPLE_PATTERN = /^[\p{L}\p{N}_ .|:=@/-]+$/u

/** 그 파일에 찾는 글이 있을 수 있는지. 알 수 없으면 있는 셈 친다. isMultiline: 점이 줄바꿈에도 맞는지 */
export async function mayContain(path: string, pattern: string | null, isMultiline = false): Promise<boolean> {
  if (pattern === null || !SIMPLE_PATTERN.test(pattern)) return true
  const info = await stat(path).catch(() => null)
  if (!info || info.size > MAX_READ_BYTES) return true
  const text = await readFile(path, 'utf8').catch(() => null)
  // 다른 글자 방식(UTF-16)으로 저장한 파일은 여기서 읽을 수 없다
  if (text === null || /[\0\uFFFD]/.test(text)) return true
  try {
    // 찾는 도구의 점은 줄 끝의 \r 에도 맞는다 (자바스크립트의 점은 맞지 않는다)
    return new RegExp(isMultiline ? pattern : pattern.replaceAll('.', String.raw`[^\n]`), isMultiline ? 'ius' : 'iu').test(text)
  } catch {
    // 무늬가 너무 길어 견줄 수 없다
    return true
  }
}
