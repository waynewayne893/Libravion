import type { Definition, NodeKind, NodeSpec } from './contract.ts'
import { newNode } from './model.ts'

function step(id: string, kind: NodeKind, title: string, goal: string, acceptance: string, ...dependsOn: string[]): NodeSpec {
  return { ...newNode([]), id, kind, title, goal, acceptance, dependsOn }
}

const policy = { parallel: 1, maxAgentTurns: 0, maxRetries: 1, ttlMinutes: 1440, maxDepth: 8 }

export function blank(goal: string): Definition {
  const node = newNode([])
  return { name: '', goal, policy, nodes: [{ ...node, goal }] }
}

export const templates: Definition[] = [
  {
    name: '通用交付', goal: '整理一份可以独立核对的交付物，交由负责人验收。', policy,
    nodes: [
      step('prepare', 'human', '整理交付物', '提交成果、遗留问题与待核对的引用。', '成果可读，说明了范围与已知限制。'),
      step('review', 'approval', '验收交付物', '核对上游成果和引用，记录结论。', '确认交付完整，拒绝时说明需修改的内容。', 'prepare'),
    ],
  },
  {
    name: '工程变更', goal: '在限定范围内完成工程变更，经过独立复核与人工验收。', policy,
    nodes: [
      step('plan', 'human', '确定变更范围', '记录需求、工作树、可修改范围和回退方案。', '边界清楚，包含复现步骤和预期结果。'),
      step('implement', 'agent', '提出实现方案', '依据已确认的范围给出修改方案与测试结果，注明尚未执行的步骤。', '提交可检查的改动说明、验证记录和风险。', 'plan'),
      step('audit', 'human', '独立复核', '请未参与实现的人复核改动和测试，记录问题与来源。', '复核人与执行人不同，每个问题均有证据和整改建议。', 'implement'),
      step('fix', 'agent', '处理复核意见', '逐项回应复核意见，描述修正内容、复测和剩余问题。', '列出处理结论，有问题时附复测证据。', 'implement', 'audit'),
      step('accept', 'approval', '人工验收', '对照初始范围、复核意见与最终成果决定是否接受。', '已核对所有变更和未解决的风险。', 'plan', 'audit', 'fix'),
    ],
  },
  {
    name: '研究核查', goal: '从两个角度核查研究问题，区分可靠结论与待验证假设。', policy,
    nodes: [
      step('question', 'human', '界定问题', '列出研究问题、资料范围和时效要求。', '提出可验证的问题，并写明筛选标准。'),
      step('support', 'agent', '整理支持材料', '归纳已提供材料的支持证据，注明出处与时间。', '结论能追溯到原始材料，缺少来源处已标注。', 'question'),
      step('oppose', 'agent', '检查反例', '检查材料的反例、局限和可能的替代解释。', '逐项说明反例适用的条件与依据。', 'question'),
      step('synthesis', 'human', '形成研究结论', '综合两组材料，明确证据冲突和未解决的问题。', '结论区分事实、推断和未知项。', 'support', 'oppose'),
    ],
  },
  {
    name: '内容制作', goal: '根据目标读者与已确认的素材完成一篇可审阅的稿件。', policy,
    nodes: [
      step('brief', 'human', '准备素材', '说明受众、篇幅、风格和可引用素材。', '素材来源和使用范围明确。'),
      step('draft', 'agent', '撰写初稿', '按需求组织正文，在需要核实的事实旁注明出处。', '结构完整，符合篇幅，未核实内容有标记。', 'brief'),
      step('review', 'approval', '审阅定稿', '逐项核对事实、引用、语气和隐私范围。', '稿件达到交付要求。批准只记录验收意见，不发布内容。', 'brief', 'draft'),
    ],
  },
]
