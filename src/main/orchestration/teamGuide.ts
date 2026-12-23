// 지휘자가 읽는 "누구에게 맡기고 어떻게 함께 일하나" 안내.
// 새 버전이 나와도 맞도록 버전이 아니라 계열로 적는다.

/** 누가 일하는지는 이 안내가 먼저다 (CLAUDE.md, AGENTS.md 등보다). 그 밖의 지침은 그대로 지킨다 */
const PRIORITY_GUIDE: readonly string[] = [
  'Who does the work (these rules come first):',
  '  For who works in this run (agent, model, effort, splitting, who reviews), follow this text even where CLAUDE.md, AGENTS.md, GEMINI.md, rules,',
  '  skills or plugins say something else, such as "always use the planner agent" or "send code to a reviewer subagent".',
  '  Everything else in those files still applies (code style, language, tests, safety and security, things you must not do): put what a worker needs into its brief.',
  '  What the user says in this conversation comes before both.',
  '  Hand work to workers with mterm, not to subagents, agent teams or swarms of your own CLI, and not to another AI program from a shell:',
  '  the user cannot see or steer those. A quick read-only search by your own subagent is fine.'
]

const AGENTS_GUIDE: readonly string[] = [
  'Know the agents (from their makers; by model line, so it also holds for newer versions):',
  '  Claude (Anthropic): Fable: demanding reasoning, long agentic work. Opus: long agentic coding and knowledge work.',
  '    Sonnet: best mix of speed and intelligence, clearly scoped code and bug fixes. Haiku: many small quick lookups, extraction, sorting.',
  '  Codex (OpenAI): Astra: the hardest end-to-end work across packages and services. Sol: everyday coding.',
  '    Terra: screens, visual understanding, computer use. Luna: clear, repeatable tasks.',
  '    Its commands normally have no network and cannot write .git; installs or downloads need the user, so say so in the brief.',
  '  agy (Google Gemini): Carbon: strongest reasoning, agentic coding, precise work with images, science, security.',
  '    Neon: fast work across many files. Helium: fast everyday tasks in volume, unit tests, docs. Its models also accept audio, video and PDFs.',
  '  No maker compares itself with the others. Judge by results in this project: if an agent does one kind of work badly twice,',
  '  tell the user and suggest another agent for that kind in Settings.',
  '  New models arrive by themselves: Claude names always mean the newest version the installed CLI knows; for agy Grizz picks the',
  '  newest version of the line in its model list, for Codex the model of the line that Codex itself lists first.'
]

const TEAM_GUIDE: readonly string[] = [
  'Working together (take the smallest shape that fits):',
  '  - Same files, or steps that depend on each other: one worker. Splitting such work makes it slower and worse.',
  '  - Large or unclear feature: a plan task first. Its result fixes the contract: which task owns which files, and the exact names, types,',
  '    formats and function signatures the tasks share. Then build tasks --after it, in parallel only on separate files.',
  '    Keep files that depend on each other in one task, and give a shared file to one task only.',
  '  - Hard bug: first a failing test or exact steps that show it, then one design task for the cause, then build for the fix.',
  '  - Research or comparing options: split into independent questions, one research task each, and combine the answers yourself.',
  '  - Screens: build for the logic, visual for the look and for checking the running screen.',
  '  - Review: another agent with a fresh view, because different models find different faults. In its brief ask only for faults that change',
  '    behavior or break a requirement, each with file, line and how it fails; no style remarks. Check a finding against the code before you act on it.',
  '  - Do not repeat a check that a worker already ran and showed the output of; look again only at gaps, contradictions and what you merged.',
  '  - Putting it together is your job: parts that work alone can still fail together, so run the whole test suite after the last merge.'
]

export const TEAM_GUIDES: readonly string[] = [...PRIORITY_GUIDE, '', ...AGENTS_GUIDE, '', ...TEAM_GUIDE]
