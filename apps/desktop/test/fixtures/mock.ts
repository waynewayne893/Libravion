import type { Preset, Project, Session, Snapshot, WorkbenchProvider } from '../../src/workbench.ts'

const chat: Preset = {
  code: 'MM', label: '直接对话', name: 'MiniMax', env: 'Native Cloud',
  mode: 'Structured Chat', description: 'Native Cloud · 结构化协议', color: 'teal',
}
const cli: Preset = {
  code: 'DS', label: '云端终端', name: 'DeepSeek', env: 'Native Cloud',
  mode: 'Terminal', description: 'Native Cloud · 原生 CLI', color: 'blue',
}
const core: Preset = {
  code: 'CX', label: '深度协作', name: 'Codex', env: 'Native Cloud',
  mode: 'Structured Chat', description: '首选协调者 · 复杂拆解', color: 'violet',
}
const advisor: Preset = {
  code: 'CG', label: '外部咨询', name: 'ChatGPT', env: '外部托管',
  mode: 'External Session', description: '按需顾问 · 外部网页会话', color: 'neutral',
}
const research = 'Q4 行业研究与汇报'
const product = 'libravion-core'
const design = '品牌发布视觉物料'
const projects: Project[] = [
  { name: research, note: '不绑定 GitHub', resources: ['本地文件夹', '云盘 · 只读', '云端工作区'] },
  { name: product, note: '本地未克隆', resources: ['GitHub · Metadata', '云端工作区'] },
  { name: design, note: '跨类型通用容器', resources: ['云盘 · 引用', '本地目录'] },
]
const recent: Session[] = [
  { id: 1, preset: cli, title: 'receipt-schema 测试与回归', project: product, time: '4 分钟前', messages: [] },
  { id: 2, preset: chat, title: 'Q4 研报数据抽取与摘要表', project: research, time: '12 分钟前', messages: [] },
  { id: 3, preset: { ...core, env: 'Local' }, title: '临时整理周会纪要与行动项', project: '', time: '38 分钟前', messages: [] },
  { id: 4, preset: advisor, title: '叙事结构与对外观点咨询', project: research, time: '2 小时前', messages: [] },
  { id: 5, preset: chat, title: '主视觉标语 3 组对照草案', project: design, time: '昨天 19:20', messages: [] },
]

export function createMockProvider(): WorkbenchProvider {
  let snapshot: Snapshot = {
    presets: [chat, cli, core, advisor],
    projects, sessions: recent,
    decisions: [
      { id: 'DEC-041', title: '确认 Receipt Schema v0.2', detail: 'libravion-core · 证据已核验', state: '待确认' },
      { id: 'DEC-042', title: 'Codex 余量偏低（Sim ~12%）', detail: '可按需切换 Antigravity 协调', state: '建议' },
    ],
    compute: [
      { name: 'MiniMax API', value: 'USD 42.80 · 正常', status: 'verified' },
      { name: 'DeepSeek Harness', value: 'CNY 186.50 · 正常', status: 'verified' },
      { name: 'Codex（订阅）', value: 'Sim ~12% · 偏低', status: 'warning' },
      { name: 'Antigravity / ChatGPT', value: 'Unavailable / 未知', status: 'unknown' },
    ],
  }
  let nextId = recent.length
  function save(item: Session) {
    snapshot = { ...snapshot, sessions: [item, ...snapshot.sessions.filter(s => s.id !== item.id)] }
    return item
  }
  return {
    dataSource: 'mock',
    read: () => snapshot,
    start(preset, project, prompt) {
      if (!snapshot.presets.includes(preset)) throw new Error('Unknown preset')
      if (project && !projects.some(p => p.name === project)) throw new Error('Unknown project')
      const text = prompt.trim()
      return save({ id: ++nextId, preset, project, time: '刚刚',
        title: Array.from(text).slice(0, 32).join('') || preset.name + ' 独立会话',
        messages: text ? [text] : [] })
    },
    append(id, prompt) {
      const item = snapshot.sessions.find(s => s.id === id)
      if (!item || !prompt.trim()) throw new Error('Invalid message')
      return save({ ...item, time: '刚刚', messages: [...item.messages, prompt.trim()] })
    },
  }
}
