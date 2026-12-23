// "작업하는 AI" 설정에서, 이 일을 맡을 AI를 고른다. (자동이면 일의 종류마다 사용자가 정해 둔 AI)
import { AGENT_KINDS, AUTO_JOBS, type AgentKind, type AutoJob, type Settings } from '../../shared/settings'
import type { WorkKind } from '../../shared/workerModels'

type WorkerSettings = Pick<Settings, 'defaultAgent' | 'autoAgents'>

/** 일의 종류 → 설정의 칸 (검토는 만든 AI에 따라 달라져 칸이 없다) */
const JOB_OF: Readonly<Record<Exclude<WorkKind, 'review'>, AutoJob>> = {
  design: 'design',
  plan: 'design',
  build: 'build',
  visual: 'visual',
  research: 'research'
}

/** 일을 맡기기로 한 AI들 (설계를 맡은 AI부터, 겹치지 않게) */
export function workerAgents({ defaultAgent, autoAgents }: WorkerSettings): AgentKind[] {
  return defaultAgent === 'auto' ? [...new Set(AUTO_JOBS.map((job) => autoAgents[job]))] : [defaultAgent]
}

/** orchestrator: 지휘하는 AI (이 PC에 깔려 있으므로, 맡기기로 하지 않은 AI보다 먼저 검토를 맡는다) */
export function workerAgentFor(settings: WorkerSettings, kind: WorkKind, orchestrator: AgentKind): AgentKind {
  const { defaultAgent, autoAgents } = settings
  if (defaultAgent !== 'auto') return defaultAgent
  if (kind !== 'review') return autoAgents[JOB_OF[kind]]
  // 만든 AI를 알 수 없는 보통 검토: 만드는 일을 맡은 AI가 아닌 AI (작업을 짚은 검토는 reviewGate가 고른다)
  return [...workerAgents(settings), orchestrator, ...AGENT_KINDS].find((agent) => agent !== autoAgents.build) ?? autoAgents.build
}
