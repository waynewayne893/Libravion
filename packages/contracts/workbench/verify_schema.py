"""Optional structural cross-check. No network access or package installation required."""
from jsonschema import Draft202012Validator
from pathlib import Path
import re,json
s=json.loads(Path(__file__).with_name('workbench.schema.json').read_bytes())
Draft202012Validator.check_schema(s)
v=Draft202012Validator(s)
def materialize(d):
 if '$defs' in d: raise ValueError()
 if '$ref' in d: return materialize(s['$defs'][d['$ref'].split('/')[-1]])
 if 'enum' in d:return d['enum'][0]
 if 'oneOf' in d:return materialize(d['oneOf'][0])
 if d['type']=='object':return {k:materialize(a) for k,a in d['properties'].items()}
 if d['type']=='string':return next(x for x in ['2026-01-01T00:00:00Z','1'*64,'1'*40,'id'] if re.search(d['pattern'],x))
 return {'array':[],'null':None,'boolean':False,'integer':d.get('minimum',0)}[d['type']]
n=0
for rule in s['oneOf']:
 m=materialize(rule)
 v.validate(m)
 for bad in [dict(m,unexpected=0),dict(m,dataSource='live'),dict(m,schemaVersion='0.0.9')]+[{k:a for k,a in m.items() if k!=gone} for gone in m]:
  if v.is_valid(bad): raise ValueError(bad)
  n+=1
print('Draft202012 OK, defs',len(s['$defs']),'valid',len(s['oneOf']),'invalid',n)
