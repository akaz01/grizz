// 음성 받아쓰기: 화면(녹음)과 메인(엔진)이 함께 쓰는 값

/** 녹음 표본 수 (초당). 받아쓰기 엔진이 받는 그대로 16kHz 한 채널 16비트로 보낸다. */
export const SPEECH_SAMPLE_RATE = 16_000
/** 한 번에 녹음할 수 있는 최대 길이 (초). 화면은 여기서 녹음을 멈추고, 메인은 이보다 긴 것은 받지 않는다. */
export const SPEECH_MAX_SECONDS = 120
/** 받아쓰기 모델 파일 이름 (영어여야 한다: 엔진이 한글 이름을 못 연다) */
export const SPEECH_MODEL_FILE = 'ggml-large-v3-turbo-q5_0.bin'
/** 모델이 없을 때 엔진이 돌려주는 안내. 화면은 이 글을 보면 내려받기 단추를 띄운다. */
export const SPEECH_MODEL_MISSING = '음성 받아쓰기 모델이 아직 설치되지 않았어요.'

/** 모델 내려받기 진행률 (바이트) */
export interface SpeechModelProgress {
  received: number
  total: number
}

/** 모델이 있는지, 받는 중인지 */
export interface SpeechModelStatus {
  isInstalled: boolean
  /** 받는 중이면 진행률 */
  progress: SpeechModelProgress | null
  /** 모델 크기 (안내용) */
  bytes: number
}
