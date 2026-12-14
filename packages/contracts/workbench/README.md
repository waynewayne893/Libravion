# Workbench Contract 0.1.0 · Mock candidate

　　[E1-B01 / Issue #12](https://github.com/waynewayne893/Libravion/issues/12) 的离线契约候选。覆盖工作台消息、结构校验与无副作用的规则判据。尚未冻结 Workbench 或 WF5。没有真实任务调度、权限授予、存储引擎或网络客户端。

## 如何使用

　　使用支持原生 TypeScript 类型擦除的 Node 和现有 TypeScript 编译器。在本目录运行以下检查。本次验证环境为 Node 24.19.0、TypeScript 5.9.3。类型检查独立于 Node 的运行。

```sh
tsc -p tsconfig.json
node --test --test-isolation=none contract.test.mjs
```

　　默认的单文件测试无需构建。这里显式选择同进程运行，只覆盖无共享外部副作用的合成样例，不能验证子进程隔离。若已有 Python jsonschema 4.25.1，可另运行 `python -B -I verify_schema.py` 交叉验证 Draft 2020-12。禁止自动安装缺失工具。

| 文件 | 使用边界 |
| --- | --- |
| schema.ts、contract.ts | 以有限 Schema 词汇描述闭合对象，映射出 TypeScript 类型和 JSON Schema。isMessage 只检查解析后 JSON 的结构。ProviderResult 为互斥联合。 |
| workbench.schema.json | 面向其他消费者的导出。通过 node export-schema.mjs <新路径> 在获准目录独占创建新版。对比字节后才考虑采用。 |
| rules.ts | decode 返回带稳定原因的成功或失败结果。独立纯函数还须结合可信模拟上下文检查绑定、版本、额度、停止与接管。 |
| types.test.ts、contract.test.mjs | 类型负例和合成回归。Python 文件负责独立结构校验，只针对导出，未实现业务状态迁移。 |

## 最小读取样例

```ts
import { decode } from './rules.ts'

const result = decode(JSON.stringify({
  schemaVersion: '0.1.0', dataSource: 'mock', requestId: 'r1',
  operation: 'getSnapshot', payload: { projectId: null }
}))
if (!result.ok) throw new Error(result.problem.code)
```

　　查询、命令和实体记录通过 operation 或 entity 分派。写命令带 commandId 与 expectedRevision。字段缺少、额外字段、混源和协议漂移均拒绝。不可在输入层填充默认批准。类型检查不能代替 JSON 校验，结构有效的历史失败/未知记录仍可被读取。合法读取不能触发启动、释放、重试或交付。

## 接续约束

- B03 负责权威上下文、身份来源、命令去重表、完整事件序列、并发控制与状态机。approvalMatches 只比对模拟上下文，不认证操作人。quotaUsable 只检查已有额度观测窗口。
- claimConflict 对调用方给出的占用快照做判定。takeoverAllowed 只在可信对账、已释放、停止或可靠未启动、已核验检查点和新授权均具备时返回真。调用方必须实际复算检查点，不能信任请求自带证明。
- classifyEvent 仅对比当前和候选两条事件。调用方须先查完整事件历史及当前有效 epoch，验证业务转移与载荷摘要，拒绝序号缺口。旧事件只进历史。NEXT 仅为顺序判定。
- canComplete 中 delivered 指任务要求的交付均已验证。deliveryPlan 只建议下一验证步骤。开发者、独立交付者、复核者及人工验收者分开保留。
- B02 再接入进程内 Provider。A04 负责持久化合成快照的实际重启测试，A10 负责图编辑与回放。当前图判据检查端口、环及项目范围，动态运行边关联事件由运行记录另验。
- 只消费已解析的 JSON 数据，调用方控制大小并保证原始字段名唯一。禁止将密钥、真实账户或未脱敏载荷作为夹具。未实施跨进程排他、真实审批或在线接入。
